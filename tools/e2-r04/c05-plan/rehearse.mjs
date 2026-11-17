import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { root, planError, withFirestoreLab } from './firestore-lab.mjs';
import { fingerprint, sha256 } from './wire.mjs';
import { preparePlan } from './plan.mjs';
import { asig, baseGroup, input, last, lastGroup, old, paginationRows, principal, profile, ref, row, scenario } from './fixtures.mjs';

const argv = process.argv.slice(2);
assert.ok(argv.length <= 1 && (!argv.length || argv[0] === '--example'), 'Uso: node tools/e2-r04/c05-plan/rehearse.mjs [--example]');
const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
const base = resolve(root, '.local/r04-c05-plan');
await mkdir(base, { recursive: true });
const folder = await mkdtemp(join(base, 'run-'));
const results = [];
let example, ports, labFailure;
const normal = s => s.split('\\').join('/');
const pathFromRun = file => normal(relative(folder, file));

async function run(lab) {
  ports = lab.ports;
  const check = async (id, expected, test) => {
    try { results.push({ id, expected, result: 'PASS', observation: await test() }); }
    catch (error) { results.push({ id, expected, result: 'FAIL', code: error.code ?? null, observation: error.message, stack: error.stack }); }
    console.log(JSON.stringify(results.at(-1)));
  };
  async function seed(suffix, additional = [], { paginated = false, changes = [] } = {}) {
    const source = lab.source('c05-' + suffix, { pageSize: paginated ? 11 : 64 });
    const target = lab.target('c05-' + suffix);
    assert.equal((await source.read.scan()).rows.length, 0);
    assert.equal((await target.destination.scan()).rows.length, 0);
    await source.fixtures.create([...scenario(source.read.namespace), ...(paginated ? paginationRows : []), ...additional]);
    if (changes.length) await source.fixtures.replace(changes);
    return { source, target };
  }
  const plan = ({ source, target }, overrides = {}) => preparePlan({
    source: source.read, destination: target.destination, principal, input, outputRoot: folder, gitSha: sha, ...overrides,
  });
  const cls = (manifest, path) => manifest.entries.find(e => e.path === path);
  const digest = async db => fingerprint((await db.scan()).rows);
  const noCopy = async (r, target) => {
    assert.equal(existsSync(join(r.folder, 'copia.json')), false);
    assert.equal((await target.destination.scan()).rows.length, 0);
  };
  let good;
  await check('C05-PLAN-01', 'Inventario completo y restauración del mismo archivo, sin modificar origen.', async () => {
    good = await seed('correcto', [], { paginated: true });
    const before = await digest(good.source.read);
    const verified = await plan(good);
    const m = verified.manifest;
    assert.equal(m.state, 'VERIFICADO_ENSAYO_LOCAL', JSON.stringify(m.blockers || m.failureDetail));
    assert.equal(m.custody, 'SIMULADA_LOCAL');
    assert.equal(m.retirementEnabled, false);
    assert.equal(m.actor.uid, principal.uid);
    assert.equal(m.source.readTime, m.preparedAt);
    assert.equal(m.protectedHistorical[0].id, 'a-ultimo');
    assert.ok(m.source.pages.notificaciones > 3);
    assert.equal(cls(m, 'notificaciones/zz-del-historico').classification, 'ARCHIVAR');
    assert.equal(cls(m, 'eventos_r03/entregado').classification, 'ARCHIVAR');
    assert.equal(cls(m, 'ligas_meet/base').classification, 'ARCHIVAR');
    assert.equal(cls(m, 'recuperacion_asignaciones/archivo-revision').classification, 'ARCHIVAR');
    assert.equal(cls(m, 'recuperacion_asignaciones/archivo-cargada').classification, 'ARCHIVAR');
    assert.equal(cls(m, 'solicitudes_baja_r04/baja-revision').classification, 'ARCHIVAR');
    assert.equal(cls(m, 'retiros_moodle_r04/archivo-cargada').classification, 'ARCHIVAR');
    assert.equal(cls(m, 'notificaciones/texto').classification, 'CONSERVAR');
    assert.deepEqual(cls(m, 'operaciones_r04/recibo').cycles, [old]);
    assert.equal(cls(m, 'agenda_operativa_privada/auxiliar-ficticio/actividades/independiente').classification, 'CONSERVAR');
    assert.equal(cls(m, 'agenda_operativa_privada/auxiliar-ficticio').exists, false);
    assert.equal(cls(m, 'docentes/docente-ficticio').copy, 'CONTEXTO_CATALOGO');
    assert.equal(cls(m, 'docentes/docente-ficticio').classification, 'CONSERVAR');
    for (const path of ['asignaturas/otra', 'moodle_plantillas/compartida', 'ciclos/a-ultimo', 'asignaciones/ultimo',
      'operaciones_r03/recibo', 'operaciones_r04/recibo', 'eventos_ciclo/cierre-ficticio', 'bajas_captura_r04/evidencia', 'usuarios/' + principal.uid]) {
      assert.equal(cls(m, path).copy, null, path);
      assert.equal(cls(m, path).classification, 'CONSERVAR', path);
      assert.equal(await good.target.destination.get(path), undefined, path);
    }
    const copied = await good.target.destination.get('asignaciones/base');
    const typed = copied.fields.typedFixture.mapValue.fields;
    assert.deepEqual(typed.count, { integerValue: '9007199254740993' });
    assert.deepEqual(typed.fraction, { doubleValue: 2 });
    assert.deepEqual(typed.when, { timestampValue: '2026-09-02T00:00:00.123456Z' });
    assert.deepEqual(typed.bytes, { bytesValue: 'AAF//w==' });
    assert.deepEqual(typed.docente, { referenceValue: good.target.destination.namespace + '/documents/docentes/docente-ficticio' });
    assert.equal((await good.target.destination.get('asignaciones/legado')).fields.sourceAssignmentId.stringValue, 'base');
    assert.equal(await good.target.destination.get('asignaciones/baja-revision'), undefined);
    assert.equal(await good.target.destination.get('asignaciones/baja-cargada'), undefined);
    assert.equal(await good.target.destination.get('asignaciones/sin-recuperacion'), undefined);
    assert.equal(m.verification.sourceSha256, m.verification.restoredSha256);
    assert.equal(m.artifact.sha256, sha256(await readFile(join(verified.folder, 'copia.json'))));
    assert.equal((JSON.parse(await readFile(join(verified.folder, 'manifiesto-preparando.json')))).state, 'PREPARANDO');
    assert.equal(await digest(good.source.read), before);
    example = { manifest: pathFromRun(join(verified.folder, 'manifiesto.json')), copy: pathFromRun(join(verified.folder, 'copia.json')),
      counts: m.counts, noticesPages: m.source.pages.notificaciones, sourceSha256: m.source.snapshotSha256, artifactSha256: m.artifact.sha256,
      restorationSha256: m.verification.restoredSha256 };
    return { ...m.counts, pagesOfNotices: m.source.pages.notificaciones, unchangedSource: true };
  });
  if (argv[0] === '--example') return;

  await check('C05-PLAN-02', 'Sistemas vigente; no hay concesión por Coordinación, recuperación o purga delegada.', async () => {
    const f = await seed('permisos');
    for (const uid of ['coord-ficticio', 'auxiliar-ficticio', 'inactivo-ficticio', 'no-existe']) {
      await assert.rejects(() => plan(f, { principal: { uid, baseRole: 'ADMIN_GENERAL' } }), { code: 'PERMISO_PLAN' });
    }
    assert.equal((await f.target.destination.scan()).rows.length, 0);
    return 'Cuatro actores rechazados antes de preparar archivos; no se aceptó el rol recibido del llamador.';
  });
  await check('C05-PLAN-03', 'Proteger el último histórico, el operativo y la versión/identidad discrepantes.', async () => {
    const f = await seed('identidad');
    for (const [selector, code] of [
      [{ cycleId: 'a-ultimo', cycleCode: last, expectedRevision: 2 }, 'ULTIMO_HISTORICO_PROTEGIDO'],
      [{ ...input, cycleCode: last }, 'CICLO_IDENTIDAD_NO_COINCIDE'],
      [{ ...input, expectedRevision: 6 }, 'CICLO_VERSION_CAMBIO'],
    ]) {
      const r = await plan(f, { input: selector });
      assert.equal(r.manifest.failure, code);
      await noCopy(r, f.target);
    }
    await f.source.fixtures.replace([row('ciclos/z-anterior', { code: old, revision: 7, status: 'Captura' })]);
    const r = await plan(f);
    assert.equal(r.manifest.failure, 'CICLO_NO_HISTORICO');
    await noCopy(r, f.target);
    return 'Selección explícita por ID/código/revisión; se rechazaron las cuatro alternativas sin copia.';
  });
  await check('C05-PLAN-04', 'Corte consistente: cambios y colecciones posteriores no aparecen al leer el corte antiguo.', async () => {
    const f = await seed('corte', [], { paginated: true });
    const before = await f.source.read.snapshotTime();
    await f.source.fixtures.replace([row('asignaciones/base', { ...asig, observations: 'CAMBIO POSTERIOR' })]);
    await f.source.fixtures.create([row('coleccion_nueva/a/hijas/b', { cycle: old })]);
    const pinned = await f.source.read.scan(before);
    assert.equal(pinned.rows.some(r => r.path.startsWith('coleccion_nueva/')), false);
    assert.equal(pinned.rows.find(r => r.path === 'asignaciones/base').fields.observations, undefined);
    const latest = await f.source.read.scan();
    assert.ok(latest.rows.some(r => r.path === 'coleccion_nueva/a/hijas/b'));
    assert.equal(latest.rows.find(r => r.path === 'asignaciones/base').fields.observations.stringValue, 'CAMBIO POSTERIOR');
    return 'Corte antiguo y lectura posterior devolvieron topologías, contenidos y versiones distintos.';
  });
  await check('C05-PLAN-05', 'Encontrar dependencias cruzadas incluso en última página y desde el otro ciclo.', async () => {
    const f = await seed('cruzado', [
      row('asignaciones/ult-cruzada', { ...asig, cycle: last, group: lastGroup, sourceAssignmentId: 'base' }),
      row('notificaciones/zzz-cruzada', { entity: 'asignaciones', entityId: 'ultimo', r03EventId: 'entregado' }),
      row('solicitudes_compartidas/solicitud-mixta', { requestType: 'COMPARTIR_CLASE', cycle: old, targetCycle: last,
        sourceGroup: baseGroup, destinationGroup: lastGroup, status: 'RECHAZADA' }),
    ], { paginated: true });
    const before = await digest(f.source.read);
    const r = await plan(f);
    assert.equal(r.manifest.state, 'BLOQUEADO');
    for (const path of ['asignaciones/ult-cruzada', 'notificaciones/zzz-cruzada', 'solicitudes_compartidas/solicitud-mixta']) {
      assert.ok(cls(r.manifest, path).reasons.includes('VINCULO_CRUZADO_O_CONTRADICTORIO'), path);
    }
    await noCopy(r, f.target);
    assert.equal(await digest(f.source.read), before);
    return 'Tres rutas bloqueadas; no se omitió el aviso de última página ni se escribió en el origen.';
  });
  await check('C05-PLAN-06', 'Recorrer subcolecciones, incluso sin padre, y bloquear estructuras/pedidos pendientes.', async () => {
    const f = await seed('ambiguo', [
      row('ciclos/sin-padre/privados/sub/nietos/a', { cycle: old }),
      row('sin_politica/ruta', { cycle: old }),
      row('agenda_operativa_privada/otro/actividades/ligada', { assignmentId: 'base' }),
      row('solicitudes_sistemas/pendiente', { type: 'REABRIR_CAPTURA', status: 'PENDIENTE', cycle: old }),
      row('eventos_r03/sin-entrega', { state: 'ERROR_RETRYABLE', entity: 'asignaciones', entityId: 'base' }),
    ]);
    const r = await plan(f);
    assert.equal(r.manifest.state, 'BLOQUEADO');
    assert.equal(cls(r.manifest, 'ciclos/sin-padre').exists, false);
    for (const [path, reason] of [
      ['ciclos/sin-padre/privados/sub/nietos/a', 'SUBCOLECCION_SIN_POLITICA'],
      ['sin_politica/ruta', 'COLECCION_SIN_POLITICA'],
      ['agenda_operativa_privada/otro/actividades/ligada', 'DEPENDENCIA_COMPARTIDA_SIN_DESTINO'],
      ['solicitudes_sistemas/pendiente', 'SOLICITUD_NO_TERMINAL_SIN_DESTINO'],
      ['eventos_r03/sin-entrega', 'EVENTO_NO_TERMINAL_SIN_DESTINO'],
    ]) assert.ok(cls(r.manifest, path).reasons.includes(reason), path);
    await noCopy(r, f.target);
    return 'Inventario explícito de rutas huérfanas y cinco dependencias ambiguas/pendientes; sin copia.';
  });
  await check('C05-PLAN-07', 'Rechazar alteración, pérdida de lectura, archivo incompleto y archivo de otro ciclo.', async () => {
    const f = await seed('copia-danada');
    const alternate = { source: lab.source('c05-otro-ciclo'), target: lab.target('c05-otro-ciclo') };
    await alternate.source.fixtures.create([
      row('usuarios/' + principal.uid, profile), row('ciclos/otro', { code: '25-2', status: 'Cerrado', revision: 1 }),
      row('ciclos/otro-ultimo', { code: '25-3', status: 'Cerrado', revision: 1 }),
    ]);
    const other = await plan(alternate, { input: { cycleId: 'otro', cycleCode: '25-2', expectedRevision: 1 } });
    assert.equal(other.manifest.state, 'VERIFICADO_ENSAYO_LOCAL', other.manifest.failureDetail);
    const unrelatedFile = await readFile(join(other.folder, 'copia.json'));
    for (const [wanted, modify] of [
      ['COPIA_INVALIDA', async file => {
        const bytes = await readFile(file);
        await writeFile(file, Buffer.concat([bytes, Buffer.from('\n')]));
      }],
      ['COPIA_INVALIDA', async file => {
        const c = JSON.parse(await readFile(file));
        c.records.pop();
        await writeFile(file, JSON.stringify(c));
      }],
      ['COPIA_INVALIDA', async file => writeFile(file, unrelatedFile)],
      ['COPIA_INACCESIBLE', async file => rename(file, join(resolve(file, '..'), 'copia-no-disponible.json'))],
    ]) {
      const r = await plan(f, { hooks: { beforeRestore: ({ artifact }) => modify(artifact) } });
      assert.equal(r.manifest.state, 'INVALIDADO', r.manifest.failureDetail);
      assert.equal(r.manifest.failure, wanted);
      assert.equal((await f.target.destination.scan()).rows.length, 0);
    }
    return 'Cuatro archivos no verificables rechazados antes de escribir en el destino.';
  });
  await check('C05-PLAN-08', 'Destino ocupado por subcolección de padre ausente: no escribir ni sobrescribir.', async () => {
    const f = await seed('ocupado');
    await f.target.fixtures.create([row('ajeno/sin-padre/privada/dato', { sentinel: 'intacto' })]);
    const before = await digest(f.target.destination);
    const r = await plan(f);
    assert.equal(r.manifest.state, 'INVALIDADO');
    assert.equal(r.manifest.failure, 'DESTINO_OCUPADO');
    assert.equal(await digest(f.target.destination), before);
    return 'El centinela y la topología del destino se conservaron íntegros.';
  });
  await check('C05-PLAN-09', 'Invalidar por cambio del origen aunque no cambie la revisión del ciclo.', async () => {
    const f = await seed('versiones');
    const r = await plan(f, { hooks: { beforeRestore: async () => {
      const existing = await f.source.read.get('asignaciones/base');
      await f.source.fixtures.replace([{ path: existing.path, fields: { ...existing.fields, observations: { stringValue: 'Cambio transitorio' } } }]);
      await f.source.fixtures.replace([{ path: existing.path, fields: existing.fields }]);
    } } });
    assert.equal(r.manifest.state, 'INVALIDADO');
    assert.equal(r.manifest.failure, 'ORIGEN_CAMBIO');
    assert.equal((await f.target.destination.scan()).rows.length, 0);
    const late = await plan(f, { hooks: { afterRestore: () => f.source.fixtures.create([
      row('ciclos/z-anterior/nueva_dependencia/a', { assignmentId: 'base' }),
    ]) } });
    assert.equal(late.manifest.state, 'INVALIDADO');
    assert.equal(late.manifest.failure, 'ORIGEN_CAMBIO');
    assert.equal(late.manifest.destinationMayContainTestRows, true);
    return 'Cambio de versión física con contenido idéntico y nueva dependencia posterior a la restauración invalidan.';
  });
  await check('C05-PLAN-10', 'Revocación después de preparar: no importar ni acreditar la copia.', async () => {
    const f = await seed('revocacion');
    const r = await plan(f, { hooks: { beforeRestore: () => f.source.fixtures.replace([
      row('usuarios/' + principal.uid, { ...profile, status: 'Inactivo' }),
    ]) } });
    assert.equal(r.manifest.state, 'INVALIDADO');
    assert.equal(r.manifest.failure, 'PERMISO_PLAN');
    assert.equal((await f.target.destination.scan()).rows.length, 0);
    return 'El perfil se volvió a leer; la copia provisional no acredita una restauración.';
  });
  await check('C05-PLAN-11', 'Un fallo de lectura no se interpreta como inventario vacío.', async () => {
    const f = await seed('lectura');
    const r = await plan(f, { source: { ...f.source.read, scan: async () => {
      throw planError('FIRESTORE_UNAVAILABLE', 'Interrupción simulada del inventario.');
    } } });
    assert.equal(r.manifest.state, 'BLOQUEADO');
    assert.equal(r.manifest.failure, 'FIRESTORE_UNAVAILABLE');
    assert.equal(r.manifest.scanComplete, false);
    assert.equal(r.manifest.counts, undefined);
    await noCopy(r, f.target);
    return 'Fallo inyectado: sin clasificación de vacío ni archivo de copia.';
  });
  await check('C05-PLAN-12', 'Bloquear referencias nativas sin destino verificable e indicios de Storage.', async () => {
    const f = await seed('externo');
    await f.source.fixtures.create([
      row('grupos/con-objeto', { cycleCode: old, fullGroup: old + ' ADM 21 01', programAbbreviation: 'ADM', storagePath: 'ficticio/adjunto' }),
      row('asignaciones/nativa', { ...asig, moodleId: 'CURSO-04', native: ref(f.source.read.namespace, 'operaciones_r03/recibo') }),
    ]);
    const r = await plan(f);
    assert.equal(r.manifest.state, 'BLOQUEADO');
    assert.ok(cls(r.manifest, 'asignaciones/nativa').reasons.includes('REFERENCIA_NATIVA_SIN_DESTINO_EN_COPIA'));
    assert.ok(cls(r.manifest, 'grupos/con-objeto').reasons.includes('STORAGE_SIN_POLITICA'));
    await noCopy(r, f.target);
    return 'La copia no pierde una referencia nativa a un registro conservado ni presume la ausencia de un objeto Storage.';
  });
}

try { await withFirestoreLab(folder, run); }
catch (error) { labFailure = { code: error.code ?? null, message: error.message }; console.error(error); }
const report = { sha, node: process.version, scenario: 'R04-C05-PLAN-AISLADO', custody: 'SIMULADA_LOCAL',
  command: 'node tools/e2-r04/c05-plan/rehearse.mjs' + (argv.length ? ' --example' : ''),
  passed: results.filter(r => r.result === 'PASS').length, failed: results.filter(r => r.result === 'FAIL').length,
  labFailure: labFailure ?? null, ports: ports ?? null, productionConnected: false, sharedDemoWritten: false,
  retirementEnabled: false, example: example ?? null, cases: results };
await writeFile(join(folder, 'server.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ sha, passed: report.passed, failed: report.failed, report: join(folder, 'server.json') }));
process.exitCode = labFailure || report.failed || results.length !== (argv.length ? 1 : 12) ? 1 : 0;
