// Same ordinary window enforced by cycleContext and Firestore Rules.
// No fixed cycle codes or account-specific diagnostic exceptions.
export function assignmentCycleWindow<T extends { id: string; code: string; status: string }>(cycles: T[]): T[] {
  const statuses = ['Preparacion', 'Captura', 'Captura cerrada'];
  const current = cycles.filter(c => statuses.includes(c.status));
  const closed = cycles.filter(c => c.status === 'Cerrado').sort((a, b) => b.code.localeCompare(a.code));
  const valid = cycles.length <= 2 && current.length <= 1 && cycles.every(c => /^\d{2}-\d$/.test(c.code)
    && [...statuses, 'Cerrado'].includes(c.status)) && new Set(cycles.map(c => c.code)).size === cycles.length
    && (!current.length || closed.every(c => c.code < current[0].code));
  return valid ? [...current, ...closed.slice(0, 1)] : [];
}
