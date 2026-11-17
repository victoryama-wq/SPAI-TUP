'use strict';
const {auditDeadline,instant,POLICY}=require('../r04/retention-policy');
const {createHash}=require('node:crypto');
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const changeDigest=v=>createHash('sha256').update(JSON.stringify(canonical(v))).digest('hex');
const scalar=v=>typeof v==='string'||typeof v==='boolean'||typeof v==='number'||v===null;
const pick=(v,keys)=>Object.fromEntries(keys.filter(k=>scalar(v?.[k])&&v[k]!==undefined).map(k=>[k,v[k]]));
// Keep identities, references and outcomes; never a document image or academic payload.
function minimalAudit(value,recordId){
  const out=pick(value,('module action entity entityId assignmentId moodleId actorId actorName actorRole actorArea user reason createdAt operationId cycle cycleId batchId rowNumber source integrity simulation simulated externalVerification requestStatus verificationResult retirementStatus description copyId generation contentHash planSha copySha jobId').split(' '));
  for(const field of ['actor','executor'])if(value[field])out[field]=pick(value[field],['id','uid','name','role','baseRole','area']);
  if(!out.actorId)out.actorId=out.actor?.id||out.actor?.uid||null;
  if(!out.actorName)out.actorName=out.actor?.name||out.user||null;
  if(!out.actorRole&&out.actor?.role)out.actorRole=out.actor.role;
  if(value.verification)out.verification=pick(value.verification,['result','verifiedMoodleId','assignmentId','assignmentRevision','actorId','actorName','at','simulated','declaredLocally']);
  if(value.changes&&Array.isArray(value.changes))out.changes=value.changes.map(c=>({
    ...pick(c,['collection','id']),...(Number.isSafeInteger(c.after?.revision??c.afterRevision)?{afterRevision:c.after?.revision??c.afterRevision}:{})
  }));
  if(value.changes?.some?.(c=>c.before||c.after))out.changeDigest=changeDigest(value.changes);
  else if(typeof value.changeDigest==='string')out.changeDigest=value.changeDigest;
  // H01's outcome/attempt references are evidence, not an assignment snapshot.
  for(const field of ['before','after','metadata','result','authResult'])if(value[field]){
    const entry=pick(value[field],['state','outcome','observation','attemptId','operationId','receiptId','reference','proofHash','generation','archiveHash','verifiedAt','destination','result','code','resource','deletedVersion','cycle','planId','copySha','retiredAt','openedAt','expiresAt','retentionEndsAt','custody']);
    if(Object.keys(entry).length)out[field]=entry;
  }
  if(instant(value.createdAt)!==null)out.createdAt=new Date(instant(value.createdAt)).toISOString();
  if(!out.cycle&&typeof value.metadata?.cycle==='string')out.cycle=value.metadata.cycle;
  out.recordId=recordId;out.auditPolicy=POLICY;out.retainUntil=auditDeadline(value.createdAt);
  if(!out.result)out.result={state:'RECORDED',receiptId:recordId};
  return out;
}
function auditTransaction(tx){
  return new Proxy(tx,{get(target,key){
    if(key==='create'||key==='set')return (ref,value,...rest)=>target[key](ref,ref.parent.path==='bitacora'?minimalAudit(value,ref.id):value,...rest);
    const v=target[key];return typeof v==='function'?v.bind(target):v;
  }});
}
module.exports={minimalAudit,auditTransaction,changeDigest};
