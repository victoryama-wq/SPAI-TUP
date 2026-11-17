'use strict';

const { createHash } = require('node:crypto');
const P = require('../security/policy');
const { guardedWrite, catalogsReady } = require('../cycles/retirement-fence');
const { scanTransaction } = require('../shared/transaction-scan');

const LOTS = 'moodle_catalogos_plantillas';
const TEMPLATES = 'moodle_plantillas';
const POINTER = 'configuracion/moodle_catalogo_plantillas';
// Full validation precedes staging. Controlled chunks keep each transaction
// bounded; the pointer remains unchanged until the complete lot is verified.
const MAX_ROWS = 10000;
const CHUNK_ROWS = 150;
const TYPES = new Set([
  'Axiologica-Generica', 'Axiologica-Transversales', 'Demo', 'Transversal',
  'Propedeutico', 'Fusionadas de Maestria', 'Profesionalizantes Compartidas',
  'Por programa', 'Generica',
]);

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const key = value => {
  P.assert(typeof value === 'string' && /^[A-Za-z0-9_.-]{1,128}$/.test(value), 'Identificador inválido.', 'invalid-argument');
  return value;
};
const text = (value, limit = 240) => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, limit) : '';
const normalizedTemplate = value => text(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[\s-]+/g, '_');
const contentRow = row => ({ templateCourse: row.templateCourse, name: row.name, modality: row.modality, programCode: row.programCode, status: row.status });
const rowId = (lotId, index) => `${lotId}-${String(index + 1).padStart(5, '0')}`;

function rowResult(row, index) {
  const templateCourse = text(row?.templateCourse);
  const modality = text(row?.modality, 80);
  const programCode = text(row?.programCode, 80).toUpperCase();
  const status = text(row?.status, 16) || 'Activo';
  const errors = [];
  for (const [field, limit] of [['templateCourse', 240], ['name', 240], ['modality', 80], ['programCode', 80], ['status', 16]]) {
    if (row?.[field] != null && (typeof row[field] !== 'string' || row[field].length > limit)) errors.push(`Campo ${field} inválido o demasiado largo.`);
  }
  if (!templateCourse) errors.push('Falta el nombre corto Moodle.');
  if (!TYPES.has(modality)) errors.push('Tipo de plantilla no reconocido.');
  if (!['Activo', 'Inactivo'].includes(status)) errors.push('Estado inválido.');
  if (programCode && !/^[A-Za-z0-9_.-]{1,128}$/.test(programCode)) errors.push('Código de programa inválido.');
  if (modality === 'Por programa' && !programCode) errors.push('La plantilla por programa requiere programa.');
  return {
    rowNumber: Number.isSafeInteger(row?.rowNumber) ? row.rowNumber : index + 2,
    templateCourse,
    name: text(row?.name) || templateCourse,
    modality,
    programCode,
    status,
    normalizedTemplate: normalizedTemplate(templateCourse),
    errors,
  };
}

async function actorFor(tx, db, uid) {
  const profileSnapshot = await tx.get(db.doc(`usuarios/${key(uid)}`));
  const profile = profileSnapshot.data();
  const grant = profile?.delegationId
    ? (await tx.get(db.doc(`delegaciones/${key(profile.delegationId)}`))).data()
    : null;
  const actor = P.effective(profile, grant);
  P.assert(actor.active && actor.permissions.moodle === 'EDIT', 'No tienes edición vigente de Moodle.');
  P.requireCapability(actor, 'MANAGE_MOODLE_TEMPLATES');
  P.assert(P.isGeneral(profile), 'El reemplazo global de plantillas requiere Sistemas.');
  return { actor, profile };
}

async function validatePrograms(tx, db, codes) {
  const resolved = [];
  for (const code of codes) {
    const direct = await tx.get(db.doc(`programas/${key(code)}`));
    const aliases = await scanTransaction(tx, db.collection('nomenclaturas_programas').where('abbreviation', '==', code));
    const active = aliases.docs.filter(doc => doc.data()?.status === 'ACTIVA');
    const targets = new Set(active.map(doc => text(doc.data()?.programCode, 80).toUpperCase()).filter(Boolean));
    if (direct.exists) targets.add(code);
    if (targets.size !== 1) { resolved.push({ code, valid: false, target: null }); continue; }
    const target = [...targets][0];
    if (!/^[A-Za-z0-9_.-]{1,128}$/.test(target)) { resolved.push({ code, valid: false, target: null }); continue; }
    const program = target === code ? direct : await tx.get(db.doc(`programas/${target}`));
    resolved.push({ code, valid: program.exists && program.data()?.status === 'Activo'
      && text(program.data()?.code, 80).toUpperCase() === target, target });
  }
  return resolved;
}

async function validateStagedRows(tx, lotRef, lot) {
  P.assert(typeof lot.contentDigest === 'string' && lot.stagedCount === lot.rowCount,
    'El lote aún no está completamente preparado.', 'failed-precondition');
  const staged = await scanTransaction(tx, lotRef.collection('filas'));
  P.assert(staged.size === lot.rowCount && staged.docs.every((doc, index) => doc.id === rowId(lot.lotId, index)
    && doc.data().catalogVersionId === lot.lotId && doc.data().catalogState === 'PREPARANDO')
    && hash(staged.docs.map(doc => contentRow(doc.data()))) === lot.contentDigest,
  'El lote está incompleto o sus filas cambiaron.', 'failed-precondition');
}

