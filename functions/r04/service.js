'use strict';
const P=require('../security/policy');
const {hash}=require('../r03/service');
const {guardedWrite,guardedRead,retired}=require('../cycles/retirement-fence');
const {assignmentWindow}=require('../cycles/assignment-window');
const ID=require('../r03/moodle-id');
const {scanTransaction}=require('../shared/transaction-scan');
const Copies=require('./copy-coordination');
const {recoveryDeadline,POLICY}=require('./retention-policy');
const {expirationMutation,jobId}=require('./assignment-expiration');
const CAPABILITY='RESOLVE_ASSIGNMENT_DELETION';
const VIEW_RECOVERY='VIEW_DELETED_ASSIGNMENTS';
const RESTORE='RECOVER_DELETED_RECORDS';
const DELETE_LOADED='DELETE_LOADED_ASSIGNMENTS';
const CONFIRM_RETIREMENT='CONFIRM_MOODLE_RETIREMENT';
const RECONCILE_RESTORATION='RECONCILE_RESTORED_MOODLE_COURSE';
const RECONCILE_ACTION='r04.moodleRestoration.reconcile';
const RETIREMENTS='retiros_moodle_r04';
const loadedRecoveryId=(assignmentId,revision)=>'r04_'+hash(['cargada',assignmentId,revision]).slice(0,40);
const captureDeletionId=(assignmentId,revision)=>'r04_'+hash(['captura',assignmentId,revision]).slice(0,40);
const isLoaded=status=>['CARGADO_MOODLE','VALIDADO'].includes(status);
const SPAI_ONLY='BAJA_SPAI_CONSERVAR_HISTORICO';
const RESULTS=['NO_EXISTE_MOODLE','ELIMINACION_CONFIRMADA','PENDIENTE_VERIFICACION_RETIRO',SPAI_ONLY];
const id=x=>{P.assert(typeof x==='string'&&/^[\w.-]{1,180}$/.test(x),'Identificador inválido.','invalid-argument');return x;};
const text=x=>{P.assert(typeof x==='string'&&x.trim().length>=4&&x.length<=2000,'Indica un motivo de 4 a 2000 caracteres.','invalid-argument');return x.normalize('NFKC').trim();};
const rev=x=>x?.revision||0;
const expected=(x,n)=>P.assert(Number.isSafeInteger(n)&&n===rev(x),'CONFLICTO_VERSION: actualiza antes de confirmar.','aborted');
function createR04Service(db,{nowMillis=Date.now,beforeCommit=()=>{},beforeReadRelease=()=>{}}={}){
  async function principal(tx,auth){
    P.assert(auth?.uid,'Inicia sesión.','unauthenticated');id(auth.uid);
    const p=(await tx.get(db.doc('usuarios/'+auth.uid))).data();
    const grant=p?.delegationId?(await tx.get(db.doc('delegaciones/'+p.delegationId))).data():null;
    const mapping=p?.permissionSchemaVersion!==2?(await tx.get(db.doc('mapeos_permisos/'+auth.uid))).data():null;
    const current=()=>P.effective(p,grant,{mapping,nowMillis:nowMillis()});
    P.assert(current().active&&typeof p.name==='string'&&p.name.trim(),'Identidad/autorización no vigente.');
    return {current,identity:{actorId:auth.uid,actorName:p.name,actorRole:p.baseRole}};
  }
  function authorize(a,guard){
    P.assert(a.active,'Autorización revocada.');
    if(guard.loadedAction===RECONCILE_RESTORATION){
      authorizeReconciliation(a);
      P.assert(P.subset(guard.programs,a.scope.programs)&&P.subset([guard.cycle],a.scope.cycles)
        &&P.subset(guard.teachers,a.scope.teachers),'Fuera del ámbito vigente.');
      return;
    }
    if(guard.captureDeletion){
      P.assert(a.permissions.asignaciones==='EDIT'&&['ADMIN_GENERAL','ADMIN_OPERATIVO','COORDINACION_ACADEMICA'].includes(a.baseRole),'Sin permiso de baja de asignaciones.');
      const coordination=a.baseRole==='COORDINACION_ACADEMICA';
      if(!coordination)P.requireCapability(a,'OPERATE_EXCEPTIONAL_CHANGE');
      if(coordination&&guard.shared)P.assert(guard.createdByActor,'Sólo la Coordinación creadora puede dar de baja la clase compartida completa.');
      const programs=coordination?[guard.program]:guard.programs;
      P.assert(P.subset(programs,a.scope.programs)&&P.subset([guard.cycle],a.scope.cycles)
        &&(a.baseRole!=='ADMIN_OPERATIVO'||P.subset(guard.teachers,a.scope.teachers)),'Fuera del ámbito vigente.');
      return;
    }
    if(guard.loadedAction){
      P.assert(['ADMIN_GENERAL','ADMIN_OPERATIVO'].includes(a.baseRole),'Requiere Sistemas.');
      P.requireCapability(a,guard.loadedAction);
      if(guard.loadedAction===DELETE_LOADED)P.assert(a.permissions.asignaciones==='EDIT','Sin permiso de edición de asignaciones.');
      else P.requireCapability(a,VIEW_RECOVERY);
      P.assert(P.subset(guard.programs,a.scope.programs)&&P.subset([guard.cycle],a.scope.cycles)&&P.subset(guard.teachers||[],a.scope.teachers),'Fuera del ámbito vigente.');
      return;
    }
    if(guard.recovery){
      P.assert(['ADMIN_GENERAL','ADMIN_OPERATIVO'].includes(a.baseRole),'Archivo privado: requiere Sistemas.');
      if(guard.recovery==='destroy')P.assert(a.baseRole==='ADMIN_GENERAL','La destrucción requiere una cuenta de Sistemas vigente.');
      P.requireCapability(a,VIEW_RECOVERY);
      if(guard.recovery==='restore')P.requireCapability(a,RESTORE);
      P.assert(P.subset(guard.programs,a.scope.programs)&&P.subset([guard.cycle],a.scope.cycles),'Archivo fuera del ámbito vigente.');
      if(guard.teachers?.length)P.assert(P.subset(guard.teachers,a.scope.teachers),'Docente fuera de la delegación.');
      return;
    }
    P.assert(a.permissions.solicitudes==='EDIT','Sin permiso de solicitudes.');
    if(guard.resolver){P.assert(['ADMIN_GENERAL','ADMIN_OPERATIVO'].includes(a.baseRole),'Requiere Sistemas.');P.requireCapability(a,CAPABILITY);}
    else P.assert(a.baseRole==='COORDINACION_ACADEMICA'&&a.permissions.asignaciones==='EDIT','Requiere Coordinación autorizada.');
    P.assert(P.subset(guard.programs,a.scope.programs)&&P.subset([guard.cycle],a.scope.cycles),'Fuera del ámbito vigente.');
  }
  function authorizeReconciliation(a){
    P.assert(['ADMIN_GENERAL','ADMIN_OPERATIVO'].includes(a.baseRole),'Requiere Sistemas.');
    P.requireCapability(a,RECONCILE_RESTORATION);
    P.assert(['VIEW','EDIT'].includes(a.permissions.moodle)&&['VIEW','EDIT'].includes(a.permissions.asignaciones),
      'Requiere acceso a Moodle y Asignaciones.');
  }
  async function bounded(tx,name){const s=await scanTransaction(tx,db.collection(name));return s.docs.map(x=>({...x.data(),id:x.id}));}
  function recoveryGuard(archive,operation='view'){
    const s=archive.snapshot;
    P.assert(s&&typeof s.program==='string'&&typeof s.cycle==='string','Archivo sin ámbito verificable.','failed-precondition');
    return {recovery:operation,programs:[...new Set([s.program,...(s.sharedPrograms||[]),...(archive.verifiedPrograms||[])])],cycle:s.cycle,
      ...(operation==='restore'&&s.teacherMoodleUser&&s.teacherMoodleUser!=='temporalmente_sin_docente'?{teachers:[s.teacherMoodleUser]}:{})};
  }
  const restoreDeadline=recoveryDeadline;
  async function readRecovery(tx,archiveId){
    const archive=(await tx.get(db.doc('recuperacion_asignaciones/'+archiveId))).data();
    if(archive)return archive;
    const follow=(await tx.get(db.doc(RETIREMENTS+'/'+archiveId))).data();
    if(!follow?.recoveryExpiredAt||!Array.isArray(follow.programs)||!follow.programs.length)return null;
    const receipt=(await tx.get(db.doc('operaciones_r04/'+jobId(archiveId,follow.generation)))).data();
    if(!receipt?.commitId||receipt.archiveId!==archiveId||receipt.generation!==follow.generation)return null;
    // An expired course follow-up is metadata, never a recoverable assignment.
    return {kind:'BAJA_CARGADA',assignmentId:follow.assignmentId,originalPath:'asignaciones/'+follow.assignmentId,
      generation:follow.generation,moodleRetirementId:archiveId,verifiedPrograms:follow.programs,state:'EXPIRED',revision:follow.revision,
      deletedAt:follow.recoveryDeletedAt,deletedByName:'Consultar autoría en Bitácora',deletedReason:'',
      snapshot:{cycle:follow.cycle,program:follow.programs[0],sharedPrograms:follow.programs.slice(1),moodleId:follow.moodleId,
        teacherMoodleUser:follow.teacherMoodleUser,status:follow.priorStatus,revision:0,
        ...(follow.idCorrectionPending?{moodleIdFollowUp:{kind:'ACTUALIZACION'}}:{})}};
  }
  function recoveryHash(archive){return hash({assignmentId:archive.assignmentId,originalPath:archive.originalPath,generation:archive.generation,requestId:archive.requestId,deletedAt:archive.deletedAt,snapshot:archive.snapshot,verification:archive.verification,...(archive.moodleRetirementId?{moodleRetirementId:archive.moodleRetirementId,verifiedPrograms:archive.verifiedPrograms}:{})});}
  function loadedGuard(assignment,action,programs=[assignment.program,...(assignment.sharedPrograms||[])]){
    const teacher=assignment.teacherMoodleUser;
    return {loadedAction:action,programs:[...new Set(programs)],cycle:assignment.cycle,teachers:teacher&&teacher!=='temporalmente_sin_docente'?[teacher]:[]};
  }
  async function readRetirement(tx,archiveId,archive){
    P.assert(archive.kind==='BAJA_CARGADA'&&archive.moodleRetirementId===archiveId,'Seguimiento externo sin vínculo válido.','failed-precondition');
    const value=(await tx.get(db.doc(RETIREMENTS+'/'+archiveId))).data();
    P.assert(value?.assignmentId===archive.assignmentId&&value.generation===archive.generation
      &&value.moodleId===archive.snapshot.moodleId&&value.cycle===archive.snapshot.cycle
      &&['PENDING','CONFIRMED'].includes(value.status),'Seguimiento externo no disponible o inconsistente.','failed-precondition');
    return value;
  }
  async function retirementBlock(tx,archive){
    if(!['RECOVERABLE','EXPIRED'].includes(archive.state))return 'La asignación fue restaurada en SPAI. No declares el retiro de un curso en uso.';
    const s=archive.snapshot;
    if(s.moodleIdFollowUp?.kind==='ACTUALIZACION')return 'El ID del curso externo tiene una corrección pendiente. Solicita revisión antes de retirarlo.';
    const all=await bounded(tx,'asignaciones'),key=ID.correctedId(s.moodleId);
    const active=all.filter(x=>!x.deletedAt);
    if(active.some(x=>x.id===archive.assignmentId||x.sourceAssignmentId===archive.assignmentId
      ||[x.moodleId,x.normalizedMoodleId,x.moodleIdFollowUp?x.lastMoodleIdCorrection?.previousId:null].some(value=>ID.normalize(value)===key))){
      return 'CURSO_EN_USO: otra asignación vigente utiliza este curso. No lo retires; conserva el seguimiento pendiente.';
    }
    const activeIds=new Set(active.map(x=>x.id));
    const pending=await bounded(tx,'solicitudes_sistemas');
    if(pending.some(x=>['PENDIENTE','EN_PROCESO'].includes(x.status)&&activeIds.has(x.idCorrection?.assignmentId)
      &&ID.normalize(x.idCorrection.previousId)===key))return 'CURSO_EN_USO: existe una corrección pendiente vinculada al curso. No lo retires.';
    return '';
  }
  async function recoveryList(auth){return guardedRead(db,async tx=>{
    const who=await principal(tx,auth),a=who.current();P.assert(['ADMIN_GENERAL','ADMIN_OPERATIVO'].includes(a.baseRole),'Archivo privado.');P.requireCapability(a,VIEW_RECOVERY);
    const rows=await bounded(tx,'recuperacion_asignaciones'),records=[];
    for(const follow of await bounded(tx,RETIREMENTS))if(follow.recoveryExpiredAt&&follow.status==='PENDING'&&!rows.some(r=>r.id===follow.id)){
      const metadata=await readRecovery(tx,follow.id);if(metadata)rows.push({...metadata,id:follow.id});
    }
    for(const r of rows){
      try{authorize(a,recoveryGuard(r));}catch{continue;}
      await Copies.assertReadable(tx,db,Copies.copyIdForArchive(r.id));
      const retirement=r.kind==='BAJA_CARGADA'?await readRetirement(tx,r.id,r):null;
      const expiry=(await tx.get(db.doc('operaciones_r04/'+jobId(r.id,r.generation)))).data();
      records.push({
      id:r.id,assignmentId:r.assignmentId,moodleId:r.snapshot.moodleId,subjectName:r.snapshot.subjectName||'',cycle:r.snapshot.cycle,group:r.snapshot.group||'',
      state:r.state,revision:rev(r),deletedAt:r.deletedAt,deletedByName:r.deletedByName||'Identidad no disponible',deletedReason:r.deletedReason,
      restoreBefore:restoreDeadline(r),restoredAt:r.restoredAt||null,retirementStatus:retirement?.status||null,
      expiration:expiry?.result||null,
      });
    }
    return {records};
  });}
  async function recoveryDetail(auth,data){id(data.targetId);
    const ticket=await guardedRead(db,async tx=>{
      const who=await principal(tx,auth),a=who.current();
      P.assert(['ADMIN_GENERAL','ADMIN_OPERATIVO'].includes(a.baseRole),'Archivo privado.');P.requireCapability(a,VIEW_RECOVERY);
      const archive=await readRecovery(tx,data.targetId);
      P.assert(archive,'Archivo no disponible.','not-found');authorize(a,recoveryGuard(archive));
      return Copies.beginRead(tx,db,Copies.copyIdForArchive(data.targetId),auth.uid);
    });
    try{const response=await guardedRead(db,async tx=>{
    const who=await principal(tx,auth),a=who.current();
    // Authorize the function before reading a guessed private identifier.
    P.assert(['ADMIN_GENERAL','ADMIN_OPERATIVO'].includes(a.baseRole),'Archivo privado.');P.requireCapability(a,VIEW_RECOVERY);
    const archive=await readRecovery(tx,data.targetId);
    P.assert(archive,'Archivo no disponible.','not-found');authorize(a,recoveryGuard(archive));
    const cycles=await bounded(tx,'ciclos'),matches=cycles.filter(c=>c.code===archive.snapshot.cycle);
    const cycle=matches.length===1?matches[0]:null;
    let academicAllowed=false,restoreBlockedReason='';try{await academic(tx,archive.snapshot);academicAllowed=true;}catch(e){restoreBlockedReason=e.message;}
    const retirement=archive.kind==='BAJA_CARGADA'?await readRetirement(tx,data.targetId,archive):null;
    let retirementBlockedReason='';
    if(retirement?.status==='PENDING'&&a.capabilities.includes(CONFIRM_RETIREMENT)){
      try{authorize(a,loadedGuard(archive.snapshot,CONFIRM_RETIREMENT,recoveryGuard(archive).programs));retirementBlockedReason=await retirementBlock(tx,archive);}
      catch(e){retirementBlockedReason=e.message;}
    }
    return {record:{...archive,id:data.targetId,revision:rev(archive),restoreBefore:restoreDeadline(archive)},
      readAccess:{generation:archive.generation,revision:rev(archive),fingerprint:Copies.hash(archive),epoch:ticket.epoch},
      archiveHash:recoveryHash(archive),cycleRevision:cycle?rev(cycle):null,cycleStatus:cycle?.status||null,academicAllowed,restoreBlockedReason,
      retirement:retirement?{status:retirement.status,revision:rev(retirement),declaration:retirement.declaration||null}:null,retirementBlockedReason};
    });
      await beforeReadRelease({data});
      await guardedRead(db,async tx=>{
        const who=await principal(tx,auth),archive=await readRecovery(tx,data.targetId);
        P.assert(archive,'Archivo no disponible.','not-found');authorize(who.current(),recoveryGuard(archive));
        const finish=await Copies.finishRead(tx,db,ticket);finish();
      });return response;
    }finally{await Copies.releaseRead(db,ticket);}
  }
  // A view binding is NOT a permission or a reusable authorization. Check the
  // current principal, archive and reservation on every heartbeat. No commands,
  // new read tickets, grants or content are produced by this read-only endpoint.
  async function recoveryAccess(auth,data){id(data.targetId);return guardedRead(db,async tx=>{
    const who=await principal(tx,auth),a=who.current();
    P.assert(['ADMIN_GENERAL','ADMIN_OPERATIVO'].includes(a.baseRole),'Archivo privado.');P.requireCapability(a,VIEW_RECOVERY);
    const archive=await readRecovery(tx,data.targetId);
    P.assert(archive,'Archivo no disponible.','not-found');authorize(a,recoveryGuard(archive));
    const gate=await Copies.assertReadable(tx,db,Copies.copyIdForArchive(data.targetId)),v=data.readAccess;
    P.assert(v&&v.generation===archive.generation&&v.revision===rev(archive)
      &&v.fingerprint===Copies.hash(archive)&&v.epoch===gate.epoch,'COPY_VIEW_CHANGED','aborted');
    return {checkedAt:nowMillis(),validForMs:6000};
  });}
  async function academic(tx,assignment,strictSpecial=false,administrative=false){
    const cycles=await bounded(tx,'ciclos'),matches=cycles.filter(c=>c.code===assignment.cycle);
    P.assert(cycles.length<=2&&cycles.filter(c=>c.status!=='Cerrado').length<=1&&matches.length===1,'CICLO_INCONSISTENTE.','failed-precondition');
    const cycle=matches[0],groups=await bounded(tx,'grupos');
    const names=[assignment.group,...(assignment.sharedGroups||[])];
    const refs=names.map(n=>{const matches=groups.filter(g=>g.fullGroup===n);return matches.length===1?matches[0]:null;});
    P.assert(names.length>0&&new Set(names).size===names.length&&refs.every(g=>g&&g.status==='Activo'&&g.cycleCode===assignment.cycle),'Vínculos ambiguos o inválidos.','failed-precondition');
    const fence=(await tx.get(db.doc('ciclo_control/operativo'))).data();
    const admitted=refs.every(g=>!['Escolarizado','Ejecutivo'].includes(g.modality)&&/C\.A\.?$/i.test(g.section||''));
    const special=cycle.status==='Captura cerrada'&&cycle.specialsEnabled===true&&assignment.assignmentType==='ESPECIAL'
      &&fence?.state==='READY'&&fence.cycleId===cycle.id&&fence.specialsEnabled===true&&names.every(n=>fence.specialGroups?.includes(n))
      &&admitted;
    P.assert(administrative?['Captura','Captura cerrada'].includes(cycle.status):
      (cycle.status==='Captura'&&(!strictSpecial||assignment.assignmentType!=='ESPECIAL'||admitted))||special,
    administrative?'El histórico y los ciclos en preparación no admiten conciliación.':'CAPTURA_BLOQUEADA: ciclo o grupo no permitido.','failed-precondition');
    P.assert(refs[0].programAbbreviation===assignment.program,'El programa del grupo base cambió.','failed-precondition');
    return {cycle,programs:[...new Set(refs.map(g=>g.programAbbreviation))],sharedPrograms:[...new Set(refs.slice(1).map(g=>g.programAbbreviation))]};
  }
  async function result(auth,data){id(data.operationId);return db.runTransaction(async tx=>{
    const who=await principal(tx,auth),s=await tx.get(db.doc('operaciones_r04/'+auth.uid+'_'+data.operationId));
    if(!s.exists){
      const a=who.current(),systems=['ADMIN_GENERAL','ADMIN_OPERATIVO'].includes(a.baseRole);
      const capture=a.permissions.asignaciones==='EDIT'&&(a.baseRole==='COORDINACION_ACADEMICA'||(systems&&a.capabilities.includes('OPERATE_EXCEPTIONAL_CHANGE')));
      const reconciliation=systems&&a.capabilities.includes(RECONCILE_RESTORATION)&&['VIEW','EDIT'].includes(a.permissions.moodle)&&['VIEW','EDIT'].includes(a.permissions.asignaciones);
      P.assert(capture||reconciliation||((systems||a.baseRole==='COORDINACION_ACADEMICA')&&a.permissions.solicitudes==='EDIT')||
        (systems&&((a.capabilities.includes(VIEW_RECOVERY)&&(a.capabilities.includes(RESTORE)||a.capabilities.includes(CONFIRM_RETIREMENT)))||
        (a.capabilities.includes(DELETE_LOADED)&&a.permissions.asignaciones==='EDIT'))),'Sin autorización.');
      return {state:'UNKNOWN',operationId:data.operationId};
    }
    authorize(who.current(),s.data().guard);return s.data().result;
  });}
  async function list(auth){return guardedRead(db,async tx=>{
    const who=await principal(tx,auth),a=who.current();
    const resolver=['ADMIN_GENERAL','ADMIN_OPERATIVO'].includes(a.baseRole);
    P.assert(a.active&&['VIEW','EDIT'].includes(a.permissions.solicitudes),'Sin acceso a solicitudes.');
    if(resolver)P.requireCapability(a,CAPABILITY);else P.assert(a.baseRole==='COORDINACION_ACADEMICA','Perfil no autorizado.');
    const query=resolver?db.collection('solicitudes_baja_r04'):db.collection('solicitudes_baja_r04').where('requestedBy','==',auth.uid);
    const snap=await scanTransaction(tx,query);
    const rows=snap.docs.map(s=>({...s.data(),id:s.id})).filter(r=>(resolver||r.requestedBy===auth.uid)&&P.subset([r.program],a.scope.programs)&&P.subset([r.cycle],a.scope.cycles));
    for(const r of rows)if(r.status==='PENDIENTE'){const assignment=(await tx.get(db.doc('asignaciones/'+id(r.assignmentId)))).data();r.assignmentRevision=rev(assignment);}
    return {requests:rows};
  });}
  async function exportCheck(auth,data){return guardedRead(db,async tx=>{
    const who=await principal(tx,auth),a=who.current();P.assert(['ADMIN_GENERAL','ADMIN_OPERATIVO'].includes(a.baseRole)&&['VIEW','EDIT'].includes(a.permissions.moodle)&&['VIEW','EDIT'].includes(a.permissions.asignaciones),'Sin permiso de exportación.');
    P.assert(assignmentWindow(await bounded(tx,'ciclos')).assignmentReadCycles.includes(data.cycle),'Ciclo fuera de la consulta ordinaria de Asignaciones.');
    P.assert(Array.isArray(data.ids)&&data.ids.length>0&&data.ids.length<=1000,'Selecciona entre 1 y 1000 asignaciones por exportación.','invalid-argument');
    const snapshots=await tx.getAll(...[...new Set(data.ids)].map(key=>db.doc('asignaciones/'+id(key))));
    const rows=[];for(const snapshot of snapshots){
      const key=snapshot.id,row=snapshot.data();
      P.assert(row&&!row.deletedAt&&row.cycle===data.cycle&&P.subset([row.program],a.scope.programs)&&P.subset([row.cycle],a.scope.cycles),'Asignación no disponible.');
      P.assert(!row.pendingDeletionRequestId,'BAJA_PENDIENTE: excluida de exportación para carga.','failed-precondition');rows.push({...row,id:key});
      P.assert(!row.moodleRetirement?.requiresReconciliation,'El retiro en Moodle fue declarado. Concilia el curso antes de exportar.','failed-precondition');
    }return {rows};
  });}
  async function execute(auth,input){
    P.assert(input&&typeof input==='object'&&!Array.isArray(input),'Comando inválido.','invalid-argument');
    P.assert(Object.keys(input).every(k=>['action','operationId','targetId','expectedRevision','expectedAssignmentRevision','reason','payload'].includes(k)),'Campo no permitido.','invalid-argument');
    const data=structuredClone(input),key=id(data.operationId),fingerprint=hash(data),p=data.payload||{};
    P.assert(['r04.delete.request','r04.delete.resolve','r04.assignment.restore','r04.copy.destroyLocal','r04.delete.capture','r04.delete.loaded','r04.moodleRetirement.confirm',RECONCILE_ACTION].includes(data.action),'Acción no admitida.','invalid-argument');
    P.assert(p&&typeof p==='object'&&!Array.isArray(p),'Carga inválida.','invalid-argument');
    if(data.action==='r04.assignment.restore')return restore(auth,data,fingerprint);
    if(data.action==='r04.copy.destroyLocal')return destroyLocalCopy(auth,data,fingerprint);
    if(data.action===RECONCILE_ACTION)return reconcileRestoration(auth,data,fingerprint);
    if(data.action==='r04.delete.capture')return captureDeletion(auth,data,fingerprint);
    if(data.action==='r04.delete.loaded'||data.action==='r04.moodleRetirement.confirm')return loadedOperation(auth,data,fingerprint);
    return guardedWrite(db,async tx=>{
      const who=await principal(tx,auth),a=who.current(),op=auth.uid+'_'+key,receiptRef=db.doc('operaciones_r04/'+op),previous=await tx.get(receiptRef);
      if(previous.exists){authorize(a,previous.data().guard);P.assert(previous.data().requestHash===fingerprint,'operationId reutilizado con otros parámetros.','already-exists');return previous.data().result;}
      const serial=db.doc('r04_control/asignaciones');await tx.get(serial);
      const now=new Date(nowMillis()).toISOString(),why=text(data.reason),writes=[];
      let request,requestId,assignment,assignmentId,guard,recoveryId=null;
      if(data.action==='r04.delete.request'){
        P.assert(Object.keys(p).length===0,'Carga no permitida.','invalid-argument');assignmentId=id(data.targetId);
        assignment=(await tx.get(db.doc('asignaciones/'+assignmentId))).data();
        P.assert(assignment&&!assignment.deletedAt&&assignment.status==='EN_REVISION','Sólo asignación En revisión disponible.','failed-precondition');
        guard={resolver:false,programs:[assignment.program],cycle:assignment.cycle};authorize(a,guard);expected(assignment,data.expectedRevision);
        await academic(tx,assignment);
        P.assert(!assignment.sourceAssignmentId,'Selecciona la base canónica.','failed-precondition');
        P.assert(!assignment.pendingDeletionRequestId,'Ya existe una solicitud de baja vigente.','already-exists');
        requestId='baja_'+hash([auth.uid,key]).slice(0,40);
        request={type:'BAJA_ASIGNACION_EN_REVISION',status:'PENDIENTE',revision:1,assignmentId,assignmentRevision:rev(assignment)+1,
          moodleId:assignment.moodleId,subjectId:assignment.subjectId,subjectName:assignment.subjectName||'',group:assignment.group,cycle:assignment.cycle,program:assignment.program,
          reason:why,requestedBy:auth.uid,requestedByName:who.identity.actorName,requestedAt:now,updatedAt:now,verification:null};
        writes.push(['asignaciones',assignmentId,{...assignment,pendingDeletionRequestId:requestId,revision:rev(assignment)+1,updatedAt:now,r04OperationId:op}]);
      }else{
        P.assert(Object.keys(p).every(k=>['decision','result','verifiedMoodleId','confirmed','simulated'].includes(k)),'Carga no permitida.','invalid-argument');
        requestId=id(data.targetId);request=(await tx.get(db.doc('solicitudes_baja_r04/'+requestId))).data();
        P.assert(request&&request.status==='PENDIENTE','Solicitud no disponible.','failed-precondition');
        assignmentId=id(request.assignmentId);assignment=(await tx.get(db.doc('asignaciones/'+assignmentId))).data();
        guard={resolver:true,programs:[request.program],cycle:request.cycle};authorize(a,guard);expected(request,data.expectedRevision);
        P.assert(request.requestedBy!==auth.uid,'AUTOAPROBACION_NO_DEFINIDA: no se concede gestión de una solicitud propia.','permission-denied');
        P.assert(assignment&&!assignment.deletedAt&&assignment.status==='EN_REVISION'&&assignment.pendingDeletionRequestId===requestId,'Solicitud obsoleta: estado o bloqueo cambió.','failed-precondition');
        expected(assignment,data.expectedAssignmentRevision);
        if(p.decision!=='REJECT')P.assert(assignment.moodleId===request.moodleId&&assignment.cycle===request.cycle&&assignment.group===request.group&&assignment.subjectId===request.subjectId,'Referencias de la solicitud cambiaron.','aborted');
        P.assert(['FOLLOW_UP','APPROVE','REJECT'].includes(p.decision),'Decisión inválida.','invalid-argument');
        // The verified ID is server-owned. An optional legacy client echo must
        // match, but the current UI never asks the actor to type the same ID.
        const verification=p.decision==='REJECT'?request.verification:{result:p.result,verifiedMoodleId:assignment.moodleId,assignmentId,assignmentRevision:rev(assignment),
          subjectId:assignment.subjectId,subjectName:assignment.subjectName||'',cycle:assignment.cycle,group:assignment.group,reason:why,...who.identity,at:now,simulated:Boolean(p.simulated),declaredLocally:true};
        if(p.decision!=='REJECT'){
          P.assert(RESULTS.includes(p.result),'Selecciona un resultado explícito.','invalid-argument');
          P.assert(p.verifiedMoodleId===undefined||p.verifiedMoodleId===assignment.moodleId,'ID Moodle verificado no vigente.','aborted');
          if(process.env.SPAI_LOCAL_MODE==='true')P.assert(p.simulated===true,'El ensayo requiere declaración simulada.','failed-precondition');
        }
        if(p.decision==='APPROVE'){
          P.assert(p.confirmed===true&&[...RESULTS.slice(0,2),SPAI_ONLY].includes(p.result),'Verificación o confirmación no habilita baja.','failed-precondition');
          const ctx=await academic(tx,assignment);guard.programs=ctx.programs;authorize(a,guard);
          const all=await bounded(tx,'asignaciones');
          P.assert(!all.some(x=>!x.deletedAt&&x.sourceAssignmentId===assignmentId),'Familia legada requiere gestión íntegra, no baja parcial.','failed-precondition');
          const courseReferences=all.filter(x=>x.id!==assignmentId&&!x.deletedAt&&(x.moodleId||'').normalize('NFKC').trim().toLowerCase()===(assignment.moodleId||'').normalize('NFKC').trim().toLowerCase());
          if(p.result===SPAI_ONLY){
            const cycles=await bounded(tx,'ciclos'),groups=[assignment.group,...(assignment.sharedGroups||[])];
            // This selection withdraws only the pending request's document.
            // It is not a declaration about Moodle and never retires a course.
            // Other cycles are independent only when their retained references
            // are closed, canonical and have no groups/links to this record.
            P.assert(!assignment.sourceAssignmentId&&courseReferences.length>0&&courseReferences.every(x=>
              x.cycle!==assignment.cycle&&cycles.some(c=>c.code===x.cycle&&c.status==='Cerrado')
              &&!x.sourceAssignmentId&&![x.group,...(x.sharedGroups||[])].some(g=>groups.includes(g))),
              'BAJA_SPAI_NO_INDEPENDIENTE: esta opción requiere una referencia de otro ciclo cerrado, sin vínculos ni coincidencias en el ciclo actual. No se realizó la baja; conserva el seguimiento pendiente para revisar las referencias.','failed-precondition');
            Object.assign(verification,{effectScope:'SPAI_ASSIGNMENT_ONLY',moodleAction:'NONE',externalVerification:false,
              preservedReferences:courseReferences.map(x=>({assignmentId:x.id,cycle:x.cycle,moodleId:x.moodleId,status:x.status||null}))});
          }else if(courseReferences.length){
            // A retained historical row is not proof of current Moodle use.
            // Identify the actual reference without changing the explicit
            // verification required by the EN_REVISION contract.
            const cycles=await bounded(tx,'ciclos');
            const labels={EN_CAPTURA:'En captura',EN_REVISION:'En revisión',CARGADO_MOODLE:'Cargado en Moodle',VALIDADO:'Cargado en Moodle (legado)'};
            const references=courseReferences.slice(0,5).map(x=>{
              const cycle=cycles.find(c=>c.code===x.cycle);
              return `${x.id} (ciclo ${x.cycle}, ${cycle?.status||'estado de ciclo no verificado'}; ${labels[x.status]||x.status||'estado de asignación no verificado'}; grupo ${x.group||'no indicado'})`;
            }).join('; ');
            P.fail(`CURSO_EN_USO: el ID Moodle ${assignment.moodleId} también está registrado en ${references}${courseReferences.length>5?`; y ${courseReferences.length-5} referencias más`:''}. `+
              'Esto no comprueba por sí solo que el curso siga existiendo en Moodle. No se realizó la baja en SPAI ni se modificó Moodle. '+
              'Ese resultado no permite aprobar con otra referencia sin aclarar. Si corresponde a otro ciclo cerrado independiente, selecciona «Baja sólo en SPAI; conservar histórico y Moodle» para retirar únicamente esta asignación. '+
              'En esta solicitud, registra Pendiente de verificación o retiro con el motivo mientras Sistemas aclara la referencia, o recházala expresamente para liberar su bloqueo. '+
              'No elimines el curso ni otra asignación para resolver esta coincidencia.','failed-precondition');
          }
          recoveryId='r04_'+hash([requestId,assignmentId]).slice(0,40);
          P.assert(!(await tx.get(db.doc('recuperacion_asignaciones/'+recoveryId))).exists,'Archivo ya existente.','already-exists');
          writes.push(['recuperacion_asignaciones',recoveryId,{assignmentId,originalPath:'asignaciones/'+assignmentId,snapshot:assignment,requestId,
            deletedAt:now,deletedByUid:auth.uid,deletedByName:who.identity.actorName,deletedByRole:who.identity.actorRole,deletedReason:why,verification,
            state:'RECOVERABLE',revision:1,schemaVersion:1,generation:requestId,retentionDays:30,retentionPolicy:POLICY,automaticDestructionEnabled:true,
            ...(db.projectId==='spai-6ef68'?{custody:'FIRESTORE'}:{})}]);
          writes.push(['asignaciones',assignmentId,null]);
        }else if(p.decision==='REJECT')writes.push(['asignaciones',assignmentId,{...assignment,pendingDeletionRequestId:null,revision:rev(assignment)+1,updatedAt:now,r04OperationId:op}]);
        request={...request,status:p.decision==='APPROVE'?'APROBADA':p.decision==='REJECT'?'RECHAZADA':'PENDIENTE',revision:rev(request)+1,
          verification,updatedAt:now,lastResponse:why,resolvedBy:p.decision==='FOLLOW_UP'?null:auth.uid,resolvedAt:p.decision==='FOLLOW_UP'?null:now};
      }
      const profiles=await bounded(tx,'usuarios');
      const recipients=profiles.filter(x=>x.status==='Activo'&&!x.deletedAt&&(x.baseRole==='ADMIN_GENERAL'||x.baseRole==='COORDINACION_ACADEMICA'&&[assignment.program,...(assignment.sharedPrograms||[])].some(p=>(x.scope?.programs||[]).includes(p)))).map(x=>({uid:x.id,email:x.email||'',name:x.name||''}));
      authorize(who.current(),guard);
      const outcome={state:'CONFIRMED',operationId:key,entity:'solicitudes_baja_r04',entityId:requestId,requestId,revision:request.revision};
      const event={...who.identity,action:data.action,entity:'solicitudes_baja_r04',entityId:requestId,cycle:assignment.cycle,operationId:key,reason:why,createdAt:now,
        assignmentId,moodleId:assignment.moodleId,requestStatus:request.status,verificationResult:request.verification?.result||null,verification:request.verification||null,recipients,changes:[],state:'PENDING',attempts:0,error:null,deduplicationKey:'r04_'+op};
      // No full recovery snapshot or private locator in a normal audit/notification.
      const copyWrites=[];
      for(const [collection,key,value] of writes)if(collection==='recuperacion_asignaciones'){
        copyWrites.push(await Copies.archiveMutation(tx,db,key,value));
        copyWrites.push(await expirationMutation(tx,db,key,value));
      }
      await beforeCommit({data,request,assignment});
      for(const write of copyWrites)write();
      for(const [collection,key,value] of writes){const ref=db.doc(collection+'/'+key);if(value===null)tx.delete(ref);else tx.set(ref,value);}
      tx.set(db.doc('solicitudes_baja_r04/'+requestId),request);
      tx.set(serial,{operationId:op,updatedAt:now});
      tx.create(db.doc('bitacora/r04_'+op),{...event,module:'Solicitudes',description:'Baja En revisión · '+request.status+' · '+assignment.moodleId,source:'SERVIDOR',integrity:'VERIFICADO'});
      tx.create(db.doc('eventos_r03/r04_'+op),event);
      tx.create(receiptRef,{requestHash:fingerprint,guard,result:outcome,createdAt:now});return outcome;
    });
  }
  async function captureDeletion(auth,data,fingerprint){return guardedWrite(db,async tx=>{
    const who=await principal(tx,auth),p=data.payload||{},key=data.operationId,op=auth.uid+'_'+key;
    const receiptRef=db.doc('operaciones_r04/'+op),previous=await tx.get(receiptRef);
    if(previous.exists){authorize(who.current(),previous.data().guard);P.assert(previous.data().requestHash===fingerprint,'operationId reutilizado con otros parámetros.','already-exists');return previous.data().result;}
    P.assert(p.confirmed===true&&Object.keys(p).every(k=>['confirmed','expectedCycleRevision'].includes(k)),'Confirma expresamente la baja.','invalid-argument');
    const why=text(data.reason),assignmentId=id(data.targetId);
    const serial=db.doc('r04_control/asignaciones');await tx.get(serial);
    const ref=db.doc('asignaciones/'+assignmentId),assignment=(await tx.get(ref)).data();
    P.assert(assignment?.status==='EN_CAPTURA'&&!assignment.deletedAt&&!assignment.pendingDeletionRequestId,'Sólo una asignación disponible En captura admite esta baja.','failed-precondition');
    const groups=assignment.sharedGroups||[],shared=assignment.shared===true||groups.length>0;
    const teacher=assignment.teacherMoodleUser;
    const guard={captureDeletion:true,program:assignment.program,programs:[assignment.program,...(assignment.sharedPrograms||[])],cycle:assignment.cycle,
      teachers:teacher&&teacher!=='temporalmente_sin_docente'?[teacher]:[],shared,createdByActor:assignment.createdBy===auth.uid};
    authorize(who.current(),guard);expected(assignment,data.expectedRevision);
    P.assert(!assignment.sourceAssignmentId,'Selecciona la base canónica; un participante sólo puede retirar su vínculo.','failed-precondition');
    P.assert(!assignment.moodleRetirement?.requiresReconciliation,'Concilia primero el retiro externo.','failed-precondition');
    ID.correctedId(assignment.moodleId);
    const ctx=await academic(tx,assignment,true);expected(ctx.cycle,p.expectedCycleRevision);
    const declared=[...new Set(assignment.sharedPrograms||[])];
    P.assert(!declared.length||(declared.length===ctx.sharedPrograms.length&&declared.every(v=>ctx.sharedPrograms.includes(v))),
      'No coinciden los grupos y programas de la clase compartida. No se eliminó ningún registro.','failed-precondition');
    guard.programs=ctx.programs;authorize(who.current(),guard);
    const all=await bounded(tx,'asignaciones');
    P.assert((!shared||groups.length>0)&&!all.some(x=>!x.deletedAt&&x.sourceAssignmentId===assignmentId),
      'No se pudo verificar toda la clase compartida. No se eliminó ningún registro.','failed-precondition');
    const affectedGroups=[assignment.group,...groups],deletionId=captureDeletionId(assignmentId,rev(assignment));
    const now=new Date(nowMillis()).toISOString(),profiles=await bounded(tx,'usuarios');
    const recipients=profiles.filter(x=>x.id!==auth.uid&&x.status==='Activo'&&!x.deletedAt&&!x.identityAliasOf&&
      (x.baseRole==='ADMIN_GENERAL'||shared&&x.baseRole==='COORDINACION_ACADEMICA'&&guard.programs.some(program=>(x.scope?.programs||[]).includes(program))))
      .map(x=>({uid:x.id,email:x.email||'',name:x.name||''}));
    const outcome={state:'CONFIRMED',operationId:key,entity:'asignaciones',entityId:assignmentId,revision:1};
    const event={...who.identity,action:data.action,entity:'asignaciones',entityId:assignmentId,assignmentId,moodleId:assignment.moodleId,
      cycle:assignment.cycle,operationId:key,reason:why,createdAt:now,affectedGroups,recipients,changes:[],state:'PENDING',attempts:0,error:null,deduplicationKey:'r04_'+op};
    await beforeCommit({data,assignment});authorize(who.current(),guard);
    // Marker suppresses the legacy audit trigger without retaining a restorable copy.
    tx.create(db.doc('bajas_captura_r04/'+deletionId),{assignmentId,revision:rev(assignment),operationId:key});
    tx.delete(ref);tx.set(serial,{operationId:op,updatedAt:now});
    tx.create(db.doc('bitacora/r04_'+op),{...event,module:'Asignaciones',description:'Baja sin recuperación en SPAI · En captura · '+assignment.moodleId,source:'SERVIDOR',integrity:'VERIFICADO'});
    tx.create(db.doc('eventos_r03/r04_'+op),event);
    tx.create(receiptRef,{requestHash:fingerprint,guard,result:outcome,createdAt:now});return outcome;
  });}
  async function loadedOperation(auth,data,fingerprint){return guardedWrite(db,async tx=>{
    const who=await principal(tx,auth),a=who.current(),p=data.payload||{},key=data.operationId,op=auth.uid+'_'+key;
    const isDeletion=data.action==='r04.delete.loaded',capability=isDeletion?DELETE_LOADED:CONFIRM_RETIREMENT;
    P.assert(['ADMIN_GENERAL','ADMIN_OPERATIVO'].includes(a.baseRole),'Requiere Sistemas.');
    P.requireCapability(a,capability);
    if(!isDeletion)P.requireCapability(a,VIEW_RECOVERY);
    const receiptRef=db.doc('operaciones_r04/'+op),previous=await tx.get(receiptRef);
    if(previous.exists){authorize(a,previous.data().guard);P.assert(previous.data().requestHash===fingerprint,'operationId reutilizado con otros parámetros.','already-exists');return previous.data().result;}
    const serial=db.doc('r04_control/asignaciones');await tx.get(serial);
    const now=new Date(nowMillis()).toISOString(),why=text(data.reason),target=id(data.targetId);
    P.assert(p.confirmed===true&&Object.keys(p).every(k=>(isDeletion?['confirmed','expectedCycleRevision']:['confirmed','simulated']).includes(k)),
      'Confirma expresamente la operación.','invalid-argument');
    let guard,assignment,assignmentId,archiveId,archive,retirement;
    if(isDeletion){
      assignmentId=target;assignment=(await tx.get(db.doc('asignaciones/'+target))).data();
      P.assert(assignment&&isLoaded(assignment.status)&&!assignment.deletedAt&&!assignment.pendingDeletionRequestId,
        'Sólo una asignación disponible Cargado en Moodle admite esta baja.','failed-precondition');
      guard=loadedGuard(assignment,capability);authorize(a,guard);expected(assignment,data.expectedRevision);
      P.assert(!assignment.sourceAssignmentId,'Selecciona la base canónica.','failed-precondition');
      P.assert(!assignment.moodleRetirement?.requiresReconciliation,'Concilia primero el retiro externo de esta asignación recuperada.','failed-precondition');
      ID.correctedId(assignment.moodleId);
      const ctx=await academic(tx,assignment);expected(ctx.cycle,p.expectedCycleRevision);
      guard=loadedGuard(assignment,capability,[...guard.programs,...ctx.programs]);authorize(a,guard);
      const all=await bounded(tx,'asignaciones');
      P.assert(!all.some(x=>!x.deletedAt&&x.sourceAssignmentId===assignmentId),'Familia legada requiere gestión íntegra, no baja parcial.','failed-precondition');
      archiveId=loadedRecoveryId(assignmentId,rev(assignment));
      archive={kind:'BAJA_CARGADA',assignmentId,originalPath:'asignaciones/'+assignmentId,snapshot:assignment,moodleRetirementId:archiveId,verifiedPrograms:guard.programs,
        deletedAt:now,deletedByUid:auth.uid,deletedByName:who.identity.actorName,deletedByRole:who.identity.actorRole,deletedReason:why,
        state:'RECOVERABLE',revision:1,schemaVersion:1,generation:archiveId,retentionDays:30,retentionPolicy:POLICY,automaticDestructionEnabled:true,
        ...(db.projectId==='spai-6ef68'?{custody:'FIRESTORE'}:{})};
      retirement={assignmentId,generation:archiveId,moodleId:assignment.moodleId,cycle:assignment.cycle,status:'PENDING',revision:1,createdAt:now};
    }else{
      archiveId=target;archive=await readRecovery(tx,archiveId);
      P.assert(archive?.kind==='BAJA_CARGADA','Baja cargada no disponible.','not-found');
      assignment=archive.snapshot;assignmentId=archive.assignmentId;
      P.assert(!await retired(tx,db,assignment),'CICLO_RETIRADO.','failed-precondition');
      guard=loadedGuard(assignment,capability,recoveryGuard(archive).programs);authorize(a,guard);
      retirement=await readRetirement(tx,archiveId,archive);expected(retirement,data.expectedRevision);
      P.assert(retirement.status==='PENDING','El retiro ya tiene una declaración registrada.','failed-precondition');
      const local=process.env.SPAI_LOCAL_MODE==='true';
      P.assert(p.simulated===local,'La declaración debe corresponder al entorno.','failed-precondition');
      const blocked=await retirementBlock(tx,archive);P.assert(!blocked,blocked,'failed-precondition');
      retirement={...retirement,status:'CONFIRMED',revision:rev(retirement)+1,
        declaration:{...who.identity,at:now,reason:why,simulated:local,declaredLocally:true,externalVerification:false}};
    }
    const profiles=await bounded(tx,'usuarios');
    const recipients=profiles.filter(x=>x.status==='Activo'&&!x.deletedAt&&!x.identityAliasOf&&
      (x.baseRole==='ADMIN_GENERAL'||x.baseRole==='COORDINACION_ACADEMICA'&&guard.programs.some(p=>(x.scope?.programs||[]).includes(p))))
      .map(x=>({uid:x.id,email:x.email||'',name:x.name||''}));
    authorize(who.current(),guard);
    const outcome={state:'CONFIRMED',operationId:key,entity:'asignaciones',entityId:assignmentId,revision:isDeletion?1:retirement.revision};
    const event={...who.identity,action:data.action,entity:'asignaciones',entityId:assignmentId,assignmentId,moodleId:assignment.moodleId,
      cycle:assignment.cycle,operationId:key,reason:why,createdAt:now,retirementStatus:retirement.status,
      externalVerification:false,simulated:retirement.declaration?.simulated||false,recipients,changes:[],
      state:'PENDING',attempts:0,error:null,deduplicationKey:'r04_'+op};
    const copyWrite=isDeletion?await Copies.archiveMutation(tx,db,archiveId,archive):null;
    const expiryWrite=isDeletion?await expirationMutation(tx,db,archiveId,archive):null;
    await beforeCommit({data,archive,assignment});
    if(copyWrite)copyWrite();
    if(expiryWrite)expiryWrite();
    const retirementRef=db.doc(RETIREMENTS+'/'+archiveId);
    if(isDeletion){
      tx.create(db.doc('recuperacion_asignaciones/'+archiveId),archive);
      tx.create(retirementRef,retirement);
      tx.delete(db.doc('asignaciones/'+assignmentId));
    }else tx.set(retirementRef,retirement);
    tx.set(serial,{operationId:op,updatedAt:now});
    tx.create(db.doc('bitacora/r04_'+op),{...event,module:'Asignaciones',description:(isDeletion
      ?'Baja recuperable en SPAI · Retiro en Moodle pendiente'
      :retirement.declaration.simulated?'Retiro en Moodle declarado (simulación)':'Retiro en Moodle declarado por el responsable')+' · '+assignment.moodleId,
      source:'SERVIDOR',integrity:'VERIFICADO'});
    tx.create(db.doc('eventos_r03/r04_'+op),event);
    tx.create(receiptRef,{requestHash:fingerprint,guard,result:outcome,createdAt:now});
    return outcome;
  });}
  async function reconcileRestoration(auth,data,fingerprint){return guardedWrite(db,async tx=>{
    const who=await principal(tx,auth),a=who.current(),p=data.payload||{};
    authorizeReconciliation(a);
    const key=data.operationId,op=auth.uid+'_'+key,receiptRef=db.doc('operaciones_r04/'+op);
    const previous=await tx.get(receiptRef);
    if(previous.exists){
      authorize(a,previous.data().guard);
      P.assert(previous.data().requestHash===fingerprint,'operationId reutilizado con otros parámetros.','already-exists');
      return previous.data().result;
    }
    P.assert(p.confirmed===true&&Object.keys(p).every(k=>['confirmed','expectedMoodleId','courseReference'].includes(k)),
      'Confirma expresamente la declaración.','invalid-argument');
    P.assert(typeof p.courseReference==='string'&&p.courseReference.length<=200,'Indica el identificador o referencia del curso Moodle (máximo 200 caracteres).','invalid-argument');
    const courseReference=p.courseReference.normalize('NFKC').trim(),why=text(data.reason);
    P.assert(courseReference.length>0&&courseReference.length<=200&&!/[\p{Cc}\p{Cf}]/u.test(courseReference),'Referencia de curso inválida.','invalid-argument');
    const assignmentId=id(data.targetId),ref=db.doc('asignaciones/'+assignmentId),assignment=(await tx.get(ref)).data();
    P.assert(assignment,'Asignación fuera del ámbito vigente o no disponible.');
    const scope=loadedGuard(assignment,RECONCILE_RESTORATION);
    authorize(a,scope);
    P.assert(!assignment.deletedAt&&!assignment.sourceAssignmentId&&isLoaded(assignment.status),
      'Asignación cargada no disponible.','failed-precondition');
    expected(assignment,data.expectedRevision);
    P.assert(assignment.moodleId===p.expectedMoodleId,'CONFLICTO_ID_MOODLE: actualiza antes de confirmar.','aborted');
    P.assert(assignment.restoredAt&&assignment.recoveryGeneration&&assignment.moodleRetirement?.status==='CONFIRMED'
      &&assignment.moodleRetirement.requiresReconciliation===true,'La asignación no tiene una conciliación pendiente por restauración.','failed-precondition');
    const ctx=await academic(tx,assignment,false,true);
    const guard=loadedGuard(assignment,RECONCILE_RESTORATION,[...scope.programs,...ctx.programs]);
    authorize(a,guard);
    const now=new Date(nowMillis()).toISOString(),revision=rev(assignment)+1;
    const declaration={...who.identity,at:now,reason:why,assignmentId,moodleId:assignment.moodleId,courseReference,
      assignmentRevision:rev(assignment),revision,operationId:key,recoveryGeneration:assignment.recoveryGeneration,
      result:'CURSO_DISPONIBLE_DECLARADO',simulated:process.env.SPAI_LOCAL_MODE==='true',externalVerification:false};
    const outcome={state:'CONFIRMED',operationId:key,entity:'asignaciones',entityId:assignmentId,revision};
    const event={...who.identity,action:data.action,entity:'asignaciones',entityId:assignmentId,assignmentId,moodleId:assignment.moodleId,
      cycle:assignment.cycle,operationId:key,reason:why,createdAt:now,changes:[],recipients:[],state:'PENDING',attempts:0,error:null,
      deduplicationKey:'r04_'+op,externalVerification:false,declaration};
    await beforeCommit({data,assignment});
    authorize(who.current(),guard);
    tx.update(ref,{moodleRetirement:{...assignment.moodleRetirement,requiresReconciliation:false,reconciliation:declaration},
      revision,updatedAt:now,updatedBy:auth.uid,updatedByName:who.identity.actorName,updatedByRole:who.identity.actorRole,r04OperationId:op});
    tx.create(db.doc('bitacora/r04_'+op),{...event,module:'Moodle',description:'Conciliación tras restaurar declarada · '+assignment.moodleId,
      source:'SERVIDOR',integrity:'VERIFICADO'});
    tx.create(db.doc('eventos_r03/r04_'+op),event);
    tx.create(receiptRef,{requestHash:fingerprint,guard,result:outcome,createdAt:now});
    return outcome;
  });}
  async function restore(auth,data,fingerprint){return guardedWrite(db,async tx=>{
    const who=await principal(tx,auth),a=who.current(),p=data.payload||{},key=id(data.operationId),op=auth.uid+'_'+key;
    P.assert(['ADMIN_GENERAL','ADMIN_OPERATIVO'].includes(a.baseRole),'Archivo privado.');P.requireCapability(a,VIEW_RECOVERY);P.requireCapability(a,RESTORE);
    P.assert(Object.keys(p).every(k=>['generation','archiveHash','expectedCycleRevision','confirmed'].includes(k))&&p.confirmed===true,'Confirma expresamente la restauración.','invalid-argument');
    const receiptRef=db.doc('operaciones_r04/'+op),previous=await tx.get(receiptRef);
    if(previous.exists){authorize(a,previous.data().guard);P.assert(previous.data().requestHash===fingerprint,'operationId reutilizado con otros parámetros.','already-exists');return previous.data().result;}
    const serial=db.doc('r04_control/asignaciones');await tx.get(serial);
    const archiveId=id(data.targetId),archiveRef=db.doc('recuperacion_asignaciones/'+archiveId),archive=(await tx.get(archiveRef)).data();
    P.assert(archive,'Archivo no disponible.','not-found');let guard=recoveryGuard(archive,'restore');authorize(a,guard);expected(archive,data.expectedRevision);
    P.assert(!await retired(tx,db,archive.snapshot),'CICLO_RETIRADO.','failed-precondition');
    P.assert(archive.state==='RECOVERABLE'&&[undefined,1].includes(archive.schemaVersion),'Archivo no recuperable o esquema no admitido.','failed-precondition');
    P.assert(p.generation===archive.generation&&p.archiveHash===recoveryHash(archive),'CONFLICTO_ARCHIVO: actualiza antes de restaurar.','aborted');
    const deadline=restoreDeadline(archive);P.assert(deadline&&nowMillis()<Date.parse(deadline),'El plazo de recuperación de 30 días ha terminado. Consulta el resultado de la eliminación automática.','failed-precondition');
    const assignmentId=id(archive.assignmentId),s=archive.snapshot,loaded=archive.kind==='BAJA_CARGADA',now=new Date(nowMillis()).toISOString(),why=text(data.reason);
    P.assert(archive.originalPath==='asignaciones/'+assignmentId&&!s.deletedAt&&!s.sourceAssignmentId,'Archivo o relaciones no admitidos por este bloque.','failed-precondition');
    expected(s,data.expectedAssignmentRevision);
    let retirement=null;
    if(loaded){
      P.assert(isLoaded(s.status)&&archive.generation===archiveId&&loadedRecoveryId(assignmentId,rev(s))===archiveId,'Baja cargada inconsistente.','failed-precondition');
      retirement=await readRetirement(tx,archiveId,archive);
    }else{
      const requestId=id(archive.requestId);
      P.assert(archive.generation===requestId&&s.pendingDeletionRequestId===requestId&&s.status==='EN_REVISION','Archivo o relaciones no admitidos por este bloque.','failed-precondition');
      const request=(await tx.get(db.doc('solicitudes_baja_r04/'+requestId))).data();
      P.assert(request?.status==='APROBADA'&&request.assignmentId===assignmentId&&request.moodleId===s.moodleId,'La baja original no coincide con el archivo.','failed-precondition');
    }
    const ctx=await academic(tx,s);expected(ctx.cycle,p.expectedCycleRevision);guard={...guard,programs:[...new Set([...guard.programs,...ctx.programs])]};authorize(a,guard);
    const subject=(await tx.get(db.doc('asignaturas/'+id(s.subjectId)))).data();
    P.assert(subject?.status==='Activo'&&!subject.deletedAt,'La materia ya no está disponible.','failed-precondition');
    if(s.teacherMoodleUser!=='temporalmente_sin_docente'){
      const teacher=(await tx.get(db.doc('docentes/'+id(s.teacherMoodleUser)))).data();
      P.assert(teacher?.status==='VALIDADO'&&!teacher.deletedAt,'El docente ya no está disponible.','failed-precondition');
    }
    const activeRef=db.doc('asignaciones/'+assignmentId);P.assert(!(await tx.get(activeRef)).exists,'CONFLICTO_RESTAURACION: el identificador interno ya existe.','already-exists');
    const all=await bounded(tx,'asignaciones'),normalized=ID.correctedId(s.moodleId);
    const names=[s.group,...(s.sharedGroups||[])];
    P.assert(!all.some(x=>!x.deletedAt&&(x.sourceAssignmentId===assignmentId||ID.sameKey(x,s.cycle,s.subjectId,normalized)||x.cycle===s.cycle&&x.subjectId===s.subjectId&&[x.group,...(x.sharedGroups||[])].some(g=>names.includes(g)))),'CONFLICTO_RESTAURACION: existe una asignación o vínculo equivalente.','already-exists');
    if(s.moodleIdFollowUp?.requestId){const follow=(await tx.get(db.doc('solicitudes_sistemas/'+id(s.moodleIdFollowUp.requestId)))).data();P.assert(follow&&follow.idCorrection?.assignmentId===assignmentId,'Seguimiento de ID no recuperable sin revisión administrativa.','failed-precondition');}
    const restored={...s,pendingDeletionRequestId:null,revision:rev(s)+1,updatedAt:now,updatedBy:auth.uid,updatedByName:who.identity.actorName,updatedByRole:who.identity.actorRole,
      r04OperationId:op,restoredAt:now,restoredBy:auth.uid,recoveryGeneration:archive.generation};
    if(retirement)restored.moodleRetirement={status:retirement.status,requiresReconciliation:retirement.status==='CONFIRMED'};
    const outcome={state:'CONFIRMED',operationId:key,entity:'asignaciones',entityId:assignmentId,revision:restored.revision};
    const event={...who.identity,action:data.action,entity:'asignaciones',entityId:assignmentId,assignmentId,moodleId:s.moodleId,cycle:s.cycle,operationId:key,reason:why,createdAt:now,
      changes:[],recipients:[],state:'PENDING',attempts:0,error:null,deduplicationKey:'r04_'+op,externalVerification:false};
    const archiveUpdate={state:'RESTORED',revision:rev(archive)+1,restoredAt:now,restoredByUid:auth.uid,restoredByName:who.identity.actorName,restoreReason:why,restoreOperationId:op};
    const copyWrite=await Copies.archiveMutation(tx,db,archiveId,{...archive,...archiveUpdate});
    const cancelExpiry=await expirationMutation(tx,db,archiveId,archive,true,now);
    authorize(who.current(),guard);await beforeCommit({data,archive,assignment:restored});
    P.assert(nowMillis()<Date.parse(deadline),'El plazo de recuperación de 30 días ha terminado.','failed-precondition');
    copyWrite();
    cancelExpiry();
    tx.create(activeRef,restored);
    tx.update(archiveRef,archiveUpdate);
    tx.set(serial,{operationId:op,updatedAt:now});
    tx.create(db.doc('bitacora/r04_'+op),{...event,module:'Asignaciones',description:'Asignación restaurada · '+s.moodleId,source:'SERVIDOR',integrity:'VERIFICADO'});
    tx.create(db.doc('eventos_r03/r04_'+op),event);
    tx.create(receiptRef,{requestHash:fingerprint,guard,result:outcome,createdAt:now});return outcome;
  });}
  // Reuse the existing atomic Firestore command and copy fence. File packages
  // have their own generation-bound adapter; this command cannot delete them.
  async function destroyLocalCopy(auth,data,fingerprint){
    const simulated=/^demo-spai-/.test(db.projectId)&&process.env.SPAI_LOCAL_MODE==='true'&&
      /^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST||'');
    if(!simulated)await require('./operational-policy').operationalPolicy(db,'copyDeletion');
    const archiveId=id(data.targetId),archiveRef=db.doc('recuperacion_asignaciones/'+archiveId);
    await guardedRead(db,async tx=>{const a=(await principal(tx,auth)).current();P.assert(a.baseRole==='ADMIN_GENERAL','Requiere Sistemas vigente.');P.requireCapability(a,VIEW_RECOVERY);});
    P.assert((await archiveRef.listCollections()).length===0,'SUBCOLECCIONES_NO_CLASIFICADAS','failed-precondition');
    return guardedWrite(db,async tx=>{
      const who=await principal(tx,auth),a=who.current(),p=data.payload||{},key=id(data.operationId),op=auth.uid+'_'+key;
      P.assert(a.baseRole==='ADMIN_GENERAL','Requiere Sistemas vigente.');P.requireCapability(a,VIEW_RECOVERY);
      P.assert(p.confirmed===true&&Object.keys(p).every(k=>['generation','archiveHash','confirmed'].includes(k)),
        'Selecciona esta copia y confirma expresamente su eliminación.','invalid-argument');
      const why=text(data.reason),receiptRef=db.doc('operaciones_r04/'+op),prior=await tx.get(receiptRef);
      if(prior.exists){authorize(a,prior.data().guard);P.assert(prior.data().requestHash===fingerprint,'operationId reutilizado con otros parámetros.','already-exists');return prior.data().result;}
      const archive=(await tx.get(archiveRef)).data();P.assert(archive,'Archivo no disponible.','not-found');
      const guard=recoveryGuard(archive,'destroy');authorize(a,guard);expected(archive,data.expectedRevision);
      const d=Copies.archiveDescriptor(archiveId,archive); // Missing dates/schema remain blocked; never inferred.
      if(!simulated){await require('./operational-policy').operationalPolicy(db,'copyDeletion',tx);
        await require('./firebase-package-dependencies').assertNoPackageCopies(tx,db,archive.assignmentId);}
      P.assert(d.state==='RECOVERABLE'&&Date.parse(d.retainedFrom)<=nowMillis()&&p.generation===d.generation&&p.archiveHash===recoveryHash(archive),
        'COPIA_CAMBIO_O_FUE_RESTAURADA','failed-precondition');
      if(archive.kind==='BAJA_CARGADA')P.assert((await readRetirement(tx,archiveId,archive)).status==='CONFIRMED',
        'SEGUIMIENTO_MOODLE_PENDIENTE: resuelve el retiro externo antes de destruir esta copia.','failed-precondition');
      if(archive.snapshot.moodleIdFollowUp?.requestId){const follow=(await tx.get(db.doc('solicitudes_sistemas/'+id(archive.snapshot.moodleIdFollowUp.requestId)))).data();
        P.assert(follow&&['ATENDIDA','RECHAZADA','CANCELADA'].includes(follow.status),'SEGUIMIENTO_ID_PENDIENTE','failed-precondition');}
      const active=await tx.get(db.doc(archive.originalPath));P.assert(!active.exists,'ASIGNACION_RESTAURADA: conserva la copia y el registro activo.','failed-precondition');
      const gate=await Copies.assertReadable(tx,db,d.copyId);P.assert(!gate.preservationOwner,'COPY_PRESERVATION_RESERVED','failed-precondition');
      const [readers,derived,jobs]=await Promise.all([
        scanTransaction(tx,db.collection(Copies.COL.readers).where('copyId','==',d.copyId)),
        scanTransaction(tx,db.collection(Copies.COL.derived)),scanTransaction(tx,db.collection(Copies.COL.jobs)),
      ]);
      const Records=require('./copy-records');
      P.assert(readers.docs.every(s=>Records.supported(Copies.COL.readers,s.id,s.data())&&(s.data().state!=='OPEN'||s.data().expiresAt<=nowMillis())),
        'COPY_READ_IN_PROGRESS','failed-precondition');
      require('./copy-derivative-eligibility').assertNoUnresolvedDerivatives(d.copyId,derived.docs);
      P.assert(jobs.docs.every(s=>Records.supported(Copies.COL.jobs,s.id,s.data()))&&jobs.docs.every(s=>
        !['RESERVED','UNCERTAIN'].includes(s.data().state)||!s.data().copyIds.includes(d.copyId)),'COPY_JOB_PENDING','failed-precondition');
      const serial=db.doc('r04_control/asignaciones');await tx.get(serial);
      const subjectRef=db.doc(Copies.COL.subjects+'/'+Copies.hash(archive.assignmentId)),subject=(await tx.get(subjectRef)).data();
      P.assert(!subject||(subject.generation===d.generation&&subject.state==='RECOVERABLE'),'COPY_GENERATION_CHANGED','aborted');
      const now=new Date(nowMillis()).toISOString(),outcome={state:'CONFIRMED',operationId:key,entity:'recuperacion_asignaciones',entityId:archiveId,
        notice:simulated?'Copia individual eliminada del emulador. No certifica la eliminación de otras copias ni de Moodle.':
          'Copia individual eliminada en la transacción de Firestore. No certifica versiones internas del proveedor ni Moodle.'};
      await beforeCommit({data,archive});authorize(who.current(),guard);
      tx.delete(archiveRef);tx.delete(db.doc(Copies.COL.catalog+'/'+d.copyId));
      tx.set(db.doc(Copies.COL.gates+'/'+d.copyId),{...gate,admission:'OPEN',owner:null,epoch:gate.epoch+1});
      tx.set(subjectRef,{subjectId:archive.assignmentId,generation:d.generation,state:'DESTROYED',copyId:d.copyId,revision:(subject?.revision||0)+1});
      tx.set(serial,{operationId:op,updatedAt:now});
      tx.create(receiptRef,{requestHash:fingerprint,guard,result:outcome,createdAt:now});
      tx.create(db.doc('bitacora/r04_'+op),{...who.identity,module:'Asignaciones',action:data.action,entity:'recuperacion_asignaciones',entityId:archiveId,
        operationId:key,createdAt:now,reason:why,copyId:d.copyId,generation:d.generation,contentHash:d.contentHash,
        description:simulated?'Eliminación expresa de una copia individual · PRUEBA CON DATOS FICTICIOS':'Eliminación expresa de una copia individual de Firestore',
        source:'SERVIDOR',simulation:simulated,result:{state:'VERIFIED_FIRESTORE',receiptId:op}});
      return outcome;
    });
  }
  return {execute,result,list,exportCheck,recoveryList,recoveryDetail,recoveryAccess};
}
module.exports={createR04Service,CAPABILITY,RESULTS,VIEW_RECOVERY,RESTORE,DELETE_LOADED,CONFIRM_RETIREMENT,loadedRecoveryId,captureDeletionId};
