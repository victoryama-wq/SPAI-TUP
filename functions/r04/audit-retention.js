'use strict';
const {guardedWrite}=require('../cycles/retirement-fence');
const {minimalAudit}=require('../shared/minimal-audit');
const {auditDeadline}=require('./retention-policy');
function createAuditRetention(db,{nowMillis=Date.now,beforeDelete=async()=>{}}={}){
  // Historical local evidence only. The operational export uses bounded batches.
  if(!process.env.FIRESTORE_EMULATOR_HOST||!db.projectId?.startsWith('demo-'))throw Error('LEGACY_AUDIT_WORKER_LOCAL_ONLY');
  async function process(ref){return guardedWrite(db,async tx=>{
    const s=await tx.get(ref);if(!s.exists)return {id:ref.id,state:'ABSENT'};
    const data=s.data(),deadline=auditDeadline(data.createdAt);
    if(data.module==='usuarios'&&['deleteUser','revokeDelegation','suspendDelegation'].includes(data.action)
      &&data.changes?.some?.(c=>c.before||c.after)){
      const receiptRef=db.doc('operaciones_seguridad/'+ref.id),receipt=(await tx.get(receiptRef)).data();
      if(!receipt||receipt.result?.action!==data.action||receipt.result?.targetId!==data.entityId||receipt.createdAt!==data.createdAt)
        return {id:ref.id,state:'BLOCKED',code:'AUTHORITY_RECEIPT_UNVERIFIED'};
      // Preserve the existing operational evidence, then remove its full image
      // from the log in the SAME transaction; do not create a backup document.
      if(!receipt.authorityChanges)tx.update(receiptRef,{authorityChanges:data.changes});
    }
    if(!deadline){tx.set(ref,minimalAudit(data,ref.id));return {id:ref.id,state:'BLOCKED',code:'EVENT_DATE_UNVERIFIED'};}
    // No replacement timestamp, sliding retention or archived copy of the event.
    if(nowMillis()>=Date.parse(deadline)){
      if((await ref.listCollections()).length)return {id:ref.id,state:'BLOCKED',code:'UNCLASSIFIED_CHILDREN'};
      await beforeDelete(ref);tx.delete(ref);return {id:ref.id,state:'DELETE_COMMITTED'};
    }
    const minimal=minimalAudit(data,ref.id);if(JSON.stringify(minimal)!==JSON.stringify(data))tx.set(ref,minimal);
    return {id:ref.id,state:'MINIMAL_RETAINED',retainUntil:deadline};
  });}
  async function sweep(){
    const results=[];let cursor;
    do{let q=db.collection('bitacora').orderBy('__name__').limit(100);if(cursor)q=q.startAfter(cursor);
      const page=await q.get();if(page.empty)break;
      for(const row of page.docs){try{const outcome=await process(row.ref);
        if(outcome.state==='DELETE_COMMITTED')outcome.state=(await row.ref.get()).exists?'UNCERTAIN':'VERIFIED_ABSENT';
        results.push(outcome);}catch(e){results.push({id:row.id,state:'UNCERTAIN',code:String(e.code||'AUDIT_MAINTENANCE_FAILED')});}}
      cursor=page.docs.at(-1);if(page.size<100)break;
    }while(true);return results;
  }
  return {process,sweep};
}
module.exports={createAuditRetention};
