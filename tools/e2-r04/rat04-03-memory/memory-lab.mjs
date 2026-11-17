// FIXED IN-MEMORY MODEL. No I/O imports, adapters, URLs, real clocks or delete switches.
import { digest, evaluateSimulation } from '../rat04-03-evaluator/evaluator.mjs';

const clone = structuredClone;
const copies = f => f.inventory.pages.flatMap(p => p.copies ?? []);
const physical = c => `${c.namespace}|${c.locationId}|${c.storageGeneration}`;
const freeze = o => { if (o && typeof o === 'object') { Object.values(o).forEach(freeze); Object.freeze(o); } return o; };
const terminal = s => ['COMPLETADO_VERIFICADO_SIMULADO', 'CANCELADO_SIN_EFECTOS'].includes(s);
const verified = s => ['DESTRUIDA_VERIFICADA_SIMULADA', 'AUSENCIA_PREVIA_VERIFICADA_SIMULADA'].includes(s);
const uncertain = s => ['DESPACHADA', 'RESULTADO_INCIERTO', 'ACEPTADA_DIFERIDA'].includes(s);
const fail = code => { throw new Error(code); };
const catalogStamp = f => {
  const inv = clone(f.inventory);
  for (const c of copies({ inventory: inv })) for (const q of c.consultations ?? []) q.inFlight = 0;
  return digest({ inventory: inv, subjects: f.subjects, policies: f.policies, custodians: f.custodians });
};

