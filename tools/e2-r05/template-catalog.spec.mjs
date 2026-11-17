import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createTemplateCatalogService } = require('../../functions/r05/template-catalog.js');

function memoryFirestore(initial) {
  const rows = new Map(Object.entries(initial));
  const doc = (path) => ({ path, id: path.split('/').at(-1), collection: (name) => collection(path + '/' + name) });
  const snapshot = (ref) => {
    const value = rows.get(ref.path);
    return { exists: value !== undefined, id: ref.id, ref, data: () => value };
  };
  const collection = (path, after = null, maximum = 200, filter = null) => ({
    queryPath: path,
    after,
    maximum,
    filter,
    orderBy() { return this; },
    where(field, operator, value) { assert.equal(operator, '=='); return collection(path, after, maximum, { field, value }); },
    startAfter(cursor) { return collection(path, cursor.id, maximum, filter); },
    limit(value) { return collection(path, after, value, filter); },
  });
  return {
    doc,
    collection,
    read(path) { return rows.get(path); },
    runTransaction: async (operation) => {
      const writes = [];
      const tx = {
        get: async (ref) => {
          if (!ref.queryPath) return snapshot(ref);
          const prefix = ref.queryPath + '/';
          const docs = [...rows.keys()].filter(path => path.startsWith(prefix) && !path.slice(prefix.length).includes('/'))
            .sort().map(path => snapshot(doc(path))).filter(item => (!ref.after || item.id > ref.after)
              && (!ref.filter || item.data()?.[ref.filter.field] === ref.filter.value)).slice(0, ref.maximum);
          return { docs, size: docs.length };
        },
        create: (ref, value) => writes.push(['create', ref.path, structuredClone(value)]),
        set: (ref, value, options) => writes.push(['set', ref.path, structuredClone(value), options]),
        update: (ref, value) => writes.push(['update', ref.path, structuredClone(value)]),
      };
      const result = await operation(tx);
      for (const [kind, path, value, options] of writes) {
        if (kind === 'create') {
          assert.equal(rows.has(path), false, `duplicate create ${path}`);
          rows.set(path, value);
        } else if (kind === 'set') {
          rows.set(path, options?.merge ? { ...(rows.get(path) ?? {}), ...value } : value);
        } else {
          assert.equal(rows.has(path), true, `missing update ${path}`);
          rows.set(path, { ...rows.get(path), ...value });
        }
      }
      return result;
    },
  };
}

const db = memoryFirestore({
  'r04_control/release-policy': { schemaVersion: 1, state: 'READY', protectedCatalogs: true },
  'usuarios/sistemas': { status: 'Activo', permissionSchemaVersion: 2, baseRole: 'ADMIN_GENERAL', name: 'Sistemas' },
  'programas/MAH': { code: 'MAH', status: 'Activo' },
});
const execute = createTemplateCatalogService(db, { nowMillis: () => 0 });
const actor = { uid: 'sistemas' };
const validRows = [{ rowNumber: 2, templateCourse: 'MAH_01', name: 'Maestría Salud', modality: 'Por programa', programCode: 'MAH', status: 'Activo' }];

const rejected = await execute(actor, { action: 'prepare', operationId: 'bad-lot', rows: [{ ...validRows[0], programCode: 'NOPE' }] });
assert.equal(rejected.state, 'RECHAZADO');
assert.equal(rejected.errorCount, 1);
assert.equal(db.read('configuracion/moodle_catalogo_plantillas'), undefined);
assert.equal([...['moodle_plantillas/tpl-unused-0001']].some(path => db.read(path)), false);

const prepared = await execute(actor, { action: 'prepare', operationId: 'good-lot', rows: validRows });
assert.equal(prepared.state, 'PREPARADO');
assert.equal(prepared.errorCount, 0);
assert.equal(db.read(`moodle_catalogos_plantillas/${prepared.lotId}`).state, 'PREPARANDO');
assert.equal(db.read(`moodle_catalogos_plantillas/${prepared.lotId}/filas/${prepared.lotId}-00001`).catalogState, 'PREPARANDO');

await execute(actor, { action: 'verify', operationId: 'verify-lot', lotId: prepared.lotId });
assert.equal(db.read(`moodle_catalogos_plantillas/${prepared.lotId}`).state, 'VERIFICADO');
await execute(actor, { action: 'activate', operationId: 'activate-lot', lotId: prepared.lotId, expectedActiveVersionId: null });
assert.equal(db.read('configuracion/moodle_catalogo_plantillas').catalogoActivoVersionId, prepared.lotId);
assert.equal(db.read(`moodle_catalogos_plantillas/${prepared.lotId}`).state, 'ACTIVO');

const later = await execute(actor, { action: 'prepare', operationId: 'later-lot', rows: [{ ...validRows[0], templateCourse: 'MAH_02' }] });
await execute(actor, { action: 'verify', operationId: 'verify-later', lotId: later.lotId });
await assert.rejects(
  execute(actor, { action: 'activate', operationId: 'stale-lot', lotId: later.lotId, expectedActiveVersionId: null }),
  error => error.code === 'aborted',
);
const many = Array.from({ length: 342 }, (_, index) => ({ ...validRows[0], templateCourse: `MAH_${index}`, rowNumber: index + 2 }));
const larger = await execute(actor, { action: 'prepare', operationId: 'large-lot', rows: many });
assert.equal(larger.rowCount, 342);
assert.equal(db.read(`moodle_catalogos_plantillas/${larger.lotId}/filas/${larger.lotId}-00342`).templateCourse, 'MAH_341');
console.log('template-catalog.spec: PASS');
