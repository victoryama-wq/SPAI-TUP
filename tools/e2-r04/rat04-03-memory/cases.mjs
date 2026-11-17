import assert from 'node:assert/strict';
import { MemoryLab } from './memory-lab.mjs';
import { digest, CAPABILITY, selectionStamp } from '../rat04-03-evaluator/evaluator.mjs';
import { baseFixture, authorize, addCopy, copyFor, allCopies, member, atDay } from '../rat04-03-evaluator/fixtures.mjs';

const f = (o = {}) => {
  const x = baseFixture({ independent: true, ...o });
  x.delegations['delegate-evidence'] = { ...x.delegations['delegate-destruction'], capability: 'VIEW_COPY_DESTRUCTION_EVIDENCE' };
  return x;
};
const request = x => ({ actorId: x.sessionPrincipalId, authorizationId: x.selection.authorizationId, copyIds: x.selection.copyIds });
const prepare = (l, op = 'fixture:op') => l.prepare(op, request(l.fixtureSnapshot()));
const start = (l, op) => { const j = prepare(l, op); l.reserve(j.id, l.fixtureSnapshot().sessionPrincipalId, j.manifestHash); return j; };
const lease = l => l.claim(l.inspectForTest().jobs[0].id, 'fixture:worker-1');
const effects = l => l.inspectForTest().objects.reduce((n, o) => n + o.effects, 0);
const obj = (l, id) => l.inspectForTest().objects.find(o => o.key.includes(`fixture-location-${id}|`));
const reject = (fn, re) => assert.throws(fn, re);
const finish = (l, j, actor = l.fixtureSnapshot().sessionPrincipalId) => {
  const token = l.claim(j.id, 'fixture:worker-finish');
  for (const id of j.plan.copyIds) { l.step(j.id, token, id); l.verify(j.id, actor, id); }
  return l.close(j.id, actor);
};
const multi = () => { const x = f(); addCopy(x, copyFor(x.subjects.C, 'V', { members: [member(x.subjects.C)] })); return authorize(x, ['P', 'V']); };
const queryFixture = () => {
  const x = f({ day: 58 });
  allCopies(x)[0].consultations = [{ cycleId: 'C', firstOpenedAt: atDay(57), until: atDay(61), inFlight: 0 }];
  return x;
};
let evidence;
function scenario(label, fixture, run) {
  const original = digest(fixture), lab = new MemoryLab(fixture), before = lab.inspectForTest();
  try { run(lab); assert.equal(digest(fixture), original, 'Constructor/model must not mutate caller fixture'); }
  finally { evidence.push({ label, actor: fixture.sessionPrincipalId, initialClock: fixture.now,
    fixtureDigest: original, before, after: lab.inspectForTest() }); }
}
const definitions = [];
function test(n, scope, run, residual = '') { definitions.push({ id: `DCOPY-${String(n).padStart(2, '0')}`, scope, run, residual }); }

