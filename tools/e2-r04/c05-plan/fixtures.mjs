// Synthetic only. These mirror the documented shapes, not a dump of any demo.
const wire = Symbol('fixture-firestore-value');
const raw = value => ({ [wire]: value });
function value(x) {
  if (x === null) return { nullValue: null };
  if (typeof x === 'string') return { stringValue: x };
  if (typeof x === 'boolean') return { booleanValue: x };
  if (typeof x === 'number') return Number.isInteger(x) ? { integerValue: String(x) } : { doubleValue: x };
  if (Array.isArray(x)) return { arrayValue: { values: x.map(value) } };
  if (x?.[wire]) return x[wire];
  return { mapValue: { fields: fields(x) } };
}
export const fields = data => Object.fromEntries(Object.entries(data).map(([k, v]) => [k, value(v)]));
export const row = (path, data) => ({ path, fields: fields(data) });
export const ref = (namespace, path) => raw({ referenceValue: namespace + '/documents/' + path });
export const input = { cycleId: 'z-anterior', cycleCode: '26-3', expectedRevision: 7 };
export const principal = { uid: 'sistemas-ficticio' };
export const old = input.cycleCode, last = '27-1';
export const baseGroup = old + ' ADM 11 01', sharedGroup = old + ' DER 11 01', legacyGroup = old + ' DER 12 01';
export const lastGroup = last + ' ADM 11 01';
export const asig = {
  cycle: old, program: 'ADM', group: baseGroup, subjectId: 'DEMO101', subjectName: 'Materia ficticia',
  teacherMoodleUser: 'docente-ficticio', moodleId: 'CURSO-01', status: 'CARGADO_MOODLE', revision: 4,
};
export const profile = {
  authUid: principal.uid, status: 'Activo', name: 'Sistemas ficticio', baseRole: 'ADMIN_GENERAL', permissionSchemaVersion: 2,
};

