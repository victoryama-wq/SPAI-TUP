// Offline predicates only. No storage, transport, clock, process or deletion adapter.
import { createHash } from 'node:crypto';

export const CAPABILITY = 'AUTHORIZE_COPY_DESTRUCTION';
export const STATUS = Object.freeze({
  eligible: 'ELEGIBLE_EN_SIMULACION', blocked: 'BLOQUEADA', missing: 'REQUIERE_INFORMACION',
});
const DAY = 86400000;
const canonical = value => Array.isArray(value) ? value.map(canonical)
  : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])])) : value;
export const digest = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
const freeze = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};
const validDigest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const instant = value => typeof value === 'string' && /Z$/.test(value) && Number.isFinite(Date.parse(value)) ? Date.parse(value) : NaN;
const positive = value => Number.isInteger(value) && value > 0;
const reason = (code, message, missing = false) => ({ code, message, kind: missing ? 'INFORMACION' : 'BLOQUEO' });
const unique = rows => [...new Map(rows.map(r => [r.code, r])).values()];
const same = (a, b) => digest(a) === digest(b);
const stamp = copy => ({ copyId: copy.copyId, contentGeneration: copy.contentGeneration,
  storageGeneration: copy.storageGeneration, registryRevision: copy.registryRevision, contentDigest: copy.contentDigest });
export const selectionStamp = copies => copies.map(stamp).sort((a, b) => a.copyId.localeCompare(b.copyId));

export const REVALIDATE = Object.freeze([
  'Identidad autenticada, rol, ámbito y delegación vigentes en servidor; este fixture no acredita ninguno en producción.',
  'Selección expresa, motivo, confirmación y generaciones exactas de cada copia y miembro anticipado.',
  'Censo completo, páginas, referencias inversas, versiones, réplicas, derivados y huellas leídas del almacenamiento real.',
  'Política y fechas contractuales originales; vencer no autoriza destrucción.',
  'Barrera atómica con restauración, escritores y otros trabajos; reservar las copias que se preservan.',
  'Cerrar nuevas lecturas, drenar tickets en vuelo y revocar accesos; no ampliar la consulta temporal.',
  'Resolver incertidumbres con evidencia del mismo objeto y generación, sin repetir efectos automáticamente.',
  'Custodio y método verificable admitidos, incluyendo versiones y respaldos del proveedor.',
  'Conservar seguimientos independientes y evidencia mínima sin duplicar contenido destruido.',
]);

function census(input) {
  const errors = [];
  const inventory = input.inventory ?? {};
  const pages = inventory.pages ?? [];
  const copies = [];
  const cursors = new Set();
  let cursor = 'START';
  while (cursor !== null) {
    if (cursors.has(cursor)) { errors.push(reason('INVENTARIO_INCOMPLETO', 'El cursor forma un ciclo.', true)); break; }
    cursors.add(cursor);
    const matches = pages.filter(p => p.cursor === cursor);
    if (matches.length !== 1 || matches[0].status !== 'OK' || !Array.isArray(matches[0].copies)) {
      errors.push(reason('INVENTARIO_INCOMPLETO', 'Falta una página o su lectura falló.', true)); break;
    }
    const page = matches[0];
    copies.push(...page.copies);
    if (page.next !== null && (typeof page.next !== 'string' || page.next.length === 0)) {
      errors.push(reason('INVENTARIO_INCOMPLETO', 'Falta el cursor siguiente o el fin explícito.', true)); break;
    }
    cursor = page.next;
  }
  if (cursors.size !== pages.length || inventory.expectedCount !== copies.length || inventory.capacityCut === true
      || inventory.revision !== input.selection?.inventoryRevision) {
    errors.push(reason('INVENTARIO_INCOMPLETO', 'Conteo, páginas o versión del censo no coinciden con la selección.', true));
  }
  for (const field of ['versions', 'replicas', 'backups', 'temporary', 'inverseReferences', 'subcollections']) {
    if (inventory.coverage?.[field] !== 'COMPLETE_SIMULATED') errors.push(reason('COBERTURA_DESCONOCIDA', `Falta cobertura simulada completa de ${field}.`, true));
  }
  const ids = copies.map(c => c.copyId);
  const physical = copies.map(c => `${c.namespace}|${c.locationId}|${c.storageGeneration}`);
  if (ids.some(id => typeof id !== 'string' || !id) || new Set(ids).size !== ids.length || new Set(physical).size !== physical.length) {
    errors.push(reason('IDENTIDAD_AMBIGUA', 'Hay IDs duplicados o dos IDs representan el mismo ejemplar físico.'));
  }
  return { copies, errors: unique(errors), cursors: [...cursors] };
}

