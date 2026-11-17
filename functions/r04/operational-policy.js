'use strict';
const P=require('../security/policy');
const PROJECT='spai-6ef68';
// Absence/default never activates an operational worker. Local tests may inject
// this dependency; the actual export only accepts the institutional namespace.
async function operationalPolicy(db,capability,tx){
 P.assert(db.projectId===PROJECT&&!process.env.FIRESTORE_EMULATOR_HOST,'R04_INSTITUTIONAL_CONTEXT_REQUIRED','failed-precondition');
 const ref=db.doc('r04_control/release-policy'),snap=await (tx?tx.get(ref):ref.get()),p=snap.data();
 P.assert(p?.schemaVersion===1&&p.state==='READY'&&p.protectedCatalogs===true&&p.r04?.schemaVersion===1&&p.r04[capability]===true,'R04_NOT_ACTIVATED','failed-precondition');
 if(['cycles','copyDeletion'].includes(capability))P.assert(p.r04.bucket==='spai-6ef68-academic-r04','R04_CUSTODY_NOT_CONFIGURED','failed-precondition');
 return p;
}
async function workerEnabled(db,capability){
 const p=(await db.doc('r04_control/release-policy').get()).data();
 if(p?.r04?.[capability]!==true||p?.retirementState==='LOCKED')return false;
 await operationalPolicy(db,capability);return true;
}
module.exports={operationalPolicy,workerEnabled,PROJECT};
