import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { C05_FENCE, docPath, planError, root, consolidatedSource } from './firestore-lab.mjs';
import { inventory } from './inventory.mjs';
import { claimPreparation } from './preparation-owner.mjs';
import { canonical, fingerprint, interpret, remap, sha256 } from './wire.mjs';

const { isGeneral } = createRequire(resolve(root, 'functions/package.json'))('./security/policy.js');
export const SCHEMA = 'spai-r04-c05-retirement-plan/v1';
const CUSTODY = 'SIMULADA_LOCAL';
const SOURCE = /^projects\/demo-spai-r04-c05-plan-source\/databases\/(c05-[a-z0-9-]+|\(default\))$/;
const allowedSource = namespace => SOURCE.test(namespace) || consolidatedSource(namespace);
const TARGET = /^projects\/demo-spai-r04-c05-plan-target\/databases\/c05-[a-z0-9-]+$/;
const codeFormat = /^\d{2}-\d$/;
const safeId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const need = (ok, code, message) => { if (!ok) throw planError(code, message); };
// A completed retirement releases the barrier atomically. A running or unknown
// state must still prevent preparation against an unstable source.
export const fenceAllowsNewPlan = state => state === 'OPEN' || state === 'FINISHED';
const json = (file, value) => writeFile(file, canonical(value) + '\n', { flag: 'wx', mode: 0o600 });
export const snapshotDigest = ({ namespace, rows }) => fingerprint({ namespace, rows });

export function actorFrom(row, uid) {
  const p = row?.exists ? interpret(row.fields) : null;
  // The trusted runner or authenticated local adapter passes the principal;
  // role/scope never come from the plan input. This is not a public deployment.
  // PURGE_CYCLE and recovery permissions must not implicitly expose the archive.
  need(isGeneral(p) && p.authUid === uid && typeof p.name === 'string' && p.name.trim(),
    'PERMISO_PLAN', 'El ensayo requiere una cuenta vigente de Sistemas.');
  return { uid, name: p.name.trim(), role: p.baseRole };
}

function counts(entries) {
  const summary = { archivar: 0, conservar: 0, bloquear: 0, documentos: 0, rutasSinDocumento: 0,
    contextoCatalogoEnCopia: 0, documentosEnCopia: 0 };
  for (const row of entries) {
    summary[row.classification.toLowerCase()]++;
    summary[row.exists ? 'documentos' : 'rutasSinDocumento']++;
    if (row.copy) summary.documentosEnCopia++;
    if (row.copy === 'CONTEXTO_CATALOGO') summary.contextoCatalogoEnCopia++;
  }
  return summary;
}

export async function readVerifiedArtifact(file, manifest) {
  let bytes;
  try { bytes = await readFile(file); }
  catch { throw planError('COPIA_INACCESIBLE', 'No se pudo leer el archivo privado de ensayo.'); }
  need(bytes.length === manifest.artifact.bytes && sha256(bytes) === manifest.artifact.sha256,
    'COPIA_INVALIDA', 'El archivo no corresponde a la huella sellada del plan.');
  let copy;
  try { copy = JSON.parse(bytes.toString('utf8')); }
  catch { throw planError('COPIA_INVALIDA', 'El archivo no contiene una copia legible.'); }
  need(copy.schema === SCHEMA && copy.custody === CUSTODY && copy.planId === manifest.planId &&
    copy.source === manifest.source.namespace && copy.cut === manifest.source.readTime &&
    copy.inventorySha256 === manifest.inventorySha256 && canonical(copy.cycle) === canonical(manifest.cycle),
    'COPIA_INVALIDA', 'El archivo corresponde a otro ciclo, corte, plan o esquema.');
  const expected = manifest.entries.filter(e => e.copy);
  need(Array.isArray(copy.records) && copy.records.length === expected.length && copy.records.length === manifest.counts.documentosEnCopia,
    'COPIA_INVALIDA', 'El archivo no contiene todos los registros previstos.');
  for (let i = 0; i < expected.length; i++) {
    const row = copy.records[i], entry = expected[i];
    need(row?.path === entry.path && docPath(row.path) && fingerprint(row.fields) === entry.fieldsSha256,
      'COPIA_INVALIDA', 'Ruta, tipo o contenido no coincide con el inventario.');
  }
  return copy;
}

export async function restoreVerifiedCopy(copy, destination, manifest) {
  need(TARGET.test(destination.namespace), 'DESTINO_INVALIDO', 'Se requiere un destino exclusivo del laboratorio.');
  const empty = await destination.scan();
  need(empty.rows.length === 0, 'DESTINO_OCUPADO', 'El destino contiene documentos o subcolecciones; no se sobrescribe.');
  const expected = copy.records.map(({ path, fields }) => ({
    path, fields: remap(fields, copy.source, destination.namespace),
  }));
  // This writes only to the new worker-free Firestore lab. Create preconditions
  // never overwrite a collision. Failed partial test restores are not reused.
  await destination.create(expected);
  return verifyRestoredCopy(copy,destination,manifest);
}

