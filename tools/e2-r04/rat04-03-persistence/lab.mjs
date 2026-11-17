import { LocalStore } from './store.mjs';
import { MemoryLab } from '../rat04-03-memory/memory-lab.mjs';
import { digest, evaluateSimulation } from '../rat04-03-evaluator/evaluator.mjs';
import { baseFixture, authorize, addCopy, allCopies, copyFor, atDay } from '../rat04-03-evaluator/fixtures.mjs';

const clone = structuredClone;
const physical = c => `${c.namespace}|${c.locationId}|${c.storageGeneration}`;
const verified = s => s.state === 'DESTRUIDA_VERIFICADA_SIMULADA';
const uncertain = s => ['INTENCION_DURABLE', 'DESPACHADA', 'RESULTADO_INCIERTO', 'DESTRUCCION_REPORTADA'].includes(s.state);
const now = s => Date.parse(s.fixture.now);
const catalogStamp = fixture => {
  const inventory = clone(fixture.inventory);
  for (const c of inventory.pages.flatMap(p => p.copies)) for (const q of c.consultations ?? []) q.inFlight = 0;
  return digest({ inventory, subjects: fixture.subjects, policies: fixture.policies, custodians: fixture.custodians });
};
class Denied extends Error {}
const deny = code => { throw new Denied(code); };
const authStamp = (f, id) => {
  const grant = f.authorizations[id], principal = f.principals[grant?.principalId];
  return digest({ grant, principal, delegation: principal?.role === 'ADMIN_OPERATIVO' ? f.delegations[grant?.delegationId] : null });
};

