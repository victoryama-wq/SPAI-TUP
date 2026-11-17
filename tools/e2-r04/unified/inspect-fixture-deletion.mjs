import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
const runtime='C:/Users/Lizett Mendez/Documents/Codex/2026-09-11/yaml-continuemos-el-proyecto-spai-tup/verificacion-4225-b126feeea24e41588497ae9904666c8f/runtime';
const req=createRequire(runtime+'/functions/package.json');
const {initializeApp,deleteApp}=req('firebase-admin/app'),{getFirestore}=req('firebase-admin/firestore');
process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:60080';
const app=initializeApp({projectId:'demo-spai-tup'},'inspect-fixture-'+randomUUID()),db=getFirestore(app);
try{const snap=await db.collection('r04_fixture_cycle_deletions').where('cycleId','==','fixture-r04-cycle-07eed833-0684-40e1-9d66-3919f65f41c4').get();
console.log(JSON.stringify(snap.docs.map(d=>({id:d.id,cycleId:d.data().cycleId,status:d.data().status}))));}finally{await deleteApp(app);}