function retention(subject, input) {
  const policy = input.policies?.[subject?.policyId];
  const days = subject?.kind === 'ASSIGNMENT' ? 90 : subject?.kind === 'CYCLE' ? 60 : null;
  if (!policy || !days || policy.kind !== subject.kind || policy.days !== days || !positive(policy.version)) {
    return { error: reason('POLITICA_DESCONOCIDA', 'La política contractual original no está determinada.', true) };
  }
  const start = instant(subject.startAt);
  const expectedBasis = subject.kind === 'ASSIGNMENT' ? 'deletedAt' : 'retiredAt';
  if (!Number.isFinite(start) || subject.startBasis !== expectedBasis || subject.dateAmbiguous === true || start > instant(input.now)) {
    return { error: reason('FECHA_CONTRACTUAL_INVALIDA', 'No se puede sustituir la baja/retiro contractual por la fecha del archivo.', true) };
  }
  const until = start + days * DAY;
  return { policyId: subject.policyId, policyVersion: policy.version, startAt: subject.startAt,
    startBasis: subject.startBasis, days, until: new Date(until).toISOString(), expired: instant(input.now) >= until,
    remainingMilliseconds: Math.max(0, until - instant(input.now)) };
}

function inspect(copy, input) {
  const errors = [];
  const custodian = input.custodians?.[copy.custodyId];
  const primary = input.subjects?.[copy.primarySubjectId];
  const kinds = ['INDIVIDUAL', 'CYCLE_PACKAGE', 'REPLICA', 'TEMPORARY', 'RESTORE_DERIVATIVE', 'STORAGE_VERSION', 'PROTECTED_CHECKPOINT'];
  if (copy.schemaVersion !== 1 || !kinds.includes(copy.kind)) errors.push(reason('ESQUEMA_COPIA_DESCONOCIDO', 'Tipo o esquema del ejemplar no soportado.', true));
  if (copy.namespace !== input.namespace || !copy.locationId || !positive(copy.contentGeneration) || !positive(copy.storageGeneration)
      || !positive(copy.registryRevision) || !validDigest(copy.contentDigest)) {
    errors.push(reason('IDENTIDAD_INVALIDA', 'Namespace, ubicación opaca, generación o huella inválidos.'));
  }
  if (copy.verification?.status !== 'VERIFIED_SIMULATED' || copy.verification?.observedDigest !== copy.contentDigest) {
    errors.push(reason('INTEGRIDAD_NO_VERIFICADA', 'La evidencia ficticia de integridad no coincide o está incompleta.'));
  }
  if (copy.digestAlgorithm !== 'sha256' || !Number.isInteger(copy.bytes) || copy.bytes < 0 || copy.contentSchema !== 'fixture-content-v1'
      || !copy.verification?.referenceId?.startsWith('fixture:') || !Number.isFinite(instant(copy.verification?.verifiedAt))
      || instant(copy.verification?.verifiedAt) > instant(input.now)) {
    errors.push(reason('EVIDENCIA_INTEGRIDAD_INCOMPLETA', 'Faltan esquema, algoritmo, tamaño, fecha o referencia de verificación del fixture.', true));
  }
  if (primary && copy.contentGeneration !== primary.generation) errors.push(reason('GENERACION_CAMBIADA', 'La generación principal del ejemplar quedó obsoleta.'));
  if (!primary || !copy.policyRef || copy.policyRef.policyId !== primary.policyId || copy.policyRef.startAt !== primary.startAt
      || copy.policyRef.basis !== primary.startBasis || copy.policyRef.version !== input.policies?.[primary.policyId]?.version) {
    errors.push(reason('POLITICA_COPIA_NO_CONCILIADA', 'La política/fecha del ejemplar no concuerda con su origen contractual.', true));
  }
  if (!custodian || custodian.state !== 'SIMULATED' || custodian.coverage !== 'KNOWN_SIMULATED') {
    errors.push(reason('CUSTODIA_NO_ADMITIDA', 'No hay un custodio simulado con cobertura conocida; no acredita custodia real.', true));
  }
  if (copy.accessible !== true) errors.push(reason('COPIA_INACCESIBLE', 'No se puede leer la copia ficticia.', true));
  if (copy.protectedEvidence === true || copy.kind === 'PROTECTED_CHECKPOINT') errors.push(reason('EVIDENCIA_PROTEGIDA', 'La evidencia o checkpoint aceptado se conserva.'));
  if (copy.immutable === true || copy.sharedKeyOnly === true) errors.push(reason('METODO_NO_ADMITIDO', 'Medio inmutable o clave compartida; no hay método seguro específico.'));
  if (copy.readerBarrier !== 'COORDINATED_SIMULATED' || copy.unrevocableUrl === true) errors.push(reason('LECTOR_NO_COORDINADO', 'Un lector o acceso directo no admite revocación coordinada.'));
  if (typeof copy.pendingOutcome !== 'string' || !['NONE', 'UNKNOWN', 'REPORTED_NOT_VERIFIED'].includes(copy.pendingOutcome)) errors.push(reason('RESULTADO_NO_INVENTARIADO', 'No se conoce el estado de efectos previos.', true));
  else if (copy.pendingOutcome !== 'NONE') errors.push(reason('RESULTADO_INCIERTO', 'Un efecto previo no tiene resultado verificable; el tiempo transcurrido no lo resuelve.'));
  if (typeof copy.reservedByOther !== 'boolean') errors.push(reason('RESERVAS_DESCONOCIDAS', 'No se conoce el estado de las reservas.', true));
  if (copy.reservedByOther === true) errors.push(reason('COPIA_RESERVADA', 'Otro trabajo reclama este ejemplar.'));
  if (!Array.isArray(copy.members) || !copy.members.length || !copy.members.some(m => m.subjectId === copy.primarySubjectId)) {
    errors.push(reason('REFERENCIAS_INCOMPLETAS', 'No están determinados el contenido y su titular principal.', true));
  }
  for (const member of copy.members ?? []) {
    const subject = input.subjects?.[member.subjectId];
    if (!subject) { errors.push(reason('REFERENCIA_DESCONOCIDA', 'Falta el registro contractual de un miembro.', true)); continue; }
    if (member.generation !== subject.generation || member.version !== subject.version) errors.push(reason('GENERACION_CAMBIADA', 'La baja/retiro o su versión ya no coincide con el archivo.'));
    if (!validDigest(member.contentDigest) || member.contentDigest !== subject.contentDigest || member.relationshipsDigest !== subject.relationshipsDigest) {
      errors.push(reason('CONTENIDO_MIEMBRO_INVALIDO', 'La identidad o relaciones del miembro no están verificadas.'));
    }
    if (subject.state === 'RESTORED' || subject.state === 'ACTIVE') errors.push(reason('ASIGNACION_RESTAURADA', 'La referencia está restaurada/activa; una tarea antigua no puede afectarla.'));
    else if (!['REMOVED', 'RETIRED'].includes(subject.state)) errors.push(reason('ESTADO_DESCONOCIDO', 'No se conoce una baja o retiro completado.', true));
    if (subject.kind === 'CYCLE' && (subject.state !== 'RETIRED' || subject.retirementComplete !== true || subject.protectedLast === true || subject.operational === true)) {
      errors.push(reason('CICLO_PROTEGIDO', 'No es un retiro completo elegible, o es operativo/último histórico.'));
    }
    if (subject.priorAcademicState === 'EN_CAPTURA') errors.push(reason('BAJA_CAPTURA_SIN_RECUPERACION', 'No se convierte una baja En captura en una nueva copia recuperable.'));
    const term = retention(subject, input);
    if (term.error) errors.push(term.error);
  }
  if (!Array.isArray(copy.followups)) errors.push(reason('SEGUIMIENTOS_NO_INVENTARIADOS', 'No se conocen los seguimientos independientes.', true));
  for (const followup of copy.followups ?? []) {
    if (followup.pending === true && (!followup.preservationRef || followup.destinationVerified !== true)) errors.push(reason('SEGUIMIENTO_SIN_DESTINO', 'Un pendiente de ID, matrícula o retiro externo no tiene conservación definida.'));
  }
  if (!Array.isArray(copy.consultations)) errors.push(reason('CONSULTAS_NO_INVENTARIADAS', 'Falta el inventario de consultas y lectores.', true));
  for (const query of copy.consultations ?? []) {
    const source = input.subjects?.[query.cycleId];
    const term = source && retention(source, input);
    const opened = instant(query.firstOpenedAt);
    const expected = term && !term.error && Number.isFinite(opened) ? Math.min(opened + 5 * DAY, instant(term.until)) : NaN;
    if (!Number.isFinite(expected) || opened > instant(input.now) || instant(query.until) !== expected || !Number.isInteger(query.inFlight) || query.inFlight < 0) {
      errors.push(reason('CONSULTA_AMBIGUA', 'La ventana original o sus lectores no están determinados.', true));
    } else if (instant(input.now) < expected || query.inFlight > 0) {
      errors.push(reason('CONSULTA_ABIERTA_REQUIERE_DRENAJE', 'Hay ventana vigente o lectura en vuelo; la simulación no la cancela ni drena.'));
    }
  }
  return unique(errors);
}

