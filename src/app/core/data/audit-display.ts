// Read only the identity captured in the event, never the current viewer/profile.
export function auditReopenReason(entry: Record<string, unknown>): string | null {
  if (entry['action'] !== 'reopen' || entry['module'] !== 'Ciclos') return null;
  return typeof entry['reason'] === 'string' && entry['reason'].trim()
    ? entry['reason'].trim() : 'Motivo no disponible en el registro histórico';
}

export function auditCycleTransition(entry: Record<string, unknown>): string {
  if (entry['module'] !== 'Ciclos') return '';
  const status = (value: unknown) => {
    const raw = value && typeof value === 'object' ? (value as Record<string, unknown>)['status'] : null;
    return typeof raw === 'string' ? raw === 'Preparacion' ? 'Preparación' : raw : '';
  };
  const before = status(entry['previous']), after = status(entry['next']);
  return before && after ? `${before} → ${after}` : '';
}

export function auditIdentity(entry: Record<string, unknown>): { user: string; userRole: string } {
  const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
  const actor = entry['actor'] && typeof entry['actor'] === 'object'
    ? entry['actor'] as Record<string, unknown> : {};
  const user = text(entry['actorName']) || text(actor['name']) || text(entry['user'])
    || text(entry['actorEmail']) || text(actor['email']);
  const role = text(entry['actorRole']) || text(actor['role']) || text(entry['userRole']) || text(entry['actorArea']);
  const comparable = (value: string) => value.replace(/\s+/g, ' ').toLocaleLowerCase('es');
  // An old area snapshot can repeat the actor's name. Suppress only that
  // redundant presentation; keep distinct roles and the original event intact.
  return { user, userRole: comparable(role) === comparable(user) ? '' : role };
}

/** Correlate only server snapshots already in the authorized query. No lookup
 * of current identities, additional query or write to historical records. */
export function auditPresentation<T extends Record<string, unknown>>(entry: T, entries: T[]) {
  const operation = entry['operationId'];
  const initial = entry['action'] === 'BAJA_AUTH_COMPLETADA' && entry['source'] === 'SERVIDOR'
    && typeof operation === 'string' && operation && entry['id'] === 'baja_auth_' + operation
    ? entries.filter(row => row['id'] === 'baja_' + operation && row['source'] === 'SERVIDOR'
      && row['action'] === 'BAJA_USUARIO_INICIADA' && row['operationId'] === operation
      && typeof entry['actorId'] === 'string' && row['actorId'] === entry['actorId']
      && typeof entry['entityId'] === 'string' && row['entityId'] === entry['entityId']) : [];
  const own = auditIdentity(entry);
  const linked = initial.length === 1 ? initial[0] : null;
  const identity = own.user ? own : linked ? auditIdentity(linked) : own;
  const metadata = { ...(entry['metadata'] as Record<string, unknown> | undefined) };
  if (entry['action'] === 'r04.delete.request' || entry['action'] === 'r04.delete.resolve') {
    const verification = entry['verification'] && typeof entry['verification'] === 'object'
      ? entry['verification'] as Record<string, unknown> : null;
    const moodleId = entry['moodleId'] || verification?.['verifiedMoodleId'];
    if (typeof moodleId === 'string') metadata['ID Moodle'] = moodleId;
    if (typeof entry['reason'] === 'string') metadata['Motivo'] = entry['reason'];
    if (verification) {
      const labels: Record<string, string> = { NO_EXISTE_MOODLE: 'Verificado: no existe en Moodle', ELIMINACION_CONFIRMADA: 'Eliminación confirmada por el responsable', PENDIENTE_VERIFICACION_RETIRO: 'Pendiente de verificación o retiro', BAJA_SPAI_CONSERVAR_HISTORICO: 'Baja sólo en SPAI; histórico y Moodle conservados' };
      if (typeof verification['result'] === 'string') metadata['Resultado de verificación'] = labels[verification['result']] || verification['result'];
      if (typeof verification['actorName'] === 'string') metadata['Verificado por'] = verification['actorName'];
      if (typeof verification['at'] === 'string') metadata['Fecha de verificación'] = verification['at'];
    }
  }
  if (!own.user && identity.user) metadata['Identidad acreditada por'] = 'Registro de inicio de la misma operación';
  if (entry['action'] === 'BAJA_AUTH_COMPLETADA') {
    if (operation) metadata['Operación relacionada'] = operation;
    const reason = entry['reason'] || linked?.['reason'];
    if (typeof reason === 'string') metadata['Motivo'] = reason;
    const executor = entry['executor'] as Record<string, unknown> | undefined;
    if (executor) metadata['Ejecutor técnico'] = executor['kind'] === 'SERVER' ? 'Proceso de servidor'
      : `Reintento administrativo: ${executor['name'] || executor['id']}`;
    if (entry['authResult'] === 'CONFIRMED_ABSENT') metadata['Authentication'] = 'Ausencia de la cuenta confirmada';
  }
  if (entry['source'] === 'SERVIDOR' && entry['action'] === 'moodle.confirm') {
    const changes = Array.isArray(entry['changes']) ? entry['changes'] : [];
    const assignment = changes.find(change => change?.collection === 'asignaciones' && change?.id === entry['entityId'])?.after;
    const id = assignment?.moodleId || entry['entityId'];
    const excludedFields = assignment?.moodleConfirmation?.excludedFields;
    const partial = Array.isArray(excludedFields) && excludedFields.includes('moodleId');
    return { ...entry, ...identity, metadata, module: 'Moodle',
      description: (partial ? 'Otros cambios confirmados en SPAI; esta operación no atendió el ID Moodle' : 'Declaración de actualización registrada en SPAI')
        + (typeof id === 'string' && id ? ' · ' + id : '') + '.' };
  }
  return { ...entry, ...identity, metadata,
    description: entry['description'] || (linked ? 'Baja en Authentication completada. Consulta la operación relacionada; este evento histórico no conserva el nombre del destinatario.' : '') };
}
