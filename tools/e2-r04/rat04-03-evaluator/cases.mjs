import assert from 'node:assert/strict';
import { evaluateSimulation as evaluate, STATUS, digest, selectionStamp } from './evaluator.mjs';
import { baseFixture, allCopies, addCopy, copyFor, member, authorize, atDay, DAY } from './fixtures.mjs';

// All expectations originate in DCOPY-01..50. No executor, server, UI or provider test is implied.
const cases = [];
const caseOf = (id, scope, check, remaining = '') => cases.push({ id: `DCOPY-${id.toString().padStart(2, '0')}`, scope, remaining, check });
const row = (result, id = 'P') => result.copies.find(c => c.copyId === id);
const has = (result, code) => [...result.globalReasons, ...result.copies.flatMap(c => c.causes)].some(r => r.code === code);
const blocked = (result, code) => { assert.ok(has(result, code), `Falta causa ${code}`); assert.equal(result.summary.eligible, 0); };
const eligible = (result, id = 'P') => { assert.equal(row(result, id)?.status, STATUS.eligible); assert.equal(result.destructionAllowed, false); };
const grant = f => f.authorizations['auth-fixture'];
const frozenStates = value => value && typeof value === 'object'
  ? [Object.isFrozen(value), ...Object.values(value).flatMap(frozenStates)] : [];
const evaluateTracked = (fixture, evidence) => {
  const before = structuredClone(fixture), beforeDigest = digest(fixture);
  const beforeFrozen = frozenStates(fixture);
  const result = evaluate(fixture);
  assert.deepEqual(fixture, before, 'El evaluador alteró el fixture');
  assert.deepEqual(frozenStates(fixture), beforeFrozen, 'El evaluador congeló un objeto del fixture');
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.copies));
  assert.equal(result.executionCapability, false);
  assert.equal(result.certificateOfDestruction, false);
  evidence.push({ fixture: structuredClone(fixture), beforeDigest, afterDigest: digest(fixture), result });
  return result;
};

