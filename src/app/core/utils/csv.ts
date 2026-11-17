/** Parse complete CSV records before interpreting line breaks (E2-C10). */
export function parseCsvDocument(input: string): string[][] {
  const content = input.replace(/^\uFEFF/, '');
  let quoted = false, commas = 0, semicolons = 0;
  // Detect from the first nonblank logical record, not a physical line.
  for (let i = 0; i < content.length; i++) {
    const char = content[i];
    if (char === '"') {
      if (quoted && content[i + 1] === '"') i++;
      else quoted = !quoted;
    } else if (!quoted) {
      if (char === ',') commas++;
      if (char === ';') semicolons++;
      if ((char === '\n' || char === '\r') && content.slice(0, i).trim()) break;
    }
  }
  const delimiter = semicolons > commas ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [], value = '', inQuotes = false, afterQuote = false;
  const finishField = () => { row.push(value.trim()); value = ''; afterQuote = false; };
  const finishRow = () => { finishField(); if (row.some(cell => cell.length > 0)) rows.push(row); row = []; };
  for (let i = 0; i < content.length; i++) {
    const char = content[i];
    if (inQuotes) {
      if (char === '"') {
        if (content[i + 1] === '"') { value += '"'; i++; }
        else { inQuotes = false; afterQuote = true; }
      } else value += char;
    } else if (char === delimiter) finishField();
    else if (char === '\n' || char === '\r') {
      finishRow(); if (char === '\r' && content[i + 1] === '\n') i++;
    } else if (char === '"') {
      if (afterQuote || value.trim()) throw new Error('CSV inválido: comillas dentro de un campo sin delimitar.');
      value = ''; inQuotes = true;
    } else if (afterQuote) {
      if (char !== ' ' && char !== '\t') throw new Error('CSV inválido: texto después del cierre de comillas.');
    } else value += char;
  }
  if (inQuotes) throw new Error('CSV inválido: falta cerrar un campo entre comillas.');
  finishRow();
  return rows;
}

/** Reject ambiguous headers and data outside the declared columns. */
export function validateCsvStructure(rows: string[][], normalizeHeader: (value: string) => string): void {
  if (!rows.length) return;
  const headers = rows[0].map(normalizeHeader);
  if (headers.some(header => !header) || new Set(headers).size !== headers.length) {
    throw new Error('CSV inválido: hay encabezados vacíos o duplicados.');
  }
  const extra = rows.findIndex((row, index) => index > 0 && row.length > headers.length);
  if (extra >= 0) throw new Error(`CSV inválido: el registro ${extra + 1} tiene más columnas que el encabezado.`);
}
