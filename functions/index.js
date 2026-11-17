const { initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { logger } = require('firebase-functions');
const { defineSecret } = require('firebase-functions/params');
const {
  onDocumentCreated,
  onDocumentDeleted,
  onDocumentUpdated,
} = require('firebase-functions/v2/firestore');
const { HttpsError, onCall, onRequest } = require('firebase-functions/v2/https');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const nodemailer = require('nodemailer');
const { resolveLocalRuntime } = require('./local-runtime');

const localRuntime = resolveLocalRuntime();
initializeApp(localRuntime ? { projectId: localRuntime.projectId } : undefined);

const db = getFirestore();
const r04RuntimeAccount='r04-runtime@spai-6ef68.iam.gserviceaccount.com';
const r04VerifierAccount='r04-verifier@spai-6ef68.iam.gserviceaccount.com';
const r04RuntimeOptions=localRuntime?{}:{serviceAccount:r04RuntimeAccount};
// Code only: publishing/activating these schedules requires a separate deployment.
// The scheduler never calls the local physical-file effect executor.
exports.r04AssignmentExpiration = onSchedule({schedule:'every 5 minutes',timeZone:'UTC',region:'us-central1',retryCount:3,...r04RuntimeOptions},async()=>{
  if(!localRuntime&&!await require('./r04/operational-policy').workerEnabled(db,'assignmentExpiration'))return;
  const outcomes=await require('./r04/assignment-expiration').createAssignmentExpiration(db).sweep();
  logger.info('R04 assignment retention', {outcomes});
});
exports.r04AuditRetention = onSchedule({schedule:'* * * * *',timeZone:'UTC',region:'us-central1',retryCount:3,
  timeoutSeconds:60,maxInstances:1,concurrency:1,...r04RuntimeOptions},async event=>{
  const invocationId=require('node:crypto').randomUUID(),eventId=String(event.jobName)+'@'+String(event.scheduleTime);
  logger.info('R04 audit invocation started',{invocationId,eventId});
  try{
    const result=await require('./r04/audit-retention-batches').createAuditRetention(db,{allowEmulator:!!localRuntime,
      onProgress:batch=>logger.info('R04 audit batch',{invocationId,...batch})}).run({eventId,invocationId});
    logger.info('R04 audit invocation finished',{invocationId,eventId,...result});
  }catch(error){logger.error('R04 audit invocation failed',{invocationId,eventId,code:String(error.code||error.message)});throw error;}
});
const {guardedWrite,appendAudit}=require('./cycles/retirement-fence');
const {deliverLegacyNotice}=require('./cycles/legacy-notification');
const smtpPassword = defineSecret('SPAI_SMTP_PASSWORD');

const SMTP_HOST = 'smtp.gmail.com';
const SMTP_PORT = 587;
const SMTP_USER = 'noreply@tecplayacar.edu.mx';
const FROM_EMAIL = 'SPAI TUP <noreply@tecplayacar.edu.mx>';
const BRAND_LOGO_URL = 'https://spai-6ef68.web.app/brand/tup-logo-full.png';
const BRAND_MASCOT_URL = 'https://spai-6ef68.web.app/brand/tup-mascot-login.png';
const ASSIGNMENT_ALERTS_CONFIG_ID = 'notificaciones_asignaciones';

async function alreadyAuditedR03(assignmentId, assignment) {
  if(assignment?.r04OperationId){
    const audit=await db.doc('bitacora/r04_'+assignment.r04OperationId).get();
    if(audit.exists&&audit.data().assignmentId===assignmentId)return true;
  }
  const operationId=assignment?.r03OperationId;
  if(typeof operationId!=='string' || !/^[\w.-]{1,361}$/.test(operationId)) return false;
  const audit=await db.doc(`bitacora/r03_${operationId}`).get();
  return audit.exists && audit.data().changes?.some(c=>c.collection==='asignaciones' && c.id===assignmentId && (c.afterRevision??c.after?.revision)===assignment.revision);
}

/**
 * Bitacora confiable, fase inicial.
 *
 * Estas entradas se generan desde Cloud Functions despues de que Firestore
 * confirma la operacion. No dependen de que la pantalla siga abierta ni de
 * codigo que pueda ejecutar el navegador del usuario.
 */
exports.auditAssignmentCreated = onDocumentCreated(
  { document: 'asignaciones/{assignmentId}', region: 'us-central1', retry: true },
  async (event) => {
    const assignment = event.data?.data();

    if (!assignment) {
      return null;
    }

    if(await alreadyAuditedR03(event.params.assignmentId,assignment)) return null;

    return writeTrustedAssignmentAudit({
      eventId: event.id,
      action: 'ASIGNACION_CREADA_SERVIDOR',
      eventAt: event.time,
      assignmentId: event.params.assignmentId,
      after: assignment,
      changes: {},
    });
  },
);

exports.auditAssignmentUpdated = onDocumentUpdated(
  { document: 'asignaciones/{assignmentId}', region: 'us-central1', retry: true },
  async (event) => {
    const before = event.data?.before.data();
    const after = event.data?.after.data();

    if (!before || !after) {
      return null;
    }

    if(await alreadyAuditedR03(event.params.assignmentId,after)) return null;

    const changes = trustedAssignmentChanges(before, after);

    if (!Object.keys(changes).length) {
      return null;
    }

    return writeTrustedAssignmentAudit({
      eventId: event.id,
      action: after.deletedAt && !before.deletedAt
        ? 'ASIGNACION_ELIMINADA_SERVIDOR'
        : 'ASIGNACION_ACTUALIZADA_SERVIDOR',
      eventAt: event.time,
      assignmentId: event.params.assignmentId,
      before,
      after,
      changes,
    });
  },
);

exports.auditAssignmentDeleted = onDocumentDeleted(
  { document: 'asignaciones/{assignmentId}', region: 'us-central1', retry: true },
  async (event) => {
    const assignment = event.data?.data();

    if (!assignment) {
      return null;
    }

    if(assignment.pendingDeletionRequestId){
      const request=await db.doc('solicitudes_baja_r04/'+assignment.pendingDeletionRequestId).get();
      if(request.exists&&request.data().assignmentId===event.params.assignmentId&&request.data().status==='APROBADA')return null;
    }
    if(['CARGADO_MOODLE','VALIDADO'].includes(assignment.status)){
      const archiveId=require('./r04/service').loadedRecoveryId(event.params.assignmentId,assignment.revision||0);
      const archive=(await db.doc('recuperacion_asignaciones/'+archiveId).get()).data();
      if(archive?.kind==='BAJA_CARGADA'&&archive.assignmentId===event.params.assignmentId&&archive.generation===archiveId)return null;
    }
    if(assignment.status==='EN_CAPTURA'){
      const revision=assignment.revision||0;
      const deletionId=require('./r04/service').captureDeletionId(event.params.assignmentId,revision);
      const marker=(await db.doc('bajas_captura_r04/'+deletionId).get()).data();
      if(marker?.assignmentId===event.params.assignmentId&&marker.revision===revision)return null;
    }
    return writeTrustedAssignmentAudit({
      eventId: event.id,
      action: 'ASIGNACION_ELIMINADA_SERVIDOR',
      eventAt: event.time,
      assignmentId: event.params.assignmentId,
      before: assignment,
      changes: { registro: { before: 'Activo', after: 'Eliminado permanentemente' } },
    });
  },
);

exports.auditAssignmentAlertsConfiguration = onDocumentUpdated(
  { document: `configuracion/${ASSIGNMENT_ALERTS_CONFIG_ID}`, region: 'us-central1', retry: true },
  async (event) => {
    const before = event.data?.before.data() || {};
    const after = event.data?.after.data() || {};

    if (before.enabled === after.enabled) {
      return null;
    }

    return writeAudit({
      module: 'Bitacora',
      action: after.enabled ? 'ALERTAS_ASIGNACIONES_ACTIVADAS_SERVIDOR' : 'ALERTAS_ASIGNACIONES_PAUSADAS_SERVIDOR',
      description: after.enabled
        ? 'El servidor confirmo la activacion de alertas de cambios de asignaciones.'
        : 'El servidor confirmo la pausa de alertas de cambios de asignaciones.',
      user: trustedText(after.updatedByName, 'Usuario no identificado'),
      userRole: 'Sistemas',
      entity: 'configuracion',
      entityId: ASSIGNMENT_ALERTS_CONFIG_ID,
      metadata: {
        enabled: Boolean(after.enabled),
        updatedBy: trustedText(after.updatedBy, ''),
      },
      createdAt: new Date().toISOString(),
      serverRecordedAt: FieldValue.serverTimestamp(),
      source: 'SERVIDOR',
      integrity: 'VERIFICADO_SERVIDOR',
    }, event.id);
  },
);

function writeTrustedAssignmentAudit({ eventId, eventAt, action, assignmentId, before = null, after = null, changes }) {
  const assignment = after || before || {};
  const isDeleted = action.includes('ELIMINADA');
  const actorName = trustedText(
    isDeleted ? assignment.deletedByName : assignment.updatedByName || assignment.createdByName,
    'Usuario no identificado',
  );
  const actorRole = trustedText(
    isDeleted ? assignment.deletedByRole : assignment.updatedByRole || assignment.createdByRole,
    'Sin rol registrado',
  );
  const subject = [trustedText(assignment.subjectId, ''), trustedText(assignment.subjectName, 'Asignatura sin nombre')]
    .filter(Boolean)
    .join(' - ');
  const summary = Object.keys(changes)
    .map((field) => trustedAssignmentFieldLabel(field))
    .join(', ');

  return writeAudit({
    module: 'Asignaciones',
    action,
    description: isDeleted
      ? `El servidor confirmo la eliminacion de ${subject} (${trustedText(assignment.group, 'sin grupo')}).`
      : action.includes('CREADA')
        ? `El servidor confirmo el alta de ${subject} para ${trustedText(assignment.group, 'caso especial')}.`
        : `El servidor confirmo la actualizacion de ${subject}${summary ? `: ${summary}.` : '.'}`,
    user: actorName,
    userRole: actorRole,
    actorId: trustedText(isDeleted ? assignment.deletedBy : assignment.updatedBy || assignment.createdBy, '') || null,
    actorName,
    actorRole,
    entity: 'asignaciones',
    entityId: assignmentId,
    metadata: {
      cycle: trustedText(assignment.cycle, ''),
      program: trustedText(assignment.program, ''),
      group: trustedText(assignment.group, ''),
      subjectId: trustedText(assignment.subjectId, ''),
      subjectName: trustedText(assignment.subjectName, ''),
      moodleId: trustedText(assignment.moodleId, ''),
      changedFields: Object.keys(changes).map((field) => trustedAssignmentFieldLabel(field)),
      changes,
    },
    createdAt: eventAt,
    serverRecordedAt: FieldValue.serverTimestamp(),
    source: 'SERVIDOR',
    integrity: 'VERIFICADO_SERVIDOR',
  }, eventId);
}

function trustedAssignmentChanges(before, after) {
  const fields = [
    'cycle', 'program', 'group', 'subjectId', 'subjectName', 'moodleId',
    'teacherMoodleUser', 'teacherName', 'status', 'shared', 'sharedGroups',
    'sharedPrograms', 'special', 'studentEnrollments', 'observations', 'deletedAt',
  ];

  return fields.reduce((changes, field) => {
    const previous = trustedComparableAssignmentValue(field, before[field]);
    const next = trustedComparableAssignmentValue(field, after[field]);

    if (JSON.stringify(previous) !== JSON.stringify(next)) {
      changes[field] = { before: previous, after: next };
    }

    return changes;
  }, {});
}

function trustedComparableAssignmentValue(field, value) {
  if (field === 'studentEnrollments') {
    const amount = String(value || '').split(/[\s,;\n]+/).filter(Boolean).length;
    return amount ? `${amount} matricula(s)` : 'Sin matriculas adicionales';
  }

  if (Array.isArray(value)) {
    return value.map((item) => String(item || '').trim()).filter(Boolean).sort();
  }

  if (typeof value === 'boolean') {
    return value ? 'Si' : 'No';
  }

  return trustedText(value, 'Sin dato');
}

function trustedAssignmentFieldLabel(field) {
  const labels = {
    cycle: 'Ciclo',
    program: 'Programa',
    group: 'Grupo base',
    subjectId: 'Clave de asignatura',
    subjectName: 'Asignatura',
    moodleId: 'ID Moodle',
    teacherMoodleUser: 'Usuario Moodle del docente',
    teacherName: 'Docente',
    status: 'Estatus',
    shared: 'Clase compartida',
    sharedGroups: 'Grupos compartidos',
    sharedPrograms: 'Programas compartidos',
    special: 'Caso especial',
    studentEnrollments: 'Matriculas adicionales',
    observations: 'Observaciones',
    deletedAt: 'Eliminacion',
  };

  return labels[field] || field;
}

function trustedText(value, fallback) {
  const text = String(value || '').trim();
  return text || fallback;
}

exports.sendEmailForNotification = onDocumentCreated(
  {
    document: 'notificaciones/{notificationId}',
    region: 'us-central1',
    retry: true,
    secrets: localRuntime ? [] : [smtpPassword],
  },
  async (event) => {
    if (!event.data) return;
    const notificationId = event.params.notificationId;
    return deliverLegacyNotice(db, notificationId, async notification => {
      if (localRuntime) {
        return { emailStatus: 'SIMULADO_LOCAL', emailUpdatedAt: FieldValue.serverTimestamp(),
          emailRecipients: [], emailRecipientCount: 0 };
      }
      if (shouldSkipAssignmentMilestoneEmail(notification)) {
        return { emailStatus: 'OMITIDO_HITO_NO_VALIDO', emailUpdatedAt: FieldValue.serverTimestamp() };
      }
      const recipients = await recipientsForNotification(notification);
      if (!recipients.length) return { emailStatus: 'SIN_DESTINATARIOS', emailUpdatedAt: FieldValue.serverTimestamp() };
      const transporter = nodemailer.createTransport({
        host: SMTP_HOST, port: SMTP_PORT, secure: false,
        auth: { user: SMTP_USER, pass: smtpPassword.value() },
      });
      await transporter.sendMail({
        from: FROM_EMAIL, to: recipients,
        subject: `SPAI TUP - ${notification.title || 'Nueva notificacion'}`,
        text: plainTextBody(notification), html: htmlBody(notification),
      });
      return { emailStatus: 'ENVIADO', emailSentAt: FieldValue.serverTimestamp(),
        emailUpdatedAt: FieldValue.serverTimestamp(), emailRecipients: recipients,
        emailRecipientCount: recipients.length };
    });
  },
);

const security = require('./security/service');
const securityService = security.createSecurityService(db);
const securedCall = (handler, options = {}) => onCall({ region: 'us-central1', ...options }, async request => {
  try { return await handler(request); }
  catch (error) {
    const allowed = ['invalid-argument', 'unauthenticated', 'permission-denied', 'not-found', 'already-exists', 'failed-precondition', 'aborted', 'resource-exhausted'];
    const code = allowed.includes(error.code) ? error.code : error.code === 10 ? 'aborted' : 'internal';
    throw new HttpsError(code, code === 'internal' ? 'No se pudo confirmar la operación.' : error.message);
  }
});
const cycleService = require('./cycles/service').createCycleService(db);
// R04 publication keeps R03's original status declaration. The R05 workflow
// remains available only to the existing local candidate, never this release.
const r03Service = require('./r03/service').createR03Service(db,{templateDeclarations:Boolean(localRuntime)});
exports.r03Command = securedCall(request => r03Service.execute(request.auth, request.data));
exports.r03Result = securedCall(request => r03Service.result(request.auth, request.data));
exports.r03Withdraw = securedCall(request => r03Service.withdraw(request.auth, request.data));
const r04Service = require('./r04/service').createR04Service(db);
exports.r04Command = securedCall(async request => {
  if(!localRuntime)await require('./r04/operational-policy').operationalPolicy(db,'assignments');
  return r04Service.execute(request.auth,request.data);
},r04RuntimeOptions);
exports.r04Result = securedCall(request => r04Service.result(request.auth, request.data));
exports.r04Requests = securedCall(request => r04Service.list(request.auth));
exports.r04RecoveryList = securedCall(request => r04Service.recoveryList(request.auth));
exports.r04RecoveryDetail = securedCall(request => r04Service.recoveryDetail(request.auth, request.data));
exports.r04RecoveryAccess = securedCall(request => r04Service.recoveryAccess(request.auth, request.data));
exports.r04ExportCheck = securedCall(request => r04Service.exportCheck(request.auth, request.data));
exports.deliverR03Notification = onDocumentCreated({document:'eventos_r03/{eventId}',region:'us-central1',retry:true},event=>require('./r03/notifications').deliver(db,event.params.eventId,{local:Boolean(localRuntime)}));
exports.cycleCommand = securedCall(request => cycleService.execute(request.auth, request.data));
exports.cycleContext = securedCall(request => cycleService.inspect(request.auth));
exports.securityCommand = securedCall(request => securityService.execute(request.auth, request.data));
exports.securityDirectory = securedCall(request => securityService.list(request.auth));
const deletionPreviewKey = defineSecret('SPAI_USER_DELETION_PREVIEW_KEY');
const userDeletion = require('./security/user-deletion').createUserDeletionService(db, getAuth(), { previewKey: () => deletionPreviewKey.value() });
exports.userDeletionCommand = securedCall(request => userDeletion.execute(request.auth, request.data), { secrets: [deletionPreviewKey] });
// Local R04 retirement supports legacy revisions and retains verified foreign history.
// Same server commands in a release build; absent policy fails closed. No fallback
// to client deletion, and no custody/destruction adapter is enabled by this export.
const reconcileEffect = require('./cycles/effect-reconciliation').createEffectReconciliation(db, getAuth());
exports.c05ReconcileEffect = securedCall(request => reconcileEffect(request.auth, request.data));
const catalogOperations = require('./cycles/catalog-operations').createCatalogOperations(db);
const catalogClientAudit = require('./cycles/client-audit').createClientAudit(db);
exports.c05CatalogOperation = securedCall(request => request.data?.action==='audit.client'
  ? catalogClientAudit(request.auth,request.data) : catalogOperations(request.auth, request.data));
const templateCatalog = require('./r05/template-catalog').createTemplateCatalogService(db);
exports.r05TemplateCatalog = securedCall(request => templateCatalog(request.auth, request.data));
const templateOperations = require('./r05/template-operations').createTemplateOperations(db);
exports.r05TemplateCommand = securedCall(request => templateOperations(request.auth, request.data), { timeoutSeconds: 120 });
const templateExport = require('./r05/template-export').createTemplateExportService(db);
exports.r05TemplateExport = securedCall(request => templateExport(request.auth, request.data), { timeoutSeconds: 300 });
const templateChoices = require('./r05/template-declaration').createTemplateChoices(db);
exports.r05TemplateChoices = securedCall(request => templateChoices(request.auth, request.data), { timeoutSeconds: 120 });
const categoryOperations = require('./r05/category-operations').createCategoryOperations(db);
exports.r05CategoryCommand = securedCall(request => categoryOperations(request.auth, request.data), { timeoutSeconds: 120 });
const programOperations = require('./r05/program-operations').createProgramOperations(db);
exports.r05ProgramCommand = securedCall(request => programOperations(request.auth, request.data), { timeoutSeconds: 120 });
const nomenclatureBatch = require('./r05/nomenclature-batch').createNomenclatureBatch(db);
exports.r05NomenclatureBatch = securedCall(request => nomenclatureBatch(request.auth, request.data), { timeoutSeconds: 120 });
const categoryBatch = require('./r05/category-batch').createCategoryBatch(db);
exports.r05CategoryBatch = securedCall(request => categoryBatch(request.auth, request.data), { timeoutSeconds: 120 });
const subjectBatch = require('./r05/subject-batch').createSubjectBatch(db);
exports.r05SubjectBatch = securedCall(request => subjectBatch(request.auth, request.data), { timeoutSeconds: 120 });
const groupBatch = require('./r05/group-batch').createGroupBatch(db);
exports.r05GroupBatch = securedCall(request => groupBatch(request.auth, request.data), { timeoutSeconds: 120 });
const teacherBatch = require('./r05/teacher-batch').createTeacherBatch(db);
exports.r05TeacherBatch = securedCall(request => teacherBatch(request.auth, request.data), { timeoutSeconds: 120 });
const groupPage = require('./r05/group-page').createGroupPage(db);
exports.r05GroupPage = securedCall(request => groupPage(request.auth, request.data), { timeoutSeconds: 120 });
const subjectPage = require('./r05/subject-page').createSubjectPage(db);
exports.r05SubjectPage = securedCall(request => subjectPage(request.auth, request.data), { timeoutSeconds: 120 });
const catalogPage = require('./r05/catalog-page').createCatalogPage(db);
exports.r05CatalogPage = securedCall(request => catalogPage(request.auth, request.data), { timeoutSeconds: 120 });
const teacherPage = require('./r05/teacher-page').createTeacherPage(db);
exports.r05TeacherPage = securedCall(request => teacherPage(request.auth, request.data), { timeoutSeconds: 120 });
const auditPage = require('./r05/audit-page').createAuditPage(db);
exports.r05AuditPage = securedCall(request => auditPage(request.auth, request.data), { timeoutSeconds: 120 });
if (localRuntime) {
  if (localRuntime.offset === 52000) {
    const { resolve } = require('node:path');
    const queryRetiredCycle = require('./r04/retired-cycle-query').createRetiredCycleQuery(db, {
      custodyRoot: resolve(__dirname, process.env.SPAI_CONSOLIDATED_CUSTODY || '../.local/rat04-01/custody'),
    });
    exports.rat04RetiredCycleQuery = securedCall(request => queryRetiredCycle(request.auth, request.data));
    if (process.env.SPAI_CONSOLIDATED_OPERATOR === 'true') {
      let localOperator;
      exports.c05RetirementOperator = securedCall(async request => {
        localOperator ||= import('../tools/e2-r04/unified/operator.mjs').then(m => m.operator());
        return (await localOperator).execute(request.auth, request.data);
      });
    }
  }
} else {
  const custody=require('./r04/firebase-custody').createFirebaseCustody(require('firebase-admin/storage').getStorage().bucket('spai-6ef68-academic-r04'),{
    provisioningProof:async()=>(await db.doc('r04_control/release-policy').get()).data()?.r04?.bucketMetadata?.provisioningProof,
  });
  const source=require('./r04/firestore-source').createFirestoreSource();
  const packages=require('./r04/firebase-cycle-packages').createFirebaseCyclePackages(db,{custody,source});
  exports.c05RetirementOperator=securedCall(request=>packages.execute(request.auth,request.data),{...r04RuntimeOptions,timeoutSeconds:540,memory:'1GiB'});
  const query=require('./r04/retired-cycle-query').createRetiredCycleQuery(db,{load:packages.load});
  exports.rat04RetiredCycleQuery=securedCall(async request=>{
    await require('./r04/operational-policy').operationalPolicy(db,'cycles');
    return query(request.auth,request.data);
  },r04RuntimeOptions);
  const deleteCopy=require('./r04/firebase-cycle-deletion').createFirebaseCycleDeletion(db,{custody,packages});
  exports.r04CycleCopyDelete=securedCall(request=>deleteCopy(request.auth,request.data),{...r04RuntimeOptions,timeoutSeconds:120});
  exports.r04RestorationVerifier=onRequest({region:'us-central1',...r04RuntimeOptions,invoker:[r04VerifierAccount],timeoutSeconds:540,memory:'1GiB'},async(req,res)=>{
    res.set('Cache-Control','no-store');
    if(req.method!=='POST')return res.status(405).end();
    try{
      const result=req.body?.action==='claim'?await packages.claim(r04VerifierAccount,req.body.claimId):
        req.body?.action==='complete'?await packages.complete(r04VerifierAccount,req.body):null;
      if(!['claim','complete'].includes(req.body?.action))return res.status(400).json({code:'ACTION_INVALID'});
      return res.json(result);
    }catch(error){logger.warn('R04 verifier failed',{code:error.code||'UNKNOWN'});return res.status(409).json({code:error.code||'UNCONFIRMED',message:String(error.message).slice(0,300)});}
  });
}
exports.deliverSecurityNotification = onDocumentCreated({ document: 'eventos_seguridad/{eventId}', region: 'us-central1', retry: true }, event => security.processNotification(db, event.params.eventId, Boolean(localRuntime)));
exports.syncUserProfileByEmail = securedCall(async request => {
  const auth = request.auth;
  if (!auth?.uid || !auth.token?.email) throw new HttpsError('unauthenticated', 'Inicia sesión.');
  const email = String(auth.token.email).trim().toLowerCase();
  if (!/^[a-z0-9._+-]+@tecplayacar\.edu\.mx$/.test(email) || auth.token.email_verified !== true) throw new HttpsError('permission-denied', 'Se requiere correo institucional verificado.');
  return guardedWrite(db,async tx => {
    const fence = db.doc('seguridad/control'); const lock = await tx.get(fence);
    const uidRef = db.collection('usuarios').doc(auth.uid); const canonical = await tx.get(uidRef);
    const blocked = await Promise.all([tx.get(db.doc('bloqueos_identidad/' + auth.uid)), tx.get(db.doc('bajas_correo/' + email))]);
    if (canonical.data()?.deletedAt || blocked.some(s => s.exists)) throw new HttpsError('permission-denied', 'Acceso dado de baja. La reincorporación requiere un procedimiento administrativo explícito.');
    // Never replace an existing canonical profile with a more privileged duplicate.
    if (canonical.exists && canonical.data().authUid === auth.uid) return { synced: true, uid: auth.uid };
    if (canonical.exists && !canonical.data().authUid && !canonical.data().identityAliasOf && canonical.data().email === email) {
      tx.update(uidRef, { authUid: auth.uid });
      tx.set(fence, { revision: (lock.data()?.revision || 0) + 1 });
      return { synced: true, uid: auth.uid };
    }
    const matches = await tx.get(db.collection('usuarios').where('email', '==', email).limit(3));
    const candidates = matches.docs.filter(d => d.id !== auth.uid && !d.data().identityAliasOf);
    if (!candidates.length) return { synced: false, reason: 'not-found' };
    if (candidates.length !== 1 || (candidates[0].data().authUid && candidates[0].data().authUid !== auth.uid)) throw new HttpsError('failed-precondition', 'Identidad ambigua; solicita revisión administrativa.');
    if (canonical.exists) throw new HttpsError('failed-precondition', 'El perfil existente requiere revisión antes de vincularse.');
    const source = candidates[0]; const now = new Date().toISOString();
    const references = await Promise.all(['delegaciones', 'asignaciones_roles', 'revisiones_roles'].map(collection => tx.get(db.collection(collection).where('userId', '==', source.id).limit(101))));
    if (references.reduce((n, snapshot) => n + snapshot.size, 0) > 100) throw new HttpsError('resource-exhausted', 'La vinculación requiere revisión de referencias por lotes.');
    for (const snapshot of references) for (const reference of snapshot.docs) tx.update(reference.ref, { userId: auth.uid, revision: (reference.data().revision || 0) + 1 });
    tx.create(uidRef, { ...source.data(), id: auth.uid, authUid: auth.uid, identitySourceId: source.id, revision: (source.data().revision || 0) + 1, updatedAt: now });
    // Preserve historical references; canonical access resolves through the UID.
    tx.update(source.ref, { identityAliasOf: auth.uid, updatedAt: now });
    tx.set(fence, { revision: (lock.data()?.revision || 0) + 1 });
    return { synced: true, uid: auth.uid, sourceUserId: source.id, deletedDuplicates: 0 };
  });
});

function pickUserProfileSource(users, authUid) {
  const uidUser = users.find((user) => user.id === authUid && normalize(user.data.status) === 'activo');

  if (uidUser && Array.isArray(uidUser.data.assignedPrograms) && uidUser.data.assignedPrograms.length > 0) {
    return uidUser;
  }

  return users.find((user) => user.id !== authUid && Array.isArray(user.data.assignedPrograms) && user.data.assignedPrograms.length > 0)
    || uidUser
    || users.find((user) => user.id !== authUid)
    || users[0]
    || null;
}

function userProfilePayloadForUid(sourceData, authUid, email, timestamp) {
  const fieldsToCopy = [
    'name',
    'role',
    'greetingGender',
    'assignedPrograms',
    'access',
    'status',
    'createdAt',
  ];
  const payload = {};

  fieldsToCopy.forEach((field) => {
    if (sourceData[field] !== undefined) {
      payload[field] = sourceData[field];
    }
  });

  return {
    ...payload,
    email,
    authUid,
    syncedFromUserDoc: FieldValue.delete(),
    updatedAt: timestamp,
  };
}

function shouldSkipAssignmentMilestoneEmail(notification) {
  if (notification.type !== 'ASIGNACIONES_HITO') {
    return false;
  }

  const milestone = milestoneFromNotification(notification);

  return !milestone || milestone % 15 !== 0;
}

function milestoneFromNotification(notification) {
  const candidates = [
    notification.milestone,
    notification.title,
    notification.message,
    notification.entityId,
  ];

  for (const candidate of candidates) {
    const match = String(candidate ?? '').match(/(?:hito\s+de\s+)?(\d+)\s+asignaciones/i);

    if (match) {
      return Number(match[1]);
    }
  }

  return 0;
}

async function recipientsForNotification(notification) {
  const usersSnapshot = await db.collection('usuarios').get();
  const users = usersSnapshot.docs
    .map((doc) => ({ id: doc.id, ...doc.data() }))
    .filter((user) => normalize(user.status) === 'activo')
    .filter((user) => user.email && String(user.email).includes('@'));

  if (notification.target === 'SISTEMAS') {
    const systemsUsers = users.filter((user) => user.permissionSchemaVersion === 2 && !user.identityAliasOf && user.baseRole === 'ADMIN_GENERAL');
    const recipients = notification.type === 'AGENDA_EQUIPO'
      ? systemsUsers.filter((user) => !isNotificationActor(user, notification.actorId))
      : systemsUsers;

    return uniqueEmails(recipients.map((user) => user.email));
  }

  if (notification.target !== 'COORDINACION_ACADEMICA') {
    return [];
  }

  const target = normalizeTarget(notification.targetUserId);

  if (!target) {
    return [];
  }

  return uniqueEmails(users
    .filter((user) => matchesAcademicTarget(user, target))
    .map((user) => user.email));
}

function isNotificationActor(user, actorId) {
  const normalizedActorId = normalizeTarget(actorId);

  return Boolean(normalizedActorId) && [user.id, user.authUid]
    .some((value) => normalizeTarget(value) === normalizedActorId);
}

function matchesAcademicTarget(user, target) {
  const directTargets = [
    user.id,
    user.authUid,
    user.email,
  ].map(normalizeTarget);
  const assignedPrograms = Array.isArray(user.assignedPrograms)
    ? user.assignedPrograms.map(normalizeTarget)
    : [];

  return directTargets.includes(target) || assignedPrograms.includes(target);
}

function plainTextBody(notification) {
  const messageLines = notificationMessageLines(notification);

  return [
    'El sistema SPAI notifica.',
    '',
    audienceMessage(notification),
    ...messageLines.map((line) => line ? line : ''),
    'Por favor darle seguimiento.',
  ].join('\n');
}

function htmlBody(notification) {
  const messageLines = notificationHtmlMessageLines(notification);

  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f7ff;margin:0;padding:28px 0;font-family:Arial,sans-serif;color:#07183f">
      <tr>
        <td align="center">
          <table role="presentation" width="680" cellpadding="0" cellspacing="0" style="width:680px;max-width:100%;background:#ffffff;border:1px solid #d7e4f8;border-radius:10px;overflow:hidden">
            <tr>
              <td style="background:#071f5f;border-top:4px solid #41b9e8;padding:22px 30px 24px">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                  <tr>
                    <td style="vertical-align:middle">
                      <img src="${BRAND_LOGO_URL}" width="290" alt="Tecnologico Universitario Playacar" style="display:block;max-width:290px;width:100%;height:auto;margin:0 0 16px;filter:drop-shadow(0 10px 22px rgba(2,8,23,0.28))">
                      <div style="color:#c8d7ff;font-size:12px;font-weight:800;letter-spacing:0.12em;text-transform:uppercase">Sistema de Planeacion Academica Institucional</div>
                      <h1 style="color:#ffffff;font-size:24px;line-height:1.18;margin:8px 0 0">El sistema SPAI notifica.</h1>
                    </td>
                    <td width="110" align="right" style="vertical-align:middle">
                      <img src="${BRAND_MASCOT_URL}" width="76" alt="" style="display:block;width:76px;max-width:76px;height:auto">
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:26px 30px 22px">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f8fbff;border:1px solid #d7e4f8;border-left:5px solid #1e3a8a;border-radius:8px">
                  <tr>
                    <td style="padding:22px 24px">
                      <p style="font-size:18px;line-height:1.62;margin:0 0 18px;color:#07183f"><strong>${escapeHtml(audienceMessage(notification))}</strong></p>
                      ${messageLines.map((line) => (
                        line
                          ? `<p style="font-size:18px;line-height:1.62;margin:0 0 16px;color:#1f3357">${line}</p>`
                          : '<div style="height:4px"></div>'
                      )).join('')}
                      <p style="font-size:18px;line-height:1.62;margin:0;color:#07183f"><strong>Por favor darle seguimiento.</strong></p>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="background:#f8fbff;border-top:1px solid #d7e4f8;padding:16px 30px;color:#64748b;font-size:12px;line-height:1.45">
                Este correo fue generado automaticamente por SPAI TUP. No respondas a este mensaje.
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  `;
}

function audienceMessage(notification) {
  if (notification.target === 'SISTEMAS') {
    if (notification.type === 'ASIGNACION_MODIFICADA') {
      return 'Equipo de Sistemas, se registró un cambio en una asignación por Coordinación Académica.';
    }

    if (notification.type === 'AGENDA_EQUIPO') {
      return 'Equipo de Sistemas, se agregó una nueva actividad a la agenda operativa.';
    }

    return 'Equipo de Sistemas, ha llegado una nueva solicitud.';
  }

  return 'Ha llegado una nueva notificacion para seguimiento.';
}

function notificationMessageLines(notification) {
  const actorName = notification.actorName || 'la coordinacion correspondiente';
  const title = notification.title || 'Nueva notificacion';
  const message = notification.message || '';

  if (notification.type === 'DOCENTE_NUEVO') {
    return [
      `La Coordinacion Academica correspondiente a ${actorName} agrego un nuevo docente.`,
      message,
    ].filter((line, index) => index === 0 || Boolean(line));
  }

  if (notification.type === 'AGENDA_EQUIPO') {
    return [
      `${actorName} agregó una actividad de equipo: ${title}.`,
      message,
    ].filter((line, index) => index === 0 || Boolean(line));
  }

  if (notification.type === 'ASIGNACION_MODIFICADA') {
    return [message].filter(Boolean);
  }

  return [
    `La Coordinacion Academica correspondiente a ${actorName} genero la siguiente solicitud: ${title}.`,
    message,
  ].filter((line, index) => index === 0 || Boolean(line));
}

function notificationHtmlMessageLines(notification) {
  const actorName = notification.actorName || 'la coordinacion correspondiente';
  const title = notification.title || 'Nueva notificacion';
  const message = notification.message || '';
  const escapedActor = escapeHtml(actorName);

  if (notification.type === 'DOCENTE_NUEVO') {
    return [
      `La Coordinacion Academica correspondiente a <strong>${escapedActor}</strong> agrego un nuevo docente.`,
      message ? escapeHtml(message) : '',
    ].filter((line, index) => index === 0 || Boolean(line));
  }

  if (notification.type === 'AGENDA_EQUIPO') {
    return [
      `<strong>${escapedActor}</strong> agregó una actividad de equipo: ${escapeHtml(title)}.`,
      message ? escapeHtml(message) : '',
    ].filter((line, index) => index === 0 || Boolean(line));
  }

  if (notification.type === 'ASIGNACION_MODIFICADA') {
    return [message ? escapeHtml(message) : 'Se registró un cambio en una asignación.'];
  }

  return [
    `La Coordinacion Academica correspondiente a <strong>${escapedActor}</strong> genero la siguiente solicitud: ${escapeHtml(title)}.`,
    message ? escapeHtml(message) : '',
  ].filter((line, index) => index === 0 || Boolean(line));
}

function writeAudit(payload,eventId) {
  return appendAudit(db,payload,eventId);
}


function uniqueEmails(emails) {
  return Array.from(new Set(
    emails
      .map((email) => String(email).trim().toLowerCase())
      .filter(Boolean),
  ));
}

function normalize(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function normalizeTarget(value) {
  return normalize(value).toUpperCase();
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
// Local demo: the verified retirement archive is published before the operator starts.
// Local demo: a completed retirement permits a later independent renewal.
