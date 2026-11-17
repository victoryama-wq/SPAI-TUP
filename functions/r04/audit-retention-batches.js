'use strict';
const {randomUUID,createHash}=require('node:crypto');
const {minimalAudit,changeDigest}=require('../shared/minimal-audit');
const {auditDeadline}=require('./retention-policy');
const CONTROL='r04_control/release-policy',PROGRESS='r04_control/audit-retention';
const hash=s=>createHash('sha256').update(s).digest('hex');
const emptyCounts=()=>({scanned:0,minimized:0,unchanged:0,blocked:0,deleteCommitted:0,deleteVerified:0});
const nextDaily=n=>{const d=new Date(n);d.setUTCHours(3,0,0,0);if(d.getTime()<=n)d.setUTCDate(d.getUTCDate()+1);return d.toISOString();};
class Stop extends Error{constructor(code){super(code);this.code=code;}}

// Checkpoint and minimal batch receipt commit atomically with effects. A new
// owner fences old executors. No event image is stored in a receipt.
function createAuditRetention(db,{nowMillis=Date.now,batchSize=100,maxBatches=5,
  budgetMillis=30000,leaseMillis=90000,allowEmulator=false,
  beforeBatch=async()=>{},afterCommit=async()=>{},onProgress=()=>{}}={}){
  if(!Number.isInteger(batchSize)||batchSize<1||batchSize>100||maxBatches<1||maxBatches>5)throw Error('AUDIT_BATCH_LIMIT');
  if(allowEmulator?(!process.env.FIRESTORE_EMULATOR_HOST||!db.projectId.startsWith('demo-')):
    (db.projectId!=='spai-6ef68'||process.env.FIRESTORE_EMULATOR_HOST))throw Error('AUDIT_CONTEXT_REQUIRED');
  const progress=db.doc(PROGRESS),control=db.doc(CONTROL);
  const transaction=fn=>db.runTransaction(fn,{maxAttempts:3});
  function authorized(p,epoch){
    if(p?.schemaVersion!==1||p.state!=='READY'||p.protectedCatalogs!==true||p.retirementState!=='OPEN'||
      p.r04?.schemaVersion!==1||p.r04.auditRetention!==true)throw new Stop('DISABLED');
    if(typeof p.r04.auditRetentionEpoch!=='string'||!p.r04.auditRetentionEpoch)throw new Stop('AUTHORIZATION_EPOCH_REQUIRED');
    if(epoch&&p.r04.auditRetentionEpoch!==epoch)throw new Stop('AUTHORIZATION_CHANGED');
    return p.r04.auditRetentionEpoch;
  }
  function fenced(p,token){
    if(!p||p.runId!==token.runId||p.lease?.owner!==token.owner||p.lease.fence!==token.fence||
      p.authorizationEpoch!==token.epoch||p.lease.until<=nowMillis())throw new Stop('STALE_EXECUTOR');
    if(nowMillis()>=token.deadline)throw new Stop('TIME_BUDGET');
  }
  async function guarded(tx,token){
    const [policy,s]=await Promise.all([tx.get(control),tx.get(progress)]);
    authorized(policy.data(),token.epoch);fenced(s.data(),token);return s.data();
  }
  async function claim(eventId,owner,deadline){return transaction(async tx=>{
    const inv=db.doc('operaciones_r04/audit_invocation_'+hash(eventId));
    const [policy,s,i]=await Promise.all([tx.get(control),tx.get(progress),tx.get(inv)]);
    const epoch=authorized(policy.data()),old=s.data();
    if(i.data()?.state==='COMPLETED')return {state:'REPLAY',receipt:inv.path,result:i.data().result};
    if(old?.state==='DISCREPANCY')return {state:'DISCREPANCY',receipt:old.pendingReceipt};
    if(old?.state==='COMPLETE'&&Date.parse(old.nextRunAt)>nowMillis())return {state:'NOT_DUE',nextRunAt:old.nextRunAt};
    if(old?.lease?.until>nowMillis()&&old.authorizationEpoch===epoch)return {state:'BUSY',runId:old.runId};
    const fresh=!old||old.state==='COMPLETE',runId=fresh?randomUUID():old.runId,fence=(old?.leaseSequence||0)+1;
    const p=fresh?{schemaVersion:2,runId,state:'RUNNING',evaluationAt:new Date(nowMillis()).toISOString(),cursor:null,batch:0,
      pendingReceipt:null,reachedEnd:false,counts:emptyCounts()}:old;
    if(nowMillis()>=deadline)throw new Stop('TIME_BUDGET');
    const lease={owner,fence,until:nowMillis()+leaseMillis};
    tx.set(progress,{...p,authorizationEpoch:epoch,leaseSequence:fence,lease});
    tx.set(inv,{schemaVersion:2,kind:'R04_AUDIT_INVOCATION',eventId,runId,owner,fence,authorizationEpoch:epoch,
      state:'RUNNING',startedAt:new Date(nowMillis()).toISOString(),attempt:(i.data()?.attempt||0)+1});
    return {state:'CLAIMED',runId,owner,fence,epoch,deadline,invocation:inv.path,startBatch:p.batch};
  });}
  async function batch(token){return transaction(async tx=>{
    const p=await guarded(tx,token);
    if(p.pendingReceipt)return {state:'VERIFY_PENDING',receipt:p.pendingReceipt};
    if(p.reachedEnd)return {state:'END'};
    let q=db.collection('bitacora').orderBy('__name__').limit(batchSize);if(p.cursor)q=q.startAfter(p.cursor);
    const page=await tx.get(q),planned=[];
    // All reads precede all writes, including authority evidence and children.
    for(const row of page.docs){const data=row.data(),deadline=auditDeadline(data.createdAt),minimal=minimalAudit(data,row.id);
      const item={id:row.id,beforeVersion:{seconds:row.updateTime.seconds,nanoseconds:row.updateTime.nanoseconds},retainUntil:deadline};let authority;
      if(data.module==='usuarios'&&['deleteUser','revokeDelegation','suspendDelegation'].includes(data.action)&&data.changes?.some?.(x=>x.before||x.after)){
        const ref=db.doc('operaciones_seguridad/'+row.id),receipt=(await tx.get(ref)).data();
        if(!receipt||receipt.result?.action!==data.action||receipt.result?.targetId!==data.entityId||receipt.createdAt!==data.createdAt)item.code='AUTHORITY_RECEIPT_UNVERIFIED';
        else if(!receipt.authorityChanges)authority={ref,changes:data.changes};
      }
      const expired=deadline&&Date.parse(p.evaluationAt)>=Date.parse(deadline);
      if(expired&&!item.code&&(await row.ref.listCollections()).length)item.code='UNCLASSIFIED_CHILDREN';
      let write=null;
      if(item.code)item.state='BLOCKED';
      else if(expired){item.state='DELETE_COMMITTED';write='delete';}
      else{
        item.afterHash=changeDigest(minimal);write=changeDigest(data)===item.afterHash?null:'minimal';
        item.state=deadline?(write?'MINIMIZED':'UNCHANGED'):'BLOCKED';if(!deadline)item.code='EVENT_DATE_UNVERIFIED';
      }
      planned.push({item,ref:row.ref,write,minimal,authority});
    }
    // Reads/retries may outlive a lease or budget. Never commit such an attempt.
    fenced(p,token);
    const counts={...p.counts};
    for(const x of planned){counts.scanned++;if(x.write==='delete'){tx.delete(x.ref);counts.deleteCommitted++;}
      else if(x.write==='minimal'){tx.set(x.ref,x.minimal);counts.minimized++;}
      if(x.item.state==='UNCHANGED')counts.unchanged++;if(x.item.state==='BLOCKED')counts.blocked++;
      if(x.authority)tx.update(x.authority.ref,{authorityChanges:x.authority.changes});
    }
    const receipt=db.doc('operaciones_r04/audit_batch_'+p.runId+'_'+(p.batch+1));
    tx.create(receipt,{schemaVersion:2,kind:'R04_AUDIT_BATCH',runId:p.runId,batch:p.batch+1,owner:token.owner,fence:token.fence,
      authorizationEpoch:token.epoch,state:'COMMITTED',committedAt:new Date(nowMillis()).toISOString(),
      items:planned.map(x=>({...x.item,written:x.write!==null})),cursorBefore:p.cursor,cursorAfter:page.docs.at(-1)?.id||p.cursor});
    tx.update(progress,{cursor:page.docs.at(-1)?.id||p.cursor,batch:p.batch+1,pendingReceipt:receipt.path,reachedEnd:page.size<batchSize,counts});
    return {state:'COMMITTED',receipt:receipt.path,items:planned.length};
  });}
  async function verify(token){return transaction(async tx=>{
    const p=await guarded(tx,token);if(!p.pendingReceipt)return {state:'NO_PENDING_RECEIPT'};
    const ref=db.doc(p.pendingReceipt),receipt=(await tx.get(ref)).data();
    if(!receipt||receipt.runId!==p.runId||receipt.state!=='COMMITTED')throw new Stop('RECEIPT_MISMATCH');
    const affected=receipt.items.filter(x=>x.written),docs=affected.length?await tx.getAll(...affected.map(x=>db.doc('bitacora/'+x.id))):[];
    const discrepancies=[];let deleted=0;
    for(let i=0;i<affected.length;i++){const item=affected[i],s=docs[i];
      if(item.state==='DELETE_COMMITTED'){if(s.exists)discrepancies.push({id:item.id,code:'PRESENT_AFTER_DELETE'});else deleted++;}
      else if(!s.exists||changeDigest(s.data())!==item.afterHash)discrepancies.push({id:item.id,code:'MINIMIZATION_POSTCHECK_CHANGED'});
    }
    fenced(p,token);
    if(discrepancies.length){tx.update(ref,{state:'DISCREPANCY',discrepancies});tx.update(progress,{state:'DISCREPANCY',lease:null});return {state:'DISCREPANCY',receipt:ref.path,discrepancies};}
    tx.update(ref,{state:'VERIFIED',verifiedAt:new Date(nowMillis()).toISOString(),deletedVerified:deleted});
    tx.update(progress,{pendingReceipt:null,'counts.deleteVerified':p.counts.deleteVerified+deleted});
    return {state:'VERIFIED',receipt:ref.path,deletedVerified:deleted};
  });}
  async function finish(token){return transaction(async tx=>{
    const p=await guarded(tx,token),complete=p.reachedEnd&&!p.pendingReceipt;
    const result={state:complete?(p.counts.blocked?'COMPLETE_WITH_BLOCKERS':'COMPLETE'):'CONTINUE',runId:p.runId,batch:p.batch,counts:p.counts,pendingReceipt:p.pendingReceipt};
    tx.update(progress,{lease:null,...(complete?{state:'COMPLETE',completedAt:new Date(nowMillis()).toISOString(),nextRunAt:nextDaily(nowMillis())}:{})});
    tx.update(db.doc(token.invocation),{state:'COMPLETED',finishedAt:new Date(nowMillis()).toISOString(),result});return result;
  });}
  async function run({eventId,invocationId=randomUUID()}={}){
    if(typeof eventId!=='string'||!eventId||eventId.length>600)throw Error('AUDIT_EVENT_ID_REQUIRED');
    let token;
    try{
      token=await claim(eventId,invocationId,nowMillis()+budgetMillis);if(token.state!=='CLAIMED')return token;
      for(let n=0;n<maxBatches;n++){
        const verified=await verify(token);onProgress(verified);if(verified.state==='DISCREPANCY')return verified;
        if(nowMillis()>=token.deadline-3000)break;
        await beforeBatch({token});const committed=await batch(token);onProgress(committed);
        if(committed.state==='END')break;
        await afterCommit(committed);
        const checked=await verify(token);onProgress(checked);if(checked.state==='DISCREPANCY')return checked;
      }
      return await finish(token);
    }catch(e){
      if(e instanceof Stop)return {state:e.code,runId:token?.runId||null,invocation:token?.invocation||null};
      // Lost acknowledgements retain the lease and atomic continuation. A future
      // owner verifies the committed receipt rather than repeating its effects.
      throw e;
    }
  }
  return {run};
}
module.exports={createAuditRetention,CONTROL,PROGRESS,nextDaily};