caseOf(1, 'IDs distintos con igual hash y selección exacta.', e => {
  const f = baseFixture({ independent: true }); const copies = allCopies(f);
  const replica = structuredClone(copies[1]); replica.copyId = 'R'; replica.locationId = 'fixture-location-R'; replica.replicaOf = 'I'; addCopy(f, replica);
  copies[0].contentDigest = replica.contentDigest; copies[0].verification.observedDigest = replica.contentDigest;
  authorize(f); const r = evaluateTracked(f, e); eligible(r);
  assert.deepEqual(r.inventory.copies.map(c => c.copyId), ['P', 'I', 'R']); assert.equal(r.copies.length, 1); assert.deepEqual(r.retainedCopyIds, ['I', 'R']);
});
caseOf(2, 'Paginación ficticia completa, derivado inverso y temporal en última página.', e => {
  const f = baseFixture({ independent: true });
  const temp = copyFor(f.subjects.A, 'T', { kind: 'TEMPORARY', derivedFrom: 'P' });
  f.inventory.pages[0].next = 'LAST'; f.inventory.pages.push({ cursor: 'LAST', next: null, status: 'OK', copies: [temp] }); f.inventory.expectedCount++;
  const r = evaluateTracked(f, e); eligible(r); assert.deepEqual(r.inventory.pagesVisited, ['START', 'LAST']); assert.ok(r.retainedCopyIds.includes('T'));
}, 'No rastrea colecciones reales ni descubre automáticamente subcolecciones/globales: evalúa el censo ficticio provisto.');
caseOf(3, 'Página fallida, corte de capacidad y cobertura desconocida impiden elegibilidad.', e => {
  for (const variant of ['page', 'capacity', 'coverage']) {
    const f = baseFixture({ independent: true });
    if (variant === 'page') { f.inventory.pages[0].next = 'MISSING'; }
    if (variant === 'capacity') f.inventory.capacityCut = true;
    if (variant === 'coverage') f.inventory.coverage.backups = 'UNKNOWN';
    blocked(evaluateTracked(f, e), variant === 'coverage' ? 'COBERTURA_DESCONOCIDA' : 'INVENTARIO_INCOMPLETO');
  }
}, 'Lecturas y cortes simulados como hechos de entrada; sin fallos de almacenamiento real.');
caseOf(4, 'Huella incoherente, generación ausente y namespace contradictorio.', e => {
  for (const variant of ['hash', 'generation', 'namespace', 'metadata']) {
    const f = baseFixture({ independent: true }), p = allCopies(f)[0];
    if (variant === 'hash') p.verification.observedDigest = digest('wrong');
    if (variant === 'generation') delete p.storageGeneration;
    if (variant === 'namespace') p.namespace = 'fixture:other';
    if (variant === 'metadata') delete p.verification.referenceId;
    authorize(f); blocked(evaluateTracked(f, e), variant === 'hash' ? 'INTEGRIDAD_NO_VERIFICADA' : variant === 'metadata' ? 'EVIDENCIA_INTEGRIDAD_INCOMPLETA' : 'IDENTIDAD_INVALIDA');
  }
});
caseOf(5, 'Versiones y réplica permanecen identificadas al seleccionar un solo ejemplar.', e => {
  const f = baseFixture({ independent: true }), i = allCopies(f)[1];
  addCopy(f, { ...structuredClone(i), copyId: 'V2', storageGeneration: 2 });
  addCopy(f, { ...structuredClone(i), copyId: 'R', locationId: 'fixture-replica', replicaOf: 'I' });
  const r = evaluateTracked(f, e); eligible(r); assert.ok(r.retainedCopyIds.includes('V2')); assert.ok(r.retainedCopyIds.includes('R')); assert.equal(r.certificateOfDestruction, false);
}, 'No ejecuta destrucción total ni consulta versiones de un proveedor.');
caseOf(6, 'Checkpoint con contenido protegido: se inventaría, pero no se vuelve objetivo elegible.', e => {
  const f = baseFixture({ independent: true }); const cp = addCopy(f, copyFor(f.subjects.A, 'CP', { kind: 'PROTECTED_CHECKPOINT', protectedEvidence: true }));
  const r = evaluateTracked(f, e); eligible(r); assert.ok(r.retainedCopyIds.includes(cp.copyId));
  authorize(f, [cp.copyId]); blocked(evaluateTracked(f, e), 'EVIDENCIA_PROTEGIDA');
});
caseOf(7, 'Custodio y cobertura desconocidos quedan explícitos; nunca se habilita ejecución real.', e => {
  const f = baseFixture({ independent: true }); f.custodians['local-simulation'].coverage = 'UNKNOWN';
  blocked(evaluateTracked(f, e), 'CUSTODIA_NO_ADMITIDA');
}, 'No existe un comando real de autorización/ejecución: sólo se evalúa su precondición.');
caseOf(8, 'Días 89/90/91: vencimiento individual exacto sin autorización ni efectos.', e => {
  for (const day of [89, 90, 91]) {
    const f = baseFixture({ independent: true, day }); authorize(f, ['I']); delete f.authorizations;
    const r = evaluateTracked(f, e); blocked(r, 'AUTORIZACION_NO_VIGENTE'); assert.equal(row(r, 'I').retention.expired, day >= 90);
  }
});
caseOf(9, 'Días 59/60/61 desde retiro y fecha faltante/ambigua; reintento no cambia reloj.', e => {
  for (const day of [60, 61, 62]) {
    const f = baseFixture({ independent: true, day }); delete f.authorizations;
    const r = evaluateTracked(f, e); blocked(r, 'AUTORIZACION_NO_VIGENTE'); assert.equal(row(r).retention.expired, day >= 61);
    assert.deepEqual(r, evaluateTracked(f, e));
  }
  for (const variant of ['missing', 'ambiguous']) {
    const f = baseFixture({ independent: true });
    if (variant === 'missing') delete f.subjects.C.startAt; else f.subjects.C.dateAmbiguous = true;
    blocked(evaluateTracked(f, e), 'FECHA_CONTRACTUAL_INVALIDA');
  }
}, 'Reintentos de función pura, no recargas de una UI o trabajos persistidos.');
caseOf(10, 'AG y auxiliar específico, antes y después del plazo, para A y P.', e => {
  for (const actor of ['AG', 'AD']) for (const day of [20, 100]) for (const id of ['I', 'P']) {
    const f = baseFixture({ independent: true, actor, day }); authorize(f, [id], actor);
    eligible(evaluateTracked(f, e), id);
  }
}, 'Autorizaciones de fixture, no autenticación/servidor ni acto administrativo real.');
caseOf(11, 'Paquete día 61 no compromete la única individual con 29 días restantes.', e => {
  const f = baseFixture(); const r = evaluateTracked(f, e); blocked(r, 'INDIVIDUAL_PROTEGIDA'); assert.equal(row(r).retention.expired, true);
  assert.equal(Date.parse(atDay(90)) - Date.parse(f.now), 29 * DAY);
});
caseOf(12, 'Anticipación expresa ligada al miembro exacto; versión distinta no autoriza.', e => {
  const f = baseFixture(); grant(f).earlyMembers = [member(f.subjects.A)]; eligible(evaluateTracked(f, e));
  grant(f).earlyMembers[0].generation = 2; blocked(evaluateTracked(f, e), 'INDIVIDUAL_PROTEGIDA');
});
caseOf(13, 'Copia independiente verificada preservada y plazo original conservado.', e => {
  const f = baseFixture({ independent: true, actor: 'AD' }); const r = evaluateTracked(f, e); eligible(r);
  assert.equal(row(r).preservation[0].copyId, 'I'); assert.equal(row(r).preservation[0].recoverableUntil, atDay(90));
  assert.equal(row(r).preservation[0].reservationRequired, true); assert.deepEqual(r.retainedCopyIds, ['I']);
}, 'No destruye P, no reserva I ni ejecuta consulta/recuperación desde I.');
caseOf(14, 'Reemplazo incompleto, inaccesible, incompatible, seleccionado o reclamado no preserva.', e => {
  for (const variant of ['incomplete', 'inaccessible', 'route', 'selected', 'reserved', 'policy']) {
    const f = baseFixture({ independent: true }), i = allCopies(f)[1];
    if (variant === 'incomplete') i.members = [];
    if (variant === 'inaccessible') i.accessible = false;
    if (variant === 'route') i.recoveryRoute = 'UNKNOWN';
    if (variant === 'selected') authorize(f, ['P', 'I']);
    if (variant === 'reserved') i.reservedByOther = true;
    if (variant === 'policy') i.accessPolicy = 'fixture-public';
    const r = evaluateTracked(f, e); assert.equal(row(r).status, STATUS.blocked); assert.ok(has(r, 'INDIVIDUAL_PROTEGIDA'));
  }
}, 'La reserva se detecta en el snapshot ficticio; no acredita exclusión concurrente DCOPY-15.');
caseOf(16, 'Sólo AG/auxiliar específicamente delegado; EDIT/PURGE/consulta/recuperación no equivalen.', e => {
  for (const capability of ['VIEW_COPY_DESTRUCTION_SUMMARY', 'RESTORE_ASSIGNMENT', 'EDIT', 'PURGE']) {
    const f = baseFixture({ independent: true, actor: 'AD' }); f.delegations['delegate-destruction'].capability = capability;
    const r = evaluateTracked(f, e); blocked(r, 'DELEGACION_ESPECIFICA_REQUERIDA'); assert.equal(r.inventory, null);
  }
  for (const role of ['COORDINACION_ACADEMICA', 'CUSTOM']) {
    const f = baseFixture({ independent: true }); f.principals.AG.role = role;
    const r = evaluateTracked(f, e); blocked(r, 'DELEGACION_ESPECIFICA_REQUERIDA'); assert.equal(r.inventory, null);
  }
  eligible(evaluateTracked(baseFixture({ independent: true, actor: 'AD' }), e));
}, 'No prueba Rules, endpoints ni concesión real de capacidades.');
caseOf(17, 'Paquete de dos ámbitos frente a auxiliar de uno: denegación sin detalles ajenos.', e => {
  const f = baseFixture({ independent: true, actor: 'AD' }); f.subjects.C.scopes = ['ADM', 'DER'];
  const r = evaluateTracked(f, e); blocked(r, 'AMBITO_NO_AUTORIZADO'); assert.equal(r.inventory, null); assert.deepEqual(r.copies, []);
}, 'Frontera de salida del evaluador puro; no seguridad de un servicio desplegado.');
caseOf(18, 'Revocación y frontera de expiración entre dos evaluaciones.', e => {
  for (const variant of ['revoke', 'expire']) {
    const f = baseFixture({ independent: true, actor: 'AD' }); eligible(evaluateTracked(f, e));
    if (variant === 'revoke') f.delegations['delegate-destruction'].status = 'REVOKED'; else f.delegations['delegate-destruction'].validUntil = f.now;
    blocked(evaluateTracked(f, e), 'DELEGACION_ESPECIFICA_REQUERIDA');
  }
}, 'No hay formulario, despacho ni carrera real con revocación.');
caseOf(19, 'Motivo, confirmación, selección exacta y actor ligado al catálogo ficticio.', e => {
  for (const variant of ['reason', 'confirmation', 'hash', 'actor']) {
    const f = baseFixture({ independent: true });
    if (variant === 'reason') grant(f).reason = '  ';
    if (variant === 'confirmation') grant(f).confirmed = false;
    if (variant === 'hash') grant(f).selection[0].contentDigest = digest('wrong');
    if (variant === 'actor') grant(f).principalId = 'SPOOFED';
    blocked(evaluateTracked(f, e), variant === 'hash' ? 'SELECCION_DESACTUALIZADA' : variant === 'actor' ? 'AUTORIZACION_NO_VIGENTE' : 'CONFIRMACION_REQUERIDA');
  }
}, 'Validación de registros de fixture; no confirma autenticación de servidor ni UI.');
caseOf(24, 'Resultado incierto bloquea; repetir evaluación o avanzar reloj no lo resuelve.', e => {
  const f = baseFixture({ independent: true }); allCopies(f)[0].pendingOutcome = 'UNKNOWN';
  const first = evaluateTracked(f, e); blocked(first, 'RESULTADO_INCIERTO'); assert.deepEqual(first, evaluateTracked(f, e));
  f.now = atDay(120); blocked(evaluateTracked(f, e), 'RESULTADO_INCIERTO');
}, 'No se induce pérdida de respuesta ni reinicio de ejecutor; sólo se prueba el predicado persistente en el snapshot.');
caseOf(28, 'Estado restaurado invalida la copia prevista, sin mutar la asignación.', e => {
  const f = baseFixture({ independent: true }); f.subjects.A.state = 'RESTORED'; blocked(evaluateTracked(f, e), 'ASIGNACION_RESTAURADA');
}, 'No ejecuta la carrera restauración/destrucción ni una tarea destructiva antigua.');
caseOf(30, 'Nueva generación g2 impide elegibilidad de selección/archivo g1.', e => {
  const f = baseFixture({ independent: true }); f.subjects.A.generation = 2; f.subjects.A.version++;
  blocked(evaluateTracked(f, e), 'GENERACION_CAMBIADA');
}, 'Predicado de generación; no entrega respuestas tardías de un almacenamiento real.');
caseOf(31, 'Cambio de huella/registro o nueva revisión del censo invalida la selección.', e => {
  for (const variant of ['object', 'census']) {
    const f = baseFixture({ independent: true });
    if (variant === 'object') { const p = allCopies(f)[0]; p.storageGeneration++; p.registryRevision++; p.contentDigest = digest('new'); p.verification.observedDigest = p.contentDigest; }
    else f.inventory.revision++;
    blocked(evaluateTracked(f, e), 'SELECCION_DESACTUALIZADA');
  }
}, 'Sólo antes de una ejecución hipotética; no hay primer efecto ni bloqueo parcial posterior.');
caseOf(36, 'Medio inmutable, copia inaccesible o método por clave compartida bloquean.', e => {
  for (const variant of ['immutable', 'access', 'key']) {
    const f = baseFixture({ independent: true }), p = allCopies(f)[0];
    if (variant === 'immutable') p.immutable = true;
    if (variant === 'access') p.accessible = false;
    if (variant === 'key') p.sharedKeyOnly = true;
    blocked(evaluateTracked(f, e), variant === 'access' ? 'COPIA_INACCESIBLE' : 'METODO_NO_ADMITIDO');
  }
}, 'Capacidades declaradas por fixture; ningún método real de eliminación o proveedor verificado.');
caseOf(42, 'Pendientes independientes requieren destino; evaluarlos no los atiende.', e => {
  const f = baseFixture({ independent: true }); const p = allCopies(f)[0];
  p.followups = ['ID', 'MATRICULA', 'RETIRO_MOODLE'].map(type => ({ type, pending: true }));
  blocked(evaluateTracked(f, e), 'SEGUIMIENTO_SIN_DESTINO');
  p.followups.forEach(x => { x.preservationRef = `fixture-followup-${x.type}`; x.destinationVerified = true; });
  eligible(evaluateTracked(f, e)); assert.ok(p.followups.every(x => x.pending));
}, 'No crea destinos de conservación ni resuelve solicitudes reales.');
caseOf(44, 'Consulta abierta y ticket en vuelo bloquean; ventana original no se amplía.', e => {
  const f = baseFixture({ independent: true, day: 59 }), p = allCopies(f)[0];
  p.consultations = [{ cycleId: 'C', firstOpenedAt: atDay(58), until: atDay(61), inFlight: 1 }];
  blocked(evaluateTracked(f, e), 'CONSULTA_ABIERTA_REQUIERE_DRENAJE');
  f.now = atDay(61); blocked(evaluateTracked(f, e), 'CONSULTA_ABIERTA_REQUIERE_DRENAJE');
  p.consultations[0].inFlight = 0; eligible(evaluateTracked(f, e));
  p.consultations[0].until = atDay(65); blocked(evaluateTracked(f, e), 'CONSULTA_AMBIGUA');
}, 'No cierra consultas, drena lectores, revoca URLs ni retira datos de una UI.');
caseOf(48, 'Lectores no coordinados y URL no revocable impiden la elegibilidad.', e => {
  for (const variant of ['reader', 'url']) {
    const f = baseFixture({ independent: true }), p = allCopies(f)[0];
    if (variant === 'reader') p.readerBarrier = 'UNKNOWN'; else p.unrevocableUrl = true;
    blocked(evaluateTracked(f, e), 'LECTOR_NO_COORDINADO');
  }
}, 'Inventario de capacidades ficticio; no inspección de accesos privilegiados desplegados.');
caseOf(49, 'Política desconocida bloquea; fecha nueva del archivo no reinicia plazo.', e => {
  const f = baseFixture({ independent: true }); f.subjects.A.policyId = 'legacy-unknown'; blocked(evaluateTracked(f, e), 'POLITICA_DESCONOCIDA');
  f.subjects.A.policyId = 'assignment-90-v1'; allCopies(f)[1].fileCreatedAt = atDay(60); authorize(f, ['I']);
  const r = evaluateTracked(f, e); eligible(r, 'I'); assert.equal(row(r, 'I').retention.until, atDay(90));
});
caseOf(50, 'Contrato sin borrado, manifest inmutable/determinista y rechazo de interruptores.', e => {
  const f = baseFixture({ independent: true }); const r = evaluateTracked(f, e); eligible(r);
  assert.deepEqual(evaluateTracked(f, e), r);
  for (const key of ['execute', 'delete', 'real', 'dryRun', 'enableDeletion', 'adapter', 'endpoint']) assert.throws(() => evaluate({ ...f, [key]: true }), /CAPACIDAD_NO_ADMITIDA/);
  assert.throws(() => evaluate({ ...f, environment: 'PRODUCTION' }), /ENTRADA_NO_SIMULADA/);
  assert.throws(() => { r.copies[0].status = 'DESTRUIDA'; }, TypeError);
  const { manifestDigest, ...body } = r; assert.equal(manifestDigest, digest(body));
  grant(f).reason = 'Otra evaluación ficticia'; f.inventory.pages[0].copies[0].policyRef.version = 99;
  assert.equal(digest(body), manifestDigest, 'Una entrada posterior alteró el manifiesto ya emitido');
}, 'El arnés adjunta SHA real; no equivalencia con infraestructura, aceptación humana ni cierre de R04.');

export function runCases() {
  return cases.map(test => {
    const evidence = [];
    try { test.check(evidence); return { ...withoutFunction(test), result: 'PASS', evidence }; }
    catch (error) { return { ...withoutFunction(test), result: 'FAIL', error: String(error.stack), evidence }; }
  });
}
const withoutFunction = ({ check, ...test }) => test;
export function coverage(results) {
  return Array.from({ length: 50 }, (_, i) => {
    const id = `DCOPY-${String(i + 1).padStart(2, '0')}`, actual = results.find(r => r.id === id);
    return { id, evaluatorResult: actual?.result ?? 'NO_EJECUTADO', originalCaseCoverage: actual ? actual.remaining ? 'PARCIAL' : 'CUBIERTO_EN_EVALUADOR' : 'NO_EJECUTADO',
      executedScope: actual?.scope ?? 'Fuera del evaluador puro: requiere ejecución, persistencia, UI, servicios o coordinación concurrente.',
      remaining: actual?.remaining || (actual ? 'Integración futura y verificación real no acreditadas por este resultado local.' : 'Conserva el caso planeado original sin resultado nuevo.') };
  });
}
