import assert from 'node:assert/strict';
import { fork, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { repository } from './store.mjs';
import { digest } from '../rat04-03-evaluator/evaluator.mjs';

const argv = process.argv.slice(2);
if (argv.length && !(argv.length === 2 && argv[0] === '--record' && /^run-[a-zA-Z0-9_-]+$/.test(argv[1]))) throw Error('Uso: node tools/e2-r04/rat04-03-persistence/test.mjs [--record run-NUEVO]');
const git = (...args) => execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim();
const sha = git('rev-parse', 'HEAD'), dirty = git('status', '--porcelain');
if (argv.length && dirty) throw Error('REGISTRO_REQUIERE_SHA_LIMPIO');
const evidenceDir = argv.length ? path.join(repository, 'docs/evidence/rat04-03-persistence', argv[1]) : null;
if (evidenceDir && existsSync(evidenceDir)) throw Error('EVIDENCIA_EXISTENTE_NO_SOBRESCRIBIR');
const run = `fixture-${randomUUID()}`, results = [], trace = [], children = new Set();
let seq = 0;
class Worker {
  constructor(scenario, create = false) {
    this.pending = new Map(); this.checkpoints = new Map(); this.pid = null;
    this.child = fork(fileURLToPath(new URL('./worker.mjs', import.meta.url)), [run, scenario, create ? 'create' : 'open'],
      { cwd: repository, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
    this.ready = new Promise((resolve, reject) => { this.readyResolve = resolve; this.readyReject = reject; });
    this.exited = new Promise(resolve => this.child.once('exit', (code, signal) => {
      trace.push({ event: 'EXIT', pid: this.child.pid, code, signal, at: new Date().toISOString() });
      for (const p of this.pending.values()) { clearTimeout(p.timer); p.resolve({ stopped: true, code, signal }); }
      this.pending.clear(); this.readyReject(Error('WORKER_EXIT_BEFORE_READY')); resolve({ code, signal });
    }));
    this.child.on('error', e => this.readyReject(e));
    this.child.stderr.on('data', b => { this.stderr = (this.stderr ?? '') + b.toString(); });
    this.child.stdout.on('data', () => {});
    this.child.on('message', m => {
      if (m.type === 'ready') { this.pid = m.pid; trace.push({ event: 'START', pid: m.pid, scenario, node: m.node, at: new Date().toISOString() }); this.readyResolve(); }
      else if (m.type === 'fatal') this.readyReject(Error(m.error));
      else if (m.type === 'checkpoint') { trace.push({ event: 'CHECKPOINT', ...m, at: new Date().toISOString() }); this.checkpoints.get(m.requestId)?.(m); }
      else if (m.type === 'result') { const p = this.pending.get(m.id); if (!p) return; clearTimeout(p.timer); this.pending.delete(m.id); p.resolve(m); }
    });
    children.add(this);
  }
  async request(cmd, args = [], extra = {}) {
    await this.ready; const id = ++seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(Error(`TIMEOUT:${cmd}:${this.stderr ?? ''}`)); }, 15000);
      this.pending.set(id, { resolve, reject, timer }); this.child.send({ id, cmd, args, ...extra });
    });
  }
  async call(cmd, ...args) { const r = await this.request(cmd, args); if (r.error || r.stopped) throw Error(r.error ?? 'WORKER_STOPPED'); return r.value; }
  async cut(cmd, args, phase) {
    await this.ready; const id = ++seq;
    const reached = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error(`CHECKPOINT_TIMEOUT:${phase}:${this.stderr ?? ''}`)), 15000);
      this.checkpoints.set(id, m => { clearTimeout(timer); resolve(m); });
    });
    this.child.send({ id, cmd, args, stopAt: phase });
    await reached;
    const pid = this.pid;
    assert(this.child.kill('SIGKILL'), 'test child must terminate');
    await this.exited; children.delete(this);
    return { pid, phase, stopped: true };
  }
  async stop() {
    if (!children.has(this)) return;
    await this.call('shutdown'); await this.exited; children.delete(this);
  }
}
const worker = async (scenario, create = false) => { const w = new Worker(scenario, create); await w.ready; return w; };
const denied = async (w, cmd, args, pattern) => {
  const r = await w.request(cmd, args); assert(r.error && pattern.test(r.error), `${cmd}: expected ${pattern}, got ${JSON.stringify(r)}`); return r.error;
};
const evidence = (snapshot) => ({ jobId: snapshot.job.id, operationId: snapshot.job.operationId, manifestHash: snapshot.job.planHash, manifest: snapshot.job.plan,
  state: snapshot.job.state, originalActor: snapshot.job.actor, authorizations: snapshot.job.authorizations,
  steps: snapshot.job.steps, receipt: snapshot.job.receipt, objects: snapshot.objects, provider: snapshot.provider,
  locks: snapshot.locks, events: snapshot.events, activeAssignments: snapshot.activeAssignments });
