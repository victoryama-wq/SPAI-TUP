// Experimental executor: only an owned, coordinated fixture database can be passed in.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { C05_FENCE, planError, consolidatedSource } from './firestore-lab.mjs';
import { actorFrom, readVerifiedArtifact, restoreVerifiedCopy, SCHEMA, snapshotDigest } from './plan.mjs';
import { inventory } from './inventory.mjs';
import { fingerprint, interpret } from './wire.mjs';
import { fields } from './fixtures.mjs';
import auditPolicy from '../../../functions/shared/minimal-audit.js';

const BATCH_SIZE = 4;
const admin = 'r04_control/c05-laboratory-';
const data = row => row?.exists ? interpret(row.fields) : null;
const retryable = error => ['FIRESTORE_FAILED_PRECONDITION', 'FIRESTORE_ABORTED', 'FIRESTORE_ALREADY_EXISTS'].includes(error.code);
const need = (ok, code, message) => { if (!ok) throw planError(code, message); };
// FINISHED is written atomically with completion of the previous retirement.
// It is safe to prepare the next job; LOCKED or unknown states stay blocked.
export const fenceAllowsNewRetirement = state => state === 'OPEN' || state === 'FINISHED';

// This is not an inventory-schema escape hatch. Only exact administrative
// writes produced by the real R01 reduction commands are allowed after LOCKED.
// Their journal, audit, event and receipt were committed with the same fence.
export function securityReductionPaths(fence, manifest, seen) {
  const journal = data(fence)?.securityReductions ?? [];
  const requireJournal = (ok, message) => need(ok, 'DIARIO_REVOCACION_INVALIDO', message);
  const safeId = x => typeof x === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(x);
  const safePath = x => typeof x === 'string' && /^(usuarios|delegaciones|asignaciones_roles|revisiones_roles|bitacora|eventos_seguridad|operaciones_seguridad|seguridad)\/[a-zA-Z0-9_-]{1,300}$/.test(x);
  const plain = x => x && typeof x === 'object' && !Array.isArray(x);
  const equal = (a,b) => fingerprint(a) === fingerprint(b);
  const originals = new Map(manifest.entries.map(e => [e.path,e]));
  const paths = new Set(), operations = new Set(), latest = new Map();
  requireJournal(Array.isArray(journal) && journal.length <= 64, 'Diario de revocación ausente, mal formado o fuera del límite seguro.');
  for (const reduction of journal) {
    requireJournal(plain(reduction) && Object.keys(reduction).sort().join(',') === 'action,actorUid,operationId,paths,targetId' &&
      ['deleteUser','revokeDelegation','suspendDelegation'].includes(reduction.action) &&
      [reduction.actorUid,reduction.operationId,reduction.targetId].every(safeId) && Array.isArray(reduction.paths) &&
      reduction.paths.length > 0 && reduction.paths.every(safePath) && new Set(reduction.paths).size === reduction.paths.length,
    'Entrada de revocación inválida; no se amplía la lista de rutas permitidas.');
    const eventId = reduction.actorUid+'_'+reduction.operationId;
    requireJournal(!operations.has(eventId), 'Una operación aparece repetida en el diario.'); operations.add(eventId);
    const auditPath = 'bitacora/'+eventId, eventPath = 'eventos_seguridad/'+eventId, receiptPath = 'operaciones_seguridad/'+eventId;
    let audit = data(seen.get(auditPath));
    const event = data(seen.get(eventPath)), receipt = data(seen.get(receiptPath));
    if(audit?.auditPolicy==='R04-30D-10M-60D'){
      requireJournal(Array.isArray(receipt?.authorityChanges)&&audit.changeDigest===auditPolicy.changeDigest(receipt.authorityChanges),
        'Falta el comprobante operativo de la reducción; la bitácora mínima no contiene snapshots.');
      audit={...audit,changes:receipt.authorityChanges};
    }
    requireJournal(audit?.source === 'SERVER' && audit.integrity === 'VERIFICADO_SERVIDOR' && audit.module === 'usuarios' &&
      audit.action === reduction.action && audit.entityId === reduction.targetId && audit.actor?.uid === reduction.actorUid &&
      audit.actor.role === 'ADMIN_GENERAL' && typeof audit.reason === 'string' && audit.reason.trim().length >= 4 &&
      typeof audit.createdAt === 'string' && Array.isArray(audit.changes) && audit.changes.length > 0 && audit.changes.length <= 400,
    'La revocación carece de una bitácora administrativa consistente.');
    requireJournal(receipt?.result?.operationId === reduction.operationId && receipt.result.targetId === reduction.targetId &&
      receipt.result.action === reduction.action && /^[a-f0-9]{64}$/.test(receipt.requestHash ?? '') && receipt.createdAt === audit.createdAt &&
      event?.action === reduction.action && event.entityId === reduction.targetId && equal(event.actor,audit.actor) &&
      event.reason === audit.reason && event.createdAt === audit.createdAt && event.deduplicationKey === eventId &&
      event.state === 'PENDING' && event.attempts === 0 && event.error === null && !event.internalDelivered,
    'El recibo o evento de revocación no coincide con la operación original.');
    const changed = new Set();
    for (const change of audit.changes) {
      const path = change?.collection+'/'+change?.id;
      requireJournal(safePath(path) && ['usuarios','delegaciones','asignaciones_roles','revisiones_roles'].includes(change.collection) &&
        plain(change.after) && change.after.id === change.id && !changed.has(path) &&
        Number.isSafeInteger(change.after.revision) && change.after.revision === (change.before?.revision ?? 0) + 1 &&
        change.after.updatedAt === audit.createdAt,
      'La revocación contiene una modificación no administrativa o no identificable.');
      if (latest.has(path)) requireJournal(equal(latest.get(path),change.before), 'Se interrumpió la cadena administrativa de una ruta.');
      if (reduction.action === 'deleteUser') {
        requireJournal(audit.changes.length === 1 && path === 'usuarios/'+reduction.targetId && plain(change.before) &&
          equal(change.after,{...change.before,status:'Inactivo',revision:change.after.revision,updatedAt:audit.createdAt}),
        'La inactivación no puede cambiar otra autoridad ni otro dominio.');
      } else if (change.collection === 'delegaciones') {
        requireJournal(change.id === reduction.targetId && change.before?.status === 'ACTIVE' &&
          equal(change.after,{...change.before,status:reduction.action === 'revokeDelegation'?'REVOKED':'SUSPENDED',
            revokedBy:reduction.actorUid,revokedAt:audit.createdAt,revision:change.after.revision,updatedAt:audit.createdAt}),
        'La reducción de delegación no corresponde al comando autorizado.');
      } else if (change.collection === 'usuarios') {
        const grant = audit.changes.find(c => c.collection === 'delegaciones' && c.id === reduction.targetId);
        requireJournal(grant?.before?.userId === change.id && plain(change.before) &&
          Object.values(change.after.permissions ?? {}).every(level=>level === 'NONE') &&
          Array.isArray(change.after.capabilities) && change.after.capabilities.length === 0 &&
          Object.values(change.after.access ?? {}).every(value=>value === false) &&
          equal(change.after,{...change.before,permissions:change.after.permissions,capabilities:[],access:change.after.access,
            revision:change.after.revision,updatedAt:audit.createdAt}), 'La revocación no puede ampliar el acceso del auxiliar.');
      } else if (change.collection === 'asignaciones_roles') {
        requireJournal(change.before?.assignedByDelegationId === reduction.targetId && change.before.status === 'ACTIVE' &&
          equal(change.after,{...change.before,reviewStatus:'REQUIERE_REVISION_ADMIN_GENERAL',revision:change.after.revision,updatedAt:audit.createdAt}),
        'La reducción no puede otorgar ni reemplazar un rol.');
      } else {
        requireJournal(change.after.delegationId === reduction.targetId && change.after.status === 'REQUIERE_REVISION_ADMIN_GENERAL' &&
          audit.changes.some(c=>c.collection === 'asignaciones_roles' && c.id === change.after.assignmentId && c.after.userId === change.after.userId) &&
          change.id === reduction.targetId+'_'+change.after.assignmentId, 'La revisión no pertenece a la delegación revocada.');
      }
      changed.add(path); latest.set(path,change.after);
    }
    const expected = [...changed,auditPath,eventPath,receiptPath,'seguridad/control'].sort();
    requireJournal(equal([...reduction.paths].sort(),expected), 'El diario no coincide con las escrituras auditadas exactas.');
    for (const path of reduction.paths) {
      requireJournal(originals.get(path)?.classification !== 'ARCHIVAR' && seen.get(path)?.exists,
        'El diario no puede autorizar cambios de una ruta archivada ni rutas ausentes.');
      paths.add(path);
    }
    requireJournal([auditPath,eventPath,receiptPath].every(path=>!originals.get(path)?.exists), 'La operación intenta reemplazar evidencia anterior.');
  }
  requireJournal(paths.size <= 1000, 'El diario supera el presupuesto de rutas seguras.');
  for (const [path,after] of latest) requireJournal(equal(data(seen.get(path)),after), 'Una ruta cambió después de su última revocación auditada.');
  if (journal.length) {
    const control = data(seen.get('seguridad/control'));
    const originalControl = originals.get('seguridad/control');
    const baseline = originalControl?.revision ?? 0;
    requireJournal((!originalControl || originalControl.classification === 'CONSERVAR' && Number.isSafeInteger(baseline)) && control?.revision === baseline + journal.length && Object.keys(control).length === 1,
      'El control administrativo tiene cambios no cubiertos por el diario; requiere un nuevo esquema de inventario.');
  }
  return paths;
}

