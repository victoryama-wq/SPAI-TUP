// Operational packaging of the existing inventory/codec; no R05 endpoints or fixture runner.
import { docPath, planError } from './common.mjs';
import { cmp, fingerprint, interpret, relativeReference } from './wire.mjs';
import { SECURITY_ARTIFACTS, supportedSecurityArtifact } from './security-artifacts.mjs';
import copyRecords from '../../r04/copy-records.js';
import { createHash } from 'node:crypto';
import {collections as r05Globals,validateR05Global,batchReceipts,batchAudits} from './r05-global-artifacts.mjs';

const ARCHIVE = 'ARCHIVAR', KEEP = 'CONSERVAR', BLOCK = 'BLOQUEAR';
const CATALOG = new Set(['programas', 'asignaturas', 'docentes', 'nomenclaturas_programas', 'moodle_categorias', 'moodle_plantillas', 'configuracion']);
const PRIVATE = new Set(['recuperacion_asignaciones', 'solicitudes_baja_r04', 'retiros_moodle_r04']);
const REQUEST = new Set(['solicitudes_sistemas', 'solicitudes_compartidas', 'solicitudes_baja_r04']);
const AUDIT = new Set(['bitacora', 'eventos_r03']);
const KEEP_ONLY = new Set(['operaciones_r03', 'intenciones_r03', 'claves_asignacion_r03', 'operaciones_r04', 'bajas_captura_r04',
  'r04_control', 'operaciones_ciclo', 'eventos_ciclo', 'ciclos_retirados', 'ciclo_control', 'usuarios', 'roles_personalizados',
  'delegaciones', 'asignaciones_roles', 'revisiones_roles', 'previews_permisos', 'mapeos_permisos', 'eventos_seguridad', 'avisos_seguridad',
  'bajas_usuarios', 'bajas_correo', 'bloqueos_identidad', 'operaciones_baja', 'eventos_baja', 'intentos_baja', 'demo_escenario',
  'moodle_catalogos_plantillas','moodle_exportaciones_r05', ...r05Globals, ...SECURITY_ARTIFACTS,...copyRecords.COLLECTIONS]);
const RETAINED_PROVENANCE = new Set(['operaciones_r03', 'operaciones_r04', 'operaciones_ciclo', 'eventos_ciclo',
  'ciclos_retirados', 'bajas_captura_r04', 'ciclo_control', 'r04_control', 'intenciones_r03', 'claves_asignacion_r03']);
const CORE = new Set(['ciclos', 'grupos', 'asignaciones', ...PRIVATE]);
const OWNED = new Set([...CORE, ...REQUEST, ...AUDIT, 'ligas_meet', 'notificaciones']);
const TERMINAL_REQUEST = new Set(['APROBADA', 'ATENDIDA', 'RECHAZADA', 'ACEPTADA', 'CANCELADA']);
const TERMINAL_EVENT = new Set(['SIMULADO_LOCAL', 'DELIVERY_NOT_CONFIGURED', 'EXTERNAL_CONFIRMED', 'EXTERNAL_FAILED']);
const OPERATIVE = new Set(['Preparacion', 'Captura', 'Captura cerrada']);
const PENDING_DELIVERY = new Set(['PENDIENTE', 'EN_PROCESO_SIMULADO', 'ERROR_SIMULADO_REINTENTABLE', 'REQUIERE_REVISION', 'REQUIERE_CONCILIACION']);
const norm = x => typeof x === 'string' ? x.trim().toUpperCase() : '';
const present = x => x !== undefined && x !== null && x !== '';
const id = x => typeof x === 'string' && x && docPath('x/' + x) && !x.includes('/');
const codeFormat = x => typeof x === 'string' && /^\d{2}-\d$/.test(x);
const check = (condition, code, message) => { if (!condition) throw planError(code, message); };

