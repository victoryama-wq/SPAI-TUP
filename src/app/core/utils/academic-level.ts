const POSTGRADUATE_PROGRAM_TYPES = new Set([
  'maestria',
  'doctorado',
  'especialidad',
  'posgrado',
  'postgrado',
]);

/**
 * Classifies the institutional academic level only. Presentation fields such
 * as academic area, group labels, and program codes must not change it.
 */
export function isPostgraduateProgramType(programType: string | null | undefined): boolean {
  const normalized = String(programType ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();

  return POSTGRADUATE_PROGRAM_TYPES.has(normalized);
}
