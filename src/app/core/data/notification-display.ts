import type { SystemNotification } from './system-notifications.repository';

const roles: Record<string, string> = {
  ADMIN_GENERAL: 'Sistemas', ADMIN_OPERATIVO: 'Sistemas',
  COORDINACION_ACADEMICA: 'Coordinación académica', ALTA_DOCENTES: 'Alta de docentes',
  CUSTOM: 'Acceso personalizado', PENDING: 'Sin configurar',
};
const actions: Record<string, [string, string]> = {
  'r04.delete.request': ['Solicitud de baja de asignación', 'solicitó la baja de una asignación'],
  // The same event covers approval, rejection and follow-up; do not infer its outcome.
  'r04.delete.resolve': ['Seguimiento de solicitud de baja', 'actualizó el seguimiento de una solicitud de baja'],
  'r04.assignment.restore': ['Asignación restaurada en SPAI', 'restauró una asignación en SPAI'],
  'r04.copy.destroyLocal': ['Copia eliminada', 'eliminó una copia de recuperación'],
  'request.create': ['Solicitud académica registrada', 'registró una solicitud académica'],
  'request.manage': ['Seguimiento de solicitud académica', 'actualizó el seguimiento de una solicitud académica'],
  'request.resolve': ['Resultado de solicitud académica', 'registró el resultado de una solicitud académica'],
  'assignment.create': ['Asignación registrada', 'registró una asignación'],
  'assignment.edit': ['Asignación actualizada', 'actualizó una asignación'],
  'assignment.correctMoodleId': ['ID Moodle corregido', 'corrigió el ID Moodle de una asignación'],
  'share.link': ['Grupo vinculado', 'vinculó un grupo a una asignación compartida'],
  'share.unlink': ['Grupo desvinculado', 'retiró el vínculo de un grupo de una asignación compartida'],
  'enrollment.edit': ['Inscripciones actualizadas', 'actualizó las inscripciones de una asignación'],
  'moodle.status': ['Seguimiento de Moodle actualizado', 'actualizó el seguimiento de Moodle'],
  'moodle.confirm': ['Declaración sobre Moodle registrada', 'registró una declaración sobre la actualización en Moodle'],
};

/** Presentation only: use the event's captured identity, never today's role.
 * Legacy event notifications store their action/cycle in the writer's fixed
 * message format. Leave unrelated prose and stored delivery evidence intact. */
export function notificationPresentation(n: SystemNotification): {title: string; message: string} {
  if (!n.r03EventId) return {title: n.title, message: n.message};
  const area = n.actorArea || n.actorRole;
  const prefix = `${n.actorName} · ${area}: `;
  if (!n.message.startsWith(prefix)) return {title: n.title, message: n.message};
  const body = n.message.slice(prefix.length);
  const match = /^([a-z]\w*(?:\.\w+)+)\. Ciclo ([^.]+)\.(?: |$)/.exec(body);
  const label = roles[area] || area;
  const actor = n.actorName + (label && label !== n.actorName ? ` (${label})` : '');
  if (!match) return {title: n.title, message: `${actor}: ${body}`};
  const [title, verb] = actions[match[1]] || ['Actualización académica', 'registró una operación académica'];
  const cycle = match[2] === 'no aplica' ? '' : ` del ciclo ${match[2]}`;
  const followUp = ['r04.delete.request', 'r04.delete.resolve'].includes(match[1]) ? ' Consulta su seguimiento en Solicitudes.' : '';
  return {title, message: `${actor} ${verb}${cycle}.${followUp}`};
}