function authorizationErrors(input, copies) {
  const selection = input.selection ?? {};
  const grant = input.authorizations?.[selection.authorizationId];
  const principal = input.principals?.[input.sessionPrincipalId];
  const errors = [];
  const now = instant(input.now);
  if (!principal || principal.active !== true) errors.push(reason('ACTOR_NO_VIGENTE', 'El principal de la sesión ficticia no está vigente.'));
  if (!grant || grant.principalId !== input.sessionPrincipalId || grant.status !== 'ACTIVE'
      || !(instant(grant.validFrom) <= now && now < instant(grant.validUntil))) errors.push(reason('AUTORIZACION_NO_VIGENTE', 'Falta autorización expresa vigente; ni el vencimiento ni un reintento la sustituyen.'));
  if (grant && (grant.reason?.trim().length < 1 || typeof grant.reason !== 'string' || grant.confirmed !== true)) errors.push(reason('CONFIRMACION_REQUERIDA', 'Se requieren motivo y confirmación expresos.'));
  if (grant && (!same(grant.selection ?? [], selectionStamp(copies)) || grant.inventoryRevision !== input.inventory?.revision)) errors.push(reason('SELECCION_DESACTUALIZADA', 'La autorización no cubre exactamente esta selección, huella y generación.'));
  if (principal?.role !== 'ADMIN_GENERAL') {
    const delegation = input.delegations?.[grant?.delegationId];
    if (principal?.role !== 'ADMIN_OPERATIVO' || !delegation || delegation.principalId !== input.sessionPrincipalId
        || delegation.capability !== CAPABILITY || delegation.status !== 'ACTIVE'
        || !(instant(delegation.validFrom) <= now && now < instant(delegation.validUntil))) {
      errors.push(reason('DELEGACION_ESPECIFICA_REQUERIDA', 'Consultar, recuperar, EDIT o PURGE no conceden destrucción.'));
    }
  }
  return unique(errors);
}

