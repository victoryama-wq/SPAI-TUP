'use strict';
const {scanTransaction}=require('../shared/transaction-scan');
const {valid}=require('./firebase-custody');
async function assertNoPackageCopies(tx,db,assignmentId){
 if(db.projectId!=='spai-6ef68')return;
 const plans=await scanTransaction(tx,db.collection('r04_control').orderBy('__name__').startAt('r04-package-').endAt('r04-package-\uf8ff'),{ordered:true});
 for(const row of plans.docs){const p=row.data();
  if(!p.artifactIntent||p.phase==='DELETED')continue;
  valid(Array.isArray(p.members)&&Array.isArray(p.assignmentIds),'R04_PACKAGE_MEMBERS_UNKNOWN');
  valid(!p.assignmentIds.includes(assignmentId),'CYCLE_PACKAGE_CONTAINS_ASSIGNMENT');
 }
}
module.exports={assertNoPackageCopies};
