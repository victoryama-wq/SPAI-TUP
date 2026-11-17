// Operational packaging of the existing inventory/codec; no R05 endpoints or fixture runner.
import { createHash } from 'node:crypto';
import { docPath, planError } from './common.mjs';

export const cmp = (a, b) => a < b ? -1 : a > b ? 1 : 0;
export function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value !== null && typeof value === 'object') {
    return '{' + Object.keys(value).sort(cmp).map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
  }
  if (Object.is(value, -0)) return '-0';
  const result = JSON.stringify(value);
  if (result === undefined) throw planError('TIPO_NO_SOPORTADO', 'No se puede calcular la huella de un valor ausente.');
  return result;
}
export const sha256 = value => createHash('sha256').update(value).digest('hex');
export const fingerprint = value => sha256(canonical(value));

const INVALID = () => planError('TIPO_NO_SOPORTADO', 'Valor Firestore incompleto o tipo no admitido.');
const map = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function mapFields(fields, convert) {
  if (!map(fields)) throw INVALID();
  return Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, convert(value)]));
}
function transform(value, { plain, reference }) {
  if (!map(value) || Object.keys(value).length !== 1) throw INVALID();
  const [[type, v]] = Object.entries(value);
  const recur = x => transform(x, { plain, reference });
  switch (type) {
    case 'mapValue': {
      if (!map(v)) throw INVALID();
      const fields = mapFields(v.fields ?? {}, recur);
      return plain ? fields : { mapValue: { fields } };
    }
    case 'arrayValue': {
      if (!map(v) || v.values !== undefined && !Array.isArray(v.values)) throw INVALID();
      const values = (v.values ?? []).map(recur);
      return plain ? values : { arrayValue: { values } };
    }
    case 'referenceValue':
      if (typeof v !== 'string') throw INVALID();
      return plain ? reference(v) : { referenceValue: reference(v) };
    case 'integerValue': {
      if (typeof v !== 'string' || !/^-?\d+$/.test(v)) throw INVALID();
      // Never coerce to JS Number when making a copy.
      const number = Number(v);
      return plain ? (Number.isSafeInteger(number) ? number : v) : value;
    }
    case 'doubleValue':
      if (typeof v !== 'number' && !['NaN', 'Infinity', '-Infinity'].includes(v)) throw INVALID();
      return plain ? Number(v) : value;
    case 'nullValue': if (v === null || v === 'NULL_VALUE') return plain ? null : value; break;
    case 'booleanValue': if (typeof v === 'boolean') return plain ? v : value; break;
    case 'stringValue':
    case 'timestampValue':
    case 'bytesValue': if (typeof v === 'string') return plain ? v : value; break;
    case 'geoPointValue':
      if (map(v) && typeof v.latitude === 'number' && typeof v.longitude === 'number') return plain ? v : value;
      break;
  }
  throw INVALID();
}

export function interpret(fields, reference = () => null) {
  return mapFields(fields, v => transform(v, { plain: true, reference }));
}
export function relativeReference(resource, namespace) {
  const prefix = namespace + '/documents/';
  if (typeof resource !== 'string' || !resource.startsWith(prefix) || !docPath(resource.slice(prefix.length))) {
    throw planError('REFERENCIA_NATIVA_EXTERNA', 'Referencia nativa fuera del origen sintético.');
  }
  return resource.slice(prefix.length);
}
export function remap(fields, from, to) {
  return mapFields(fields, v => transform(v, { plain: false,
    reference: resource => to + '/documents/' + relativeReference(resource, from),
  }));
}
