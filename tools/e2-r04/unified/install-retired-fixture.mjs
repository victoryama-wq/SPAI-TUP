// Explicitly creates only a NEW local demo fixture. Existing records and
// custody files are never overwritten. Requires a verified checkpoint first.
import {readFile,mkdir,copyFile,writeFile} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join,resolve} from 'node:path';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
const source=resolve(process.argv[2]||''),checkpoint=resolve(process.argv[3]||'');
const base='C:/Users/Lizett Mendez/Documents/Codex/2026-09-11/yaml-continuemos-el-proyecto-spai-tup/verificacion-4225-b126feeea24e41588497ae9904666c8f/runtime';
const root=resolve(base,'.local/unified-working/working-copy/custody');
if(!source.includes('r04-new-fixture-')||!checkpoint.startsWith(resolve(base,'saves')+'\\'))throw Error('EXPLICIT_FIXTURE_AND_CHECKPOINT_REQUIRED');
const checkpointRecord=JSON.parse(await readFile(join(checkpoint,'checkpoint.json'),'utf8'));
if(checkpointRecord.sqliteIntegrity!=='ok'||Object.keys(checkpointRecord.files||{}).length<3)throw Error('CHECKPOINT_INVALIDO');
const fixture=JSON.parse(await readFile(source,'utf8')),{marker:m,job,folder:sourceFolder}=fixture;
if(!/^fixture-r04-cycle-[a-z0-9-]{8,80}$/.test(m.id)||!['90-1','90-2','90-4','90-5'].includes(m.code)||m.fixtureOwner!=='R04_4225_NEW_FIXTURE')throw Error('FIXTURE_INVALID');
const require=createRequire(resolve(base,'functions/package.json'));
const {loadRetiredArchive}=require('./r04/retired-cycle-artifact');
const {initializeApp,deleteApp}=require('firebase-admin/app'),{getFirestore}=require('firebase-admin/firestore');
process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:60080';process.env.FIREBASE_AUTH_EMULATOR_HOST='127.0.0.1:61099';
const app=initializeApp({projectId:'demo-spai-tup'},'fixture-install-'+randomUUID()),db=getFirestore(app);
try{
  const refs=[db.doc('ciclos_retirados/id_'+m.id),db.doc('ciclos_retirados/code_'+m.code),db.doc('r04_control/c05-laboratory-job-'+m.jobId)];
  const [oldId,oldCode,oldJob,live]=await Promise.all([...refs.map(r=>r.get()),db.collection('ciclos').where('code','==',m.code).limit(1).get()]);
  if(oldId.exists||oldCode.exists||oldJob.exists||!live.empty)throw Error('FIXTURE_COLLISION_NO_OVERWRITE');
  const folder=join(root,m.planSha);await mkdir(folder);
  for(const file of ['copia.json','manifiesto.json'])await copyFile(join(sourceFolder,file),join(folder,file),constants.COPYFILE_EXCL);
  await writeFile(join(folder,'r04-fixture-owner.json'),JSON.stringify({type:'R04_4225_NEW_FIXTURE',cycleId:m.id,planSha:m.planSha,copySha:m.copySha}),{flag:'wx'});
  const archive=await loadRetiredArchive(root,m,job);
  if(archive.copyInventory.blockers.length||archive.copyInventory.members.length||!archive.groups.length||!archive.assignments.length)throw Error('FIXTURE_NO_ES_APTO');
  await db.runTransaction(async tx=>{
    const [idSnap,codeSnap,jobSnap,liveSnap]=await Promise.all([...refs.map(r=>tx.get(r)),tx.get(db.collection('ciclos').where('code','==',m.code).limit(1))]);
    if(idSnap.exists||codeSnap.exists||jobSnap.exists||!liveSnap.empty)throw Error('FIXTURE_COLLISION_NO_OVERWRITE');
    tx.create(refs[0],m);tx.create(refs[1],m);tx.create(refs[2],job);
  });
  console.log(JSON.stringify({cycleId:m.id,code:m.code,groups:archive.groups.length,assignments:archive.assignments.length,fixtureOnly:true}));
}finally{await deleteApp(app);}
