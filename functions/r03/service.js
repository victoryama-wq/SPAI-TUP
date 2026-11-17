'use strict';
const {createHash}=require('node:crypto');
const P=require('../security/policy');
const {guardedWrite,retired}=require('../cycles/retirement-fence');
const ID=require('./moodle-id');
const {scanTransaction}=require('../shared/transaction-scan');
const {minimalAudit}=require('../shared/minimal-audit');
const {assignmentWindow}=require('../cycles/assignment-window');
const {declaredTemplate}=require('../r05/template-declaration');
const ACTIVE=['PENDIENTE','EN_PROCESO'];
const MODELS={shared:'solicitudes_compartidas',system:'solicitudes_sistemas'};
const ACTIONS=['request.create','request.manage','request.resolve','share.link','share.unlink','assignment.create','assignment.edit','assignment.correctMoodleId','enrollment.edit','moodle.status','moodle.confirm'];
const stable=x=>Array.isArray(x)?x.map(stable):x && typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,stable(x[k])])):x;
const hash=x=>createHash('sha256').update(JSON.stringify(stable(x))).digest('hex');
const text=(x,max=1000)=>{P.assert(x===undefined || typeof x==='string','Texto inválido.','invalid-argument');const s=(x||'').normalize('NFKC').trim().replace(/\s+/g,' ');P.assert(s.length<=max,'Texto demasiado largo.','invalid-argument');return s;};
const code=x=>text(x,180).toUpperCase();
const id=x=>{P.assert(typeof x==='string' && /^[\w.-]{1,180}$/.test(x),'Identificador inválido.','invalid-argument');return x;};
const revision=x=>Number.isSafeInteger(x?.revision)?x.revision:0;
const expected=(x,n)=>P.assert(Number.isSafeInteger(n) && n===revision(x),'CONFLICTO_VERSION: actualiza y confirma una operación nueva.','aborted');
const moduleEdit=(a,m)=>P.assert(a.active && a.permissions[m]==='EDIT','Sin permiso de edición vigente.');
const systems=a=>['ADMIN_GENERAL','ADMIN_OPERATIVO'].includes(a.baseRole);
const scoped=(a,program,cycle)=>P.assert(P.subset([program],a.scope.programs) && P.subset([cycle],a.scope.cycles),'Fuera del ámbito vigente.');
const reason=s=>{const r=text(s);P.assert(r.length>=4,'Indica un motivo de al menos cuatro caracteres.','invalid-argument');return r;};
const list=xs=>{P.assert(Array.isArray(xs) && xs.every(x=>typeof x==='string'),'Lista inválida.','invalid-argument');return [...new Set(xs.map(code).filter(Boolean))].sort();};
const enrollments=s=>{P.assert(typeof s==='string' && s.length<=20000,'Matrículas inválidas.','invalid-argument');return [...new Set(s.split(/[\s,;]+/).map(x=>x.trim().toLowerCase()).filter(Boolean))].sort().join(', ');};
const specialGroup=(g,c)=>g && g.status==='Activo' && g.cycleCode===c.code && !['Escolarizado','Ejecutivo'].includes(g.modality) && /C\.A\.?$/i.test(g.section||'');

function requestBusiness(model,p) {
  const type=code(p.type||p.requestType),cycle=code(p.targetCycle||p.cycle),program=code(p.requestedProgram||p.program||p.destinationProgram);
  P.assert(Object.hasOwn(MODELS,model) && ['REABRIR_CAPTURA','ALTA_GRUPO','ASIGNACION_ESPECIAL','CAMBIAR_ID_ASIGNATURA','DOCENTE_NUEVO'].includes(type),'Tipo de solicitud no admitido; compartir es vínculo directo.','invalid-argument');
  P.assert(cycle && program,'Indica ciclo y programa.','invalid-argument');
  // Reasons, actor names and client keys cannot change the business exclusion.
  const destination=type==='ALTA_GRUPO'?code(p.groupFullGroup):type==='ASIGNACION_ESPECIAL'?`${code(p.destinationGroup)}|${code(p.specialSubjectId)}|${text(p.specialMoodleId).toLowerCase()}`:type==='DOCENTE_NUEVO'?text(p.teacherId).toLowerCase():type==='CAMBIAR_ID_ASIGNATURA'?code(p.subjectId):'';
  if(type!=='REABRIR_CAPTURA') P.assert(destination && !/^\|/.test(destination),'Faltan referencias estructuradas del efecto.','failed-precondition');
  return {type,cycle,program,destination};
}

