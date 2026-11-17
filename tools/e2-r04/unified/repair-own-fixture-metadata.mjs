// Corrects only the administrative metadata created by our earlier 90-1
// test, preserving its full receipt and audit record. No academic data or
// archived user files are touched.
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
const runtime='C:/Users/Lizett Mendez/Documents/Codex/2026-09-11/yaml-continuemos-el-proyecto-spai-tup/verificacion-4225-b126feeea24e41588497ae9904666c8f/runtime';
const req=createRequire(runtime+'/functions/package.json');
const {initializeApp,deleteApp}=req('firebase-admin/app'),{getFirestore}=req('firebase-admin/firestore'),C=req('./r04/copy-coordination');
process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:60080';
const app=initializeApp({projectId:'demo-spai-tup'},'repair-own-fixture-'+randomUUID()),db=getFirestore(app);
const operationId='fixture-r04-delete-b0ba324e-973f-4f59-a118-097f7566df98',cycleId='fixture-r04-cycle-07eed833-0684-40e1-9d66-3919f65f41c4';
try{await db.runTransaction(async tx=>{
  const old=db.doc('r04_fixture_cycle_deletions/'+operationId),next=db.doc('r04_control/cycle-delete-'+operationId);
  const [snap,dest,cycle,audit]=await Promise.all([tx.get(old),tx.get(next),tx.get(db.doc('ciclos_retirados/id_'+cycleId)),tx.get(db.doc('bitacora/'+operationId))]);
  const data=snap.data();if(!data||data.cycleId!==cycleId||data.operationId!==operationId||data.status!=='VERIFICADO'||cycle.exists||!audit.exists||dest.exists)throw Error('FIXTURE_IDENTITY_MISMATCH');
  const gateRef=db.doc(C.COL.gates+'/'+C.copyIdForCycle(data.marker)),gate=(await tx.get(gateRef)).data();
  if(!gate||gate.admission!=='CLOSED'||gate.owner!==operationId)throw Error('FIXTURE_GATE_MISMATCH');
  tx.create(next,data);tx.set(gateRef,{...gate,admission:'OPEN',owner:null,epoch:gate.epoch+1});tx.delete(old);
});console.log(JSON.stringify({status:'PASS',cycleId,receiptPreserved:true,auditPreserved:true}));}finally{await deleteApp(app);}