export function inventory(snapshot, input) {
  const nodes = new Map(snapshot.rows.map(row => {
    const [collection, key, ...sub] = row.path.split('/');
    const native = [];
    let data = {}, malformed = false;
    if (row.exists) {
      try { data = interpret(row.fields, ref => { native.push(ref); return null; }); }
      catch { malformed = true; }
    }
    return [row.path, { row, collection, key, sub, data, native, malformed, facts: new Set(), edges: [],
      errors: new Set(), advisory: new Set(), classification: KEEP, support: false }];
  }));
  check(nodes.size === snapshot.rows.length, 'INVENTARIO_INCOMPLETO', 'El origen devolvió rutas duplicadas.');
  const roots = [...nodes.values()].filter(n => n.collection === 'ciclos' && !n.sub.length && n.row.exists);
  const selected = nodes.get('ciclos/' + input.cycleId), d = selected?.data;
  check(selected?.row.exists && d?.code === input.cycleCode, 'CICLO_IDENTIDAD_NO_COINCIDE', 'El ID y código exactos no identifican un ciclo existente.');
  check(d.status === 'Cerrado', 'CICLO_NO_HISTORICO', 'No se puede planear el retiro de un ciclo operativo.');
  const cycleRevision=d.revision??0; // Same explicit legacy-zero rule used by cycleCommand.
  check(Number.isSafeInteger(cycleRevision) && cycleRevision === input.expectedRevision, 'CICLO_VERSION_CAMBIO', 'La versión del ciclo no coincide.');
  check(roots.length <= 2 && roots.every(n => !n.malformed && codeFormat(n.data.code) &&
      (n.data.status === 'Cerrado' || OPERATIVE.has(n.data.status)) && (!present(n.data.id) || n.data.id === n.key)) &&
      new Set(roots.map(n => n.data.code)).size === roots.length,
    'CICLOS_INCONSISTENTES', 'No puede determinarse el histórico anterior con referencias inequívocas.');
  const closed = roots.filter(n => n.data.status === 'Cerrado');
  // Same historical precedence as R02, never query order or dates inferred from labels.
  check(closed.some(n => n.data.code > d.code), 'ULTIMO_HISTORICO_PROTEGIDO', 'Sólo es elegible un histórico anterior, no el último.');
  const control = nodes.get('ciclo_control/operativo')?.data;
  check(!control || control.state === 'NONE' && !present(control.cycleId) && !present(control.code),
    'CONTROL_CICLO_INCONSISTENTE', 'El control operativo no concuerda con los históricos.');
  check(![...nodes.values()].some(n => n.row.exists && n.collection === 'ciclos_retirados' && !n.sub.length &&
      (n.key === 'code_' + d.code || n.key === 'id_' + input.cycleId || n.data.cycleId === input.cycleId || n.data.code === d.code)),
    'CICLO_YA_REGISTRADO_COMO_RETIRADO', 'Existe un marcador de retiro incompatible.');

  const target = d.code, cycleByCode = new Map(roots.map(n => [n.data.code, n]));
  // A completed, consistently indexed retired cycle remains a known owner.
  // Its pending requests are retained, never transferred to this retirement.
  for(const n of nodes.values()){
    if(n.collection!=='ciclos_retirados'||!n.row.exists||n.sub.length||!n.key.startsWith('id_'))continue;
    const m=n.data,alias=nodes.get('ciclos_retirados/code_'+m.code)?.data,
      job=nodes.get('r04_control/'+(m.custody==='FIREBASE_STORAGE'?'c05-job-':'c05-laboratory-job-')+m.jobId)?.data;
    if(id(m.id)&&n.key==='id_'+m.id&&codeFormat(m.code)&&!cycleByCode.has(m.code)&&
      ['id','code','jobId','planSha','copySha','retiredAt'].every(k=>present(m[k])&&m[k]===alias?.[k])&&
      job?.status==='COMPLETADO'&&job.jobId===m.jobId&&job.planSha===m.planSha&&job.copySha===m.copySha&&
      job.cycle?.id===m.id&&job.cycle?.code===m.code&&job.finishedAt===m.retiredAt){
      cycleByCode.set(m.code,{data:{code:m.code}});
    }
  }
  const groups = new Map(), archives = new Map(), catalogs = new Map();
  const push = (table, key, node) => {
    if (!key) return;
    if (!table.has(key)) table.set(key, new Set());
    table.get(key).add(node);
  };
  for (const n of nodes.values()) {
    if (!n.row.exists || n.sub.length) continue;
    if (n.collection === 'grupos') push(groups, norm(n.data.fullGroup), n);
    if (n.collection === 'recuperacion_asignaciones') push(archives, n.data.assignmentId, n);
    const keys = { asignaturas: [n.data.subjectId], docentes: [n.data.moodleUser],
      programas: [n.data.id, n.data.code, n.data.abbreviation] }[n.collection];
    if (keys) for (const value of [n.key, ...keys]) push(catalogs, n.collection + '/' + norm(value), n);
  }
  const link = (n, to, kind, { flows = true, required = true } = {}) => {
    if (!to?.row.exists) {
      if (required) n.errors.add('REFERENCIA_INCOMPLETA:' + kind);
      return;
    }
    n.edges.push({ to, kind, flows });
  };
  const at = path => nodes.get(path);
  function declared(n, value) {
    if (!present(value)) return;
    const c = cycleByCode.get(value);
    if (c) n.facts.add(c.data.code);
    else n.errors.add('CODIGO_CICLO_NO_RESUELTO');
  }
  function markers(n, value, { acceptMissing = false } = {}) {
    if (!value || typeof value !== 'object') return;
    for (const field of ['cycle', 'cycleCode', 'targetCycle']) declared(n, value[field]);
    if (present(value.cycleId)) {
      const c = id(value.cycleId) ? at('ciclos/' + value.cycleId) : null;
      if (c?.row.exists && !c.sub.length) declared(n, c.data.code);
      else if (!acceptMissing) n.errors.add('ID_CICLO_NO_RESUELTO');
    }
  }
  function byGroup(n, name, kind) {
    const found = [...(groups.get(norm(name)) || [])];
    if (found.length !== 1) n.errors.add(found.length ? 'GRUPO_AMBIGUO:' + kind : 'REFERENCIA_INCOMPLETA:' + kind);
    for (const g of found) link(n, g, kind);
    return found.length === 1 ? found[0] : undefined;
  }
  function byAssignment(n, key, kind, { historical = false } = {}) {
    if (!id(key)) { n.errors.add('REFERENCIA_INVALIDA:' + kind); return; }
    const live = at('asignaciones/' + key);
    const files = [...(archives.get(key) || [])].filter(x => x !== n);
    if (live?.row.exists) link(n, live, kind);
    for (const a of files) link(n, a, kind);
    if (!live?.row.exists && !files.length && !historical) n.errors.add('REFERENCIA_INCOMPLETA:' + kind);
  }
  function byCatalog(n, coll, key, kind) {
    const found = [...(catalogs.get(coll + '/' + norm(key)) || [])];
    if (!norm(key) || found.length !== 1) n.errors.add(found.length > 1 ? 'CATALOGO_AMBIGUO:' + kind : 'REFERENCIA_INCOMPLETA:' + kind);
    else link(n, found[0], kind, { flows: false });
  }
  function entity(n, collection, key, kind, historical = false) {
    if (!present(collection) && !present(key)) return;
    if (!id(collection) || !id(key)) { n.errors.add('REFERENCIA_INVALIDA:' + kind); return; }
    if (collection === 'asignaciones') byAssignment(n, key, kind, { historical });
    else {
      const flow = OWNED.has(collection);
      if (!flow && !CATALOG.has(collection) && !KEEP_ONLY.has(collection)) n.errors.add('ENTIDAD_SIN_REGLA:' + kind);
      link(n, at(collection + '/' + key), kind, { flows: flow, required: !historical });
    }
  }
  function assignment(n, a, key, archivedRequest) {
    markers(n, a);
    if (!present(a?.cycle)) n.errors.add('ASIGNACION_SIN_CICLO');
    const base = byGroup(n, a?.group, 'grupo_base');
    if (base && (!norm(a.program) || norm(a.program) !== norm(base.data.programAbbreviation))) n.errors.add('GRUPO_BASE_PROGRAMA_CONTRADICTORIO');
    const shared = a?.sharedGroups ?? [];
    if (!Array.isArray(shared) || shared.some(x => !norm(x)) || new Set(shared.map(norm)).size !== shared.length ||
        shared.some(x => norm(x) === norm(a?.group)) || (shared.length && a.shared === false)) {
      n.errors.add('GRUPOS_COMPARTIDOS_INVALIDOS');
    } else {
      const programs = shared.map(x => byGroup(n, x, 'grupo_compartido')?.data.programAbbreviation);
      const declared = a?.sharedPrograms ?? [];
      if (!Array.isArray(declared) || declared.some(x => !norm(x)) ||
          [...new Set(programs.map(norm))].sort(cmp).join('|') !== [...new Set(declared.map(norm))].sort(cmp).join('|')) {
        n.errors.add('PROGRAMAS_COMPARTIDOS_CONTRADICTORIOS');
      }
    }
    if (present(a?.sourceAssignmentId)) {
      const parent = at('asignaciones/' + a.sourceAssignmentId);
      byAssignment(n, a.sourceAssignmentId, 'base_legada');
      if (a.sourceAssignmentId === key || parent?.data.sourceAssignmentId ||
          [...(archives.get(a.sourceAssignmentId) || [])].some(x => x.data.snapshot?.sourceAssignmentId)) n.errors.add('FAMILIA_LEGADA_CONTRADICTORIA');
    }
    byCatalog(n, 'asignaturas', a?.subjectId, 'materia');
    byCatalog(n, 'docentes', a?.teacherMoodleUser, 'docente');
    if (present(a?.moodleIdFollowUp?.requestId)) {
      const follow = at('solicitudes_sistemas/' + a.moodleIdFollowUp.requestId);
      link(n, follow, 'seguimiento_id');
      if (follow?.data.idCorrection?.assignmentId !== key) n.errors.add('SEGUIMIENTO_ID_CONTRADICTORIO');
      // A live follow-up flag needs a separately defined destination even if its
      // request unexpectedly looks terminal.
      n.advisory.add('SEGUIMIENTO_ID_SIN_DESTINO');
    } else if (a?.moodleIdFollowUp) n.errors.add('SEGUIMIENTO_ID_SIN_FOLIO');
    if (present(a?.pendingDeletionRequestId)) {
      const request = at('solicitudes_baja_r04/' + a.pendingDeletionRequestId);
      link(n, request, 'bloqueo_baja');
      if (request?.data.assignmentId !== key) n.errors.add('SOLICITUD_DE_BAJA_CONTRADICTORIA');
      if (a.pendingDeletionRequestId !== archivedRequest || request?.data.status !== 'APROBADA') n.advisory.add('SOLICITUD_DE_BAJA_SIN_DESTINO');
    }
    if (['PENDIENTE_ACTUALIZACION_MOODLE', 'PENDIENTE'].includes(a?.estadoConciliacionMoodle) ||
        a?.camposPendientesMoodle?.length || a?.moodleRetirement?.requiresReconciliation === true) {
      n.advisory.add('SEGUIMIENTO_ACADEMICO_SIN_DESTINO');
    }
    if(present(a?.moodleTemplateHistory)){
      const h=a.moodleTemplateHistory,seen=new Set();
      if(!Array.isArray(h)||h.length>1000)n.errors.add('HISTORIAL_PLANTILLA_INVALIDO');
      else for(const x of h){
        const keys=['kind','operationId','actorId','preparedAt','templateId','templateCourse','name','catalogVersionId','catalogOrigin'];
        if(!x||Object.keys(x).some(k=>!keys.includes(k))||x.kind!=='CSV_PREPARADO'||!id(x.operationId)||!id(x.actorId)||!id(x.templateId)
          ||!Number.isFinite(Date.parse(x.preparedAt))||!norm(x.templateCourse)||!norm(x.name)
          ||!['LOTE','LEGADO'].includes(x.catalogOrigin)||x.catalogOrigin==='LOTE'&&!id(x.catalogVersionId)
          ||x.catalogOrigin==='LEGADO'&&x.catalogVersionId!==null){n.errors.add('HISTORIAL_PLANTILLA_INVALIDO');continue;}
        const token=x.actorId+'|'+x.operationId;if(seen.has(token)){n.errors.add('HISTORIAL_PLANTILLA_DUPLICADO');continue;}seen.add(token);
        const operationHash=createHash('sha256').update(JSON.stringify([x.actorId,x.operationId])).digest('hex');
        const op=at('moodle_exportaciones_r05/'+operationHash);
        if(!op?.row.exists||op.data.actorId!==x.actorId||op.data.operationId!==x.operationId||op.data.cycle!==a.cycle
          ||op.data.catalogVersionId!==x.catalogVersionId)n.errors.add('HISTORIAL_PLANTILLA_SIN_OPERACION');
        else link(n,op,'preparacion_plantilla',{flows:false});
        const template=x.catalogOrigin==='LOTE'?at('moodle_catalogos_plantillas/'+x.catalogVersionId+'/filas/'+x.templateId):at('moodle_plantillas/'+x.templateId);
        if(!template?.row.exists)n.errors.add('HISTORIAL_PLANTILLA_SIN_CATALOGO');
        else link(n,template,'plantilla_historica',{flows:false});
      }
    }
    if(present(a?.moodleLoadedTemplate)){
      const d=a.moodleLoadedTemplate,common=d&&typeof d==='object'&&!Array.isArray(d)&&
        d.declaredLocally===true&&id(d.declaredBy)&&Number.isFinite(Date.parse(d.declaredAt));
      if(!common)n.errors.add('DECLARACION_PLANTILLA_INVALIDA');
      else if(d.state==='SIN_REFERENCIA'){
        if(Object.keys(d).some(k=>!['state','reason','declaredAt','declaredBy','declaredLocally'].includes(k))||
          typeof d.reason!=='string'||d.reason.trim().length<8||d.reason.length>500)n.errors.add('DECLARACION_PLANTILLA_INVALIDA');
      }else if(d.state==='DECLARADA'){
        const allowed='state refId operationId actorId preparedAt templateId templateCourse name catalogVersionId catalogOrigin declaredAt declaredBy declaredLocally'.split(' ');
        const ref=id(d.actorId)&&id(d.operationId)?createHash('sha256').update(JSON.stringify([d.actorId,d.operationId])).digest('hex'):'';
        const matching=Array.isArray(a.moodleTemplateHistory)?a.moodleTemplateHistory.filter(h=>h?.actorId===d.actorId&&h?.operationId===d.operationId):[];
        const h=matching[0],op=ref?at('moodle_exportaciones_r05/'+ref):null;
        if(Object.keys(d).some(k=>!allowed.includes(k))||d.refId!==ref||matching.length!==1||
          !['preparedAt','templateId','templateCourse','name','catalogVersionId','catalogOrigin'].every(k=>d[k]===h?.[k])||
          !op?.row.exists||op.data.state!=='LISTO'||op.data.cycle!==a.cycle||op.data.catalogVersionId!==d.catalogVersionId)
          n.errors.add('DECLARACION_PLANTILLA_SIN_RESPALDO');
        else link(n,op,'declaracion_plantilla',{flows:false});
      }else n.errors.add('DECLARACION_PLANTILLA_INVALIDA');
    }
  }

  for (const n of nodes.values()) {
    const a = n.data, k = n.collection;
    if (n.malformed) n.errors.add('TIPO_NO_SOPORTADO');
    const agenda = k === 'agenda_operativa_equipo' && !n.sub.length ||
      k === 'agenda_operativa_privada' && (n.sub.length === 0 || n.sub.length === 2 && n.sub[0] === 'actividades');
    const r05Lot=k==='moodle_catalogos_plantillas'&&(!n.sub.length||n.sub.length===2&&n.sub[0]==='filas');
    if (!n.row.exists && !(agenda && !n.sub.length)) n.errors.add('PADRE_SIN_DOCUMENTO_NI_REGLA');
    if (n.sub.length && !agenda && !r05Lot) n.errors.add('SUBCOLECCION_SIN_POLITICA');
    if (!agenda && !n.sub.length && !OWNED.has(k) && !CATALOG.has(k) && !KEEP_ONLY.has(k)) n.errors.add('COLECCION_SIN_POLITICA');
    for (const ref of n.native) {
      try {
        const path = relativeReference(ref, snapshot.namespace);
        const related = at(path);
        link(n, related, 'referencia_nativa', { flows: !CATALOG.has(related?.collection) && !KEEP_ONLY.has(related?.collection) });
      } catch { n.errors.add('REFERENCIA_NATIVA_EXTERNA'); }
    }
    if (['storagePath', 'storageObject', 'storageRef', 'bucketPath'].some(f => present(a[f]))) n.errors.add('STORAGE_SIN_POLITICA');
    if(r05Lot){
      const lot=n.sub.length?at('moodle_catalogos_plantillas/'+n.key):n;
      if(!lot?.row.exists)n.errors.add('LOTE_PLANTILLAS_SIN_PADRE');
      if(!n.sub.length){
        const allowed=['schemaVersion','lotId','state','fingerprint','actorId','actorName','actorRole','createdAt','updatedAt','rowCount','stagedCount','contentDigest','errorCount','baseVersion','legacyFingerprint','validatedPrograms','result','verifiedAt','verifiedBy','activatedAt','activatedBy','deactivatedAt','deactivatedBy'];
        if(Object.keys(a).some(x=>!allowed.includes(x))||a.schemaVersion!==1||a.lotId!==n.key||!/^tpl-[a-f0-9]{40}$/.test(n.key)
          ||!['PREPARANDO','VERIFICADO','ACTIVO','INACTIVO','CON_ERRORES'].includes(a.state)||!id(a.actorId)
          ||!Number.isSafeInteger(a.rowCount)||a.rowCount<1||a.rowCount>10000||!Number.isSafeInteger(a.stagedCount)||a.stagedCount<0||a.stagedCount>a.rowCount
          ||!Number.isSafeInteger(a.errorCount)||a.errorCount<0||!/^[a-f0-9]{64}$/.test(a.fingerprint||'')||!/^[a-f0-9]{64}$/.test(a.contentDigest||'')
          ||!Array.isArray(a.validatedPrograms)||a.validatedPrograms.some(x=>!x||Object.keys(x).some(k=>!['code','valid','target'].includes(k))
            ||!id(x.code)||typeof x.valid!=='boolean'||!(x.target===null||id(x.target)))
          ||!a.result||typeof a.result!=='object'||Object.keys(a.result).some(k=>!['state','lotId','rowCount','errorCount','rows'].includes(k))
          ||!Array.isArray(a.result.rows)||a.result.rows.some(x=>!x||Object.keys(x).some(k=>!['rowNumber','templateCourse','errors'].includes(k))
            ||!Number.isSafeInteger(x.rowNumber)||typeof x.templateCourse!=='string'||!Array.isArray(x.errors)||x.errors.some(e=>typeof e!=='string')))
          n.errors.add('LOTE_PLANTILLAS_INVALIDO');
        const rows=[...nodes.values()].filter(x=>x.collection===k&&x.key===n.key&&x.sub.length===2&&x.sub[0]==='filas'&&x.row.exists);
        if(rows.length!==a.stagedCount||(['VERIFICADO','ACTIVO','INACTIVO'].includes(a.state)&&a.stagedCount!==a.rowCount))n.errors.add('LOTE_PLANTILLAS_INCOMPLETO');
        if(a.stagedCount===a.rowCount&&a.errorCount===0){
          const contents=rows.sort((x,y)=>cmp(x.sub[1],y.sub[1])).map(x=>({templateCourse:x.data.templateCourse,name:x.data.name,modality:x.data.modality,programCode:x.data.programCode,status:x.data.status}));
          const contentDigest=createHash('sha256').update(JSON.stringify(contents)).digest('hex');
          if(contentDigest!==a.contentDigest)n.errors.add('HUELLA_LOTE_PLANTILLAS_INVALIDA');
        }
      }else{
        const allowed=['templateCourse','name','modality','programCode','status','catalogVersionId','catalogState','internalId','createdBy','createdByName','createdByRole','createdAt','updatedAt'];
        const types=['Axiologica-Generica','Axiologica-Transversales','Demo','Transversal','Propedeutico','Fusionadas de Maestria','Profesionalizantes Compartidas','Por programa','Generica'];
        if(Object.keys(a).some(x=>!allowed.includes(x))||!new RegExp('^'+n.key+'-[0-9]{5}$').test(n.sub[1])||a.catalogVersionId!==n.key
          ||a.catalogState!=='PREPARANDO'||!norm(a.templateCourse)||!norm(a.name)||!types.includes(a.modality)||typeof a.programCode!=='string'
          ||a.programCode&&!id(a.programCode)||a.modality==='Por programa'&&!a.programCode||!['Activo','Inactivo'].includes(a.status))n.errors.add('FILA_PLANTILLA_INVALIDA');
        link(n,lot,'lote_global',{flows:false});
      }
      continue;
    }
    if(k==='moodle_exportaciones_r05'&&!n.sub.length){
      const allowed=['schemaVersion','operationId','actorId','cycle','catalogVersionId','fingerprint','state','rowCount','stagedCount','createdAt','updatedAt','cancelledAt','completedAt'];
      const expected=id(a.actorId)&&id(a.operationId)?createHash('sha256').update(JSON.stringify([a.actorId,a.operationId])).digest('hex'):'';
      if(Object.keys(a).some(x=>!allowed.includes(x))||a.schemaVersion!==1||n.key!==expected||!['PREPARANDO','LISTO','CANCELADO'].includes(a.state)
        ||(a.state!=='CANCELADO'||present(a.cycle))&&(!codeFormat(a.cycle)||!Number.isSafeInteger(a.rowCount)||!Number.isSafeInteger(a.stagedCount)
          ||a.rowCount<1||a.rowCount>1000||a.stagedCount<0||a.stagedCount>a.rowCount||!/^[a-f0-9]{64}$/.test(a.fingerprint||'')
          ||a.state==='LISTO'&&a.stagedCount!==a.rowCount))n.errors.add('EXPORTACION_MOODLE_INVALIDA');
      if(present(a.cycle)){declared(n,a.cycle);if(a.state==='PREPARANDO'&&a.cycle===target)n.errors.add('EXPORTACION_MOODLE_EN_CURSO');}
      continue;
    }
    if(k==='configuracion'&&n.key==='moodle_catalogo_plantillas'&&!n.sub.length){
      const allowed=['catalogoActivoVersionId','updatedAt','updatedBy','schemaVersion'];
      const lot=id(a.catalogoActivoVersionId)?at('moodle_catalogos_plantillas/'+a.catalogoActivoVersionId):null;
      if(Object.keys(a).some(x=>!allowed.includes(x))||a.schemaVersion!==1||!lot?.row.exists||lot.data.state!=='ACTIVO')n.errors.add('PUNTERO_PLANTILLAS_INVALIDO');
      else link(n,lot,'catalogo_activo',{flows:false});
      continue;
    }
    if (agenda || CATALOG.has(k)) {
      markers(n, a);
      if (present(a.assignmentId)) byAssignment(n, a.assignmentId, 'asignacion_externa');
      if (present(a.entity) || present(a.entityId)) entity(n, a.entity, a.entityId, 'entidad_externa');
      if (present(a.groupId)) entity(n, 'grupos', a.groupId, 'grupo_externo');
      if (present(a.group)) byGroup(n, a.group, 'grupo_externo');
      continue;
    }
    if (!n.row.exists || n.sub.length) continue;
    if (KEEP_ONLY.has(k)) {
      if(r05Globals.has(k)){
        if(!validateR05Global(k,n.key,a))n.errors.add('ESQUEMA_R05_SIN_POLITICA');
        else {
          if(k.startsWith('importaciones_')&&!['COMPLETADO','RECHAZADO','DETENIDO'].includes(a.state))n.errors.add('LOTE_R05_EN_CURSO');
          for(const expected of batchReceipts(k,a)){
            const receipt=at(expected.path);
            if(!receipt?.row.exists||!validateR05Global(receipt.collection,receipt.key,receipt.data)||
              receipt.data.actorId!==expected.actorId||receipt.data.operationId!==expected.operationId||
              expected.fields.some(field=>receipt.data.result?.[field]!==expected.result[field]))n.errors.add('RECIBO_R05_NO_COINCIDE');
            else link(n,receipt,'recibo_r05',{flows:false});
          }
          for(const expected of batchAudits(k,a)){
            const audit=at(expected.path);
            if(!audit?.row.exists||Object.entries(expected).some(([field,value])=>field!=='path'&&audit.data[field]!==value))
              n.errors.add('BITACORA_R05_NO_COINCIDE');
            else {audit.preserveForR05=true;link(n,audit,'bitacora_r05',{flows:false});}
          }
        }
      }
      if(copyRecords.COLLECTIONS.has(k)){
        if(!copyRecords.supported(k,n.key,a))n.errors.add('ESQUEMA_CONTROL_COPIA_SIN_POLITICA');
        else if(copyRecords.busy(k,a))n.errors.add('CONTROL_COPIA_EN_CURSO');
      }
      if (SECURITY_ARTIFACTS.has(k) && !supportedSecurityArtifact(k,n.key,a)) n.errors.add('ESQUEMA_ADMINISTRATIVO_SIN_POLITICA');
      if (RETAINED_PROVENANCE.has(k)) {
        for (const code of [a.cycle, a.code, a.guard?.cycle, a.result?.code]) {
          if (cycleByCode.has(code)) n.facts.add(code);
        }
        for (const key of [a.cycleId, a.result?.cycleId].filter(id)) link(n, at('ciclos/' + key), 'evidencia_ciclo', { required: false });
        if (OWNED.has(a.result?.entity) && id(a.result.entityId)) {
          link(n, at(a.result.entity + '/' + a.result.entityId), 'evidencia_operacion', { required: false });
        }
        if (k === 'eventos_ciclo' && ['PENDIENTE', 'PENDING'].includes(a.state) && a.delivery !== 'SIMULATED_ONLY') {
          n.advisory.add('EVENTO_DE_CICLO_SIN_DESTINO');
        }
      }
      continue;
    }
    if (k === 'ciclos') { declared(n, a.code); continue; }
    markers(n, a);
    if (k === 'grupos') {
      if (!norm(a.fullGroup) || !present(a.cycleCode)) n.errors.add('GRUPO_SIN_IDENTIDAD');
      if ((groups.get(norm(a.fullGroup))?.size ?? 0) > 1) n.errors.add('GRUPO_AMBIGUO');
      byCatalog(n, 'programas', a.programAbbreviation, 'programa');
    } else if (k === 'asignaciones') {
      assignment(n, a, n.key);
      for (const file of archives.get(n.key) || []) link(n, file, 'archivo_por_asignacion');
    } else if (k === 'recuperacion_asignaciones') {
      assignment(n, a.snapshot, a.assignmentId, a.requestId);
      if (!id(a.assignmentId) || a.originalPath !== 'asignaciones/' + a.assignmentId || !id(a.generation) ||
          !['RECOVERABLE', 'RESTORED'].includes(a.state) || ![undefined, 1].includes(a.schemaVersion)) n.errors.add('ARCHIVO_PRIVADO_INVALIDO');
      const generation = [...(archives.get(a.assignmentId) || [])].filter(x => x.data.generation === a.generation);
      if (generation.length !== 1) n.errors.add('GENERACION_AMBIGUA');
      const active = at('asignaciones/' + a.assignmentId);
      link(n, active, 'asignacion_original', { required: false });
      if (active?.row.exists && a.state === 'RECOVERABLE') n.errors.add('ARCHIVO_RECUPERABLE_CON_ACTIVA');
      if (present(a.requestId)) {
        const request = at('solicitudes_baja_r04/' + a.requestId);
        link(n, request, 'solicitud_baja');
        if (request?.data.assignmentId !== a.assignmentId || request?.data.status !== 'APROBADA') n.errors.add('SOLICITUD_DE_BAJA_CONTRADICTORIA');
      }
      if (present(a.moodleRetirementId) || a.kind === 'BAJA_CARGADA') {
        const retirement = at('retiros_moodle_r04/' + a.moodleRetirementId);
        link(n, retirement, 'retiro_moodle');
        if (retirement?.data.assignmentId !== a.assignmentId || retirement?.data.generation !== a.generation ||
            retirement?.data.moodleId !== a.snapshot?.moodleId) n.errors.add('RETIRO_MOODLE_CONTRADICTORIO');
      }
    } else if (k === 'retiros_moodle_r04') {
      const files = [...(archives.get(a.assignmentId) || [])].filter(x => x.data.moodleRetirementId === n.key);
      if (files.length !== 1) n.errors.add('RETIRO_MOODLE_SIN_ARCHIVO_INEQUIVOCO');
      for (const file of files) link(n, file, 'archivo_retiro');
      if (a.status !== 'CONFIRMED') n.advisory.add('RETIRO_MOODLE_SIN_DESTINO');
    } else if (REQUEST.has(k)) {
      const type = a.requestType || a.type;
      for (const detail of [a.idCorrection, a.legacyManagement, a.verification]) markers(n, detail);
      const ids = [a.sourceAssignmentId, a.destinationAssignmentId, a.assignmentId, a.idCorrection?.assignmentId, a.legacyManagement?.assignmentId];
      for (const key of ids.filter(present)) byAssignment(n, key, 'asignacion_solicitud');
      for (const name of [a.sourceGroup, a.destinationGroup, a.legacyManagement?.group,
        ...(k === 'solicitudes_baja_r04' ? [a.group, a.verification?.group] : [])].filter(present)) byGroup(n, name, 'grupo_solicitud');
      if (present(a.createdEntityId)) {
        const kinds = { ALTA_GRUPO: 'grupos', ASIGNACION_ESPECIAL: 'asignaciones',
          REABRIR_CAPTURA: 'ciclos', DOCENTE_NUEVO: 'docentes' };
        const dest = kinds[type];
        if (dest) entity(n, dest, a.createdEntityId, 'efecto_solicitud');
        else n.errors.add('EFECTO_SOLICITUD_SIN_REGLA');
      }
      if (!TERMINAL_REQUEST.has(norm(a.status))) n.advisory.add('SOLICITUD_NO_TERMINAL_SIN_DESTINO');
      n.globalRequest = type === 'DOCENTE_NUEVO';
    } else if (k === 'ligas_meet') {
      if (a.assignmentId !== n.key) n.errors.add('IDENTIDAD_MEET_CONTRADICTORIA');
      byAssignment(n, a.assignmentId, 'asignacion_meet');
    } else if (k === 'notificaciones') {
      // Agenda team notifications are global evidence and can outlive an
      // activity removed by its owner/module; they never establish cycle ownership.
      if(a.entity==='agenda_operativa_equipo' && a.type==='AGENDA_EQUIPO' && id(a.entityId)) {
        link(n, at(a.entity+'/'+a.entityId), 'actividad_avisada', {flows:false,required:false});
      } else entity(n, a.entity, a.entityId, 'entidad_aviso', Boolean(a.r03EventId));
      if (present(a.r03EventId)) link(n, at('eventos_r03/' + a.r03EventId), 'evento_aviso');
      if (!a.r03EventId && PENDING_DELIVERY.has(a.emailStatus)) n.advisory.add('AVISO_SIN_DESTINO_TERMINAL');
    } else if (AUDIT.has(k)) {
      markers(n, a.metadata, { acceptMissing: true });
      markers(n, a.idCorrection, { acceptMissing: true });
      for (const group of [a.metadata?.group].filter(present)) byGroup(n, group, 'grupo_auditado');
      for (const known of [a.metadata?.changes?.cycle?.before, a.metadata?.changes?.cycle?.after]) declared(n, known);
      for (const side of [a.previous, a.next, a.before, a.after]) markers(n, side, { acceptMissing: true });
      // Audit may legitimately outlive an assignment deleted without recovery.
      const administrativeTarget = a.module === 'usuarios' && a.source === 'SERVER' && a.integrity === 'VERIFICADO_SERVIDOR'
        ? ({saveRole:'roles_personalizados',deleteRole:'roles_personalizados',revokeDelegation:'delegaciones',suspendDelegation:'delegaciones',removeRole:'asignaciones_roles',resolveReview:'revisiones_roles',
            saveUser:'usuarios',unifySystems:'usuarios',deleteUser:'usuarios',grantDelegation:'usuarios',assignRole:'usuarios',previewInheritance:'usuarios',applyInheritance:'usuarios',approveMapping:'usuarios',previewMigration:'usuarios',applyMigration:'usuarios'})[a.action]
        : undefined;
      entity(n, a.entity ?? administrativeTarget, a.entityId, 'entidad_auditada', true);
      if (a.assignmentId) byAssignment(n, a.assignmentId, 'asignacion_auditada', { historical: true });
      if (present(a.changes) && !Array.isArray(a.changes)) n.errors.add('CAMBIOS_AUDITORIA_INVALIDOS');
      for (const change of Array.isArray(a.changes) ? a.changes : []) {
        markers(n, change?.before, { acceptMissing: true }); markers(n, change?.after, { acceptMissing: true });
        if (change?.collection === 'ciclos') {
          declared(n, change.before?.code); declared(n, change.after?.code);
        }
        entity(n, change?.collection, change?.id, 'cambio_auditado', true);
      }
      if (k === 'eventos_r03' && !TERMINAL_EVENT.has(a.state)) n.advisory.add('EVENTO_NO_TERMINAL_SIN_DESTINO');
    }
  }

  // Propagate structural ownership through both generations and graph edges.
  // Every other record was scanned too: e.g. an assignment in a different
  // cycle that points to a group/base here yields two different owners.
  const incoming = new Map(), queue = [];
  for (const n of nodes.values()) {
    for (const e of n.edges) if (e.flows) push(incoming, e.to.row.path, n);
    if (n.facts.size) queue.push(n);
  }
  for (let i = 0; i < queue.length; i++) {
    for (const dependant of incoming.get(queue[i].row.path) || []) {
      const size = dependant.facts.size;
      for (const fact of queue[i].facts) dependant.facts.add(fact);
      if (size !== dependant.facts.size) queue.push(dependant);
    }
  }
  for (const n of nodes.values()) {
    const k = n.collection, related = n.facts.has(target);
    if (n.facts.size > 1 && !KEEP_ONLY.has(k)) n.errors.add('VINCULO_CRUZADO_O_CONTRADICTORIO');
    if (related) {
      for (const reason of n.advisory) n.errors.add(reason);
      if (OWNED.has(k) && !n.sub.length && n.row.exists && !n.preserveForR05) n.classification = ARCHIVE;
      else if(n.preserveForR05) n.classification = KEEP;
      else if (!KEEP_ONLY.has(k)) n.errors.add('DEPENDENCIA_COMPARTIDA_SIN_DESTINO');
    }
    if (!n.facts.size && !n.sub.length && n.row.exists && (CORE.has(k) || REQUEST.has(k) && !n.globalRequest || k === 'ligas_meet')) {
      n.errors.add('PERTENENCIA_NO_COMPROBADA');
    }
    if (!n.facts.size && ['notificaciones', 'eventos_r03'].includes(k) &&
        (n.advisory.size && (n.data.entity === 'asignaciones' || REQUEST.has(n.data.entity)))) n.errors.add('SEGUIMIENTO_SIN_PERTENENCIA_COMPROBADA');
    // A recorded private consultation may outlive its intentionally removed
    // archive. Retain it only when its own immutable consultation record
    // corroborates the cycle, job and copy; it cannot be the target cycle.
    if(k==='bitacora'&&n.data.action==='CONSULTA_PRIVADA_CICLO_RETIRADO'&&
      n.errors.size===1&&n.errors.has('CODIGO_CICLO_NO_RESUELTO')&&n.data.metadata?.cycle!==target){
      const q=at('consultas_ciclos_retirados/'+n.data.entityId)?.data;
      if(q&&copyRecords.supported('consultas_ciclos_retirados',n.data.entityId,q)&&
        q.cycleCode===n.data.metadata?.cycle&&q.copySha===n.data.metadata?.copySha&&
        n.key==='rat04_01_'+q.jobId){n.errors.delete('CODIGO_CICLO_NO_RESUELTO');n.advisory.add('CONSULTA_HISTORICA_CONSERVADA');}
    }
    // Explicit, isolated inconsistencies in another existing cycle must not
    // delete or hold the target hostage; retain them as warnings. Unknown
    // schemas, unknown cycles and any cross-cycle edge remain blockers.
    if(k==='asignaciones'&&!related&&n.facts.size===1&&n.facts.has(n.data.cycle)&&
      roots.some(r=>r.data.code===n.data.cycle)&&n.data.cycle!==target){
      const matched=[...(groups.get(norm(n.data.group))||[])];
      const otherOnly=new Set(['GRUPO_BASE_PROGRAMA_CONTRADICTORIO','REFERENCIA_INCOMPLETA:seguimiento_id','SEGUIMIENTO_ID_CONTRADICTORIO']);
      if(matched.length===1&&matched[0].data.cycleCode===n.data.cycle&&[...n.errors].every(e=>otherOnly.has(e))){
        for(const e of n.errors)n.advisory.add('OTRO_CICLO:'+e);n.errors.clear();
      }
    }
    if (n.errors.size) n.classification = BLOCK;
  }
  // Only needed catalog references may be included as auxiliary read-only
  // context. Never copy profiles, security, receipts or operational controls.
  const copied = [...nodes.values()].filter(n => n.classification === ARCHIVE);
  for (let i = 0; i < copied.length; i++) {
    const n = copied[i];
    for (const { to, kind } of n.edges) {
      if (CATALOG.has(to.collection) && ['programas', 'asignaturas', 'docentes'].includes(to.collection) &&
          to.classification === KEEP && !to.sub.length && !to.support) { to.support = true; copied.push(to); }
      if (kind === 'referencia_nativa' && to.classification !== ARCHIVE && !to.support) {
        n.errors.add('REFERENCIA_NATIVA_SIN_DESTINO_EN_COPIA'); n.classification = BLOCK; n.support = false;
      }
    }
  }
  const entries = [...nodes.values()].map(n => ({
    path: n.row.path, classification: n.classification, exists: n.row.exists,
    copy: n.classification === ARCHIVE ? 'HISTORICO' : n.support ? 'CONTEXTO_CATALOGO' : null,
    cycles: [...n.facts].sort(cmp), reasons: [...n.errors].sort(cmp), warnings:[...n.advisory].sort(cmp),
    references: [...new Map(n.edges.map(e => [e.kind + '\0' + e.to.row.path, { kind: e.kind, path: e.to.row.path }])).values()]
      .sort((a, b) => cmp(a.kind + '\0' + a.path, b.kind + '\0' + b.path)),
    ...(n.row.exists ? { updateTime: n.row.updateTime, createTime: n.row.createTime,
      revision: Number.isSafeInteger(n.data.revision) ? n.data.revision : null,
      fieldsSha256: fingerprint(n.row.fields) } : {}),
  })).sort((a, b) => cmp(a.path, b.path));
  const blockers = entries.filter(e => e.classification === BLOCK).map(({ path, reasons }) => ({ path, reasons }));
  return { cycle: { id: input.cycleId, code: target, revision: cycleRevision, updateTime: selected.row.updateTime },
    protectedHistorical: closed.filter(n => n !== selected).map(n => ({ id: n.key, code: n.data.code, updateTime: n.row.updateTime })),
    entries, blockers };
}