test(5, 'Versiones y réplica simuladas; ninguna constancia de destrucción global', () => {
  const x = multi(); addCopy(x, copyFor(x.subjects.C, 'R', { replicaOf: 'P' })); authorize(x, ['P', 'V']);
  scenario('dos versiones seleccionadas y réplica conservada', x, l => {
    const j = start(l), receipt = finish(l, j); assert.equal(effects(l), 2); assert.equal(obj(l, 'R').present, true);
    assert.equal(receipt.destructionOfAllContent, false); assert(receipt.otherKnownCopyIds.includes('R'));
  });
}, 'Inventario/versiones/réplicas reales y respaldo diferido del proveedor.');
test(10, 'AG/AD, anticipación y vencimiento con selección exacta', () => {
  for (const actor of ['AG', 'AD']) for (const day of [20, 61, 91]) {
    const x = f({ actor, day }); authorize(x, ['I'], actor);
    scenario(`${actor} día ${day}`, x, l => {
      const j = prepare(l); reject(() => l.reserve(j.id, actor, 'hash-distinto'), /NO_VINCULADA/);
      l.reserve(j.id, actor, j.manifestHash); const r = finish(l, j, actor);
      assert.equal(r.selectedResults.length, 1); assert(obj(l, 'P').present); assert.equal(effects(l), 1);
    });
  }
  const x = f({ day: 91 }); x.authorizations = {};
  scenario('vencido sin autorización', x, l => { reject(() => prepare(l), /AUTORIZACION/); assert.equal(effects(l), 0); });
});
test(11, 'Paquete bloqueado sin preservar individual aún en plazo', () => {
  scenario('sólo P', baseFixture(), l => { reject(() => prepare(l), /INDIVIDUAL_PROTEGIDA/); assert.equal(effects(l), 0); assert(obj(l, 'P').present); });
});
test(12, 'Autorización anticipada explícita del miembro', () => {
  const x = baseFixture(); x.authorizations['auth-fixture'].earlyMembers = [member(x.subjects.A)];
  scenario('P y miembro A expresos', x, l => { const j = start(l); finish(l, j); assert.equal(effects(l), 1); });
});
test(13, 'Preservación de I y de su plazo, identidad y relaciones originales', () => {
  scenario('AD retira P, conserva I', f({ actor: 'AD' }), l => {
    const before = l.fixtureSnapshot(), j = start(l); finish(l, j, 'AD');
    assert(obj(l, 'I').present); assert.deepEqual(l.fixtureSnapshot(), before); assert.equal(effects(l), 1);
    l.restoreInMemory('I', 'AD'); assert.equal(l.inspectForTest().activeAssignments.A.generation, 1);
  });
});
test(15, 'Reserva simultánea de P y de I preservada', () => {
  const x = f(), grantP = structuredClone(x.authorizations['auth-fixture']);
  const y = f({ actor: 'AD' }); authorize(y, ['I'], 'AD');
  x.authorizations['auth-I'] = structuredClone(y.authorizations['auth-fixture']);
  scenario('dos trabajos y última copia', x, l => {
    const p = l.prepare('fixture:P', { actorId: 'AG', authorizationId: 'auth-fixture', copyIds: ['P'] });
    const i = l.prepare('fixture:I', { actorId: 'AD', authorizationId: 'auth-I', copyIds: ['I'] });
    l.reserve(p.id, 'AG', p.manifestHash);
    reject(() => l.reserve(i.id, 'AD', i.manifestHash), /RESERVA_EN_CONFLICTO/);
    finish(l, p, 'AG'); assert(obj(l, 'I').present); assert.equal(effects(l), 1);
    assert.deepEqual(l.fixtureSnapshot().authorizations['auth-fixture'], grantP);
  });
});
test(16, 'Capacidad específica, no EDIT/PURGE/consulta/recuperación', () => {
  for (const cap of [CAPABILITY, 'EDIT', 'PURGE', 'READ_PRIVATE', 'RESTORE']) {
    const x = f({ actor: 'AD' }); x.delegations['delegate-destruction'].capability = cap;
    scenario(cap, x, l => { if (cap === CAPABILITY) finish(l, start(l), 'AD'); else reject(() => prepare(l), /DELEGACION|AMBITO/); assert.equal(effects(l), cap === CAPABILITY ? 1 : 0); });
  }
  for (const role of ['COORDINACION_ACADEMICA', 'CUSTOM']) {
    const x = f({ actor: 'AD' }); x.principals.AD.role = role;
    scenario(role, x, l => { reject(() => prepare(l), /DELEGACION|AMBITO/); assert.equal(effects(l), 0); });
  }
  const noDetails = f({ actor: 'AD' }); delete noDetails.delegations['delegate-evidence'];
  scenario('destrucción no concede detalle privado automáticamente', noDetails, l => {
    reject(() => prepare(l), /CONSULTA_NO_AUTORIZADA/); assert.equal(l.inspectForTest().jobs.length, 0);
  });
});
test(17, 'Ámbito completo y consulta de resultados restringida', () => {
  const x = f({ actor: 'AD' }); x.subjects.C.scopes.push('DER');
  scenario('paquete ADM/DER', x, l => { reject(() => prepare(l), /AMBITO/); assert.equal(effects(l), 0); });
  const y = f(); y.principals.AD.scopes = [];
  scenario('otra sesión conoce jobId', y, l => { const j = start(l); reject(() => l.job(j.id, 'AD'), /AMBITO/); finish(l, j); });
});
test(18, 'Revocación, expiración y cambio de permisos antes de confirmar o despachar', () => {
  for (const stage of ['antes-reserva', 'antes-despacho']) for (const cause of ['revocación', 'expiración']) {
    scenario(`${stage}/${cause}`, f({ actor: 'AD' }), l => {
      const j = prepare(l); let token;
      if (stage === 'antes-despacho') { l.reserve(j.id, 'AD', j.manifestHash); token = l.claim(j.id, 'fixture:worker-1'); }
      if (cause === 'revocación') l.inject('REVOKE', { id: 'delegate-destruction' });
      else l.inject('CLOCK', { now: atDay(366) });
      reject(() => token ? l.step(j.id, token, 'P') : l.reserve(j.id, 'AD', j.manifestHash), /AUTORIZACION|CERCA/);
      reject(() => l.claim(j.id, 'fixture:worker-2'), /AUTORIZACION/); assert.equal(effects(l), 0);
    });
  }
});
test(19, 'Motivo, confirmación, selección y actor de contexto ficticio', () => {
  for (const mutation of ['reason', 'confirmed', 'selection', 'principalId']) {
    const x = f(); const g = x.authorizations['auth-fixture'];
    g[mutation] = ({ reason: '', confirmed: false, selection: [], principalId: 'AD' })[mutation];
    scenario(mutation, x, l => { reject(() => prepare(l), /CONFIRMACION|SELECCION|AUTORIZACION/); assert.equal(effects(l), 0); });
  }
}, 'Identidad autenticada de servidor y ausencia de preselección en UI no se prueban en un contexto ficticio.');
test(21, 'Misma operación tras respuesta administrativa perdida, un solo trabajo y recibo', () => {
  scenario('respuesta de cierre ignorada', f(), l => {
    const j = start(l); finish(l, j); const again = prepare(l);
    assert.equal(again.id, j.id); assert.equal(l.inspectForTest().jobs.length, 1); assert.equal(effects(l), 1);
    assert.deepEqual(l.close(j.id, 'AG'), again.receipt);
  });
});
test(22, 'Payload distinto rechazado; intención activa equivalente no se duplica', () => {
  scenario('mismo op y nuevo op equivalente', f(), l => {
    const j = prepare(l);
    reject(() => l.prepare('fixture:op', { actorId: 'AG', authorizationId: 'auth-fixture', copyIds: ['I'] }), /OTROS_PARAMETROS/);
    reject(() => prepare(l, 'fixture:equivalent'), /INTENCION_ACTIVA/);
    const grant = l.fixtureSnapshot().authorizations['auth-fixture']; grant.reason = 'otro motivo'; l.inject('GRANT', { id: 'auth-fixture', grant });
    reject(() => prepare(l), /OTROS_PARAMETROS/); assert.equal(l.inspectForTest().jobs.length, 1); assert.equal(effects(l), 0);
    assert(j.manifestHash);
  });
});
test(23, 'Interrupción entre lotes; reconstrucción sólo desde checkpoint en memoria', () => {
  scenario('recrear trabajador/modelo sin reconstruir manifiesto', multi(), l => {
    const j = start(l), token = lease(l); l.step(j.id, token, 'P'); l.verify(j.id, 'AG', 'P');
    const resumed = MemoryLab.resumeInMemory(l.checkpointInMemory()); resumed.inject('CLOCK', { now: atDay(61.001) });
    const t = resumed.claim(j.id, 'fixture:worker-2'); assert.equal(resumed.job(j.id, 'AG').manifestHash, j.manifestHash);
    resumed.step(j.id, t, 'P'); assert.equal(effects(resumed), 1);
    resumed.step(j.id, t, 'V'); resumed.verify(j.id, 'AG', 'V'); resumed.close(j.id, 'AG');
    assert.equal(effects(resumed), 2); evidence.push({ label: 'checkpoint RAM reanudado', after: resumed.inspectForTest() });
  });
}, 'No acredita reinicio de proceso/equipo ni persistencia duradera.');
test(24, 'Respuesta perdida antes/después: mantener incertidumbre y reserva, nunca reenvío automático', () => {
  for (const fault of ['LOSS_AFTER', 'LOST_BEFORE']) scenario(fault, f(), l => {
    const j = start(l), t = lease(l); l.step(j.id, t, 'P', fault);
    l.inject('CLOCK', { now: atDay(61.001) }); const t2 = l.claim(j.id, 'fixture:worker-2');
    reject(() => l.step(j.id, t2, 'P'), /VERIFICAR_SIN_REDESPACHAR/); reject(() => l.close(j.id, 'AG'), /SIN_VERIFICACION/);
    assert(Object.keys(l.inspectForTest().locks).length > 0);
    const s = l.verify(j.id, 'AG', 'P');
    if (fault === 'LOSS_AFTER') { assert.equal(s.state, 'DESTRUIDA_VERIFICADA_SIMULADA'); l.close(j.id, 'AG'); assert.equal(effects(l), 1); }
    else { assert.equal(s.state, 'RESULTADO_INCIERTO'); assert.equal(effects(l), 0); assert(Object.keys(l.inspectForTest().locks).length); }
  });
  scenario('incertidumbre suspende siguientes copias del lote', multi(), l => {
    const j = start(l), t = lease(l); l.step(j.id, t, 'P', 'LOST_BEFORE');
    reject(() => l.step(j.id, t, 'V'), /VERIFICAR_SIN_REDESPACHAR/); assert.equal(effects(l), 0);
  });
}, 'Verificación real y durabilidad de reservas pendientes de infraestructura.');
test(25, 'Fallo probado sin efecto permite reintento exacto', () => {
  scenario('certeza sin efecto', f(), l => {
    const j = start(l), t = lease(l), first = l.step(j.id, t, 'P', 'FAIL_NO_EFFECT');
    assert.equal(effects(l), 0); assert.equal(l.verify(j.id, 'AG', 'P').state, 'FALLO_SIN_EFECTO');
    l.step(j.id, t, 'P'); l.verify(j.id, 'AG', 'P'); l.close(j.id, 'AG');
    assert.equal(effects(l), 1); assert.equal(l.job(j.id, 'AG').steps.P.stepId, first.stepId); assert.equal(l.job(j.id, 'AG').steps.P.attempts, 2);
  });
});
test(26, 'Dos ejecutores, cerca y lease vencido en intercalados controlados', async () => {
  scenario('worker 1 / worker 2 / respuesta worker obsoleto', f(), l => {
    const j = start(l), t1 = l.claim(j.id, 'fixture:worker-1');
    reject(() => l.claim(j.id, 'fixture:worker-2'), /OCUPADO/);
    l.inject('CLOCK', { now: atDay(61.001) }); const t2 = l.claim(j.id, 'fixture:worker-2');
    reject(() => l.step(j.id, t1, 'P'), /CERCA_OBSOLETA/);
    l.step(j.id, t2, 'P', 'LOSS_AFTER'); l.inject('CLOCK', { now: atDay(61.002) }); const t3 = l.claim(j.id, 'fixture:worker-1');
    reject(() => l.step(j.id, t3, 'P'), /VERIFICAR_SIN_REDESPACHAR/);
    l.verify(j.id, 'AG', 'P'); l.close(j.id, 'AG'); assert.equal(effects(l), 1);
  });
  const fixture = f(), lab = new MemoryLab(fixture), before = lab.inspectForTest(), j = start(lab);
  const races = await Promise.allSettled(['fixture:worker-A', 'fixture:worker-B'].map(async worker => {
    await Promise.resolve(); const t = lab.claim(j.id, worker);
    await Promise.resolve(); lab.step(j.id, t, 'P'); return t;
  }));
  assert.equal(races.filter(r => r.status === 'fulfilled').length, 1);
  assert.match(races.find(r => r.status === 'rejected').reason.message, /EJECUTOR_OCUPADO/);
  lab.verify(j.id, 'AG', 'P'); lab.close(j.id, 'AG'); assert.equal(effects(lab), 1);
  evidence.push({ label: 'dos tareas async concurrentes Promise.allSettled, memoria compartida', actor: 'AG',
    initialClock: fixture.now, fixtureDigest: digest(fixture), before, after: lab.inspectForTest(),
    outcomes: races.map(r => r.status === 'fulfilled' ? { status: r.status, token: r.value.token } : { status: r.status, reason: r.reason.message }) });
}, 'Intercalado de dos trabajadores en un solo proceso; no lease ni transacción distribuida.');
test(27, 'Revocar antes/después de un despacho; efecto previo no se revierte', () => {
  for (const after of [false, true]) {
    const x = multi(); authorize(x, ['P', 'V'], 'AD');
    scenario(after ? 'revocar después' : 'revocar antes', x, l => {
      const j = start(l), t = lease(l); if (after) l.step(j.id, t, 'P');
      l.inject('REVOKE', { id: 'delegate-destruction' }); reject(() => l.step(j.id, t, after ? 'V' : 'P'), /AUTORIZACION/);
      assert.equal(effects(l), after ? 1 : 0); assert(obj(l, 'V').present);
      if (after) assert.equal(Object.values(l.inspectForTest().provider)[0].authorizedActor.id, 'AD');
      assert.equal(l.inspectForTest().jobs[0].state, 'SUSPENDIDO_AUTORIZACION');
    });
  }
});
test(28, 'Restauración gana: plan viejo no afecta asignación activa', () => {
  const x = f(); authorize(x, ['I']);
  scenario('restaurar antes de reserva', x, l => {
    const j = prepare(l); l.restoreInMemory('I', 'AG'); const active = l.inspectForTest().activeAssignments;
    reject(() => l.reserve(j.id, 'AG', j.manifestHash), /RESTAURADA|GENERACION|CATALOGO/);
    assert.deepEqual(l.inspectForTest().activeAssignments, active); assert.equal(effects(l), 0);
  });
});
test(29, 'Reserva gana: restauración bloqueada antes de crear activa', () => {
  const x = f(); authorize(x, ['I']);
  scenario('reserva persistente tras vencimiento de lease', x, l => {
    const j = start(l); lease(l); l.inject('CLOCK', { now: atDay(62) });
    reject(() => l.restoreInMemory('I', 'AG'), /RESTAURACION_BLOQUEADA/); assert.deepEqual(l.inspectForTest().activeAssignments, {});
    assert.equal(l.job(j.id, 'AG').reserved, true);
  });
});
test(30, 'Tarea g1 no afecta restaurada ni baja g2 en identidad visible reutilizada', () => {
  const x = f(); authorize(x, ['I']);
  scenario('cambio de generación después de restaurar', x, l => {
    const j = prepare(l); l.restoreInMemory('I', 'AG');
    l.inject('SUBJECT', { id: 'A', patch: { generation: 2, state: 'REMOVED' } });
    l.inject('NEW_GENERATION', { id: 'I' });
    reject(() => l.reserve(j.id, 'AG', j.manifestHash), /AUTORIZACION|GENERACION|CATALOGO/);
    assert.equal(effects(l), 0); assert.equal(l.inspectForTest().activeAssignments.A.generation, 1);
    assert(l.inspectForTest().objects.some(o => o.key.endsWith('fixture-location-I|2') && o.present && !o.effects));
  });
  scenario('aceptación g1 diferida no retarget a g2', x, l => {
    const j = start(l), t = lease(l); l.step(j.id, t, 'I', 'DEFERRED');
    l.inject('NEW_GENERATION', { id: 'I' });
    reject(() => l.inject('SETTLE_DEFERRED', { jobId: j.id, id: 'I' }), /GENERACION_DIFERIDA/);
    reject(() => l.verify(j.id, 'AG', 'I'), /CATALOGO/);
    assert.equal(effects(l), 0); assert(l.inspectForTest().objects.every(o => o.present));
  });
});
test(31, 'Contenido, generación y derivado nuevos invalidan antes/después del primer lote', () => {
  for (const after of [false, true]) for (const mutation of ['PAYLOAD', 'COPY', 'DERIVED']) {
    scenario(`${after ? 'parcial' : 'sin efectos'}/${mutation}`, multi(), l => {
      const j = start(l), t = lease(l); if (after) { l.step(j.id, t, 'P'); l.verify(j.id, 'AG', 'P'); }
      if (mutation === 'PAYLOAD') l.inject('PAYLOAD', { id: 'V', payload: 'fixture-changed-payload' });
      if (mutation === 'COPY') l.inject('COPY', { id: 'V', patch: { storageGeneration: 2 } });
      if (mutation === 'DERIVED') l.inject('DERIVED', { copy: copyFor(l.fixtureSnapshot().subjects.C, 'T') });
      reject(() => l.step(j.id, t, 'V'), /CONTENIDO|AUTORIZACION|CATALOGO|INVENTARIO/);
      assert.equal(effects(l), after ? 1 : 0); assert.equal(l.job(j.id, 'AG').manifestHash, j.manifestHash); assert(obj(l, 'V').present);
    });
  }
});
test(32, 'Aceptado diferido no equivale a ausencia verificada', () => {
  scenario('aceptado, verificar, completar efecto original, verificar', f(), l => {
    const j = start(l), t = lease(l); l.step(j.id, t, 'P', 'DEFERRED');
    assert.equal(l.verify(j.id, 'AG', 'P').state, 'RESULTADO_INCIERTO'); reject(() => l.close(j.id, 'AG'), /SIN_VERIFICACION/);
    l.inject('SETTLE_DEFERRED', { jobId: j.id, id: 'P' }); l.verify(j.id, 'AG', 'P'); l.close(j.id, 'AG');
    assert.equal(effects(l), 1); assert.equal(l.job(j.id, 'AG').steps.P.attempts, 1);
  });
}, 'Aceptación/constancias del proveedor real no verificadas.');
test(33, '403/404/credencial simulados no son prueba de ausencia', () => {
  for (const code of ['403', '404_WRONG_NAMESPACE', 'NO_READ_PERMISSION']) scenario(code, f(), l => {
    const j = start(l), t = lease(l); l.step(j.id, t, 'P'); l.inject('READ_FAULT', { id: 'P', code });
    assert.equal(l.verify(j.id, 'AG', 'P').state, 'RESULTADO_INCIERTO'); reject(() => l.close(j.id, 'AG'), /LECTURA/);
    l.inject('READ_FAULT', { id: 'P', code: null }); l.verify(j.id, 'AG', 'P'); l.close(j.id, 'AG'); assert.equal(effects(l), 1);
  });
}, 'IAM, errores y verificación del almacenamiento real pendientes.');
test(34, 'Ausencia previa con evidencia independiente no se atribuye al trabajo', () => {
  scenario('ausencia exacta comprobada por fixture', f(), l => {
    l.inject('PRIOR_ABSENCE', { id: 'P' }); const j = start(l);
    l.verify(j.id, 'AG', 'P'); const r = l.close(j.id, 'AG');
    assert.equal(r.selectedResults[0].result, 'AUSENCIA_PREVIA_VERIFICADA_SIMULADA'); assert.equal(effects(l), 0);
  });
}, 'Prueba independiente real de ausencia y cobertura física no disponibles.');
test(35, 'Cierre sólo con todas las seleccionadas verificadas; remanentes identificados', () => {
  scenario('P listo, V pendiente, I preservada', multi(), l => {
    const j = start(l), t = lease(l); l.step(j.id, t, 'P'); l.verify(j.id, 'AG', 'P');
    reject(() => l.close(j.id, 'AG'), /SIN_VERIFICACION/); assert(obj(l, 'I').present); assert(obj(l, 'V').present);
    l.step(j.id, t, 'V'); l.verify(j.id, 'AG', 'V'); const r = l.close(j.id, 'AG');
    assert.equal(r.selectedResults.length, 2); assert(r.preservedCopyIds.includes('I')); assert.equal(r.destructionOfAllContent, false);
  });
}, 'Presentación de estados en UI y cobertura de remanentes reales pendientes.');
test(36, 'Inmutable/ilegible/llave compartida bloquea el modelo', () => {
  for (const patch of [{ immutable: true }, { accessible: false }, { sharedKeyOnly: true }]) {
    const x = f(); Object.assign(allCopies(x)[0], patch);
    scenario(JSON.stringify(patch), x, l => { reject(() => prepare(l), /METODO|INACCESIBLE/); assert.equal(effects(l), 0); });
  }
}, 'Métodos de custodia y almacenamiento real no probados.');
test(37, 'Fallo al registrar recibo después del efecto: intención conserva causalidad', () => {
  scenario('commit administrativo fallido', f(), l => {
    const j = start(l), t = lease(l); l.step(j.id, t, 'P', 'CRASH_AFTER');
    assert.equal(l.job(j.id, 'AG').steps.P.state, 'DESPACHADA');
    const resumed = MemoryLab.resumeInMemory(l.checkpointInMemory()); resumed.inject('CLOCK', { now: atDay(62) });
    const t2 = resumed.claim(j.id, 'fixture:worker-2'); reject(() => resumed.step(j.id, t2, 'P'), /VERIFICAR_SIN_REDESPACHAR/);
    resumed.verify(j.id, 'AG', 'P'); const r = resumed.close(j.id, 'AG'); assert.equal(r.actor.id, 'AG'); assert.equal(effects(resumed), 1);
    evidence.push({ label: 'recuperación administrativa RAM', after: resumed.inspectForTest() });
  });
}, 'Atomicidad/durabilidad del ledger y fallos de persistencia reales pendientes.');
test(39, 'Constancia SIMULADA mínima, no respaldo del payload destruido', () => {
  scenario('proyección mínima', f(), l => {
    const j = start(l), r = finish(l, j), json = JSON.stringify({ r, trace: l.inspectForTest() });
    assert(!json.includes('fictitious-bytes:')); assert.equal(r.label, 'SIMULADA'); assert.equal(r.realDestructionCertificate, false);
    assert(r.reason); assert(r.actor.name); assert(r.manifestHash); assert(r.at);
  });
});
test(40, 'Actor histórico preservado; consulta de recibo exige permiso actual', () => {
  const x = f({ actor: 'AD' }); x.principals.AC = { role: 'ADMIN_OPERATIVO', active: true, scopes: ['ADM'], summaryAllowed: true };
  scenario('revocación posterior y sesión consultora distinta', x, l => {
    const j = start(l); finish(l, j, 'AD'); l.inject('PRINCIPAL_OFF', { id: 'AD' });
    const r = l.job(j.id, 'AG').receipt; assert.equal(r.actor.id, 'AD'); reject(() => l.job(j.id, 'AD'), /NO_AUTORIZADA/);
    reject(() => l.job(j.id, 'AC'), /NO_AUTORIZADA/);
    assert.deepEqual(Object.keys(l.summary(j.id, 'AC')).sort(), ['id', 'label', 'state']);
  });
});
test(41, 'Cancelar sin despacho libera; resultado incierto conserva barrera', () => {
  scenario('cancelación segura', f(), l => { const j = start(l); l.cancel(j.id, 'AG'); assert.equal(Object.keys(l.inspectForTest().locks).length, 0); assert.equal(effects(l), 0); });
  scenario('no cancelar efecto incierto', f(), l => {
    const j = start(l), t = lease(l); l.step(j.id, t, 'P', 'LOSS_AFTER'); reject(() => l.cancel(j.id, 'AG'), /NO_CANCELAR/);
    assert(Object.keys(l.inspectForTest().locks).length > 0); assert.equal(effects(l), 1);
  });
});
test(42, 'Seguimientos de ID/matrícula/retiro externo conservados, no atendidos', () => {
  for (const destination of [false, true]) {
    const x = f(); allCopies(x)[0].followups = ['ID', 'MATRICULA', 'RETIRO'].map(id => ({ id, pending: true,
      ...(destination ? { preservationRef: `fixture-followup:${id}`, destinationVerified: true } : {}) }));
    scenario(destination ? 'destino explícito' : 'sin destino', x, l => {
      const before = l.fixtureSnapshot(); if (!destination) reject(() => prepare(l), /SEGUIMIENTO_SIN_DESTINO/);
      else { finish(l, start(l)); assert.deepEqual(l.fixtureSnapshot(), before); }
      assert.equal(effects(l), destination ? 1 : 0);
    });
  }
});
test(44, 'Cerrar admisión, drenar ticket, no entregar página vieja', () => {
  scenario('consulta abierta y página en vuelo', queryFixture(), l => {
    const ticket = l.beginRead('P', 'AG'), j = start(l), t = lease(l);
    assert.equal(l.job(j.id, 'AG').state, 'DRENANDO'); reject(() => l.beginRead('P', 'AG'), /BARRERA/);
    reject(() => l.step(j.id, t, 'P'), /DRENAJE/); reject(() => l.finishRead(ticket), /OBSOLETA/);
    l.drain(j.id, 'AG'); l.step(j.id, t, 'P'); l.verify(j.id, 'AG', 'P'); l.close(j.id, 'AG'); assert.equal(effects(l), 1);
    assert.equal(l.fixtureSnapshot().inventory.pages[0].copies[0].consultations[0].until, atDay(61));
  });
}, 'UI, pestañas, cachés y lectores privilegiados reales no probados.');
test(46, 'Cancelar no renueva consulta; frontera exacta del vencimiento', () => {
  for (const expired of [false, true]) scenario(expired ? 'ventana vencida' : 'ventana válida', queryFixture(), l => {
    const j = start(l); if (expired) l.inject('CLOCK', { now: atDay(61) }); l.cancel(j.id, 'AG');
    if (expired) reject(() => l.beginRead('P', 'AG'), /VENCIDA/);
    else assert(l.finishRead(l.beginRead('P', 'AG')).simulation);
    assert.equal(l.fixtureSnapshot().inventory.pages[0].copies[0].consultations[0].until, atDay(61)); assert.equal(effects(l), 0);
  });
});
test(47, 'Sin efecto sobre plazas/ciclos operativos; último histórico protegido', () => {
  scenario('sólo copia retirada', f(), l => { const before = l.inspectForTest().operationalCycles; finish(l, start(l)); assert.deepEqual(l.inspectForTest().operationalCycles, before); });
  for (const patch of [{ operational: true }, { protectedLast: true }]) {
    const x = f(); Object.assign(x.subjects.C, patch);
    scenario(JSON.stringify(patch), x, l => { reject(() => prepare(l), /CICLO_PROTEGIDO/); assert.equal(effects(l), 0); });
  }
}, 'No integra selector/UI ni comando real de creación; no reabre R02.');
test(48, 'Lector sin barrera o URL no revocable impide iniciar', () => {
  for (const patch of [{ readerBarrier: 'NONE' }, { unrevocableUrl: true }]) {
    const x = f(); Object.assign(allCopies(x)[0], patch);
    scenario(JSON.stringify(patch), x, l => { reject(() => prepare(l), /LECTOR_NO_COORDINADO/); assert.equal(effects(l), 0); });
  }
}, 'Cobertura de todas las rutas/lectores/URLs desplegados pendiente.');
test(50, 'Laboratorio fijo sin modo real ni certificado real', () => {
  scenario('constancia del modelo', f(), l => {
    const j = start(l), r = finish(l, j); assert.equal(r.label, 'SIMULADA'); assert.equal(r.realDestructionCertificate, false);
    reject(() => l.inject('REAL_STORAGE'), /NO_ADMITIDA/); assert(Object.isFrozen(l.job(j.id, 'AG').plan));
  });
  assert.throws(() => new MemoryLab({ ...f(), adapter: 'real' }), /CAPACIDAD_NO_ADMITIDA/);
});

export async function runCases() {
  const results = [];
  for (const d of definitions) {
    evidence = [];
    try { await d.run(); results.push({ id: d.id, result: 'PASS_SIMULADO', scope: d.scope, residual: d.residual, evidence }); }
    catch (e) { results.push({ id: d.id, result: 'FAIL', scope: d.scope, residual: d.residual, error: e.stack, evidence }); }
  }
  return results;
}

export function example() {
  const lab = new MemoryLab(multi()), j = start(lab), token = lease(lab);
  lab.step(j.id, token, 'P', 'LOSS_AFTER'); const uncertainSnapshot = lab.inspectForTest();
  lab.verify(j.id, 'AG', 'P'); lab.step(j.id, token, 'V'); lab.verify(j.id, 'AG', 'V');
  const receipt = lab.close(j.id, 'AG');
  return { label: 'SIMULADA', plan: j.plan, manifestHash: j.manifestHash, uncertainSnapshot, receipt, final: lab.inspectForTest() };
}