const totalEffects = s => s.objects.reduce((n, o) => n + o.effects, 0);
async function setup(name, options = {}) {
  const scenario = `fixture-${name}`, w = await worker(scenario, true);
  await w.call('initialize', options);
  const actor = options.actor ?? 'AG', j = await w.call('prepare', `fixture:${name}`, actor);
  await w.call('reserve', j.id, actor);
  const lease = await w.call('claim', j.id, actor, 'fixture:worker-first');
  return { scenario, w, j, lease, actor };
}
async function restart(context) {
  const w = await worker(context.scenario); assert.notEqual(w.pid, context.w.pid);
  await w.call('inject', 'CLOCK', { ms: 1001 });
  const lease = await w.call('claim', context.j.id, context.actor, 'fixture:worker-restarted');
  return { w, lease };
}
async function test(id, cases, requirements, description, fn) {
  const start = trace.length;
  try { const observed = await fn(); results.push({ id, originalCases: cases, requirements, description, result: 'PASS_PERSISTENCIA_LOCAL_SIMULADA', observed, processes: trace.slice(start) }); console.log(`PASS ${id} ${description}`); }
  catch (error) { results.push({ id, originalCases: cases, requirements, description, result: 'FAIL', error: error.stack, processes: trace.slice(start) }); console.log(`FAIL ${id}: ${error.stack}`); }
  finally { for (const w of [...children]) { try { await w.stop(); } catch { w.child.kill('SIGKILL'); await w.exited; children.delete(w); } } }
}