export class PersistentLab {
  constructor(run, scenario, initialize = false) { this.store = new LocalStore(run, scenario, initialize); }
  initialize({ actor = 'AG', multiple = false, openQuery = false } = {}) {
    const f = baseFixture({ independent: true, actor, day: openQuery ? 58 : 61 });
    f.principals.AG.name = 'Sistemas ficticio persistencia'; f.principals.AD.name = 'Auxiliar ficticio persistencia';
    f.delegations.detail = { ...clone(f.delegations['delegate-destruction']), capability: 'VIEW_COPY_DESTRUCTION_EVIDENCE' };
    if (multiple) addCopy(f, copyFor(f.subjects.C, 'Q'));
    if (openQuery) allCopies(f)[0].consultations = [{ cycleId: 'C', firstOpenedAt: atDay(57), until: atDay(61), inFlight: 1 }];
    authorize(f, multiple ? ['P', 'Q'] : ['P'], actor);
    this.store.db.exec('BEGIN IMMEDIATE');
    try {
      const state = { schema: 1, mode: 'SIMULATION_ONLY_PERSISTENT_LOCAL', fixture: f,
        jobs: {}, operations: {}, intents: {}, locks: {}, events: [], sequence: 0, activeAssignments: {} };
      this.store.db.prepare('INSERT INTO control VALUES(1,?)').run(JSON.stringify(state));
      for (const c of allCopies(f)) this.store.db.prepare('INSERT INTO objects VALUES(?,?,?,?,0)').run(physical(c), c.storageGeneration, c.contentDigest, 1);
      this.store.db.exec('COMMIT'); return { initialized: true, mode: state.mode };
    } catch (e) { this.store.db.exec('ROLLBACK'); throw e; }
  }
  #tx(fn) {
    // Contractual rejections may persist a suspension/uncertainty, never partial academic effects.
    const result = this.store.transaction(s => {
      try { return { value: fn(s) }; } catch (e) { if (e instanceof Denied) return { error: e.message }; throw e; }
    });
    if (result.error) throw Error(result.error);
    return result.value;
  }
  #job(s, id) { return s.jobs[id] ?? deny('TRABAJO_NO_ENCONTRADO'); }
  #event(s, j, action, data = {}) {
    s.events.push({ label: 'SIMULADA', sequence: ++s.sequence, jobId: j.id, operationId: j.operationId,
      manifestHash: j.planHash, originalActor: j.actor, at: s.fixture.now, action, ...data });
  }
  #read(s, j, actor) {
    const p = s.fixture.principals[actor];
    const grants = Object.values(s.fixture.delegations).filter(d => d.principalId === actor && d.status === 'ACTIVE'
      && d.capability === 'VIEW_COPY_DESTRUCTION_EVIDENCE' && Date.parse(d.validFrom) <= now(s) && now(s) < Date.parse(d.validUntil));
    if (!p?.active || !(p.role === 'ADMIN_GENERAL' || p.role === 'ADMIN_OPERATIVO' && grants.length)) deny('CONSULTA_NO_AUTORIZADA');
    for (const c of j.plan.targets) for (const m of c.members) {
      const scopes = s.fixture.subjects[m.subjectId]?.scopes;
      if (!scopes?.length || !scopes.every(scope => (p.scopes.includes(scope)||(p.role==='ADMIN_GENERAL'&&p.scopes.includes('*'))) && (p.role === 'ADMIN_GENERAL' || grants.some(d => d.scopes.includes(scope))))) deny('AMBITO_NO_AUTORIZADO');
    }
  }
  #keys(s, j) {
    const cs = [...j.plan.targets, ...j.plan.preservationIds.map(id => allCopies(s.fixture).find(c => c.copyId === id)).filter(Boolean)];
    return [...new Set(cs.flatMap(c => [`copy:${physical(c)}`, ...c.members.map(m => `subject:${m.subjectId}:${m.generation}`)]))].sort();
  }
  #block(s, j, code, auth = false) {
    j.state = auth ? 'SUSPENDIDO_AUTORIZACION' : Object.values(j.steps).some(x => x.attempts) ? 'BLOQUEADO_PARCIAL' : 'INVALIDADO';
    j.lastBlock = code; this.#event(s, j, 'BLOQUEADA', { code }); deny(code);
  }
  #guard(s, j, actor) {
    if (j.receipt) deny('TRABAJO_TERMINAL');
    if (['INVALIDADO', 'BLOQUEADO_PARCIAL'].includes(j.state)) deny('PLAN_INVALIDADO_NO_REANUDABLE');
    if (digest(j.plan) !== j.planHash) this.#block(s, j, 'MANIFIESTO_ALTERADO');
    const a = j.authorizations.at(-1);
    if (actor !== a.actorId || a.manifestHash !== j.planHash || a.material !== authStamp(s.fixture, a.grantId)) this.#block(s, j, 'AUTORIZACION_CAMBIADA_O_REVOCADA', true);
    if (catalogStamp(s.fixture) !== j.plan.catalogHash) this.#block(s, j, 'CATALOGO_O_GENERACION_CAMBIADOS');
    const f = clone(s.fixture);
    f.sessionPrincipalId = actor; f.selection = { ...j.selection, authorizationId: a.grantId };
    // Reservation closes admission. Existing readers must drain; no new window or data delivery.
    if (j.reserved && !this.#readers(s, j)) for (const c of allCopies(f)) if (j.plan.copyIds.includes(c.copyId)) c.consultations = [];
    const evaluation = evaluateSimulation(f);
    const authErrors = evaluation.globalReasons.filter(r => /ACTOR|AUTORIZACION|DELEGACION|AMBITO|CONFIRMACION|SELECCION/.test(r.code));
    if (authErrors.length) this.#block(s, j, authErrors[0].code, true);
    const errors = [...evaluation.globalReasons, ...evaluation.copies.flatMap(c => c.causes)].filter(r => r.code !== 'CONSULTA_ABIERTA_REQUIERE_DRENAJE');
    if (errors.length) this.#block(s, j, errors[0].code);
    for (const c of [...j.plan.targets, ...j.plan.preservationIds.map(id => allCopies(f).find(c => c.copyId === id))]) {
      if (!c) this.#block(s, j, 'PRESERVACION_NO_IDENTIFICADA');
      const o = this.store.object(physical(c));
      if (!o || o.generation !== c.storageGeneration || o.digest !== c.contentDigest) this.#block(s, j, 'CONTENIDO_O_GENERACION_CAMBIADOS');
      if (!j.steps[c.copyId] && !o.present) this.#block(s, j, 'PRESERVACION_PERDIDA');
    }
    if (j.reserved && this.#keys(s, j).some(k => s.locks[k] !== j.id)) this.#block(s, j, 'BARRERA_PERDIDA');
    return a;
  }
  #readers(s, j) { return allCopies(s.fixture).filter(c => j.plan.copyIds.includes(c.copyId)).some(c => c.consultations.some(q => q.inFlight > 0)); }
  #fence(s, j, lease) {
    if (!lease || !j.lease || lease.workerId !== j.lease.workerId || lease.token !== j.fence || now(s) >= j.lease.until) deny('CERCA_OBSOLETA');
  }
  #step(j, copyId) { return j.steps[copyId] ?? deny('COPIA_FUERA_DEL_MANIFIESTO'); }
  prepare(operationId, actor = 'AG') {
    return this.#tx(s => {
      const f = clone(s.fixture), g = f.authorizations[f.selection.authorizationId];
      const requestHash = digest({ actor, selection: f.selection, grant: g });
      const old = s.operations[operationId];
      if (old) {
        const j = this.#job(s, old.id); this.#read(s, j, actor);
        if (old.hash !== requestHash) deny('OPERATION_ID_REUTILIZADO_CON_OTROS_PARAMETROS');
        return clone(j);
      }
      const mem = new MemoryLab(f);
      mem.prepare(operationId, { actorId: actor, authorizationId: f.selection.authorizationId, copyIds: f.selection.copyIds });
      const j = Object.values(mem.checkpointInMemory().jobs)[0];
      j.id = `persistent-job-${digest(operationId).slice(0, 16)}`;
      if (s.intents[j.intent]) deny('INTENCION_ACTIVA_DUPLICADA');
      for (const step of Object.values(j.steps)) step.stepId = `${j.id}:${step.copyId}:${j.plan.targets.find(c => c.copyId === step.copyId).storageGeneration}`;
      j.authorizations = [{ id: `authorization-${digest(operationId).slice(0, 16)}`, actorId: actor,
        grantId: f.selection.authorizationId, material: authStamp(f, f.selection.authorizationId), manifestHash: j.planHash,
        at: f.now, reason: g.reason, actorSnapshot: j.actor, grantSnapshot: clone(g) }];
      s.jobs[j.id] = j; s.operations[operationId] = { id: j.id, hash: requestHash }; s.intents[j.intent] = j.id;
      this.#event(s, j, 'AUTORIZACION_REGISTRADA', { authorizationId: j.authorizations[0].id }); return clone(j);
    });
  }
  reserve(id, actor) {
    return this.#tx(s => {
      const j = this.#job(s, id);
      if (j.receipt) { this.#read(s, j, actor); return clone(j); }
      this.#guard(s, j, actor);
      const keys = this.#keys(s, j);
      if (keys.some(k => s.locks[k] && s.locks[k] !== id)) deny('RESERVA_EN_CONFLICTO');
      for (const k of keys) s.locks[k] = id;
      j.reserved = true; j.state = this.#readers(s, j) ? 'DRENANDO' : Object.values(j.steps).some(uncertain) ? 'REQUIERE_CONCILIACION' : 'EN_EJECUCION';
      this.#event(s, j, 'RESERVA_DURABLE'); return clone(j);
    });
  }
  claim(id, actor, workerId, leaseMilliseconds=1000) {
    return this.#tx(s => {
      const j = this.#job(s, id); this.#guard(s, j, actor);
      if (!/^fixture:worker-[a-zA-Z0-9_-]+$/.test(workerId)) deny('TRABAJADOR_NO_SIMULADO');
      if(!Number.isSafeInteger(leaseMilliseconds)||leaseMilliseconds<1000||leaseMilliseconds>15000)deny('PLAZO_EJECUTOR_INVALIDO');
      if (!j.reserved || j.receipt) deny('TRABAJO_NO_EJECUTABLE');
      if (j.lease && now(s) < j.lease.until) deny('EJECUTOR_OCUPADO');
      j.lease = { workerId, actorId: actor, token: ++j.fence, until: now(s) + leaseMilliseconds, pid: process.pid };
      for (const step of Object.values(j.steps)) if (uncertain(step)) step.state = 'RESULTADO_INCIERTO';
      j.state = Object.values(j.steps).some(uncertain) ? 'REQUIERE_CONCILIACION' : 'EN_EJECUCION';
      this.#event(s, j, 'CERCA_ADQUIRIDA', { workerId, token: j.fence, pid: process.pid }); return clone(j.lease);
    });
  }
  begin(id, lease, copyId) {
    return this.#tx(s => {
      const j = this.#job(s, id); this.#fence(s, j, lease); this.#guard(s, j, lease.actorId);
      if (!j.reserved || this.#readers(s, j)) deny('DRENAJE_PENDIENTE');
      const step = this.#step(j, copyId);
      if (verified(step)) return clone(step);
      if (Object.values(j.steps).some(uncertain) || !['PENDIENTE', 'FALLO_SIN_EFECTO'].includes(step.state)) deny('VERIFICAR_SIN_REDESPACHAR');
      if (!this.store.object(step.key)?.present) { step.state = 'RESULTADO_INCIERTO'; j.state = 'REQUIERE_CONCILIACION'; deny('AUSENCIA_SIN_EVIDENCIA'); }
      step.attempts++; step.attemptId = `${step.stepId}:attempt:${step.attempts}`;
      step.ack = null; step.result = null;
      step.state = 'INTENCION_DURABLE'; step.dispatchFence = lease.token;
      step.authorizationId = j.authorizations.at(-1).id;
      this.#event(s, j, 'INTENCION_DURABLE', { copyId, stepId: step.stepId, attemptId: step.attemptId, token: lease.token });
      return clone(step);
    });
  }
  dispatch(id, lease, copyId, outcome = 'EFFECT_PROVEN') {
    return this.#tx(s => {
      const j = this.#job(s, id); this.#fence(s, j, lease); const auth = this.#guard(s, j, lease.actorId);
      if (this.#readers(s, j)) deny('DRENAJE_PENDIENTE');
      const step = this.#step(j, copyId);
      if (step.dispatchFence !== lease.token || step.state !== 'INTENCION_DURABLE') deny('DESPACHO_NO_AUTORIZADO');
      if (!['EFFECT_PROVEN', 'NO_EFFECT_PROVEN', 'UNKNOWN'].includes(outcome)) deny('RESULTADO_FICTICIO_INVALIDO');
      if (this.store.proof(step.attemptId)) deny('COMPROBANTE_EXISTENTE_NO_REDESPACHAR');
      if (!this.store.object(step.key)?.present) deny('AUSENCIA_SIN_EVIDENCIA');
      step.state = 'DESPACHADA'; j.state = 'REQUIERE_CONCILIACION';
      this.#event(s, j, 'DESPACHO_SIMULADO', { copyId, attemptId: step.attemptId, token: lease.token });
      if (outcome === 'UNKNOWN') return { label: 'SIMULADA', outcome: 'UNKNOWN' };
      const c = j.plan.targets.find(c => c.copyId === copyId);
      const proof = { label: 'SIMULADA', outcome, attemptId: step.attemptId, stepId: step.stepId, jobId: id,
        key: step.key, generation: c.storageGeneration, digest: c.contentDigest, manifestHash: j.planHash,
        actor: auth.actorSnapshot, authorizationId: auth.id, token: lease.token, at: s.fixture.now };
      // Only a fictional marker changes. No file/document/object is removed, even in this SQLite store.
      if (outcome === 'EFFECT_PROVEN') this.store.db.prepare('UPDATE objects SET present=0,effects=effects+1 WHERE object_key=?').run(step.key);
      this.store.db.prepare('INSERT INTO provider_receipts VALUES(?,?)').run(step.attemptId, JSON.stringify(proof));
      return clone(proof);
    });
  }
  acknowledge(id, lease, copyId) {
    return this.#tx(s => {
      const j = this.#job(s, id); this.#fence(s, j, lease);
      const step = this.#step(j, copyId);
      if (verified(step)) return clone(step);
      if (!step.attemptId) deny('SIN_INTENCION_PREVIA');
      const proof = this.store.proof(step.attemptId);
      // Recording an already authorized result is allowed after revocation; it grants NO next step.
      if (proof && proof.jobId === id && proof.token === step.dispatchFence && proof.manifestHash === j.planHash) {
        step.state = proof.outcome === 'EFFECT_PROVEN' ? 'DESTRUCCION_REPORTADA' : 'FALLO_SIN_EFECTO';
        if (!step.ack) { step.ack = proof; this.#event(s, j, 'RECIBO_REGISTRADO', { copyId, attemptId: step.attemptId }); }
      } else step.state = 'RESULTADO_INCIERTO';
      j.state = uncertain(step) ? 'REQUIERE_CONCILIACION' : 'INTERRUMPIDO'; return clone(step);
    });
  }
  verify(id, lease, copyId) {
    return this.#tx(s => {
      const j = this.#job(s, id); this.#fence(s, j, lease); this.#guard(s, j, lease.actorId);
      if (this.#readers(s, j)) deny('DRENAJE_PENDIENTE');
      const step = this.#step(j, copyId);
      if (verified(step)) return clone(step);
      if (!step.attemptId) deny('SIN_INTENCION_PREVIA');
      const proof = this.store.proof(step.attemptId), o = this.store.object(step.key);
      const c = j.plan.targets.find(c => c.copyId === copyId);
      const valid = proof?.label === 'SIMULADA' && proof.jobId === id && proof.stepId === step.stepId && proof.key === step.key
        && proof.manifestHash === j.planHash && proof.generation === c.storageGeneration && proof.digest === c.contentDigest
        && j.authorizations.some(a => a.id === proof.authorizationId) && o.generation === proof.generation && o.digest === proof.digest;
      if (valid && proof.outcome === 'EFFECT_PROVEN' && !o.present) {
        step.state = 'DESTRUIDA_VERIFICADA_SIMULADA'; step.result = { ...proof, verifiedBy: lease.actorId, verifiedAt: s.fixture.now };
        this.#event(s, j, 'COPIA_VERIFICADA_SIMULADA', { copyId, attemptId: step.attemptId, verifier: lease.actorId }); j.state = 'VERIFICANDO';
      } else if (valid && proof.outcome === 'NO_EFFECT_PROVEN' && o.present) {
        step.state = 'FALLO_SIN_EFECTO'; step.ack = proof; j.state = 'INTERRUMPIDO';
      } else { step.state = 'RESULTADO_INCIERTO'; j.state = 'REQUIERE_CONCILIACION'; }
      return clone(step);
    });
  }
  closeJob(id, lease) {
    return this.#tx(s => {
      const j = this.#job(s, id); this.#fence(s, j, lease); this.#read(s, j, lease.actorId);
      if (j.receipt) return clone(j.receipt);
      this.#guard(s, j, lease.actorId);
      if (this.#readers(s, j) || !Object.values(j.steps).every(verified)) deny('COPIAS_SIN_VERIFICACION_CONCLUYENTE');
      for (const step of Object.values(j.steps)) if (this.store.object(step.key).present || !this.store.proof(step.attemptId)) deny('VERIFICACION_FINAL_INCONCLUYENTE');
      j.state = 'COMPLETADO_VERIFICADO_SIMULADO';
      j.receipt = { label: 'SIMULADA', realDestructionCertificate: false, destructionOfAllContent: false,
        jobId: id, operationId: j.operationId, manifestHash: j.planHash, originalActor: j.actor,
        finalActor: j.authorizations.at(-1).actorSnapshot, at: s.fixture.now, reason: j.authorizations.at(-1).reason,
        selectedResults: Object.values(j.steps).map(x => ({ copyId: x.copyId, stepId: x.stepId, result: x.state, attemptId: x.attemptId })),
        preservedCopyIds: j.plan.preservationIds, otherKnownCopyIds: j.plan.retainedCopyIds };
      // Only a conclusive close releases this job's reservations. Persistent markers/receipts remain.
      for (const [key, owner] of Object.entries(s.locks)) if (owner === id) delete s.locks[key];
      this.#event(s, j, 'CIERRE_SIMULADO'); return clone(j.receipt);
    });
  }
  reauthorize(id, actor, grantId, operationId, manifestHash) {
    return this.#tx(s => {
      const j = this.#job(s, id); this.#read(s, j, actor);
      if (!/^fixture:[a-zA-Z0-9_-]+$/.test(operationId) || manifestHash !== j.planHash || j.receipt) deny('REAUTORIZACION_INVALIDA');
      if (['INVALIDADO', 'BLOQUEADO_PARCIAL'].includes(j.state)) deny('PLAN_INVALIDADO_NO_REANUDABLE');
      const hash = digest({ id, actor, grantId, manifestHash, grant: s.fixture.authorizations[grantId] });
      if (s.operations[operationId]) {
        if (s.operations[operationId].hash !== hash) deny('OPERATION_ID_REUTILIZADO_CON_OTROS_PARAMETROS');
        return clone(j.authorizations.find(a => a.operationId === operationId));
      }
      const g = s.fixture.authorizations[grantId], f = clone(s.fixture);
      f.sessionPrincipalId = actor; f.selection = { ...j.selection, authorizationId: grantId };
      const e = evaluateSimulation(f), errors = [...e.globalReasons, ...e.copies.flatMap(c => c.causes)].filter(r => r.code !== 'CONSULTA_ABIERTA_REQUIERE_DRENAJE');
      if (errors.length || catalogStamp(f) !== j.plan.catalogHash || g.principalId !== actor) deny('REAUTORIZACION_NO_VIGENTE');
      const a = { id: `authorization-${digest(operationId).slice(0, 16)}`, actorId: actor, grantId, operationId,
        material: authStamp(f, grantId), manifestHash, reason: g.reason, at: f.now, grantSnapshot: clone(g),
        actorSnapshot: { id: actor, name: f.principals[actor].name, role: f.principals[actor].role } };
      j.authorizations.push(a); j.fence++; j.lease = null;
      for (const step of Object.values(j.steps)) if (uncertain(step)) step.state = 'RESULTADO_INCIERTO';
      s.operations[operationId] = { id, hash }; this.#event(s, j, 'REAUTORIZADA_MISMO_MANIFIESTO', { authorizationId: a.id, actor: a.actorSnapshot }); return clone(a);
    });
  }
  inspect(id, actor = 'AG') {
    return this.#tx(s => {
      const j = this.#job(s, id); this.#read(s, j, actor);
      return { job: clone(j), locks: clone(s.locks), events: s.events.filter(e => e.jobId === id),
        objects: this.store.db.prepare('SELECT * FROM objects ORDER BY object_key').all(),
        provider: this.store.db.prepare('SELECT receipt FROM provider_receipts ORDER BY attempt_id').all().map(r => JSON.parse(r.receipt)),
        activeAssignments: clone(s.activeAssignments), mode: s.mode, now: s.fixture.now };
    });
  }
  // CLOSED trusted test-only controls. No arbitrary SQL, paths, providers, scripts or application actions.
  inject(type, data = {}) {
    return this.#tx(s => {
      const f = s.fixture, c = allCopies(f).find(c => c.copyId === (data.copyId ?? 'P'));
      switch (type) {
        case 'CLOCK': if (!Number.isSafeInteger(data.ms) || data.ms < 0) deny('RELOJ_INVALIDO'); f.now = new Date(now(s) + data.ms).toISOString(); break;
        case 'REVOKE': f.delegations['delegate-destruction'].status = 'REVOKED'; f.delegations['delegate-destruction'].revision = 2; break;
        case 'PRINCIPAL_OFF': f.principals[data.actor ?? 'AD'].active = false; break;
        case 'GENERATION': c.storageGeneration++; c.contentGeneration++; c.registryRevision++;
          this.store.db.prepare('INSERT INTO objects VALUES(?,?,?,?,0)').run(physical(c), c.storageGeneration, c.contentDigest, 1); break;
        case 'CONTENT': this.store.db.prepare('UPDATE objects SET digest=? WHERE object_key=?').run(digest('changed-fixture-content'), physical(c)); break;
        case 'SUBJECT_VERSION': f.subjects.C.version++; break;
        case 'DRAIN': for (const q of c.consultations) q.inFlight = 0; break;
        case 'RESTORE': {
          const keys = [`copy:${physical(c)}`, ...c.members.map(m => `subject:${m.subjectId}:${m.generation}`)];
          if (keys.some(k => s.locks[k])) deny('RESTAURACION_BLOQUEADA_POR_RESERVA');
          if (!this.store.object(physical(c))?.present) deny('COPIA_NO_DISPONIBLE');
          f.subjects[c.primarySubjectId].state = 'RESTORED'; f.subjects[c.primarySubjectId].version++;
          s.activeAssignments[c.primarySubjectId] = { generation: c.contentGeneration, marker: 'FICTIONAL_RESTORED' }; break;
        }
        case 'GRANT': {
          if (!['AG', 'AD'].includes(data.actor) || !/^fixture:[a-zA-Z0-9_-]+$/.test(data.id)) deny('CONCESION_FICTICIA_INVALIDA');
          const g = clone(f.authorizations['auth-fixture']); g.principalId = data.actor; g.reason = data.reason;
          g.confirmed = data.confirmed === true; g.validFrom = f.now; g.validUntil = new Date(now(s) + 86400000).toISOString();
          f.authorizations[data.id] = g; break;
        }
        case 'UNCERTAIN_PROVIDER': c.pendingOutcome = 'UNKNOWN'; break;
        default: deny('INYECCION_NO_ADMITIDA');
      }
      return { injected: type, now: f.now };
    });
  }
  close() { this.store.close(); }
}
