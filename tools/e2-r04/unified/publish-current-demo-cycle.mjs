import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {publishRetiredArchive} from './publish-retired-archive.mjs';
const runtime='C:/Users/Lizett Mendez/Documents/Codex/2026-09-11/yaml-continuemos-el-proyecto-spai-tup/verificacion-4225-b126feeea24e41588497ae9904666c8f/runtime';
const root=runtime+'/.local/unified-working/working-copy';
const folder=root+'/operator/operator-artifacts/plan-XEnzQ6';
const manifest=JSON.parse(await readFile(folder+'/manifiesto.json','utf8'));
if(manifest.planId!=='plan-XEnzQ6'||manifest.cycle?.id!=='demo-26-2'||manifest.cycle?.code!=='26-2')throw Error('Plan de demo inesperado');
const req=createRequire(runtime+'/functions/package.json');
const {initializeApp,deleteApp}=req('firebase-admin/app'),{getFirestore}=req('firebase-admin/firestore');
process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:60080';
const app=initializeApp({projectId:'demo-spai-tup'},'publish-cycle-26-2');
try{
  const db=getFirestore(app),marker=(await db.doc('ciclos_retirados/id_demo-26-2').get()).data();
  if(!marker||marker.code!=='26-2')throw Error('Falta el marcador del ciclo retirado.');
  const job=(await db.doc('r04_control/c05-laboratory-job-'+marker.jobId).get()).data();
  if(job?.status!=='COMPLETADO'||job.planId!==manifest.planId||job.planSha!==marker.planSha)throw Error('Trabajo no finalizado o manifiesto distinto.');
  const result=await publishRetiredArchive({folder,manifest},root+'/custody');
  if(result.planSha!==marker.planSha||result.copySha!==marker.copySha)throw Error('Huellas distintas del marcador.');
  const {loadRetiredArchive}=req(runtime+'/functions/r04/retired-cycle-artifact.js');
  const archive=await loadRetiredArchive(resolve(root,'custody'),marker,job);
  console.log(JSON.stringify({cycle:marker.code,plan:job.planId,groups:archive.groups.length,assignments:archive.assignments.length,published:true}));
}finally{await deleteApp(app);}