await test('PERSIST-01', ['DCOPY-23'], [1, 2, 6], 'Reinicio real antes de intención, mismo manifiesto y dos copias', async () => {
  const c = await setup('before-intent', { multiple: true });
  const stopped = await c.w.cut('flow', [c.j.id, c.lease, 'P'], 'before-intent');
  const { w, lease } = await restart(c), recovered = await w.call('inspect', c.j.id);
  assert.equal(recovered.job.planHash, c.j.planHash); assert.equal(recovered.job.steps.P.state, 'PENDIENTE');
  assert.equal(totalEffects(recovered), 0);
  await w.call('flow', c.j.id, lease, 'P');
  await denied(w, 'closeJob', [c.j.id, lease], /COPIAS_SIN_VERIFICACION/);
  await w.call('flow', c.j.id, lease, 'Q'); await w.call('closeJob', c.j.id, lease);
  const end = await w.call('inspect', c.j.id); assert.equal(totalEffects(end), 2);
  assert.equal(end.objects.find(o => o.object_key.includes('location-I')).present, 1);
  assert.equal(Object.keys(end.locks).length, 0);
  await denied(w, 'inject', ['RESTORE', { copyId: 'P' }], /COPIA_NO_DISPONIBLE/);
  await w.call('inject', 'RESTORE', { copyId: 'I' });
  assert((await w.call('inspect', c.j.id)).activeAssignments.A, 'preserved independent copy remains usable in the fixture');
  return { stopped, restartedPid: w.pid, final: evidence(end) };
});
await test('PERSIST-02', ['DCOPY-23', 'DCOPY-24'], [1, 2, 4, 6], 'Intención sin comprobante sigue incierta después de reiniciar y vencer lease', async () => {
  const c = await setup('intent-only'); await c.w.cut('flow', [c.j.id, c.lease, 'P'], 'after-intent');
  const { w, lease } = await restart(c);
  const result = await w.call('verify', c.j.id, lease, 'P'); assert.equal(result.state, 'RESULTADO_INCIERTO');
  await denied(w, 'begin', [c.j.id, lease, 'P'], /VERIFICAR_SIN_REDESPACHAR/);
  await denied(w, 'closeJob', [c.j.id, lease], /COPIAS_SIN_VERIFICACION/);
  await w.call('inject', 'CLOCK', { ms: 86400000 });
  const next = await w.call('claim', c.j.id, 'AG', 'fixture:worker-later');
  assert.equal((await w.call('verify', c.j.id, next, 'P')).state, 'RESULTADO_INCIERTO');
  const end = await w.call('inspect', c.j.id); assert.equal(totalEffects(end), 0); assert(end.locks[`copy:${end.job.steps.P.key}`]);
  return evidence(end);
});
for (const [n, phase] of [[3, 'after-effect'], [4, 'after-ack'], [5, 'after-verify']]) await test(`PERSIST-0${n}`, ['DCOPY-23', 'DCOPY-24', 'DCOPY-37'], [1, 2, 4, 6], `Corte ${phase}: recuperar sin duplicar efecto`, async () => {
  const c = await setup(phase, { multiple: true }); const stopped = await c.w.cut('flow', [c.j.id, c.lease, 'P'], phase);
  const { w, lease } = await restart(c);
  assert.equal((await w.call('verify', c.j.id, lease, 'P')).state, 'DESTRUIDA_VERIFICADA_SIMULADA');
  assert.equal((await w.call('begin', c.j.id, lease, 'P')).state, 'DESTRUIDA_VERIFICADA_SIMULADA');
  await w.call('flow', c.j.id, lease, 'Q'); await w.call('closeJob', c.j.id, lease);
  const end = await w.call('inspect', c.j.id); assert.equal(totalEffects(end), 2); assert.equal(end.job.steps.P.attempts, 1);
  assert.equal(end.job.planHash, c.j.planHash); assert.equal(end.provider.length, 2);
  return { stopped, restartedPid: w.pid, final: evidence(end) };
});
await test('PERSIST-06', ['DCOPY-21', 'DCOPY-22', 'DCOPY-40', 'DCOPY-43'], [1, 2, 4, 6], 'Respuesta final perdida: recibo durable, idempotencia y lectura autorizada', async () => {
  const c = await setup('lost-final'); await c.w.call('flow', c.j.id, c.lease, 'P');
  await c.w.cut('finish', [c.j.id, c.lease], 'after-close');
  const w = await worker(c.scenario); const recovered = await w.call('inspect', c.j.id);
  assert.equal(recovered.job.receipt.label, 'SIMULADA'); assert.equal(recovered.job.state, 'COMPLETADO_VERIFICADO_SIMULADO');
  const replay = await w.call('prepare', 'fixture:lost-final', 'AG'); assert.deepEqual(replay.receipt, recovered.job.receipt);
  await denied(w, 'prepare', ['fixture:another-intent', 'AG'], /INTENCION_ACTIVA_DUPLICADA/);
  await denied(w, 'prepare', ['fixture:lost-final', 'AD'], /OTROS_PARAMETROS/);
  await w.call('inject', 'PRINCIPAL_OFF', { actor: 'AD' }); await denied(w, 'inspect', [c.j.id, 'AD'], /CONSULTA_NO_AUTORIZADA/);
  const end = await w.call('inspect', c.j.id); assert.equal(totalEffects(end), 1); assert.equal(end.events.filter(e => e.action === 'CIERRE_SIMULADO').length, 1);
  return evidence(end);
});
await test('PERSIST-07', ['DCOPY-26'], [1, 5], 'Dos procesos simultáneos y cerca obsoleta sin nuevas confirmaciones', async () => {
  const c = await setup('two-processes'), w2 = await worker(c.scenario);
  await c.w.call('inject', 'CLOCK', { ms: 1001 });
  const competing = await Promise.all([c.w.request('claim', [c.j.id, 'AG', 'fixture:worker-a']), w2.request('claim', [c.j.id, 'AG', 'fixture:worker-b'])]);
  assert.equal(competing.filter(x => x.value).length, 1); assert.equal(competing.filter(x => x.error === 'EJECUTOR_OCUPADO').length, 1);
  const index = competing.findIndex(x => x.value), win = index === 0 ? c.w : w2, other = index === 0 ? w2 : c.w, lease = competing[index].value;
  await win.call('begin', c.j.id, lease, 'P'); await win.call('dispatch', c.j.id, lease, 'P');
  await other.call('inject', 'CLOCK', { ms: 1001 }); const fresh = await other.call('claim', c.j.id, 'AG', 'fixture:worker-next');
  const before = await other.call('inspect', c.j.id);
  for (const cmd of ['dispatch', 'acknowledge', 'verify']) await denied(win, cmd, [c.j.id, lease, 'P'], /CERCA_OBSOLETA/);
  assert.deepEqual(await other.call('inspect', c.j.id), before);
  await other.call('verify', c.j.id, fresh, 'P'); await other.call('closeJob', c.j.id, fresh);
  const end = await other.call('inspect', c.j.id); assert.equal(totalEffects(end), 1); assert.equal(end.events.filter(e => e.action === 'COPIA_VERIFICADA_SIMULADA').length, 1);
  return { concurrentPids: [c.w.pid, w2.pid], competing, final: evidence(end) };
});
await test('PERSIST-08', ['DCOPY-18', 'DCOPY-27'], [1, 2, 3], 'Revocación del auxiliar durante interrupción; nueva autorización del mismo manifiesto', async () => {
  const c = await setup('revoked-restart', { actor: 'AD' }); await c.w.cut('flow', [c.j.id, c.lease, 'P'], 'before-intent');
  const w = await worker(c.scenario); await w.call('inject', 'REVOKE'); await w.call('inject', 'CLOCK', { ms: 1001 });
  await denied(w, 'claim', [c.j.id, 'AD', 'fixture:worker-revoked'], /AUTORIZACION_CAMBIADA_O_REVOCADA/);
  const blocked = await w.call('inspect', c.j.id); assert.equal(totalEffects(blocked), 0); assert.equal(blocked.job.authorizations[0].actorId, 'AD');
  await w.call('inject', 'GRANT', { id: 'fixture:new-authority', actor: 'AG', reason: 'Reanudación explícita ficticia', confirmed: true });
  await w.call('reauthorize', c.j.id, 'AG', 'fixture:new-authority', 'fixture:reauthorization', c.j.planHash);
  const lease = await w.call('claim', c.j.id, 'AG', 'fixture:worker-new-actor'); await w.call('flow', c.j.id, lease, 'P'); await w.call('closeJob', c.j.id, lease);
  const end = await w.call('inspect', c.j.id); assert.equal(end.job.planHash, c.j.planHash); assert.equal(end.job.actor.id, 'AD');
  assert.equal(end.job.receipt.finalActor.id, 'AG'); assert.equal(end.job.authorizations.length, 2);
  return { blocked: evidence(blocked), final: evidence(end) };
});
await test('PERSIST-09', ['DCOPY-27'], [3, 5, 6], 'Revocación después del efecto permite registrar respuesta, no avanzar siguiente copia', async () => {
  const c = await setup('revoke-after', { actor: 'AD', multiple: true }), w2 = await worker(c.scenario);
  await c.w.call('begin', c.j.id, c.lease, 'P'); await c.w.call('dispatch', c.j.id, c.lease, 'P');
  await w2.call('inject', 'REVOKE'); await c.w.call('acknowledge', c.j.id, c.lease, 'P');
  await denied(c.w, 'begin', [c.j.id, c.lease, 'Q'], /AUTORIZACION_CAMBIADA_O_REVOCADA/);
  const end = await w2.call('inspect', c.j.id); assert.equal(totalEffects(end), 1); assert.equal(end.job.steps.P.ack.actor.id, 'AD');
  assert.equal(end.job.steps.Q.attempts, 0); assert.equal(end.job.receipt, null); return evidence(end);
});
await test('PERSIST-10', ['DCOPY-30', 'DCOPY-31'], [1, 2, 3, 6], 'Cambio de generación entre procesos conserva g1 y g2; no cierre falso', async () => {
  const c = await setup('generation'); await c.w.cut('flow', [c.j.id, c.lease, 'P'], 'before-intent');
  const w = await worker(c.scenario); await w.call('inject', 'GENERATION', { copyId: 'P' }); await w.call('inject', 'CLOCK', { ms: 1001 });
  await denied(w, 'claim', [c.j.id, 'AG', 'fixture:worker-old-generation'], /CATALOGO_O_GENERACION_CAMBIADOS/);
  const end = await w.call('inspect', c.j.id); assert.equal(totalEffects(end), 0); assert.equal(end.job.planHash, c.j.planHash);
  assert(end.objects.filter(o => o.object_key.includes('location-P')).every(o => o.present)); assert.equal(end.job.receipt, null); return evidence(end);
});
await test('PERSIST-11', ['DCOPY-13', 'DCOPY-31'], [3, 6], 'Revalidación de contenido, versión y copia individual preservada', async () => {
  const variants = [];
  for (const [name, type, data] of [['content', 'CONTENT', { copyId: 'P' }], ['version', 'SUBJECT_VERSION', {}], ['preserved', 'CONTENT', { copyId: 'I' }]]) {
    const c = await setup(name); await c.w.call('inject', type, data);
    await denied(c.w, 'begin', [c.j.id, c.lease, 'P'], /CONTENIDO_O_GENERACION_CAMBIADOS|CATALOGO_O_GENERACION_CAMBIADOS/);
    const end = await c.w.call('inspect', c.j.id); assert.equal(totalEffects(end), 0); assert.equal(end.job.receipt, null); variants.push(evidence(end)); await c.w.stop();
  }
  return variants;
});
await test('PERSIST-12', ['DCOPY-19', 'DCOPY-21', 'DCOPY-22'], [1, 3, 5], 'Reautorización expresa sin alterar manifiesto ni identidad original', async () => {
  const c = await setup('reauthorize');
  await denied(c.w, 'claim', [c.j.id, 'AD', 'fixture:worker-implicit'], /AUTORIZACION_CAMBIADA_O_REVOCADA/);
  await c.w.call('inject', 'GRANT', { id: 'fixture:grant', actor: 'AD', reason: '', confirmed: false });
  await denied(c.w, 'reauthorize', [c.j.id, 'AD', 'fixture:grant', 'fixture:reauth', c.j.planHash], /REAUTORIZACION_NO_VIGENTE/);
  await c.w.call('inject', 'GRANT', { id: 'fixture:grant', actor: 'AD', reason: 'Cambio explícito de operador ficticio', confirmed: true });
  await denied(c.w, 'reauthorize', [c.j.id, 'AD', 'fixture:grant', 'fixture:reauth', 'wrong-manifest'], /REAUTORIZACION_INVALIDA/);
  const a = await c.w.call('reauthorize', c.j.id, 'AD', 'fixture:grant', 'fixture:reauth', c.j.planHash);
  assert.deepEqual(await c.w.call('reauthorize', c.j.id, 'AD', 'fixture:grant', 'fixture:reauth', c.j.planHash), a);
  await denied(c.w, 'begin', [c.j.id, c.lease, 'P'], /CERCA_OBSOLETA/);
  const lease = await c.w.call('claim', c.j.id, 'AD', 'fixture:worker-aux'); await c.w.call('flow', c.j.id, lease, 'P');
  await c.w.call('closeJob', c.j.id, lease); const end = await c.w.call('inspect', c.j.id);
  assert.equal(end.job.authorizations.length, 2); assert.equal(end.job.actor.id, 'AG'); assert.equal(end.job.receipt.finalActor.id, 'AD'); return evidence(end);
});
await test('PERSIST-13', ['DCOPY-18', 'DCOPY-24'], [3, 4, 6], 'Vencer autorización y plazo no convierte incertidumbre en éxito', async () => {
  const c = await setup('expiry'); await c.w.call('begin', c.j.id, c.lease, 'P'); await c.w.call('dispatch', c.j.id, c.lease, 'P', 'UNKNOWN');
  await c.w.call('inject', 'CLOCK', { ms: 366 * 86400000 });
  await denied(c.w, 'claim', [c.j.id, 'AG', 'fixture:worker-expired'], /AUTORIZACION/);
  const end = await c.w.call('inspect', c.j.id); assert.equal(totalEffects(end), 0); assert.equal(end.job.receipt, null); assert(end.locks[`copy:${end.job.steps.P.key}`]); return evidence(end);
});
await test('PERSIST-14', ['DCOPY-44'], [1, 3, 6], 'Consulta privada drena antes de despachar; fechas originales conservadas', async () => {
  const c = await setup('query', { openQuery: true });
  await denied(c.w, 'begin', [c.j.id, c.lease, 'P'], /DRENAJE_PENDIENTE/);
  const before = await c.w.call('inspect', c.j.id); await c.w.stop();
  const { w, lease } = await restart(c); await denied(w, 'begin', [c.j.id, lease, 'P'], /DRENAJE_PENDIENTE/);
  await w.call('inject', 'DRAIN', { copyId: 'P' }); await w.call('flow', c.j.id, lease, 'P');
  const end = await w.call('inspect', c.j.id); assert.equal(end.job.plan.targets[0].consultations[0].until, before.job.plan.targets[0].consultations[0].until);
  assert.equal(totalEffects(end), 1); return evidence(end);
});
await test('PERSIST-15', ['DCOPY-25'], [1, 2, 4], 'Fallo sin efecto probado permite reintento explícito exacto', async () => {
  const c = await setup('known-failure'); await c.w.call('begin', c.j.id, c.lease, 'P'); await c.w.call('dispatch', c.j.id, c.lease, 'P', 'NO_EFFECT_PROVEN');
  await c.w.stop(); const { w, lease } = await restart(c);
  assert.equal((await w.call('verify', c.j.id, lease, 'P')).state, 'FALLO_SIN_EFECTO');
  assert.equal(totalEffects(await w.call('inspect', c.j.id)), 0);
  await w.call('flow', c.j.id, lease, 'P'); await w.call('closeJob', c.j.id, lease);
  const end = await w.call('inspect', c.j.id); assert.equal(end.job.steps.P.attempts, 2); assert.equal(totalEffects(end), 1); assert.equal(end.provider.length, 2);
  assert.equal(end.job.steps.P.ack.attemptId, end.job.steps.P.attemptId); assert.equal(end.job.steps.P.ack.outcome, 'EFFECT_PROVEN'); return evidence(end);
});
await test('PERSIST-16', ['DCOPY-37'], [1, 2, 4, 6], 'Fallo de commit del resultado: rollback, reinicio y conciliación del mismo comprobante', async () => {
  const c = await setup('ack-commit'); const r = await c.w.request('flow', [c.j.id, c.lease, 'P'], { commitFault: true });
  assert.equal(r.error, 'FALLO_COMMIT_FICTICIO'); const before = await c.w.call('inspect', c.j.id);
  assert.equal(before.job.steps.P.state, 'DESPACHADA'); assert.equal(before.events.filter(e => e.action === 'RECIBO_REGISTRADO').length, 0);
  const oldPid = c.w.pid; c.w.child.kill('SIGKILL'); await c.w.exited; children.delete(c.w);
  const { w, lease } = await restart(c); await w.call('verify', c.j.id, lease, 'P'); await w.call('closeJob', c.j.id, lease);
  const end = await w.call('inspect', c.j.id); assert.equal(totalEffects(end), 1); assert.equal(end.job.planHash, c.j.planHash);
  return { oldPid, restartedPid: w.pid, before: evidence(before), final: evidence(end) };
});
await test('PERSIST-17', ['DCOPY-28', 'DCOPY-29'], [1, 3, 6], 'Restauración ficticia y barrera durable; nunca afecta la asignación activa', async () => {
  const c = await setup('restore-after'); await denied(c.w, 'inject', ['RESTORE', { copyId: 'P' }], /RESTAURACION_BLOQUEADA_POR_RESERVA/);
  await c.w.stop(); const w = await worker(c.scenario);
  await denied(w, 'inject', ['RESTORE', { copyId: 'P' }], /RESTAURACION_BLOQUEADA_POR_RESERVA/);
  const other = await worker('fixture-restore-before', true); await other.call('initialize');
  const j = await other.call('prepare', 'fixture:restore-before', 'AG'); await other.call('inject', 'RESTORE', { copyId: 'P' });
  await denied(other, 'reserve', [j.id, 'AG'], /CATALOGO_O_GENERACION_CAMBIADOS/);
  const end = await other.call('inspect', j.id); assert(end.activeAssignments.C); assert.equal(totalEffects(end), 0); return evidence(end);
});