export async function verifyRestoredCopy(copy,destination,manifest) {
  need(TARGET.test(destination.namespace), 'DESTINO_INVALIDO', 'Se requiere un destino exclusivo del laboratorio.');
  const actual = await destination.scan();
  const comparable = actual.rows.map(row => {
    need(row.exists, 'RESTAURACION_NO_COINCIDE', 'La restauración dejó un padre ausente.');
    return { path: row.path, fields: remap(row.fields, destination.namespace, copy.source) };
  });
  const original = copy.records.map(row => ({ path: row.path, fields: remap(row.fields, copy.source, copy.source) }));
  const sourceSha256 = fingerprint(original), restoredSha256 = fingerprint(comparable);
  need(sourceSha256 === restoredSha256, 'RESTAURACION_NO_COINCIDE', 'La restauración no conserva rutas, tipos, relaciones y contenido.');
  const restoredPaths = new Set(comparable.map(r => r.path));
  for (const entry of manifest.entries.filter(e => e.copy)) {
    for (const ref of entry.references.filter(r => r.kind === 'referencia_nativa')) {
      need(restoredPaths.has(ref.path), 'RESTAURACION_NO_COINCIDE', 'Una referencia nativa no tiene destino en la copia.');
    }
  }
  return { destination: destination.namespace, readTime: actual.readTime, documents: comparable.length,
    sourceSha256, restoredSha256, verifiedFields: ['rutas', 'identificadores', 'tipos', 'contenido', 'referencias'],
    workersStarted: false, authImported: false, storageImported: false };
}

export async function preparePlan({ source, destination, principal, input, outputRoot, gitSha, codeIdentity, hooks = {} }) {
  need(allowedSource(source.namespace) && TARGET.test(destination.namespace), 'ENTORNO_NO_PERMITIDO', 'Sólo dos emuladores dedicados del laboratorio.');
  const uid = principal?.uid;
  need(safeId(uid), 'PERMISO_PLAN', 'Falta un principal sintético del laboratorio.');
  actorFrom(await source.get('usuarios/' + uid), uid);
  need(safeId(input?.cycleId) && codeFormat.test(input?.cycleCode) &&
    Number.isSafeInteger(input.expectedRevision) && input.expectedRevision >= 0,
  'ENTRADA_INVALIDA', 'Se requieren ID, código y revisión esperada del ciclo.');
  need(/^[a-f0-9]{40}$/.test(gitSha), 'SHA_INVALIDO', 'Se requiere el SHA completo obtenido de Git.');

  const folder = await mkdtemp(join(outputRoot, 'plan-'));
  const planId = basename(folder);
  const ownership = await claimPreparation(folder);
  try { await hooks.onReserved?.({planId,folder}); }
  catch(error) { await ownership.release(); throw error; }
  const preparation = { schema: SCHEMA, planId, gitSha, ...(codeIdentity?{codeIdentity}:{}), state: 'PREPARANDO', custody: CUSTODY, authorizesRetirement: false };
  let manifest = preparation;
  let complete = false, restoreStarted = false;
  const artifact = join(folder, 'copia.json');
  const finish = async (state, extra = {}) => {
    const result = { ...manifest, ...extra, state, scanComplete: complete, retirementEnabled: false, sourceWrites: 0 };
    await json(join(folder, 'manifiesto.json'), result);
    return { folder, manifest: result };
  };
  try {
    const cut = await source.scan();
    const actor = actorFrom(cut.rows.find(r => r.path === 'usuarios/' + uid), uid);
    const fence = cut.rows.find(r => r.path === C05_FENCE);
    need(!fence || fenceAllowsNewPlan(fence.fields?.state?.stringValue), 'ORIGEN_CERCADO', 'No se prepara una nueva copia de un origen en retiro.');
    manifest = { ...preparation, preparedAt: cut.readTime, actor,
      requestedCycle: { cycleId: input.cycleId, cycleCode: input.cycleCode, expectedRevision: input.expectedRevision },
      source: { namespace: cut.namespace, readTime: cut.readTime, snapshotSha256: snapshotDigest(cut), pages: cut.pages } };
    const graph = inventory(cut, input);
    complete = true;
    manifest = { ...manifest, cycle: graph.cycle, protectedHistorical: graph.protectedHistorical,
      entries: graph.entries, blockers: graph.blockers, counts: counts(graph.entries),
      inventorySha256: fingerprint(graph.entries) };
    await json(join(folder, 'manifiesto-preparando.json'), manifest);
    if (graph.blockers.length) return await finish('BLOQUEADO', { failure: 'DEPENDENCIAS_SIN_RESOLVER' });

    const byPath = new Map(cut.rows.map(r => [r.path, r]));
    const records = graph.entries.filter(e => e.copy).map(e => ({ path: e.path, fields: byPath.get(e.path).fields }));
    const copy = { schema: SCHEMA, custody: CUSTODY, planId, source: cut.namespace, cut: cut.readTime, cycle: graph.cycle,
      inventorySha256: manifest.inventorySha256, records };
    const serialized = canonical(copy) + '\n';
    manifest = { ...manifest, artifact: { file: 'copia.json', bytes: Buffer.byteLength(serialized), sha256: sha256(serialized) } };
    await writeFile(artifact, serialized, { flag: 'wx', mode: 0o600 });
    await json(join(folder,'preparation-sealed.json'),{...manifest,destination:destination.namespace});

    // Hooks are only used by the local harness to reproduce failure/concurrency.
    await hooks.beforeRestore?.({ artifact, manifest });
    const ensureOrigin = async () => {
      const checked = await source.scan();
      actorFrom(checked.rows.find(r => r.path === 'usuarios/' + uid), uid);
      need(snapshotDigest(checked) === manifest.source.snapshotSha256, 'ORIGEN_CAMBIO', 'El origen cambió después del corte; la copia no es utilizable.');
      return checked.readTime;
    };
    await ensureOrigin();
    const fromDisk = await readVerifiedArtifact(artifact, manifest);
    restoreStarted = true;
    const verification = await restoreVerifiedCopy(fromDisk, destination, manifest);
    await hooks.afterRestore?.({ artifact, manifest });
    await readVerifiedArtifact(artifact, manifest);
    const recheckedAt = await ensureOrigin();
    return await finish('VERIFICADO_ENSAYO_LOCAL', { verification, recheckedAt });
  } catch (error) {
    const failure = error.code || 'ERROR_DE_PREPARACION';
    return finish(manifest.artifact ? 'INVALIDADO' : 'BLOQUEADO',
      { failure, failureDetail: error.message, destinationMayContainTestRows: restoreStarted && failure !== 'DESTINO_OCUPADO' });
  } finally {
    await ownership.release();
  }
}

