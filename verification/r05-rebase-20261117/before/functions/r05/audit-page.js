'use strict';
const P=require('../security/policy');
const {readControl}=require('../cycles/retirement-fence');
const key=v=>{P.assert(typeof v==='string'&&/^[\w.-]{1,180}$/.test(v)&&!['.','..'].includes(v),'Identificador inválido.','invalid-argument');return v;};
const iso=v=>typeof v==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v)&&!Number.isNaN(Date.parse(v))&&new Date(v).toISOString()===v;

// The paged view is independent of the existing audit screen and summaries.
function createAuditPage(db,{documentId=()=>require('firebase-admin/firestore').FieldPath.documentId()}={}){
 return async(auth,input={})=>{
  P.assert(auth?.uid,'Inicia sesión.','unauthenticated');const uid=key(auth.uid);
  P.assert(input&&typeof input==='object'&&!Array.isArray(input)&&Object.keys(input).every(k=>['module','action','cycle','from','to','size','cursor'].includes(k)),'Filtro desconocido.','invalid-argument');
  const {module,action,cycle,from,to,cursor}=input,size=input.size??25;
  P.assert(Number.isInteger(size)&&size>=1&&size<=100,'Tamaño de página inválido.','invalid-argument');
  P.assert(module===undefined||typeof module==='string'&&module.length>0&&module.length<=100,'Módulo inválido.','invalid-argument');
  P.assert(action===undefined||typeof action==='string'&&action.length>0&&action.length<=100,'Acción inválida.','invalid-argument');
  P.assert(cycle===undefined||typeof cycle==='string'&&cycle.length>0&&cycle.length<=100,'Ciclo inválido.','invalid-argument');
  P.assert(from===undefined||iso(from),'Fecha inicial inválida.','invalid-argument');
  P.assert(to===undefined||iso(to),'Fecha final inválida.','invalid-argument');
  P.assert(!from||!to||from<=to,'Intervalo inválido.','invalid-argument');
  if(cursor){
    P.assert(cursor&&typeof cursor==='object'&&!Array.isArray(cursor)&&Object.keys(cursor).every(k=>['id','createdAt','module','action','cycle','from','to'].includes(k))
      &&iso(cursor.createdAt)&&typeof cursor.id==='string'&&cursor.id.length>0&&cursor.id.length<=1500&&!cursor.id.includes('/')
      &&(cursor.module??null)===(module??null)&&(cursor.action??null)===(action??null)&&(cursor.cycle??null)===(cycle??null)
      &&(cursor.from??null)===(from??null)&&(cursor.to??null)===(to??null),
      'El cursor no corresponde a los filtros.','invalid-argument');
  }
  return db.runTransaction(async tx=>{
    const control=(await readControl(tx,db)).value;
    if(control?.source==='laboratory')P.assert(['OPEN','FINISHED'].includes(control.state),'Vista en mantenimiento.','failed-precondition');
    const profile=(await tx.get(db.doc('usuarios/'+uid))).data();
    const grant=profile?.delegationId?(await tx.get(db.doc('delegaciones/'+key(profile.delegationId)))).data():null;
    const mapping=profile?.permissionSchemaVersion!==2?(await tx.get(db.doc('mapeos_permisos/'+uid))).data():null;
    const actor=P.effective(profile,grant,{mapping});
    P.assert(actor.active&&['VIEW','EDIT'].includes(actor.permissions.bitacora)
      &&(actor.baseRole==='ADMIN_GENERAL'||actor.baseRole==='ADMIN_OPERATIVO'&&actor.scope.programs.includes('*')),
      'Sin ámbito institucional vigente de Bitácora.');
    let base=db.collection('bitacora');
    if(module)base=base.where('module','==',module);
    if(action)base=base.where('action','==',action);
    if(cycle)base=base.where('cycle','==',cycle);
    if(from)base=base.where('createdAt','>=',from);
    if(to)base=base.where('createdAt','<=',to);
    base=base.orderBy('createdAt','desc').orderBy(documentId(),'desc');
    const total=(await tx.get(base.count())).data().count;
    const page=await tx.get((cursor?base.startAfter(cursor.createdAt,cursor.id):base).limit(size+1));
    P.assert(page.docs.every(row=>iso(row.data().createdAt)),'La página contiene una fecha histórica no clasificable.','failed-precondition');
    const rows=page.docs.slice(0,size).map(row=>({...row.data(),id:row.id}));
    const related=[];
    for(const row of rows){const operation=row.operationId;
      if(row.action!=='BAJA_AUTH_COMPLETADA'||row.source!=='SERVIDOR'||typeof operation!=='string'
        ||!/^[\w-]{1,128}$/.test(operation)||row.id!=='baja_auth_'+operation||typeof row.actorId!=='string'||typeof row.entityId!=='string')continue;
      const snap=await tx.get(db.doc('bitacora/baja_'+operation)),linked=snap.data();
      if(snap.exists&&linked?.source==='SERVIDOR'&&linked.action==='BAJA_USUARIO_INICIADA'&&linked.operationId===operation
        &&linked.actorId===row.actorId&&linked.entityId===row.entityId)related.push({...linked,id:snap.id});
    }
    const last=page.docs[size-1];
    const next=page.docs.length>size&&last?{id:last.id,createdAt:last.data().createdAt,module:module??null,action:action??null,cycle:cycle??null,from:from??null,to:to??null}:null;
    return {rows,related,total,next};
  });
 };
}
module.exports={createAuditPage};