// Static scope check: persistence contains only local control writes and fixed synthetic markers.
const inspected = ['store.mjs', 'lab.mjs', 'worker.mjs'].map(name => ({ name, text: readFileSync(new URL(name, import.meta.url), 'utf8') }));
for (const source of inspected) assert(!/\b(?:unlink|rmSync|rmdir|deleteDoc|deleteObject|fetch|WebSocket)\b|\bDELETE\s+FROM\b/i.test(source.text), `destructive/external path in ${source.name}`);
const prior = ['tools/e2-r04/rat04-03-evaluator/evaluator.mjs', 'tools/e2-r04/rat04-03-memory/memory-lab.mjs', 'tools/e2-r04/rat04-03-ui/app.js'];
for (const file of prior) assert.equal(git('diff', '1315ffa0b72cb09620136ef0c71ba8cb83168ab4', '--', file), '', `${file} must stay unchanged`);
const report = { label: 'SIMULADA', realDestructionCertificate: false,
  provenance: { evaluatedSha: sha, baseSha: '1315ffa0b72cb09620136ef0c71ba8cb83168ab4', branch: git('branch', '--show-current'), initialGitStatus: dirty,
    node: process.version, platform: process.platform, command: `node tools/e2-r04/rat04-03-persistence/test.mjs${argv.length ? ` --record ${argv[1]}` : ''}`,
    run, controlDirectory: `.local/rat04-03-persistence/${run}`, at: new Date().toISOString() },
  storage: { engine: 'SQLite node:sqlite', journal: 'WAL', synchronous: 'FULL', fakeProvider: 'durable metadata and simulated present flag; no content removed',
    processConcurrency: true, distributedOrPowerLossProof: false, fixtureIdentityNotAuthentication: true },
  totals: { directedCases: results.length, passed: results.filter(r => r.result !== 'FAIL').length, failed: results.filter(r => r.result === 'FAIL').length, infrastructurePass: 0 },
  requirementCoverage: Object.fromEntries([1, 2, 3, 4, 5, 6].map(n => [n, results.filter(r => r.requirements.includes(n)).map(r => r.id)])),
  safety: { portsOpened: false, demosModified: false, realAdapters: false, evaluatorMemoryUiUnchanged: true },
  remaining: ['Infraestructura/IAM/servicios desplegados y custodia no probados.', 'Integración operativa de retiro y destrucción excluida.',
    'Identidad y cambios de autoridad exclusivamente de fixture; sin concesiones en demos.', 'DCOPY-45: dos subcasos BFCache pendientes de entorno reproducible, sin nueva búsqueda.',
    'No equivale a pérdida de energía/disco, corrupción ni transacción distribuida. R04 permanece abierto.'], results };