export function experimentalRetirement(gateway, bundle) {
  const { read, commit } = gateway;
  need(consolidatedSource(read.namespace)||/^projects\/demo-spai-r04-c05-plan-source\/databases\/(c05-retire-[a-z0-9-]+|\(default\))$/.test(read.namespace),
    'ENTORNO_NO_PERMITIDO', 'El ejecutor sólo admite bases ficticias coordinadas.');
  const planSha = fingerprint(bundle.manifest);
  const jobId = fingerprint([read.namespace, bundle.manifest.planId]).slice(0, 32);
  const jobPath = admin + 'job-' + jobId;
  const receiptPath = step => admin + 'receipt-' + jobId + '-' + step;
  const sameFence = (before, after) => need(before?.updateTime === after?.updateTime,
    'FIRESTORE_ABORTED', 'La cerca cambió; vuelve a leer el trabajo y el actor.');
  const actor = async principal => {
    need(typeof principal?.uid === 'string' && /^[\w-]{1,128}$/.test(principal.uid), 'PERMISO_PLAN', 'Falta principal ficticio.');
    return actorFrom(await read.get('usuarios/' + principal.uid), principal.uid);
  };
  async function verify() {
    const m = JSON.parse(await readFile(join(bundle.folder, 'manifiesto.json'), 'utf8'));
    need(fingerprint(m) === planSha && m.schema === SCHEMA && m.state === 'VERIFICADO_ENSAYO_LOCAL' &&
      m.custody === 'SIMULADA_LOCAL' && m.source.namespace === read.namespace && m.scanComplete && !m.blockers.length &&
      m.verification.sourceSha256 === m.verification.restoredSha256,
    'MANIFIESTO_INVALIDO', 'Se requiere el manifiesto original del artefacto restaurado en este laboratorio.');
    await readVerifiedArtifact(join(bundle.folder, 'copia.json'), m);
    return m;
  }
  function selection(m) {
    const byPath = new Map(m.entries.map(e => [e.path, e]));
    const root = 'ciclos/' + m.cycle.id;
    const preserve = new Set(m.entries.filter(e => /^(recuperacion_asignaciones|solicitudes_baja_r04|retiros_moodle_r04)\//.test(e.path)).map(e => e.path));
    // Keep their linked follow-ups and evidence. Academic rows are removed
    // from operation, but the original groups and relationships remain in
    // the sealed artifact; a closed cycle never becomes editable again.
    for (const path of preserve) for (const ref of byPath.get(path).references) {
      if (/^(solicitudes_|retiros_moodle_r04|recuperacion_asignaciones|notificaciones|eventos_r03|bitacora)/.test(ref.path)) preserve.add(ref.path);
    }
    for (const entry of m.entries) if (/^(notificaciones|eventos_r03|bitacora)\//.test(entry.path) &&
      entry.references.some(r => preserve.has(r.path))) preserve.add(entry.path);
    const removals = m.entries.filter(e => e.classification === 'ARCHIVAR' && e.exists && !preserve.has(e.path) && e.path !== root);
    const toRemove = new Set([root, ...removals.map(r => r.path)]);
    need(m.entries.every(e => toRemove.has(e.path) || e.references.every(r =>
      r.kind !== 'referencia_nativa' || !toRemove.has(r.path))),
    'REFERENCIA_CONSERVADA', 'Un registro conservado tiene una referencia nativa a una ruta que se retiraría.');
    return { root: byPath.get(root), removals, total: Math.ceil(removals.length / BATCH_SIZE), preserve: [...preserve].sort() };
  }
  function validateJob(job, m) {
    need(job?.jobId === jobId && job.planSha === planSha && job.copySha === m.artifact.sha256,
      'TRABAJO_NO_COINCIDE', 'El trabajo no corresponde al manifiesto original.');
  }
  async function runCAS(attempt) {
    for (let i = 0; i < 8; i++) {
      try { return await attempt(); }
      catch (error) { if (!retryable(error) || i === 7) throw error; }
    }
  }
  async function start(principal, hooks = {}) {
    return runCAS(async () => {
      const fence = await read.get(C05_FENCE);
      const who = await actor(principal), m = await verify(), prior = data(await read.get(jobPath));
      if (prior) { validateJob(prior, m); sameFence(fence, await read.get(C05_FENCE)); return prior; }
      need(fenceAllowsNewRetirement(data(fence)?.state), 'ORIGEN_CERCADO', 'El origen ya tiene un trabajo o no es un fixture coordinado.');
      const cut = await read.scan();
      sameFence(fence, cut.rows.find(r => r.path === C05_FENCE));
      const inFlight=cut.rows.filter(row=>{
        if(!row.exists)return false;
        if(row.path.startsWith('operaciones_baja/')){
          const a=data(row);
          return ['PROCESSING_AUTH','REQUIERE_CONCILIACION'].includes(a.status)||(a.status==='PENDING_AUTH'&&a.attempts>0&&Boolean(a.lastError));
        }
        if(row.path.startsWith('r04_control/c05-effect-'))return ['PROCESSING','REQUIERE_REVISION'].includes(data(row).status);
        if(row.path.startsWith('eventos_r03/'))return Object.values(data(row).deliveries||{}).some(x=>['PROCESSING','REQUIERE_CONCILIACION','ERROR_RETRYABLE'].includes(x?.state));
        return false;
      });
      need(!inFlight.length,'TRABAJADORES_SIN_DRENAR','Hay entregas o fases Auth aún en curso o sin resultado verificable.');
      need(snapshotDigest(cut) === m.source.snapshotSha256, 'ORIGEN_CAMBIO', 'El origen cambió después de la verificación.');
      const graph = inventory(cut, m.requestedCycle);
      need(!graph.blockers.length && fingerprint(graph.entries) === m.inventorySha256,
        'DEPENDENCIAS_SIN_RESOLVER', 'El inventario actual no coincide con el plan.');
      const scope = selection(m);
      const job = { jobId, planId: m.planId, planSha, copySha: m.artifact.sha256, cycle: m.cycle,
        actor: who, startedAt: cut.readTime, status: 'EN_RETIRO', cursor: 0, total: scope.total, removed: 0,
        ...(hooks.reason ? {reason:hooks.reason,operationId:hooks.operationId,codeIdentity:hooks.codeIdentity} : {}) };
      await hooks.beforeCommit?.();
      await verify();
      const authorization = await read.get('usuarios/'+principal.uid);
      actorFrom(authorization,principal.uid);
      await commit(fence, 'LOCKED', [{ path: jobPath, fields: fields(job) }], [], [], [authorization]);
      return job;
    });
  }
  async function advance(principal, expectedStep, hooks = {}) {
    need(Number.isSafeInteger(expectedStep) && expectedStep >= 0, 'CURSOR_INVALIDO', 'Indica el cursor confirmado.');
    const outcome = await runCAS(async () => {
      const fence = await read.get(C05_FENCE);
      const who = await actor(principal), m = await verify();
      const jobRow = await read.get(jobPath), job = data(jobRow);
      validateJob(job, m);
      const prior = data(await read.get(receiptPath(expectedStep)));
      if (prior) { sameFence(fence, await read.get(C05_FENCE)); return { ...prior, replay: true }; }
      need(job.status === 'EN_RETIRO' && data(fence)?.state === 'LOCKED' && job.cursor === expectedStep,
        'CURSOR_INVALIDO', 'El cursor no corresponde al siguiente lote del trabajo.');
      const { root, removals, total } = selection(m);
      const finishing = expectedStep === total;
      const offset = expectedStep * BATCH_SIZE;
      const slice = finishing ? [root] : removals.slice(offset, offset + BATCH_SIZE);
      const cut = await read.scan();
      const already = new Set(removals.slice(0, offset).map(r => r.path));
      const seen = new Map(cut.rows.map(r => [r.path, r]));
      sameFence(fence, seen.get(C05_FENCE));
      const reductions = securityReductionPaths(fence,m,seen);
      const known = new Set([...m.entries.map(e => e.path), jobPath,
        ...Array.from({ length: expectedStep }, (_, n) => receiptPath(n)),...reductions]);
      need(cut.rows.every(r => known.has(r.path)), 'ORIGEN_CAMBIO', 'Apareció una ruta fuera del manifiesto cercado.');
      for (const entry of m.entries) {
        const actual = seen.get(entry.path);
        if (already.has(entry.path)) need(!actual, 'ORIGEN_CAMBIO', 'Una ruta retirada reapareció.');
        else if (entry.path !== C05_FENCE && !reductions.has(entry.path)) {
          need(actual?.exists === entry.exists && (!entry.exists || actual.updateTime === entry.updateTime &&
            fingerprint(actual.fields) === entry.fieldsSha256),
          'ORIGEN_CAMBIO', 'Una ruta original cambió o desapareció fuera del retiro.');
        }
      }
      need(cut.rows.filter(r => r.exists && /^ciclos\/[^/]+$/.test(r.path)).length === 2,
        'CICLO_INCONSISTENTE', 'Se deben conservar ambos ciclos hasta finalizar.');
      const receipt = { jobId, step: expectedStep, at: cut.readTime, actor: who, paths: slice.map(r => r.path),
        status: finishing ? 'COMPLETADO' : 'EN_RETIRO', cursor: expectedStep + 1, replay: false,
        ...(hooks.operationId?{operationId:hooks.operationId,reason:hooks.reason}:{} ) };
      const next = { ...job, status: receipt.status, cursor: receipt.cursor, removed: job.removed + slice.length,
        ...(finishing ? { finishedAt: cut.readTime } : {}) };
      const creates = [{ path: receiptPath(expectedStep), fields: fields(receipt) }];
      if (finishing) for (const key of ['code_' + m.cycle.code, 'id_' + m.cycle.id]) {
        creates.push({ path: 'ciclos_retirados/' + key, fields: fields({ ...m.cycle, jobId, planSha, copySha: job.copySha, retiredAt: cut.readTime }) });
      }
      await hooks.beforeCommit?.();
      await verify();
      const authorization = await read.get('usuarios/'+principal.uid);
      actorFrom(authorization,principal.uid);
      await commit(fence, finishing ? 'FINISHED' : 'LOCKED', creates, slice, [{
        path: jobPath, updateTime: jobRow.updateTime, fields: fields(next),
      }], [authorization]);
      return receipt;
    });
    if (!outcome.replay) await hooks.afterCommit?.(); // simulated lost response, not a rollback
    return outcome;
  }
  async function status(principal) {
    const fence = await read.get(C05_FENCE);
    await actor(principal);
    const m = await verify(), job = data(await read.get(jobPath));
    validateJob(job, m);
    sameFence(fence,await read.get(C05_FENCE));
    return { ...job, slotReleased: job.status === 'COMPLETADO' && data(fence)?.state === 'FINISHED' };
  }
  async function recoverInterrupted(principal, destination) {
    const fence=await read.get(C05_FENCE);
    await actor(principal);
    const m=await verify(), job=data(await read.get(jobPath));
    validateJob(job,m);
    need(job.status==='EN_RETIRO' && job.cursor>0 && data(fence)?.state==='LOCKED' &&
      destination.namespace!==m.verification.destination,
    'RECUPERACION_NO_PERMITIDA','Se requiere un trabajo interrumpido y un nuevo destino vacío.');
    const copy=await readVerifiedArtifact(join(bundle.folder,'copia.json'),m);
    const result=await restoreVerifiedCopy(copy,destination,m);
    await actor(principal);
    await verify();
    sameFence(fence,await read.get(C05_FENCE));
    return {...result,jobId,copySha:job.copySha,originWritten:false};
  }
  return Object.freeze({ start, advance, status, recoverInterrupted, jobId });
}