export function scenario(namespace) {
  const closedAt = raw({ timestampValue: '2026-09-02T00:00:00.123456Z' });
  const records = {
    'ciclos/z-anterior': { id: input.cycleId, code: old, status: 'Cerrado', revision: 7, closedAt },
    'ciclos/a-ultimo': { id: 'a-ultimo', code: last, status: 'Cerrado', revision: 2 },
    'ciclo_control/operativo': { state: 'NONE', cycleId: null, code: null },
    'grupos/base': { cycleCode: old, fullGroup: baseGroup, programAbbreviation: 'ADM' },
    'grupos/compartido': { cycleCode: old, fullGroup: sharedGroup, programAbbreviation: 'DER' },
    'grupos/legado': { cycleCode: old, fullGroup: legacyGroup, programAbbreviation: 'DER' },
    'grupos/ultimo': { cycleCode: last, fullGroup: lastGroup, programAbbreviation: 'ADM' },
    'asignaciones/base': { ...asig, shared: true, sharedGroups: [sharedGroup], sharedPrograms: ['DER'],
      typedFixture: { count: raw({ integerValue: '9007199254740993' }), fraction: raw({ doubleValue: 2 }), when: closedAt,
        point: raw({ geoPointValue: { latitude: 20.63, longitude: -87.07 } }), bytes: raw({ bytesValue: 'AAF//w==' }),
        booleansAndNull: [false, null], docente: ref(namespace, 'docentes/docente-ficticio') } },
    'asignaciones/legado': { ...asig, group: legacyGroup, program: 'DER', moodleId: 'CURSO-01-L', status: 'VALIDADO',
      sourceAssignmentId: 'base', shared: true },
    'asignaciones/ultimo': { ...asig, cycle: last, group: lastGroup, moodleId: 'ULTIMO-01' },
    'programas/ADM': { id: 'ADM' },
    'programas/DER': { id: 'DER' },
    'asignaturas/DEMO101': { subjectId: 'DEMO101', name: 'Materia ficticia' },
    'asignaturas/otra': { subjectId: 'otra', name: 'Catálogo sin vínculo' },
    'docentes/docente-ficticio': { moodleUser: 'docente-ficticio', fullName: 'Docente ficticio' },
    'moodle_plantillas/compartida': { label: 'Plantilla compartida global' },
    'recuperacion_asignaciones/archivo-cargada': { kind: 'BAJA_CARGADA', assignmentId: 'baja-cargada', originalPath: 'asignaciones/baja-cargada',
      snapshot: { ...asig, moodleId: 'CURSO-02' }, moodleRetirementId: 'archivo-cargada', generation: 'archivo-cargada',
      state: 'RECOVERABLE', schemaVersion: 1, revision: 1 },
    'retiros_moodle_r04/archivo-cargada': { cycle: old, assignmentId: 'baja-cargada', moodleId: 'CURSO-02', generation: 'archivo-cargada',
      status: 'CONFIRMED', revision: 2, declaration: { at: closedAt, simulated: true, externalVerification: false } },
    'recuperacion_asignaciones/archivo-revision': { assignmentId: 'baja-revision', originalPath: 'asignaciones/baja-revision',
      snapshot: { ...asig, moodleId: 'CURSO-03', status: 'EN_REVISION', pendingDeletionRequestId: 'baja-revision' },
      requestId: 'baja-revision', generation: 'baja-revision', state: 'RECOVERABLE', schemaVersion: 1, revision: 1 },
    'solicitudes_baja_r04/baja-revision': { type: 'BAJA_ASIGNACION_EN_REVISION', cycle: old, group: baseGroup, assignmentId: 'baja-revision',
      status: 'APROBADA', revision: 2, verification: { cycle: old, group: baseGroup, simulated: true } },
    'solicitudes_compartidas/vinculo-legado': { requestType: 'COMPARTIR_CLASE', cycle: old, targetCycle: old, sourceAssignmentId: 'base',
      destinationAssignmentId: 'legado', sourceGroup: baseGroup, destinationGroup: legacyGroup, status: 'ACEPTADA' },
    'solicitudes_sistemas/id-anterior': { requestType: 'SEGUIMIENTO_ID_MOODLE', cycle: old, status: 'ATENDIDA',
      idCorrection: { assignmentId: 'base', cycle: old } },
    'solicitudes_sistemas/alta-docente': { requestType: 'DOCENTE_NUEVO', createdEntityId: 'docente-ficticio', status: 'ATENDIDA', cycle: '' },
    'ligas_meet/base': { cycle: old, assignmentId: 'base', status: 'GENERADA', meetUrl: 'https://example.invalid/meet-ficticio' },
    'notificaciones/zz-del-historico': { entity: 'solicitudes_sistemas', entityId: 'id-anterior', r03EventId: 'entregado', emailStatus: 'ENTREGADO_SIMULADO' },
    'notificaciones/texto': { message: '26-3 y ciclos/z-anterior son texto de ejemplo sin referencia estructurada.' },
    'eventos_r03/entregado': { entity: 'solicitudes_sistemas', entityId: 'id-anterior', state: 'SIMULADO_LOCAL' },
    'bitacora/legible': { entity: 'asignaciones', entityId: 'base', metadata: { cycle: old, group: baseGroup,
      changes: { status: { before: 'EN_REVISION', after: 'CARGADO_MOODLE' } } }, createdAt: closedAt },
    'bitacora/baja-captura': { cycle: old, entity: 'asignaciones', entityId: 'sin-recuperacion', action: 'r04.delete.capture' },
    'eventos_r03/baja-captura': { cycle: old, entity: 'asignaciones', entityId: 'sin-recuperacion', state: 'SIMULADO_LOCAL' },
    'bajas_captura_r04/evidencia': { assignmentId: 'sin-recuperacion', operationId: 'ficticia', revision: 1 },
    'eventos_ciclo/cierre-ficticio': { cycle: old, cycleId: input.cycleId, state: 'PENDIENTE', delivery: 'SIMULATED_ONLY' },
    'operaciones_r03/recibo': { guard: { cycle: old }, result: { entityId: 'base' } },
    'operaciones_r04/recibo': { guard: { cycle: old }, result: { entityId: 'baja-revision' } },
    'agenda_operativa_privada/auxiliar-ficticio/actividades/independiente': { title: '26-3 no es un vínculo de agenda' },
    ['usuarios/' + principal.uid]: profile,
    'usuarios/coord-ficticio': { ...profile, authUid: 'coord-ficticio', baseRole: 'COORDINACION_ACADEMICA' },
    'usuarios/auxiliar-ficticio': { ...profile, authUid: 'auxiliar-ficticio', baseRole: 'ADMIN_OPERATIVO', delegationId: 'aux-ficticia' },
    'delegaciones/aux-ficticia': { id: 'aux-ficticia', userId: 'auxiliar-ficticio', status: 'ACTIVE', permissions: { ciclos: 'EDIT' },
      scope: { cycles: ['*'], programs: ['*'] }, capabilities: ['PURGE_CYCLE', 'VIEW_DELETED_ASSIGNMENTS', 'RECOVER_DELETED_RECORDS'] },
    'usuarios/inactivo-ficticio': { ...profile, authUid: 'inactivo-ficticio', status: 'Inactivo' },
  };
  return Object.entries(records).map(([path, data]) => row(path, data));
}
export const paginationRows = Array.from({ length: 34 }, (_, i) =>
  row('notificaciones/ficticia-' + String(i).padStart(3, '0'), { entity: 'asignaciones', entityId: 'ultimo' }));