export function evaluateSimulation(input) {
  if (input.mode !== 'SIMULATION_ONLY' || input.environment !== 'FICTIONAL' || input.schemaVersion !== 1
      || !input.namespace?.startsWith('fixture:') || !Number.isFinite(instant(input.now))) {
    throw new Error('ENTRADA_NO_SIMULADA: se exige contrato v1, namespace ficticio y reloj explícito.');
  }
  if (['execute', 'delete', 'real', 'dryRun', 'enableDeletion', 'adapter', 'endpoint'].some(key => key in input)) {
    throw new Error('CAPACIDAD_NO_ADMITIDA: no existe conversión a ejecución.');
  }
  const { copies, errors: inventoryErrors, cursors } = census(input);
  const requested = input.selection?.copyIds ?? [];
  const selected = copies.filter(c => requested.includes(c.copyId));
  const principal = input.principals?.[input.sessionPrincipalId];
  const grant = input.authorizations?.[input.selection?.authorizationId];
  const delegation = input.delegations?.[grant?.delegationId];
  const readableScope = copy => (copy.members ?? []).every(m => {
    const scopes = input.subjects?.[m.subjectId]?.scopes;
    return scopes?.length && scopes.every(scope => (principal?.scopes?.includes(scope)||(principal?.role==='ADMIN_GENERAL'&&principal?.scopes?.includes('*')))
      && (principal.role === 'ADMIN_GENERAL' || delegation?.scopes?.includes(scope)));
  });
  // This is an offline fixture-policy boundary, NOT an authenticated server endpoint.
  const validDelegation = delegation?.principalId === input.sessionPrincipalId && delegation?.capability === CAPABILITY
    && delegation.status === 'ACTIVE' && instant(delegation.validFrom) <= instant(input.now) && instant(input.now) < instant(delegation.validUntil);
  const allowedReader = principal?.active === true && (principal.role === 'ADMIN_GENERAL' || principal.role === 'ADMIN_OPERATIVO' && validDelegation);
  const inScope = allowedReader && selected.every(readableScope);
  const globalErrors = [...inventoryErrors];
  if (!requested.length || new Set(requested).size !== requested.length || selected.length !== requested.length) globalErrors.push(reason('SELECCION_INCOMPLETA', 'La selección está vacía, duplicada o contiene un ID no inventariado.', true));
  if (!inScope) globalErrors.push(reason('AMBITO_NO_AUTORIZADO', 'El resultado detallado está restringido al ámbito ficticio autorizado.'));
  globalErrors.push(...authorizationErrors(input, selected));
  const readable = copies.filter(c => allowedReader && readableScope(c));
  const evaluated = inScope ? selected.map(copy => {
    const errors = [...globalErrors, ...inspect(copy, input)];
    for (const ref of [copy.derivedFrom, copy.replicaOf].filter(Boolean)) {
      if (ref === copy.copyId || !copies.some(c => c.copyId === ref)) errors.push(reason('REFERENCIA_COPIA_AMBIGUA', 'El origen o réplica no se puede identificar en el censo.', true));
    }
    const preserve = [];
    for (const member of copy.members ?? []) {
      const subject = input.subjects?.[member.subjectId];
      if (!subject || subject.kind !== 'ASSIGNMENT' || subject.id === copy.primarySubjectId) continue;
      const term = retention(subject, input);
      if (term.error || term.expired) continue;
      const express = grant?.earlyMembers?.some(m => m.subjectId === subject.id && m.generation === member.generation
        && m.version === member.version && m.contentDigest === member.contentDigest);
      if (express) { preserve.push({ subjectId: subject.id, generation: member.generation, basis: 'AUTORIZACION_INDIVIDUAL_EXPRESA_SIMULADA' }); continue; }
      const replacement = copies.find(other => other.copyId !== copy.copyId && !requested.includes(other.copyId)
        && other.kind === 'INDIVIDUAL' && other.primarySubjectId === subject.id && other.recoveryRoute === 'COMPATIBLE_SIMULATED'
        && other.accessPolicy === copy.accessPolicy && other.members?.some(m => same(m, member)) && inspect(other, input).length === 0);
      if (replacement) preserve.push({ subjectId: subject.id, generation: member.generation, basis: 'COPIA_INDEPENDIENTE_VERIFICADA_SIMULADA',
        copyId: replacement.copyId, storageGeneration: replacement.storageGeneration, digest: replacement.contentDigest,
        recoverableUntil: term.until, reservationRequired: true });
      else errors.push(reason('INDIVIDUAL_PROTEGIDA', 'El paquete compromete un miembro en plazo sin autorización individual ni copia independiente compatible.'));
    }
    const causes = unique(errors);
    const status = causes.some(r => r.kind === 'BLOQUEO') ? STATUS.blocked : causes.length ? STATUS.missing : STATUS.eligible;
    const ownTerm = retention(input.subjects?.[copy.primarySubjectId], input);
    return { ...stamp(copy), status, causes, retention: ownTerm.error ? null : ownTerm, preservation: preserve,
      expiryIsAuthorization: false, futureRevalidation: [...REVALIDATE] };
  }) : [];
  const manifest = {
    schemaVersion: 1, mode: 'SIMULATION_ONLY', environment: 'FICTIONAL', namespace: input.namespace,
    evaluatedAt: input.now, simulationId: `sim-${digest(input).slice(0, 24)}`, inputDigest: digest(input),
    destructionAllowed: false, executionCapability: false, certificateOfDestruction: false,
    notice: 'SIMULACIÓN: no autoriza destruir, no reserva copias y no certifica destrucción. R04 permanece abierto.',
    identityEvidence: 'Principales, delegaciones, huellas y custodia son datos de fixture; no autenticación ni verificación de un almacenamiento real.',
    actor: allowedReader ? input.sessionPrincipalId : null, authorizationReference: inScope ? input.selection?.authorizationId ?? null : null,
    authorization: inScope && grant ? { reference: input.selection.authorizationId, principalId: grant.principalId,
      role: principal.role, status: grant.status, validFrom: grant.validFrom, validUntil: grant.validUntil,
      reason: grant.reason, confirmed: grant.confirmed, selection: grant.selection,
      earlyMembers: grant.earlyMembers ?? [], delegationReference: principal.role === 'ADMIN_GENERAL' ? null : grant.delegationId,
      source: 'FIXTURE_ONLY_NOT_AN_AUTHORIZATION_RECEIPT' } : null,
    globalReasons: unique(globalErrors),
    inventory: inScope ? { revision: input.inventory.revision, pagesVisited: cursors, complete: inventoryErrors.length === 0,
      copies: readable.map(c => ({ ...stamp(c), kind: c.kind, locationId: c.locationId, custodyId: c.custodyId,
        custodyState: input.custodians?.[c.custodyId]?.state ?? 'UNKNOWN', selected: requested.includes(c.copyId),
        policyRef: c.policyRef ?? null, digestAlgorithm: c.digestAlgorithm ?? null, bytes: c.bytes ?? null,
        verificationReference: c.verification?.referenceId ?? null, verificationSource: 'DECLARADA_EN_FIXTURE',
        members: (c.members ?? []).map(m => { const subject = input.subjects?.[m.subjectId]; const term = retention(subject, input);
          return { subjectId: m.subjectId, generation: m.generation, version: m.version, contentDigest: m.contentDigest,
            currentState: subject?.state ?? 'UNKNOWN', currentGeneration: subject?.generation ?? null,
            retention: term.error ? { error: term.error.code } : term }; }),
        derivedFrom: c.derivedFrom ?? null, replicaOf: c.replicaOf ?? null, protectedEvidence: c.protectedEvidence === true })) } : null,
    copies: evaluated,
    retainedCopyIds: inScope ? readable.filter(c => !requested.includes(c.copyId)).map(c => c.copyId) : [],
    summary: { eligible: evaluated.filter(c => c.status === STATUS.eligible).length, blocked: evaluated.filter(c => c.status === STATUS.blocked).length,
      missingInformation: evaluated.filter(c => c.status === STATUS.missing).length, detailsDenied: !inScope },
    institutionalPending: ['DC-01 Custodio, ubicaciones, permisos y cobertura reales.', 'DC-02 Método y evidencia verificable del proveedor.',
      'DC-03 Mapear capacidades propuestas a delegaciones efectivas.', 'DC-04 Retención de constancias mínimas y evidencia restringida.', 'DC-05 Custodia y ruta de recuperación independiente.'],
    infrastructurePending: ['Barrera transaccional y reservas entre escritores/lectores/ejecutores.', 'Validación de IAM/Rules y almacenamiento desplegados.',
      'Inventario físico completo y verificación de versiones, réplicas, temporales y respaldos.', 'Verificación de efectos y conciliación durable de resultados inciertos.'],
  };
  // Freeze only detached output; never freeze shared authorization/policy objects in the input.
  return freeze(structuredClone({ ...manifest, manifestDigest: digest(manifest) }));
}