/** Trusted fixture context only, NOT an authenticated application service. */
export class MemoryLab {
  #s;
  constructor(fixture) {
    evaluateSimulation(fixture); // validates simulation-only contract, without weakening the evaluator
    this.#s = { fixture: clone(fixture), objects: {}, jobs: {}, intents: {}, locks: {}, epochs: {}, tickets: {},
      events: [], provider: {}, readFaults: {}, sequence: 0, activeAssignments: {},
      operationalCycles: ['fixture-last-historic', 'fixture-operative'], simulated: true };
    for (const c of copies(fixture)) this.#s.objects[physical(c)] = { payload: `fictitious-bytes:${c.copyId}`,
      generation: c.storageGeneration, priorAbsence: false, effects: 0 };
  }
  // Checkpoint never leaves RAM. This is not disk/process crash durability evidence.
  checkpointInMemory() { return clone(this.#s); }
  static resumeInMemory(checkpoint) {
    if (checkpoint?.simulated !== true) fail('CHECKPOINT_NO_SIMULADO');
    const lab = new MemoryLab(checkpoint.fixture); lab.#s = clone(checkpoint); return lab;
  }
  fixtureSnapshot() { return clone(this.#s.fixture); }
  #now() { return Date.parse(this.#s.fixture.now); }
  #copy(id) { return copies(this.#s.fixture).find(c => c.copyId === id) ?? fail('COPIA_NO_ENCONTRADA'); }
  #job(id) { return this.#s.jobs[id] ?? fail('TRABAJO_NO_ENCONTRADO'); }
  #event(j, action, data = {}) {
    this.#s.events.push({ sequence: ++this.#s.sequence, mode: 'SIMULADA', jobId: j.id,
      operationId: j.operationId, manifestHash: j.planHash, actor: clone(j.actor), at: this.#s.fixture.now, action, ...data });
  }
  #reader(actorId, targets) {
    const f = this.#s.fixture, p = f.principals[actorId];
    const ds = Object.values(f.delegations).filter(d => d.principalId === actorId && d.status === 'ACTIVE'
      && d.capability === 'VIEW_COPY_DESTRUCTION_EVIDENCE' && Date.parse(d.validFrom) <= this.#now() && this.#now() < Date.parse(d.validUntil));
    if (!p?.active || !(p.role === 'ADMIN_GENERAL' || p.role === 'ADMIN_OPERATIVO' && ds.length)) fail('CONSULTA_NO_AUTORIZADA');
    for (const c of targets) for (const m of c.members) {
      const scopes = f.subjects[m.subjectId]?.scopes;
      if (!scopes?.length || !scopes.every(s => (p.scopes.includes(s) || p.role === 'ADMIN_GENERAL' && p.scopes.includes('*')) && (p.role === 'ADMIN_GENERAL' || ds.some(d => d.scopes.includes(s))))) fail('AMBITO_NO_AUTORIZADO');
    }
  }
  #view(j, drained = false) {
    const f = clone(this.#s.fixture);
    f.sessionPrincipalId = j.actor.id; f.selection = clone(j.selection);
    if (drained) for (const c of copies(f)) if (j.plan.copyIds.includes(c.copyId)) c.consultations = [];
    return evaluateSimulation(f);
  }
  #authMaterial(f, id) {
    const g = f.authorizations[id];
    return digest({ grant: g, principal: f.principals[g?.principalId],
      delegation: f.principals[g?.principalId]?.role === 'ADMIN_OPERATIVO' ? f.delegations[g?.delegationId] : null });
  }
  prepare(operationId, { actorId, authorizationId, copyIds }) {
    if (!/^fixture:[a-zA-Z0-9_-]+$/.test(operationId)) fail('OPERATION_ID_FICTICIO_REQUERIDO');
    const f = clone(this.#s.fixture);
    f.sessionPrincipalId = actorId;
    f.selection = { copyIds: [...copyIds].sort(), inventoryRevision: f.inventory.revision, authorizationId };
    const requestHash = digest({ actorId, selection: f.selection, grant: f.authorizations[authorizationId] });
    const old = Object.values(this.#s.jobs).find(j => j.operationId === operationId);
    if (old) {
      if (old.requestHash !== requestHash) fail('OPERATION_ID_REUTILIZADO_CON_OTROS_PARAMETROS');
      this.#reader(actorId, old.plan.targets); return this.job(old.id, actorId);
    }
    const evaluation = evaluateSimulation(f);
    const errors = [...evaluation.globalReasons, ...evaluation.copies.flatMap(c => c.causes)]
      .filter(r => r.code !== 'CONSULTA_ABIERTA_REQUIERE_DRENAJE');
    if (errors.length || evaluation.copies.length !== copyIds.length) fail(`PREPARACION_BLOQUEADA:${errors.map(e => e.code).join(',')}`);
    const targets = copies(f).filter(c => copyIds.includes(c.copyId));
    this.#reader(actorId, targets); // preparing a private plan requires explicit access to its details
    const intent = digest(targets.map(c => ({ key: physical(c), content: c.contentGeneration })).sort((a, b) => a.key.localeCompare(b.key)));
    if (this.#s.intents[intent] && !terminal(this.#job(this.#s.intents[intent]).state)) fail('INTENCION_ACTIVA_DUPLICADA');
    const preservationIds = [...new Set(evaluation.copies.flatMap(c => c.preservation.map(p => p.copyId).filter(Boolean)))];
    const plan = { label: 'SIMULADA', certificateOfRealDestruction: false, operationId, namespace: f.namespace,
      copyIds: f.selection.copyIds, targets, preservationIds, retainedCopyIds: evaluation.retainedCopyIds,
      evaluationDigest: evaluation.manifestDigest, catalogHash: catalogStamp(f), preparedAt: f.now,
      authorizationId, authorizationDigest: this.#authMaterial(f, authorizationId), reason: f.authorizations[authorizationId].reason };
    const id = `memory-job-${digest(operationId).slice(0, 16)}`;
    const j = { id, operationId, requestHash, intent, selection: f.selection, plan, planHash: digest(plan),
      actor: { id: actorId, name: f.principals[actorId].name ?? `Actor ficticio ${actorId}`, role: f.principals[actorId].role },
      state: 'AUTORIZADO', reserved: false, fence: 0, lease: null, receipt: null,
      steps: Object.fromEntries(targets.map(c => [c.copyId, { copyId: c.copyId, key: physical(c),
        stepId: `${id}:${c.copyId}:${c.storageGeneration}`, state: 'PENDIENTE', attempts: 0 }])) };
    this.#s.jobs[id] = j; this.#s.intents[intent] = id; this.#event(j, 'PREPARADA');
    return this.job(id, actorId);
  }
  #guard(j, { allowOpen = false, physicalCheck = true } = {}) {
    if (terminal(j.state)) fail('TRABAJO_TERMINAL');
    if (['INVALIDADO', 'BLOQUEADO_PARCIAL'].includes(j.state)) fail('PLAN_INVALIDADO_NO_REANUDABLE');
    if (digest(j.plan) !== j.planHash) fail('MANIFIESTO_ALTERADO');
    if (catalogStamp(this.#s.fixture) !== j.plan.catalogHash) this.#invalidate(j, 'CATALOGO_CAMBIADO');
    // Live authorization, including exact grant material and permission changes, is checked EACH step.
    const r = this.#view(j, j.reserved && !this.#hasReaders(j));
    const authCodes = /ACTOR|AUTORIZACION|DELEGACION|AMBITO|CONFIRMACION|SELECCION/;
    const auth = r.globalReasons.filter(c => authCodes.test(c.code));
    if (auth.length || j.plan.authorizationDigest !== this.#authMaterial(this.#s.fixture, j.plan.authorizationId)) {
      j.state = 'SUSPENDIDO_AUTORIZACION'; this.#event(j, 'SUSPENDIDA', { reasonCode: 'AUTORIZACION_CAMBIADA_O_REVOCADA' }); fail('AUTORIZACION_CAMBIADA_O_REVOCADA');
    }
    const errors = [...r.globalReasons, ...r.copies.flatMap(c => c.causes)]
      .filter(c => !(allowOpen && c.code === 'CONSULTA_ABIERTA_REQUIERE_DRENAJE'));
    if (catalogStamp(this.#s.fixture) !== j.plan.catalogHash || errors.length) this.#invalidate(j, errors[0]?.code ?? 'CATALOGO_CAMBIADO');
    if (physicalCheck) {
      for (const c of [...j.plan.targets, ...j.plan.preservationIds.map(id => this.#copy(id))]) {
        const step = j.steps[c.copyId], o = this.#s.objects[physical(c)];
        if (!o || this.#s.readFaults[physical(c)]) { j.state = 'REQUIERE_CONCILIACION'; fail('LECTURA_NO_CONCLUYENTE'); }
        if (o.payload !== null && (o.generation !== c.storageGeneration || digest(o.payload) !== c.contentDigest)) this.#invalidate(j, 'CONTENIDO_O_GENERACION_CAMBIADOS');
        if (o.payload === null && !step) this.#invalidate(j, 'PRESERVACION_PERDIDA');
        if (o.payload === null && step?.state === 'PENDIENTE' && !o.priorAbsence) { j.state = 'REQUIERE_CONCILIACION'; fail('AUSENCIA_SIN_EVIDENCIA'); }
      }
    }
  }
  #invalidate(j, code) {
    j.state = Object.values(j.steps).some(s => s.attempts > 0) ? 'BLOQUEADO_PARCIAL' : 'INVALIDADO';
    this.#event(j, 'INVALIDADA', { reasonCode: code }); fail(code);
  }
  #keys(j) {
    const cs = [...j.plan.targets, ...j.plan.preservationIds.map(id => this.#copy(id))];
    return [...new Set(cs.flatMap(c => [`copy:${physical(c)}`, ...c.members.map(m => `subject:${m.subjectId}:${m.generation}`)]))].sort();
  }
  reserve(id, actorId, expectedManifestHash) {
    const j = this.#job(id); if (actorId !== j.actor.id || expectedManifestHash !== j.planHash) fail('AUTORIZACION_NO_VINCULADA_AL_MANIFIESTO');
    this.#guard(j, { allowOpen: true });
    const keys = this.#keys(j);
    if (keys.some(k => this.#s.locks[k] && this.#s.locks[k] !== id)) fail('RESERVA_EN_CONFLICTO');
    // One atomic model section: inspect ALL locks before acquiring any. Real transactions remain untested.
    for (const k of keys) this.#s.locks[k] = id;
    if (!j.reserved) for (const c of j.plan.targets) this.#s.epochs[c.copyId] = (this.#s.epochs[c.copyId] ?? 0) + 1;
    j.reserved = true; j.state = this.#hasReaders(j) ? 'DRENANDO' : 'EN_EJECUCION'; this.#event(j, 'RESERVADA');
    return this.job(id, actorId);
  }
  #hasReaders(j) {
    return j.plan.targets.some(c => this.#copy(c.copyId).consultations.some(q => q.inFlight > 0));
  }
  drain(id, actorId) {
    const j = this.#job(id); if (actorId !== j.actor.id || !j.reserved) fail('RESERVA_REQUERIDA');
    this.#guard(j, { allowOpen: true });
    for (const t of Object.values(this.#s.tickets)) if (!t.closed && this.#now() >= t.expires) this.#closeTicket(t);
    j.state = this.#hasReaders(j) ? 'DRENANDO' : 'EN_EJECUCION'; return this.job(id, actorId);
  }
  claim(id, workerId) {
    const j = this.#job(id); this.#guard(j, { allowOpen: true });
    if (!j.reserved) fail('RESERVA_REQUERIDA');
    if (!/^fixture:worker-/.test(workerId)) fail('TRABAJADOR_NO_SIMULADO');
    if (j.lease && this.#now() < j.lease.until) fail('EJECUTOR_OCUPADO');
    j.lease = { workerId, token: ++j.fence, until: this.#now() + 1000 };
    this.#event(j, 'CERCA_ADQUIRIDA', { workerId, token: j.fence }); return clone(j.lease);
  }
  #fence(j, lease) {
    if (!j.lease || lease.workerId !== j.lease.workerId || lease.token !== j.fence || this.#now() >= j.lease.until) fail('CERCA_OBSOLETA');
  }
  step(id, lease, copyId, fault = 'SUCCESS') {
    const j = this.#job(id); this.#fence(j, lease); this.#guard(j, { allowOpen: true });
    if (!j.reserved || this.#hasReaders(j)) fail('DRENAJE_PENDIENTE');
    if (this.#keys(j).some(k => this.#s.locks[k] !== id)) fail('BARRERA_PERDIDA');
    const s = j.steps[copyId]; if (!s) fail('COPIA_FUERA_DEL_MANIFIESTO');
    if (verified(s.state)) return clone(s);
    if (Object.values(j.steps).some(other => uncertain(other.state))) fail('VERIFICAR_SIN_REDESPACHAR');
    if (!['PENDIENTE', 'FALLO_SIN_EFECTO'].includes(s.state)) fail('VERIFICAR_SIN_REDESPACHAR');
    if (!['SUCCESS', 'FAIL_NO_EFFECT', 'LOSS_AFTER', 'CRASH_AFTER', 'DEFERRED', 'LOST_BEFORE'].includes(fault)) fail('FALLO_DE_MODELO_NO_ADMITIDO');
    const o = this.#s.objects[s.key];
    if (o.payload === null) fail('VERIFICAR_AUSENCIA_PREVIA');
    s.state = 'DESPACHADA'; s.attempts++;
    this.#event(j, 'INTENCION_PERSISTIDA_EN_MEMORIA', { copyId, stepId: s.stepId, attempt: s.attempts, workerId: lease.workerId, token: lease.token });
    if (fault === 'LOST_BEFORE') { s.state = 'RESULTADO_INCIERTO'; j.state = 'REQUIERE_CONCILIACION'; return clone(s); }
    const receipt = { label: 'SIMULADA', stepId: s.stepId, jobId: id, key: s.key,
      expectedDigest: j.plan.targets.find(c => c.copyId === copyId).contentDigest, authorizedActor: clone(j.actor),
      at: this.#s.fixture.now, outcome: fault === 'FAIL_NO_EFFECT' ? 'NO_EFFECT_PROVEN' : fault === 'DEFERRED' ? 'DEFERRED' : 'EFFECT_PROVEN' };
    this.#s.provider[s.stepId] = receipt;
    if (fault === 'FAIL_NO_EFFECT') { s.state = 'FALLO_SIN_EFECTO'; j.state = 'INTERRUMPIDO'; return clone(s); }
    if (fault === 'DEFERRED') { s.state = 'ACEPTADA_DIFERIDA'; j.state = 'REQUIERE_CONCILIACION'; return clone(s); }
    // This is the ONLY content effect: replacing a private in-memory fixture value, never I/O.
    o.payload = null; o.effects++;
    if (fault === 'CRASH_AFTER') { j.state = 'REQUIERE_CONCILIACION'; return clone(s); }
    s.state = fault === 'LOSS_AFTER' ? 'RESULTADO_INCIERTO' : 'DESTRUCCION_REPORTADA';
    j.state = fault === 'LOSS_AFTER' ? 'REQUIERE_CONCILIACION' : 'VERIFICANDO';
    this.#event(j, 'RESPUESTA_MODELO', { copyId, state: s.state }); return clone(s);
  }
  verify(id, actorId, copyId) {
    const j = this.#job(id); this.#reader(actorId, j.plan.targets);
    if (actorId !== j.actor.id) fail('RESOLUCION_REQUIERE_AUTORIZACION_ORIGINAL_VIGENTE');
    this.#guard(j, { allowOpen: true, physicalCheck: false });
    if (!j.reserved || this.#hasReaders(j)) fail('BARRERA_O_DRENAJE_PENDIENTE');
    const s = j.steps[copyId]; if (!s) fail('COPIA_FUERA_DEL_MANIFIESTO');
    const o = this.#s.objects[s.key], receipt = this.#s.provider[s.stepId];
    if (!o || this.#s.readFaults[s.key]) { s.state = 'RESULTADO_INCIERTO'; j.state = 'REQUIERE_CONCILIACION'; return clone(s); }
    const target = j.plan.targets.find(c => c.copyId === copyId);
    if (o.generation !== target.storageGeneration || o.payload !== null && digest(o.payload) !== target.contentDigest) this.#invalidate(j, 'OBJETO_VERIFICADO_DISTINTO');
    if (o.payload === null && receipt?.outcome === 'EFFECT_PROVEN' && receipt.key === s.key && receipt.expectedDigest === target.contentDigest) {
      s.state = 'DESTRUIDA_VERIFICADA_SIMULADA';
    } else if (o.payload === null && o.priorAbsence === digest({ key: s.key, digest: target.contentDigest, namespace: j.plan.namespace })) {
      s.state = 'AUSENCIA_PREVIA_VERIFICADA_SIMULADA';
    } else if (o.payload !== null && receipt?.outcome === 'NO_EFFECT_PROVEN') s.state = 'FALLO_SIN_EFECTO';
    else { s.state = 'RESULTADO_INCIERTO'; j.state = 'REQUIERE_CONCILIACION'; return clone(s); }
    this.#event(j, 'VERIFICADA', { copyId, result: s.state }); j.state = 'VERIFICANDO'; return clone(s);
  }
  close(id, actorId) {
    const j = this.#job(id); this.#reader(actorId, j.plan.targets);
    if (j.receipt) return clone(j.receipt);
    if (actorId !== j.actor.id) fail('AUTOR_NO_COINCIDE');
    this.#guard(j, { allowOpen: true });
    if (!j.reserved || this.#hasReaders(j) || !Object.values(j.steps).every(s => verified(s.state))) fail('COPIAS_SIN_VERIFICACION_CONCLUYENTE');
    if (Object.values(j.steps).some(s => this.#s.objects[s.key]?.payload !== null || this.#s.readFaults[s.key])) fail('VERIFICACION_FINAL_INCONCLUYENTE');
    j.state = 'COMPLETADO_VERIFICADO_SIMULADO';
    j.receipt = { label: 'SIMULADA', realDestructionCertificate: false, destructionOfAllContent: false,
      jobId: id, operationId: j.operationId, manifestHash: j.planHash, actor: clone(j.actor), at: this.#s.fixture.now,
      reason: j.plan.reason, selectedResults: Object.values(j.steps).map(s => ({ copyId: s.copyId, stepId: s.stepId,
        result: s.state, generation: j.plan.targets.find(c => c.copyId === s.copyId).storageGeneration })),
      preservedCopyIds: j.plan.preservationIds, otherKnownCopyIds: j.plan.retainedCopyIds,
      notice: 'Constancia SIMULADA. Sólo valores ficticios en RAM; no certificado real, no custodia, no cierre R04.' };
    this.#event(j, 'CIERRE_SIMULADO'); this.#release(j); return clone(j.receipt);
  }
  #release(j) {
    for (const [k, v] of Object.entries(this.#s.locks)) if (v === j.id) delete this.#s.locks[k];
    j.reserved = false;
  }
  cancel(id, actorId) {
    const j = this.#job(id); if (actorId !== j.actor.id) fail('AUTOR_NO_COINCIDE');
    this.#guard(j, { allowOpen: true });
    if (Object.values(j.steps).some(s => s.attempts > 0)) fail('NO_CANCELAR_TRABAJO_DESPACHADO');
    j.state = 'CANCELADO_SIN_EFECTOS'; this.#release(j); this.#event(j, 'CANCELADA');
  }
  restoreInMemory(copyId, actorId) {
    const c = this.#copy(copyId); this.#reader(actorId, [c]);
    if ([`copy:${physical(c)}`, ...c.members.map(m => `subject:${m.subjectId}:${m.generation}`)].some(k => this.#s.locks[k])) fail('RESTAURACION_BLOQUEADA_POR_RESERVA');
    const o = this.#s.objects[physical(c)];
    if (!o?.payload || digest(o.payload) !== c.contentDigest) fail('COPIA_NO_RESTAURABLE');
    const subject = this.#s.fixture.subjects[c.primarySubjectId];
    subject.state = 'RESTORED'; subject.version++;
    this.#s.activeAssignments[subject.id] = { generation: subject.generation, digest: subject.contentDigest };
  }
  beginRead(copyId, actorId) {
    const c = this.#copy(copyId); this.#reader(actorId, [c]);
    if (this.#s.locks[`copy:${physical(c)}`]) fail('CONSULTA_CERRADA_POR_BARRERA');
    const q = c.consultations[0];
    if (!q || this.#now() >= Date.parse(q.until)) fail('CONSULTA_VENCIDA');
    if (!this.#s.objects[physical(c)]?.payload) fail('COPIA_NO_DISPONIBLE');
    const id = `ticket-${++this.#s.sequence}`;
    this.#s.tickets[id] = { id, copyId, actorId, epoch: this.#s.epochs[copyId] ?? 0, expires: this.#now() + 10000, closed: false };
    q.inFlight++; return id;
  }
  #closeTicket(t) { if (!t.closed) { this.#copy(t.copyId).consultations[0].inFlight--; t.closed = true; } }
  finishRead(ticketId) {
    const t = this.#s.tickets[ticketId]; if (!t || t.closed) fail('TICKET_NO_VIGENTE');
    const c = this.#copy(t.copyId);
    this.#closeTicket(t);
    this.#reader(t.actorId, [c]);
    if (t.epoch !== (this.#s.epochs[t.copyId] ?? 0) || this.#s.locks[`copy:${physical(c)}`]
      || this.#now() >= t.expires || this.#now() >= Date.parse(c.consultations[0].until)) fail('PAGINA_OBSOLETA_NO_ENTREGADA');
    return { simulation: true, copyId: c.copyId, digest: c.contentDigest }; // no package download
  }
  job(id, actorId) {
    const j = this.#job(id); this.#reader(actorId, j.plan.targets);
    return freeze(clone({ id, operationId: j.operationId, state: j.state, manifestHash: j.planHash, plan: j.plan,
      steps: j.steps, fence: j.fence, reserved: j.reserved, receipt: j.receipt }));
  }
  summary(id, actorId) {
    const p = this.#s.fixture.principals[actorId];
    if (!p?.active || !p.summaryAllowed || !['ADMIN_GENERAL', 'ADMIN_OPERATIVO'].includes(p.role)) fail('RESUMEN_NO_AUTORIZADO');
    const j = this.#job(id);
    if (!j.plan.targets.every(c => c.members.every(m => this.#s.fixture.subjects[m.subjectId]?.scopes?.every(s => p.scopes.includes(s))))) fail('RESUMEN_FUERA_DE_AMBITO');
    return { id, state: j.state, label: 'SIMULADA' };
  }
  // Test rig only. Explicit closed set of fault injections, not a storage adapter or application command.
  inject(type, data = {}) {
    const f = this.#s.fixture;
    switch (type) {
      case 'CLOCK': if (!Number.isFinite(Date.parse(data.now))) fail('RELOJ_INVALIDO'); f.now = data.now; break;
      case 'REVOKE': f.delegations[data.id].status = 'REVOKED'; break;
      case 'PRINCIPAL_OFF': f.principals[data.id].active = false; break;
      case 'GRANT': f.authorizations[data.id] = clone(data.grant); break;
      case 'SUBJECT': Object.assign(f.subjects[data.id], clone(data.patch)); break;
      case 'COPY': Object.assign(this.#copy(data.id), clone(data.patch)); break;
      case 'DERIVED': f.inventory.pages.at(-1).copies.push(clone(data.copy)); f.inventory.expectedCount++; break;
      case 'PAYLOAD': this.#s.objects[physical(this.#copy(data.id))].payload = clone(data.payload); break;
      case 'NEW_GENERATION': {
        const c = this.#copy(data.id); c.storageGeneration++; c.contentGeneration++;
        this.#s.objects[physical(c)] = { payload: `fictitious-bytes:${c.copyId}`, generation: c.storageGeneration, priorAbsence: false, effects: 0 }; break;
      }
      case 'READ_FAULT': this.#s.readFaults[physical(this.#copy(data.id))] = data.code; break;
      case 'PRIOR_ABSENCE': {
        const c = this.#copy(data.id), o = this.#s.objects[physical(c)]; o.payload = null;
        o.priorAbsence = digest({ key: physical(c), digest: c.contentDigest, namespace: c.namespace }); break;
      }
      case 'SETTLE_DEFERRED': {
        const j = this.#job(data.jobId), s = j.steps[data.id], r = this.#s.provider[s.stepId];
        if (r?.outcome !== 'DEFERRED') fail('NO_HAY_EFECTO_DIFERIDO');
        const c = this.#copy(data.id), o = this.#s.objects[s.key];
        if (physical(c) !== s.key || !o.payload || digest(o.payload) !== r.expectedDigest) fail('GENERACION_DIFERIDA_CAMBIADA');
        // Completion of the original accepted dispatch, never a new request.
        o.payload = null; o.effects++; r.outcome = 'EFFECT_PROVEN'; break;
      }
      default: fail('INYECCION_NO_ADMITIDA');
    }
  }
  // Privileged harness projection only; not an application endpoint and never contains payloads.
  inspectForTest() {
    return clone({ label: 'SIMULADA', now: this.#s.fixture.now, events: this.#s.events, locks: this.#s.locks,
      objects: Object.entries(this.#s.objects).map(([key, o]) => ({ key, generation: o.generation, present: o.payload !== null,
        digest: o.payload === null ? null : digest(o.payload), effects: o.effects })),
      provider: this.#s.provider, activeAssignments: this.#s.activeAssignments, operationalCycles: this.#s.operationalCycles,
      jobs: Object.values(this.#s.jobs).map(j => ({ id: j.id, state: j.state, manifestHash: j.planHash, steps: j.steps, receipt: j.receipt })) });
  }
}