function createTemplateCatalogService(db, { nowMillis = Date.now, beforeStageChunk = async () => {} } = {}) {
  return async function execute(caller, data) {
    P.assert(caller?.uid, 'Inicia sesión.', 'unauthenticated');
    const action = text(data?.action, 24);
    P.assert(['prepare', 'verify', 'activate'].includes(action), 'Operación de catálogo no admitida.', 'invalid-argument');
    const actorId = key(caller.uid);
    const operationId = key(data?.operationId);

    if (action === 'prepare') {
      P.assert(Array.isArray(data?.rows) && data.rows.length > 0 && data.rows.length <= MAX_ROWS,
        `Indica entre 1 y ${MAX_ROWS} filas para el lote.`, 'invalid-argument');
      const lotId = `tpl-${hash([actorId, operationId]).slice(0, 40)}`;
      const lotRef = db.doc(`${LOTS}/${lotId}`);
      const fingerprint = hash({ action, rows: data.rows });
      const rows = data.rows.map(rowResult);
      const result = await guardedWrite(db, async (tx, fence) => {
        P.assert(catalogsReady(fence), 'PUBLICACION_NO_PREPARADA: requiere control protegido verificado.', 'failed-precondition');
        const { actor, profile } = await actorFor(tx, db, actorId);
        const at = new Date(nowMillis()).toISOString();
        const existing = (await tx.get(lotRef)).data();
        if (existing) {
          P.assert(existing.fingerprint === fingerprint && existing.actorId === actorId,
            'El identificador de operación ya corresponde a otra solicitud.', 'already-exists');
          return existing.result;
        }

        const pointer = (await tx.get(db.doc(POINTER))).data() || {};
        const baseVersion = pointer.catalogoActivoVersionId || null;
        const legacy = baseVersion ? null : await scanTransaction(tx, db.collection(TEMPLATES));
        const legacyFingerprint = legacy ? hash(legacy.docs.map(doc => [doc.id, doc.data()])) : null;

        const duplicateKeys = new Set();
        const seen = new Set();
        for (const row of rows) {
          if (row.normalizedTemplate && seen.has(row.normalizedTemplate)) duplicateKeys.add(row.normalizedTemplate);
          seen.add(row.normalizedTemplate);
        }
        for (const row of rows) if (duplicateKeys.has(row.normalizedTemplate)) row.errors.push('Nombre corto Moodle duplicado en el lote.');

        const programCodes = [...new Set(rows.filter(row => row.programCode && /^[A-Za-z0-9_.-]{1,128}$/.test(row.programCode)).map(row => row.programCode))];
        const validatedPrograms = await validatePrograms(tx, db, programCodes);
        const allowedPrograms = new Set(validatedPrograms.filter(entry => entry.valid).map(entry => entry.code));
        for (const row of rows) {
          if (row.programCode && !allowedPrograms.has(row.programCode)) row.errors.push('Programa inexistente o inactivo.');
          if (row.programCode && !P.subset([row.programCode], actor.scope.programs)) row.errors.push('Programa fuera de tu ámbito vigente.');
        }

        const errors = rows.filter(row => row.errors.length);
        const result = {
          state: errors.length ? 'RECHAZADO' : 'PREPARADO',
          lotId,
          rowCount: rows.length,
          errorCount: errors.length,
          rows: rows.map(row => ({ rowNumber: row.rowNumber, templateCourse: row.templateCourse, errors: row.errors })),
        };
        P.assert(Buffer.byteLength(JSON.stringify({result, validatedPrograms}), 'utf8') <= 750000,
          'El diagnóstico del lote excede el tamaño seguro. Divide el archivo.', 'resource-exhausted');
        tx.create(lotRef, {
          schemaVersion: 1,
          lotId,
          state: errors.length ? 'CON_ERRORES' : 'PREPARANDO',
          fingerprint,
          actorId,
          actorName: text(profile?.name, 160) || actorId,
          actorRole: text(profile?.role, 120),
          createdAt: at,
          updatedAt: at,
          rowCount: rows.length,
          stagedCount: 0,
          contentDigest: hash(rows.map(contentRow)),
          errorCount: errors.length,
          baseVersion,
          legacyFingerprint,
          validatedPrograms,
          result,
        });
        return result;
      });
      if (result.state !== 'PREPARADO') return result;

      for (let start = 0; start < rows.length; start += CHUNK_ROWS) {
        const end = Math.min(start + CHUNK_ROWS, rows.length);
        await beforeStageChunk({ lotId, start, end });
        await guardedWrite(db, async (tx, fence) => {
          P.assert(catalogsReady(fence), 'PUBLICACION_NO_PREPARADA: requiere control protegido verificado.', 'failed-precondition');
          await actorFor(tx, db, actorId);
          const lot = (await tx.get(lotRef)).data();
          P.assert(lot && lot.fingerprint === fingerprint && lot.actorId === actorId,
            'El lote ya no corresponde a esta operación.', 'failed-precondition');
          if (lot.stagedCount >= end) return;
          P.assert(lot.state === 'PREPARANDO' && lot.stagedCount === start && lot.errorCount === 0,
            'La preparación está incompleta o cambió. Reintenta la misma operación.', 'aborted');
          const at = new Date(nowMillis()).toISOString();
          rows.slice(start, end).forEach((row, offset) => {
            const index = start + offset;
            tx.create(db.doc(`${LOTS}/${lotId}/filas/${rowId(lotId, index)}`), {
            templateCourse: row.templateCourse,
            name: row.name,
            modality: row.modality,
            programCode: row.programCode,
            status: row.status,
            catalogVersionId: lotId,
            catalogState: 'PREPARANDO',
            internalId: `TPL-${lotId.slice(-10)}-${String(index + 1).padStart(4, '0')}`,
            createdBy: actorId,
            createdByName: lot.actorName,
            createdByRole: lot.actorRole,
            createdAt: at,
            updatedAt: at,
            });
          });
          tx.update(lotRef, { stagedCount: end, updatedAt: at });
        });
      }
      return result;
    }

    return guardedWrite(db, async (tx, fence) => {
      P.assert(catalogsReady(fence), 'PUBLICACION_NO_PREPARADA: requiere control protegido verificado.', 'failed-precondition');
      const { profile } = await actorFor(tx, db, actorId);
      const at = new Date(nowMillis()).toISOString();

      const lotId = key(data?.lotId);
      const lotRef = db.doc(`${LOTS}/${lotId}`);
      const lot = (await tx.get(lotRef)).data();
      P.assert(lot, 'El lote no existe.', 'not-found');
      P.assert(lot.errorCount === 0, 'El lote contiene errores y no puede activarse.', 'failed-precondition');
      P.assert(lot.stagedCount === lot.rowCount, 'El lote aún no está completamente preparado.', 'failed-precondition');

      if (action === 'verify') {
        P.assert(['PREPARANDO', 'VERIFICADO'].includes(lot.state), 'El lote no puede verificarse en su estado actual.', 'failed-precondition');
        await validateStagedRows(tx, lotRef, lot);
        if (lot.state === 'PREPARANDO') tx.update(lotRef, { state: 'VERIFICADO', verifiedAt: at, verifiedBy: actorId, updatedAt: at });
        return { state: 'VERIFICADO', lotId, rowCount: lot.rowCount };
      }

      P.assert(lot.state === 'VERIFICADO', 'Verifica completamente el lote antes de activarlo.', 'failed-precondition');
      await validateStagedRows(tx, lotRef, lot);
      const pointerRef = db.doc(POINTER);
      const pointer = (await tx.get(pointerRef)).data() || {};
      const expected = data?.expectedActiveVersionId == null ? null : key(data.expectedActiveVersionId);
      const current = pointer.catalogoActivoVersionId || null;
      P.assert(expected === current && lot.baseVersion === current, 'El catálogo activo cambió. Actualiza antes de reemplazarlo.', 'aborted');
      P.assert(Array.isArray(lot.validatedPrograms) && lot.validatedPrograms.every(entry => entry?.valid === true && typeof entry.code === 'string'),
        'El lote no contiene referencias de programa verificables.', 'failed-precondition');
      const programsNow = await validatePrograms(tx, db, lot.validatedPrograms.map(entry => entry.code));
      P.assert(hash(programsNow) === hash(lot.validatedPrograms), 'Un programa o nomenclatura cambió. Prepara el catálogo de nuevo.', 'aborted');
      if (!current) {
        const legacy = await scanTransaction(tx, db.collection(TEMPLATES));
        P.assert(hash(legacy.docs.map(doc => [doc.id, doc.data()])) === lot.legacyFingerprint,
          'El catálogo anterior cambió. Prepara un lote nuevo.', 'aborted');
      }
      if (current) tx.update(db.doc(`${LOTS}/${current}`), { state: 'INACTIVO', deactivatedAt: at, deactivatedBy: actorId, updatedAt: at });
      tx.update(lotRef, { state: 'ACTIVO', activatedAt: at, activatedBy: actorId, updatedAt: at });
      tx.set(pointerRef, { catalogoActivoVersionId: lotId, updatedAt: at, updatedBy: actorId, schemaVersion: 1 }, { merge: true });
      tx.create(db.doc(`bitacora/catalogo_plantillas_${hash([actorId, operationId]).slice(0, 40)}`), {
        module: 'Moodle', action: 'CATALOGO_PLANTILLAS_REEMPLAZADO', source: 'SERVIDOR', integrity: 'VERIFICADO_SERVIDOR',
        actorId, user: text(profile?.name, 160) || actorId, createdAt: at, operationId,
        description: `Catálogo de plantillas activado: ${lotId}.`, previousCatalogVersionId: current, catalogVersionId: lotId,
      });
      return { state: 'ACTIVO', lotId, previousCatalogVersionId: current, rowCount: lot.rowCount };
    });
  };
}

module.exports = { createTemplateCatalogService, rowResult, validatePrograms };
