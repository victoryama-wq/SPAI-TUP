'use strict';
const {randomUUID}=require('node:crypto');
const {valid}=require('./firebase-custody');
const FENCE='r04_control/release-policy';
function createCycleGateway(source,{onFinish}={}){
 const prefix=source.namespace+'/documents/';
 async function commit(fence,state,creates,removals,updates=[],authorizations=[]){
  valid(fence?.path===FENCE&&fence.updateTime&&['LOCKED','FINISHED'].includes(state),'R04_FENCE_REQUIRED');
  const p=fence.fields;
  valid(p?.state?.stringValue==='READY'&&p?.r04?.mapValue?.fields?.cycles?.booleanValue===true,'R04_NOT_ACTIVATED');
  valid(creates.every(r=>/^(r04_control\/c05-(job|receipt)-|ciclos_retirados\/(code_|id_))[^/]+$/.test(r.path))&&
   updates.every(r=>/^r04_control\/c05-job-[^/]+$/.test(r.path))&&
   removals.every(r=>r.updateTime&&!r.path.startsWith('r04_control/'))&&removals.length<=4&&
   authorizations.length===1&&authorizations.every(r=>/^usuarios\/[^/]+$/.test(r.path)&&r.updateTime),'R04_RETIREMENT_BATCH_INVALID');
  const write=(r,currentDocument)=>({update:{name:prefix+r.path,fields:r.fields},currentDocument});
  const extras=state==='FINISHED'&&onFinish?await onFinish(creates,updates):[];
  const writes=[
   write({path:FENCE,fields:{...p,retirementState:{stringValue:state},retirementPhase:state==='FINISHED'?{nullValue:null}:{stringValue:'RETIRING'},token:{stringValue:randomUUID()},
    ...(state==='LOCKED'&&p.retirementState?.stringValue!=='LOCKED'?{securityReductions:{arrayValue:{values:[]}}}:{})}},{updateTime:fence.updateTime}),
   ...authorizations.map(r=>({verify:prefix+r.path,currentDocument:{updateTime:r.updateTime}})),
   ...creates.map(r=>write(r,{exists:false})),...updates.map(r=>write(r,{updateTime:r.updateTime})),
   ...removals.map(r=>({delete:prefix+r.path,currentDocument:{updateTime:r.updateTime}})),...extras
  ];
  try{return await source.request(':commit','POST',{writes});}catch(e){
   const status=e.response?.data?.error?.status;
   if(['ABORTED','ALREADY_EXISTS','FAILED_PRECONDITION'].includes(status))e.code='FIRESTORE_'+status;
   throw e;
  }
 }
 return {read:source,commit};
}
module.exports={createCycleGateway};