// Explicit recovery only. Never called by list/status, never recopies the origin.
export async function recoverPreparation({folder,source,destination,principal,reason,operationId,codeIdentity}) {
  need(allowedSource(source.namespace)&&TARGET.test(destination.namespace),'ENTORNO_NO_PERMITIDO','Sólo el laboratorio aislado.');
  const actor=actorFrom(await source.get('usuarios/'+principal?.uid),principal?.uid);
  need(typeof reason==='string'&&reason.trim().length>=4&&safeId(operationId),'ENTRADA_INVALIDA','Motivo e identidad de recuperación obligatorios.');
  const owner=await claimPreparation(folder);
  try {
    try {return {folder,manifest:JSON.parse(await readFile(join(folder,'manifiesto.json'),'utf8'))};}catch(e){if(e.code!=='ENOENT')throw e;}
    const reservation=JSON.parse(await readFile(join(folder,'operator-reservation.json'),'utf8'));
    let manifest={schema:SCHEMA,planId:basename(folder),custody:CUSTODY,requestedCycle:reservation.requestedCycle,codeIdentity:reservation.codeIdentity,authorizesRetirement:false};
    let state='INVALIDADO',failure,verification,recheckedAt;
    try {
      manifest=JSON.parse(await readFile(join(folder,'preparation-sealed.json'),'utf8'));
      need(manifest.planId===basename(folder)&&manifest.source.namespace===source.namespace&&manifest.destination===destination.namespace&&manifest.schema===SCHEMA&&manifest.custody===CUSTODY,
        'MANIFIESTO_INVALIDO','El corte sellado no pertenece a este plan y destino.');
      const ensure=async()=>{
        const cut=await source.scan();actorFrom(cut.rows.find(r=>r.path==='usuarios/'+principal.uid),principal.uid);
        need(snapshotDigest(cut)===manifest.source.snapshotSha256,'ORIGEN_CAMBIO','El origen cambió; no se fabrica una copia sustituta.');
        const graph=inventory(cut,manifest.requestedCycle);
        need(!graph.blockers.length&&fingerprint(graph.entries)===manifest.inventorySha256,'DEPENDENCIAS_SIN_RESOLVER','El inventario ya no coincide.');return cut.readTime;
      };
      await ensure();
      const copy=await readVerifiedArtifact(join(folder,'copia.json'),manifest);
      const target=await destination.scan();
      verification=target.rows.length?await verifyRestoredCopy(copy,destination,manifest):await restoreVerifiedCopy(copy,destination,manifest);
      await readVerifiedArtifact(join(folder,'copia.json'),manifest);recheckedAt=await ensure();state='VERIFICADO_ENSAYO_LOCAL';
    } catch(error) {
      failure={failure:error.code==='ENOENT'?'PREPARACION_SIN_COPIA_SELLADA':error.code??'RECUPERACION_NO_CONCLUYENTE',failureDetail:error.message};
      // No partial destination is overwritten. Invalidated does not free a slot.
    }
    actorFrom(await source.get('usuarios/'+principal.uid),principal.uid);
    const recovery={operationId,actor,reason:reason.trim(),codeIdentity,state,at:new Date().toISOString(),clock:'LOCAL_ADMINISTRATIVE',originalPlanId:basename(folder),newCopyCreated:false};
    await json(join(folder,'preparation-recovery-'+operationId+'.json'),recovery);
    const result={...manifest,state,...failure,...(verification?{verification,recheckedAt}:{}),recovery,retirementEnabled:false,sourceWrites:0,scanComplete:!!manifest.entries};
    await json(join(folder,'manifiesto.json'),result);
    return {folder,manifest:result};
  } finally {await owner.release();}
}