function createR03Service(db,{nowMillis=Date.now,templateDeclarations=true}={}) {
  async function actor(tx,auth) {
    P.assert(auth?.uid,'Inicia sesión.','unauthenticated');id(auth.uid);
    const p=(await tx.get(db.doc(`usuarios/${auth.uid}`))).data();
    const grant=p?.delegationId?(await tx.get(db.doc(`delegaciones/${p.delegationId}`))).data():null;
    const mapping=p?.permissionSchemaVersion!==2?(await tx.get(db.doc(`mapeos_permisos/${auth.uid}`))).data():null;
    const current=()=>P.effective(p,grant,{mapping,nowMillis:nowMillis()});
    P.assert(current().active,'Autorización revocada o vencida.');
    P.assert(text(p?.name||p?.email),'Identidad institucional incompleta.','failed-precondition');
    return {current,identity:{actorId:auth.uid,actorName:text(p.name||p.email),actorRole:p.baseRole,actorEmail:text(p.email),actorArea:text(p.area)}};
  }
  async function readBounded(tx,collection) {
    const s=await scanTransaction(tx,db.collection(collection));
    return s.docs.map(d=>({...d.data(),id:d.id}));
  }
  async function context(tx,cycleCode) {
    const cycles=await readBounded(tx,'ciclos');
    const matches=cycles.filter(c=>c.code===cycleCode);
    P.assert(matches.length===1,'Ciclo inexistente o ambiguo.','failed-precondition');
    P.assert(cycles.length<=2 && cycles.filter(c=>c.status!=='Cerrado').length<=1,'CICLO_INCONSISTENTE.','failed-precondition');
    const groups=await readBounded(tx,'grupos');
    const fence=await tx.get(db.doc('ciclo_control/operativo'));
    return {cycles,groups,cycle:matches[0],fence:fence.data()};
  }
  function academic(ctx,a,groups) {
    const c=ctx.cycle;
    const allowed=c.status==='Captura' || (c.status==='Captura cerrada' && c.specialsEnabled===true && a.assignmentType==='ESPECIAL' && groups.every(g=>specialGroup(g,c)) && groups.length>0);
    P.assert(allowed,'CAPTURA_BLOQUEADA: D1 o Especiales no vigente.','failed-precondition');
  }
  function receiptAuthorization(a,guard) {
    P.assert(a.active,'Autorización revocada.');
    if(guard.recoveryOwner){P.assert(['solicitudes','asignaciones','moodle'].some(m=>a.permissions[m]==='EDIT'),'Sin autorización vigente para recuperar operaciones.');return;}
    for(const m of guard.modules) moduleEdit(a,m);
    if(guard.onlyRole) P.assert(a.baseRole===guard.onlyRole,'Perfil no autorizado para esta operación.');
    if(guard.allowedRoles) P.assert(guard.allowedRoles.includes(a.baseRole),'Perfil no autorizado para esta operación.');
    for(const c of guard.capabilities||[]) P.requireCapability(a,c);
    P.assert(P.subset([guard.cycle],a.scope.cycles),'Ciclo fuera de ámbito.');
    if(guard.systems) P.assert(systems(a),'Requiere Sistemas.');
    if(guard.shareBaseProgram && !systems(a) && a.baseRole!=='COORDINACION_ACADEMICA') P.assert(P.subset([guard.shareBaseProgram],a.scope.programs),'El acceso personalizado ya no abarca la base.');
    const globalEnrollment=guard.enrollmentException && a.baseRole==='COORDINACION_ACADEMICA';
    if(!globalEnrollment) P.assert(P.subset(guard.programs,a.scope.programs),'Programa fuera de ámbito.');
    if(guard.teachers?.length) P.assert(P.subset(guard.teachers,a.scope.teachers),'Docente fuera de ámbito vigente.');
    if(a.baseRole==='ADMIN_OPERATIVO' && guard.fields?.length) P.assert(P.subset(guard.fields,a.scope.fields),'Campos fuera de delegación.');
  }
  async function result(auth,data) {
    id(data.operationId);
    return db.runTransaction(async tx=>{
      const a=await actor(tx,auth);
      const snapshot=await tx.get(db.doc(`operaciones_r03/${auth.uid}_${data.operationId}`));
      if(!snapshot.exists){P.assert(a.current().active && ['solicitudes','asignaciones','moodle'].some(m=>a.current().permissions[m]==='EDIT'),'Sin autorización.');return {state:'UNKNOWN',operationId:data.operationId};}
      receiptAuthorization(a.current(),snapshot.data().guard);
      return snapshot.data().result;
    });
  }
  async function execute(auth,input) {
    P.assert(input && typeof input==='object' && !Array.isArray(input),'Comando inválido.','invalid-argument');
    P.assert(Object.keys(input).every(k=>['action','operationId','model','targetId','expectedRevision','expectedCycleRevision','expectedMoodleVersion','legacyRequestId','expectedLegacyRevision','payload','reason'].includes(k)),'Campo de comando no permitido.','invalid-argument');
    P.assert(ACTIONS.includes(input.action),'Acción no admitida.','invalid-argument');id(input.operationId);
    const data=structuredClone(input),p=data.payload||{};
    P.assert(p && typeof p==='object' && !Array.isArray(p) && !Object.hasOwn(p,'intentKey'),'Carga o clave de intención no permitida.','invalid-argument');
    const fingerprint=hash(data);
    return guardedWrite(db,async (tx,retirementFence)=>{
      const principal=await actor(tx,auth),a=principal.current();
      const opId=`${auth.uid}_${data.operationId}`,opRef=db.doc(`operaciones_r03/${opId}`),previous=await tx.get(opRef);
      if(previous.exists){receiptAuthorization(a,previous.data().guard);P.assert(previous.data().result.state!=='WITHDRAWN','OPERACION_RETIRADA: una llegada tardía no puede aplicar este intento.','failed-precondition');P.assert(previous.data().requestHash===fingerprint,'operationId reutilizado con otros parámetros.','already-exists');return previous.data().result;}
      const r04Fence=db.doc('r04_control/asignaciones');await tx.get(r04Fence);
      const now=new Date(nowMillis()).toISOString(),changes=[];
      let guard,entityId,entity,cycleCode,notifyPrograms=[],requestId,idChange,attention;
      let uniqueFence;
      // All creators and corrections contend on the same canonical destination,
      // including when the query initially contains no matching document.
      const serializeId=async(c,s,m)=>{uniqueFence=db.doc('claves_asignacion_r03/'+hash([c,s,m]));await tx.get(uniqueFence);};
      const write=(collection,key,before,after)=>changes.push({collection,id:key,before:before||null,after});
      if(data.action==='request.create') {
        const model=data.model||'shared',b=requestBusiness(model,p);cycleCode=b.cycle;
        P.assert(b.type!=='CAMBIAR_ID_ASIGNATURA','Para una corrección nueva utiliza la asignación concreta, no texto libre.','failed-precondition');
        guard={modules:['solicitudes'],programs:[b.program],cycle:b.cycle};receiptAuthorization(a,guard);
        const ctx=await context(tx,b.cycle);
        P.assert(ctx.cycle.status!=='Cerrado','No se crea una solicitud operativa sobre histórico.','failed-precondition');
        if(retirementFence){
          const allowedRefs={DOCENTE_NUEVO:['teacherId'],ASIGNACION_ESPECIAL:['destinationGroup','specialSubjectId','specialTeacherMoodleUser'],
            ALTA_GRUPO:['groupFullGroup']}[b.type]||[];
          P.assert(['teacherId','subjectId','destinationGroup','specialSubjectId','specialTeacherMoodleUser','groupFullGroup']
            .every(k=>!p[k]||allowedRefs.includes(k)),'Referencias no aplicables al tipo de solicitud.','invalid-argument');
          if(b.type==='DOCENTE_NUEVO'){
            const teacher=(await tx.get(db.doc('docentes/'+id(b.destination)))).data();
            P.assert(teacher&&!teacher.deletedAt,'El docente no está disponible.','failed-precondition');
          }
          if(b.type==='ASIGNACION_ESPECIAL'){
            const subject=(await tx.get(db.doc('asignaturas/'+id(code(p.specialSubjectId))))).data();
            const teacher=(await tx.get(db.doc('docentes/'+id(text(p.specialTeacherMoodleUser).toLowerCase())))).data();
            P.assert(subject&&teacher&&!teacher.deletedAt&&ctx.groups.some(g=>g.cycleCode===b.cycle&&g.fullGroup===code(p.destinationGroup)),
              'La solicitud contiene una referencia inexistente.','failed-precondition');
          }
        }
        if(b.type==='REABRIR_CAPTURA') P.assert(ctx.cycle.status==='Captura cerrada','La reapertura requiere captura cerrada.','failed-precondition');
        const intentKey=hash(b),intentRef=db.doc(`intenciones_r03/${intentKey}`),lock=await tx.get(intentRef);
        if(lock.exists && lock.data().activeRequestPath) {
          const active=await tx.get(db.doc(lock.data().activeRequestPath));
          P.assert(!active.exists || !ACTIVE.includes(active.data().status),'Ya existe una solicitud activa equivalente.','already-exists');
        }
        // Covers pre-index requests without silently migrating them.
        for(const collection of Object.values(MODELS)) for(const old of await readBounded(tx,collection)) {
          if(!ACTIVE.includes(old.status) || old.legacyManagement) continue;
          let oldBusiness;try{oldBusiness=requestBusiness(collection===MODELS.shared?'shared':'system',old);}catch{continue;}
          P.assert(hash(oldBusiness)!==intentKey,'Existe una solicitud heredada activa equivalente.','already-exists');
        }
        entity=MODELS[model];entityId=`r03_${hash([auth.uid,data.operationId]).slice(0,40)}`;requestId=entityId;
        const allowed=['title','detail','requestMessage','reason','groupFullGroup','groupCode','groupSection','groupProgramName','groupModality','groupShift','groupAcademicArea','destinationGroup','specialSubjectId','specialMoodleId','specialTeacherMoodleUser','specialStudentEnrollments','teacherId','subjectId'];
        const fields=Object.fromEntries(allowed.filter(k=>p[k]!==undefined).map(k=>[k,text(p[k],k==='specialStudentEnrollments'?20000:1000)]));
        if(b.type==='DOCENTE_NUEVO')fields.teacherId=b.destination;
        if(b.type==='CAMBIAR_ID_ASIGNATURA')fields.subjectId=b.destination;
        const next={...fields,requestType:b.type,type:b.type,cycle:b.cycle,targetCycle:b.cycle,program:b.program,requestedProgram:b.program,destinationProgram:b.program,requestedByPrograms:[b.program],intentKey,status:'PENDIENTE',revision:1,requestedBy:auth.uid,requestedByName:principal.identity.actorName,requestedByRole:principal.identity.actorRole,requestedAt:now,createdAt:now,updatedAt:now};
        write(entity,entityId,null,next);write('intenciones_r03',intentKey,lock.data(),{business:b,activeRequestPath:`${entity}/${entityId}`,lastRequestPath:`${entity}/${entityId}`,updatedAt:now});notifyPrograms=[b.program];
      } else if(data.action==='assignment.create') {
        cycleCode=code(p.cycle);
        const ctx=await context(tx,cycleCode),groupName=code(p.group),group=ctx.groups.find(g=>g.fullGroup===groupName);
        const program=code(p.program),type=code(p.assignmentType||'REGULAR');
        P.assert(['REGULAR','ESPECIAL','CURSO_ESPECIAL','PROPEDEUTICO'].includes(type),'Tipo de asignación inválido.','invalid-argument');
        if(groupName)P.assert(group && group.status==='Activo' && group.cycleCode===cycleCode && group.programAbbreviation===program,'Grupo no compatible.','failed-precondition');
        else P.assert(['CURSO_ESPECIAL','PROPEDEUTICO'].includes(type),'Selecciona un grupo válido.','failed-precondition');
        const groups=list(p.sharedGroups||[]).map(name=>{const g=ctx.groups.find(g=>g.fullGroup===name);P.assert(g&&g.status==='Activo'&&g.cycleCode===cycleCode&&name!==groupName,'Vínculo inicial incompatible.','failed-precondition');return g;});
        guard={modules:['asignaciones'],programs:[...new Set([program,...groups.map(g=>g.programAbbreviation)])],cycle:cycleCode};receiptAuthorization(a,guard);
        if(groups.length&&systems(a))reason(data.reason);
        academic(ctx,{assignmentType:type},[group,...groups]);
        if(type==='ESPECIAL')P.assert(specialGroup(group,ctx.cycle),'Grupo no admitido por Especiales.','failed-precondition');
        const subjectId=id(code(p.subjectId)),subject=(await tx.get(db.doc(`asignaturas/${subjectId}`))).data();
        const teacherId=id(text(p.teacherMoodleUser).toLowerCase()),temporary=teacherId==='temporalmente_sin_docente';
        const teacher=temporary?null:(await tx.get(db.doc(`docentes/${teacherId}`))).data();
        P.assert(subject?.status==='Activo' && (temporary || teacher?.status==='VALIDADO'&&!teacher.deletedAt),'Materia o docente no disponibles.','failed-precondition');
        if(a.baseRole==='ADMIN_OPERATIVO'&&!temporary){guard.teachers=[teacherId];receiptAuthorization(a,guard);}
        const moodleId=text(p.moodleId,180).toLowerCase();P.assert(moodleId,'ID Moodle requerido.','invalid-argument');
        const all=await readBounded(tx,'asignaciones');
        await serializeId(cycleCode,subjectId,moodleId);
        P.assert(!all.some(x=>ID.sameKey(x,cycleCode,subjectId,moodleId)||!x.deletedAt&&x.cycle===cycleCode&&groupName&&x.group===groupName&&x.subjectId===subjectId),'Asignación equivalente existente.','already-exists');
        entity='asignaciones';entityId='r03_'+hash([cycleCode,groupName,subjectId,moodleId]).slice(0,40);
        P.assert(!(await tx.get(db.doc(entity+'/'+entityId))).exists,'El identificador interno ya existe; no se sobrescribe.','already-exists');
        write(entity,entityId,null,{cycle:cycleCode,program,group:groupName,subjectId,subjectName:subject.name,moodleId,normalizedMoodleId:moodleId,
          teacherMoodleUser:teacherId,teacherName:temporary?'TEMPORALMENTE SIN DOCENTE':teacher.fullName,status:'EN_CAPTURA',assignmentType:type,
          special:type!=='REGULAR',shared:groups.length>0,sharedGroups:groups.map(g=>g.fullGroup),sharedPrograms:[...new Set(groups.map(g=>g.programAbbreviation))],
          sourceAssignmentId:'',studentEnrollments:enrollments(p.studentEnrollments||''),observations:text(p.observations),revision:1,versionConciliacionMoodle:0,
          createdAt:now,updatedAt:now,createdBy:auth.uid,createdByName:principal.identity.actorName,createdByRole:principal.identity.actorRole,createdByPrograms:[program],
          updatedBy:auth.uid,updatedByName:principal.identity.actorName,updatedByRole:principal.identity.actorRole,r03OperationId:opId,deletedAt:null});
        notifyPrograms=guard.programs;
      } else if(data.action==='request.manage' || data.action==='request.resolve') {
        entity=MODELS[data.model||'shared'];P.assert(entity,'Modelo inválido.','invalid-argument');entityId=id(data.targetId);
        const old=(await tx.get(db.doc(`${entity}/${entityId}`))).data();P.assert(old,'Solicitud inexistente.','not-found');
        cycleCode=old.cycle;const program=old.requestedProgram||old.program||old.destinationProgram||old.requestedByPrograms?.[0];
        guard={modules:['solicitudes'],programs:[program],cycle:cycleCode,systems:true};receiptAuthorization(a,guard);
        expected(old,data.expectedRevision);P.assert(ACTIVE.includes(old.status) && !old.legacyManagement,'La solicitud ya es terminal o está gestionada.','failed-precondition');
        const resolving=data.action==='request.resolve';
        const decision=resolving?'RESOLVE':code(p.decision),why=reason(data.reason);
        P.assert(['PROCESS','REJECT','CANCEL','RESOLVE'].includes(decision),'Gestión no permitida.','invalid-argument');
        P.assert(decision!=='PROCESS' || (entity===MODELS.system && old.status==='PENDIENTE'),'Transición no permitida.','failed-precondition');
        let createdEntityId='';
        const type=old.requestType||old.type||'COMPARTIR_CLASE';
        if(type===ID.FOLLOW_UP){
          guard.onlyRole='ADMIN_GENERAL';guard.capabilities=['CONFIRM_MOODLE_UPDATE'];receiptAuthorization(a,guard);
          P.assert(entity===MODELS.system && (resolving||decision==='PROCESS'),'El seguimiento sólo puede procesarse o atenderse.','failed-precondition');
        }
        if(resolving) {
          P.assert(type!=='COMPARTIR_CLASE','Usa vinculación directa para compartir.','failed-precondition');
          P.assert(type!=='CAMBIAR_ID_ASIGNATURA','Solicitud histórica: el texto libre no acredita una corrección ni permite marcarla Atendida.','failed-precondition');
          const ctx=await context(tx,cycleCode),c=ctx.cycle;
          if(type===ID.FOLLOW_UP){
            P.assert(p.confirmIdFollowUp===true,'Confirma expresamente la revisión o el ajuste correspondiente.','failed-precondition');
            P.assert(['Captura','Captura cerrada'].includes(c.status),'El histórico es de sólo lectura.','failed-precondition');
            const aid=id(old.idCorrection?.assignmentId),assignment=(await tx.get(db.doc('asignaciones/'+aid))).data();
            P.assert(assignment&&!assignment.deletedAt&&assignment.cycle===cycleCode,'Asignación del seguimiento no disponible.','failed-precondition');
            guard.programs=[...new Set([program,assignment.program])];receiptAuthorization(a,guard);
            const attended=ID.attend({assignment,request:old,requestId:entityId,identity:principal.identity,now,op:data.operationId,why});
            attention=attended.acknowledgment;
            if(attended.next)write('asignaciones',aid,assignment,{...attended.next,r03OperationId:opId});
          } else if(type==='REABRIR_CAPTURA') {
            guard.modules.push('ciclos');guard.capabilities=['MANAGE_CYCLES'];receiptAuthorization(a,guard);expected(c,data.expectedCycleRevision);
            P.assert(c.status==='Captura cerrada','Sólo se reabre Captura cerrada.','failed-precondition');
            const nextCycle={...c,status:'Captura',specialsEnabled:false,captureClosedAt:null,captureStartedAt:c.captureStartedAt||now,revision:revision(c)+1,updatedAt:now,updatedBy:auth.uid};
            write('ciclos',c.id,c,nextCycle);
            write('ciclo_control','operativo',ctx.fence,{state:'READY',cycleId:c.id,code:c.code,status:'Captura',specialsEnabled:false,specialGroups:ctx.groups.filter(g=>specialGroup(g,c)).map(g=>g.fullGroup),...assignmentWindow(ctx.cycles.map(item=>item.id===c.id?{...item,status:'Captura'}:item))});createdEntityId=c.id;
          } else if(type==='ALTA_GRUPO') {
            guard.modules.push('grupos');receiptAuthorization(a,guard);
            P.assert(c.status==='Captura','Alta de grupo ordinaria requiere Captura.','failed-precondition');
            const fullGroup=code(old.groupFullGroup),groupCode=code(old.groupCode),section=code(old.groupSection);
            P.assert(fullGroup===`${cycleCode} ${program} ${groupCode} ${section}` && groupCode && section,'Datos del grupo incompletos o incompatibles.','failed-precondition');
            P.assert(!ctx.groups.some(g=>g.fullGroup===fullGroup),'Grupo existente.','already-exists');
            P.assert(['Escolarizado','Ejecutivo','Virtual','Salud','Posgrados','Especiales','Inglés'].includes(old.groupModality),'Modalidad no válida.','invalid-argument');
            createdEntityId=fullGroup.replace(/[^A-Z0-9]+/g,'_');
            P.assert(!(await tx.get(db.doc(`grupos/${createdEntityId}`))).exists,'Identificador de grupo existente.','already-exists');
            write('grupos',createdEntityId,null,{fullGroup,cycleCode,programAbbreviation:program,groupCode,section,programName:text(old.groupProgramName),modality:old.groupModality,shift:text(old.groupShift),academicArea:text(old.groupAcademicArea),status:'Activo',createdAt:now,updatedAt:now,createdBy:auth.uid,revision:1});
          } else if(type==='ASIGNACION_ESPECIAL') {
            guard.modules.push('asignaciones');receiptAuthorization(a,guard);
            const group=ctx.groups.find(g=>g.fullGroup===code(old.destinationGroup));P.assert(specialGroup(group,c),'La solicitud necesita un grupo admitido por Especiales.','failed-precondition');
            scoped(a,group.programAbbreviation,cycleCode);P.assert(group.programAbbreviation===program,'Grupo fuera del programa solicitado.','failed-precondition');academic(ctx,{assignmentType:'ESPECIAL'},[group]);
            const subjectId=id(code(old.specialSubjectId)),teacherId=id(text(old.specialTeacherMoodleUser).toLowerCase()),moodleId=text(old.specialMoodleId,180).toLowerCase();
            const subject=(await tx.get(db.doc(`asignaturas/${subjectId}`))).data(),teacher=(await tx.get(db.doc(`docentes/${teacherId}`))).data();
            P.assert(subject?.status==='Activo' && teacher?.status==='VALIDADO' && moodleId,'Materia o docente no disponibles.','failed-precondition');
            if(a.baseRole==='ADMIN_OPERATIVO') P.assert(P.subset([teacherId],a.scope.teachers),'Docente fuera de delegación.');
            const assignments=await readBounded(tx,'asignaciones');
            await serializeId(cycleCode,subjectId,moodleId);
            P.assert(!assignments.some(x=>ID.sameKey(x,cycleCode,subjectId,moodleId)||!x.deletedAt&&x.cycle===cycleCode&&x.group===group.fullGroup&&x.subjectId===subjectId),'Asignación equivalente existente.','already-exists');
            createdEntityId=`especial_${hash([cycleCode,group.fullGroup,subjectId,moodleId]).slice(0,40)}`;
            P.assert(!(await tx.get(db.doc('asignaciones/'+createdEntityId))).exists,'El identificador interno ya existe.','already-exists');
            write('asignaciones',createdEntityId,null,{cycle:cycleCode,program,group:group.fullGroup,subjectId,subjectName:subject.name,teacherMoodleUser:teacherId,teacherName:teacher.fullName,moodleId,normalizedMoodleId:moodleId,assignmentType:'ESPECIAL',special:true,status:'EN_CAPTURA',shared:false,sharedGroups:[],sharedPrograms:[],sourceAssignmentId:'',studentEnrollments:enrollments(old.specialStudentEnrollments||''),observations:why,revision:1,versionConciliacionMoodle:0,createdAt:now,updatedAt:now,createdBy:auth.uid,createdByName:principal.identity.actorName,createdByRole:principal.identity.actorRole,createdByPrograms:[program],updatedBy:auth.uid,updatedByName:principal.identity.actorName,updatedByRole:principal.identity.actorRole,r03OperationId:opId,deletedAt:null});
          } else if(type==='DOCENTE_NUEVO') {
            // Validation of an existing teacher only. No identity migration (R06).
            guard.modules.push('docentes');guard.capabilities=['VALIDATE_TEACHERS'];receiptAuthorization(a,guard);
            const teacherId=id(old.teacherId||p.teacherId||'');guard.teachers=[teacherId];P.assert(P.subset([teacherId],a.scope.teachers),'Docente fuera de ámbito.');
            const teacher=(await tx.get(db.doc(`docentes/${teacherId}`))).data();P.assert(teacher && !teacher.deletedAt && ['PENDIENTE','VALIDADO'].includes(teacher.status),'Docente no validable.','failed-precondition');
            expected(teacher,p.expectedTeacherRevision);createdEntityId=teacherId;
            if(teacher.status==='PENDIENTE') write('docentes',teacherId,teacher,{...teacher,status:'VALIDADO',lifecycleStatus:'VIGENTE',validatedBy:auth.uid,validatedAt:now,revision:revision(teacher)+1,updatedAt:now,updatedBy:auth.uid});
          } else P.fail('Tipo de efecto no definido.','failed-precondition');
        }
        const status=resolving?(entity===MODELS.system?'ATENDIDA':'ACEPTADA'):decision==='PROCESS'?'EN_PROCESO':decision==='REJECT'?'RECHAZADA':'CANCELADA';
        const next={...old,...(type==='DOCENTE_NUEVO' && resolving?{resolvedReferences:{teacherId:createdEntityId}}:{}),status,revision:revision(old)+1,responseObservations:why,systemResponse:why,respondedBy:auth.uid,respondedByName:principal.identity.actorName,respondedByRole:principal.identity.actorRole,respondedAt:now,updatedAt:now};
        if(createdEntityId) next.createdEntityId=createdEntityId;
        if(attention)next.idAttention=attention;
        if(type==='COMPARTIR_CLASE') {P.assert(decision==='CANCEL','El pendiente heredado se cancela administrativamente o se vincula explícitamente.','failed-precondition');next.legacyManagement={kind:'CANCELLED',operationId:data.operationId,actorId:auth.uid,at:now,reason:why};}
        let lock;if(old.intentKey) lock=await tx.get(db.doc(`intenciones_r03/${old.intentKey}`));
        if(lock?.exists && lock.data().activeRequestPath===`${entity}/${entityId}` && !ACTIVE.includes(status)) write('intenciones_r03',old.intentKey,lock.data(),{...lock.data(),activeRequestPath:null,updatedAt:now});
        write(entity,entityId,old,next);notifyPrograms=[program];
      } else {
        entity='asignaciones';entityId=id(data.targetId);
        const old=(await tx.get(db.doc(`${entity}/${entityId}`))).data();P.assert(old && !old.deletedAt,'Asignación no disponible.','not-found');
        cycleCode=old.cycle;const ctx=await context(tx,cycleCode),g=ctx.groups.find(g=>g.fullGroup===old.group);
        P.assert(!old.pendingDeletionRequestId,'BAJA_PENDIENTE: asignación visible pero inhabilitada hasta resolución de Sistemas.','failed-precondition');
        const next={...old};let relevant=[];let guardPrograms=[old.program];let fields=[];
        guard={modules:['asignaciones'],programs:guardPrograms,cycle:cycleCode,fields};
        const isShare=data.action.startsWith('share.');
        if(a.baseRole==='ADMIN_OPERATIVO' && ['CARGADO_MOODLE','VALIDADO'].includes(old.status) && !data.action.startsWith('moodle.')) {guard.capabilities=['OPERATE_EXCEPTIONAL_CHANGE'];P.requireCapability(a,'OPERATE_EXCEPTIONAL_CHANGE');}
        if(data.action==='assignment.correctMoodleId'){
          guard.allowedRoles=['COORDINACION_ACADEMICA','ADMIN_GENERAL'];receiptAuthorization(a,guard);
          expected(old,data.expectedRevision);expected(ctx.cycle,data.expectedCycleRevision);
          P.assert(!old.sourceAssignmentId,'Selecciona la asignación base canónica.','failed-precondition');
          P.assert(Object.keys(p).every(k=>['moodleId','previousId','tab'].includes(k)) && ['ORDINARIA','ESPECIALES'].includes(p.tab),'Datos de corrección inválidos.','invalid-argument');
          P.assert(p.previousId===old.moodleId,'CONFLICTO_VERSION: el ID mostrado ya no es vigente.','aborted');
          const why=reason(data.reason),newId=ID.correctedId(p.moodleId);
          P.assert(newId!==ID.normalize(old.moodleId),'El nuevo ID equivale al actual.','invalid-argument');
          const namedGroups=[old.group,...(old.sharedGroups||[])],groups=namedGroups.map(n=>ctx.groups.find(group=>group.fullGroup===n));
          academic(ctx,old,groups);
          if(ctx.cycle.status==='Captura cerrada'){
            P.assert(p.tab==='ESPECIALES' && g?.programAbbreviation===old.program && ctx.fence?.state==='READY' && ctx.fence.cycleId===ctx.cycle.id
              && ctx.fence.code===cycleCode && ctx.fence.status==='Captura cerrada' && ctx.fence.specialsEnabled===true && namedGroups.every(n=>ctx.fence.specialGroups?.includes(n)),
              'La apertura excepcional sólo admite la ficha Especiales y grupos autorizados.','failed-precondition');
          }
          await serializeId(cycleCode,old.subjectId,newId);
          const all=await readBounded(tx,'asignaciones');
          P.assert(!all.some(x=>x.id!==entityId && ID.sameKey(x,cycleCode,old.subjectId,newId)),'ID Moodle en conflicto para esta materia y ciclo.','already-exists');
          const rid='id_'+hash([auth.uid,data.operationId]).slice(0,40);
          const result=ID.correction({old,targetId:entityId,newId,op:data.operationId,identity:principal.identity,now,why,requestId:rid});
          Object.assign(next,result.next);idChange=result.change;
          if(result.request){requestId=rid;P.assert(!(await tx.get(db.doc(MODELS.system+'/'+rid))).exists,'Seguimiento ya existente.','already-exists');write(MODELS.system,rid,null,result.request);}
        } else if(isShare) {
          const name=code(p.group),target=ctx.groups.find(g=>g.fullGroup===name);
          P.assert(target && target.status==='Activo' && target.cycleCode===cycleCode,'Grupo inactivo, inexistente o de otro ciclo.','failed-precondition');
          P.assert(name!==old.group,'No se retira ni duplica el grupo base.','failed-precondition');
          guard.shareBaseProgram=old.program;guard.programs=[target.programAbbreviation];guard.fields=['sharedGroups','sharedPrograms'];receiptAuthorization(a,guard);
          if(systems(a)) reason(data.reason);
          else P.assert(a.baseRole==='COORDINACION_ACADEMICA' || P.subset([old.program],a.scope.programs),'La excepción de grupo propio no se delega a CUSTOM.');
          academic(ctx,old,[g,target,...(old.sharedGroups||[]).map(n=>ctx.groups.find(g=>g.fullGroup===n))]);
          expected(old,data.expectedRevision);
          const current=list(old.sharedGroups||[]),link=data.action==='share.link';
          P.assert(link?!current.includes(name):current.includes(name),link?'El grupo ya está vinculado.':'El grupo no está vinculado.','already-exists');
          next.sharedGroups=link?[...current,name].sort():current.filter(n=>n!==name);
          next.sharedPrograms=[...new Set(next.sharedGroups.map(n=>{const group=ctx.groups.find(g=>g.fullGroup===n);P.assert(group,'Vínculo previo sin referencia; requiere revisión.','failed-precondition');return group.programAbbreviation;}))].sort();next.shared=next.sharedGroups.length>0;relevant=['sharedGroups','sharedPrograms'];
          if(data.legacyRequestId) {
            P.assert(link,'La gestión heredada requiere vinculación.','invalid-argument');const legacyId=id(data.legacyRequestId);
            const legacy=(await tx.get(db.doc(`${MODELS.shared}/${legacyId}`))).data();
            P.assert(legacy && (legacy.requestType||'COMPARTIR_CLASE')==='COMPARTIR_CLASE' && legacy.status==='PENDIENTE' && !legacy.legacyManagement,'Pendiente ya gestionado o inexistente.','failed-precondition');expected(legacy,data.expectedLegacyRevision);
            P.assert(legacy.sourceAssignmentId===entityId && legacy.destinationGroup===name && legacy.cycle===cycleCode,'El vínculo no corresponde al pendiente.','invalid-argument');
            write(MODELS.shared,legacyId,legacy,{...legacy,status:'ACEPTADA',revision:revision(legacy)+1,updatedAt:now,respondedAt:now,respondedBy:auth.uid,respondedByName:principal.identity.actorName,respondedByRole:principal.identity.actorRole,legacyManagement:{kind:'LINKED_NEW_OPERATION',operationId:data.operationId,assignmentId:entityId,group:name,actorId:auth.uid,at:now}});
          }
        } else if(data.action==='moodle.status' || data.action==='moodle.confirm') {
          guard.modules.push('moodle');guard.capabilities=['CONFIRM_MOODLE_UPDATE'];guard.fields=['status'];receiptAuthorization(a,guard);expected(old,data.expectedRevision);
          P.assert(!old.moodleRetirement?.requiresReconciliation,'El retiro declarado requiere conciliación del curso. Esta operación no lo verifica.','failed-precondition');
          P.assert(['Captura','Captura cerrada'].includes(ctx.cycle.status),'El histórico es de sólo lectura.','failed-precondition');
          if(data.action==='moodle.status') {
            const to=code(p.status);P.assert((old.status==='EN_CAPTURA' && to==='EN_REVISION')||(old.status==='EN_REVISION' && to==='CARGADO_MOODLE'),'Transición Moodle no permitida.','failed-precondition');next.status=to;
            if(to==='CARGADO_MOODLE') {
              P.assert(Object.keys(p).every(k=>(templateDeclarations?['status','templateExportRef','unknownReason']:['status']).includes(k)),'Datos de carga inválidos.','invalid-argument');
              if(templateDeclarations)next.moodleLoadedTemplate=await declaredTemplate(tx,db,old,p,principal.identity,now);
              next.moodleLoadedAt=now;next.moodleLoadedBy=auth.uid;next.moodleLoadedVersion=old.versionConciliacionMoodle||0;
            } else P.assert(Object.keys(p).every(k=>k==='status'),'Datos de estado inválidos.','invalid-argument');
          } else {
            P.assert(['CARGADO_MOODLE','VALIDADO'].includes(old.status) && old.estadoConciliacionMoodle==='PENDIENTE_ACTUALIZACION_MOODLE','No existe una conciliación pendiente.','failed-precondition');
            P.assert(Number.isSafeInteger(data.expectedMoodleVersion) && data.expectedMoodleVersion===old.versionConciliacionMoodle,'CONFLICTO_VERSION_MOODLE.','aborted');
            const idPending=old.moodleIdFollowUp?.kind==='ACTUALIZACION';
            P.assert(!idPending || old.moodleIdFollowUp.unclassifiedPending || (old.camposPendientesMoodle||[]).some(k=>k!=='moodleId'),'Atiende el cambio de ID desde Solicitudes a Sistemas.','failed-precondition');
            next.estadoConciliacionMoodle=idPending?ID.PENDING:ID.DONE;next.moodleConfirmation={version:old.versionConciliacionMoodle,at:now,actorId:auth.uid,actorName:principal.identity.actorName,observation:reason(data.reason),operationId:data.operationId,declaredLocally:true,...(idPending?{excludedFields:['moodleId']}:{})};next.camposPendientesMoodle=idPending?['moodleId']:[];
            if(idPending)next.moodleIdFollowUp={...old.moodleIdFollowUp,unclassifiedPending:false};
          }
        } else {
          fields=Object.keys(p);const allowed=data.action==='enrollment.edit'?['studentEnrollments']:['teacherMoodleUser','group','sharedGroups','studentEnrollments','observations'];
          P.assert(fields.length>0 && fields.every(k=>allowed.includes(k)),'Campo académico protegido.','invalid-argument');
          guard.fields=fields;guard.enrollmentException=data.action==='enrollment.edit';receiptAuthorization(a,guard);expected(old,data.expectedRevision);
          academic(ctx,old,[g,...(old.sharedGroups||[]).map(n=>ctx.groups.find(g=>g.fullGroup===n))]);
          if(p.group!==undefined){const ng=ctx.groups.find(g=>g.fullGroup===code(p.group));P.assert(ng?.status==='Activo' && ng.cycleCode===cycleCode,'Grupo inválido.','failed-precondition');scoped(a,ng.programAbbreviation,cycleCode);guard.programs=[...new Set([...guard.programs,ng.programAbbreviation])];P.assert(!(old.sharedGroups||[]).includes(ng.fullGroup),'El grupo base no puede duplicar un vínculo.','failed-precondition');academic(ctx,old,[ng]);next.group=ng.fullGroup;next.program=ng.programAbbreviation;}
          if(p.teacherMoodleUser!==undefined){const teacherId=text(p.teacherMoodleUser).toLowerCase();const teacher=(await tx.get(db.doc(`docentes/${id(teacherId)}`))).data();P.assert(teacher?.status==='VALIDADO' && !teacher.deletedAt,'Docente no disponible.','failed-precondition');if(a.baseRole==='ADMIN_OPERATIVO'){P.assert(P.subset([teacherId],a.scope.teachers),'Docente fuera de delegación.');guard.teachers=[teacherId];}next.teacherMoodleUser=teacherId;next.teacherName=teacher.fullName;}
          if(p.sharedGroups!==undefined) {
            const wanted=list(p.sharedGroups),previous=list(old.sharedGroups||[]);
            const touched=[...new Set([...wanted,...previous])].filter(n=>wanted.includes(n)!==previous.includes(n));
            const targets=touched.map(n=>{const target=ctx.groups.find(g=>g.fullGroup===n);P.assert(target && target.status==='Activo' && target.cycleCode===cycleCode,'Vínculo inválido.','failed-precondition');scoped(a,target.programAbbreviation,cycleCode);return target;});
            if(touched.length && systems(a)) reason(data.reason);
            guard.programs=[...new Set([...guard.programs,...targets.map(g=>g.programAbbreviation)])];
            P.assert(!wanted.includes(next.group),'Grupo base duplicado.','failed-precondition');academic(ctx,old,[g,...targets]);
            next.sharedGroups=wanted;next.sharedPrograms=[...new Set(wanted.map(n=>{const group=ctx.groups.find(g=>g.fullGroup===n);P.assert(group,'Vínculo previo inválido.','failed-precondition');return group.programAbbreviation;}))].sort();next.shared=wanted.length>0;
          }
          if(p.studentEnrollments!==undefined) next.studentEnrollments=enrollments(p.studentEnrollments);
          if(p.observations!==undefined){P.assert(systems(a),'Observaciones requieren Sistemas.');next.observations=text(p.observations);}
          relevant=['teacherMoodleUser','teacherName','group','program','sharedGroups','sharedPrograms','studentEnrollments'].filter(k=>JSON.stringify(next[k])!==JSON.stringify(old[k]));
        }
        if(relevant.length){next.versionConciliacionMoodle=(old.versionConciliacionMoodle||0)+1;if(['CARGADO_MOODLE','VALIDADO'].includes(old.status)){next.estadoConciliacionMoodle='PENDIENTE_ACTUALIZACION_MOODLE';next.camposPendientesMoodle=[...new Set([...(old.camposPendientesMoodle||[]),...relevant])].sort();}}
        next.revision=revision(old)+1;next.updatedAt=now;next.updatedBy=auth.uid;next.updatedByName=principal.identity.actorName;next.updatedByRole=principal.identity.actorRole;next.r03OperationId=opId;
        write(entity,entityId,old,next);notifyPrograms=[old.program,...(old.sharedPrograms||[]),next.program,...(next.sharedPrograms||[])];
      }
      // All reads precede writes. Profile/delegation/cycle changes conflict with this transaction.
      // A request effect (including ID follow-up) cannot bypass the assignment
      // lock merely because it entered through a request rather than an editor.
      for(const change of changes)if(change.collection==='asignaciones')P.assert(!change.before?.pendingDeletionRequestId,'BAJA_PENDIENTE: asignación inhabilitada.','failed-precondition');
      const profiles=await readBounded(tx,'usuarios');
      if(idChange)notifyPrograms=[]; // Coordination's correction notifies Systems only.
      const recipients=profiles.filter(u=>idChange?P.isGeneral(u):u.status==='Activo' && !u.deletedAt && !u.identityAliasOf && (u.baseRole==='ADMIN_GENERAL'||u.baseRole==='COORDINACION_ACADEMICA' && (u.scope?.programs||[]).some(p=>notifyPrograms.includes(p)))).map(u=>({uid:u.id,email:text(u.email),name:text(u.name)}));
      receiptAuthorization(principal.current(),guard);
      if(idChange)P.assert(recipients.length>0,'No existe destinatario de Sistemas vigente; no se aplicó el cambio.','failed-precondition');
      const outcome={state:'CONFIRMED',operationId:data.operationId,entity,entityId,...(requestId?{requestId}:{}),revision:revision(changes.find(c=>c.collection===entity && c.id===entityId)?.after)};
      P.assert(!await retired(tx,db,{cycle:cycleCode}),'CICLO_RETIRADO.','failed-precondition');
      for(const c of changes) tx.set(db.doc(`${c.collection}/${c.id}`),c.after);
      tx.set(r04Fence,{operationId:opId,updatedAt:now});
      if(uniqueFence)tx.set(uniqueFence,{lastOperation:opId,at:now});
      const event={...principal.identity,action:data.action,entity,entityId,cycle:cycleCode,operationId:data.operationId,reason:text(data.reason),createdAt:now,changes,...(idChange?{idCorrection:idChange}:{}),...(attention?{idAttention:attention}:{})};
      const description=idChange?`Corrección de ID Moodle: ${idChange.previousId} → ${idChange.newId} · ${cycleCode} · ${event.reason}`:
        attention?`Seguimiento de ID atendido: ${entityId} · declaración local de Sistemas`:`${data.action}: ${entityId}`;
      tx.create(db.doc(`bitacora/r03_${opId}`),{...event,module:entity==='asignaciones'?'Asignaciones':'Solicitudes',description,source:'SERVIDOR',integrity:'VERIFICADO'});
      tx.create(db.doc(`eventos_r03/${opId}`),{...event,changes:minimalAudit(event,opId).changes,recipients,state:'PENDING',attempts:0,error:null,deduplicationKey:opId});
      tx.create(opRef,{requestHash:fingerprint,guard,result:outcome,createdAt:now});return outcome;
    });
  }
  // Both the original and the withdrawal transact on this same receipt. If the
  // original wins, return its confirmation; otherwise fence every late arrival.
  async function withdraw(auth,data){
    P.assert(data && Object.keys(data).every(k=>['operationId','reason'].includes(k)),'Solicitud de recuperación inválida.','invalid-argument');
    id(data.operationId);const why=reason(data.reason);
    return guardedWrite(db,async tx=>{
      const principal=await actor(tx,auth),guard={recoveryOwner:true};
      receiptAuthorization(principal.current(),guard);
      const key=`${auth.uid}_${data.operationId}`,ref=db.doc(`operaciones_r03/${key}`),snap=await tx.get(ref);
      if(snap.exists){receiptAuthorization(principal.current(),snap.data().guard);return snap.data().result;}
      const at=new Date(nowMillis()).toISOString(),outcome={state:'WITHDRAWN',operationId:data.operationId};
      const event={...principal.identity,action:'operation.withdraw',entity:'operaciones_r03',entityId:key,cycle:'',operationId:data.operationId,reason:why,createdAt:at,changes:[]};
      receiptAuthorization(principal.current(),guard);
      tx.create(ref,{guard,result:outcome,createdAt:at,withdrawalReason:why});
      tx.create(db.doc(`bitacora/r03_${key}`),{...event,module:'Solicitudes',description:'Retirada de intento sin confirmación; no aplica un efecto académico.',source:'SERVIDOR',integrity:'VERIFICADO'});
      tx.create(db.doc(`eventos_r03/${key}`),{...event,recipients:[],state:'PENDING',attempts:0,error:null,deduplicationKey:key});
      return outcome;
    });
  }
  return {execute,result,withdraw};
}
module.exports={createR03Service,requestBusiness,hash};