console.log(JSON.stringify({ sha, dirty: Boolean(dirty), run, ...report.totals }, null, 2));
if (evidenceDir) {
  mkdirSync(evidenceDir, { recursive: true });
  writeFileSync(path.join(evidenceDir, 'results.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  writeFileSync(path.join(evidenceDir, 'processes.json'), JSON.stringify(trace, null, 2) + '\n', { flag: 'wx' });
  const example = results.find(r => r.id === 'PERSIST-01' && r.result !== 'FAIL')?.observed.final;
  writeFileSync(path.join(evidenceDir, 'manifest-example.json'), JSON.stringify(example ? { label: 'SIMULADA', jobId: example.jobId, manifestHash: example.manifestHash, manifest: example.manifest, receipt: example.receipt } : null, null, 2) + '\n', { flag: 'wx' });
  writeFileSync(path.join(evidenceDir, 'results.md'), `# Persistencia local RAT04-03 · SIMULADA\n\nSHA: \`${sha}\`. Node ${process.version}. R04 abierto.\n\n| Caso | DCOPY afectados | Resultado | Comprobación |\n| --- | --- | --- | --- |\n${results.map(r => `| ${r.id} | ${r.originalCases.join(', ')} | ${r.result} | ${r.description} |`).join('\n')}\n\n${report.totals.passed} PASS locales simulados / ${report.totals.failed} FAIL. Cero PASS de infraestructura.\n`, { flag: 'wx' });
}
if (report.totals.failed) process.exitCode = 1;
