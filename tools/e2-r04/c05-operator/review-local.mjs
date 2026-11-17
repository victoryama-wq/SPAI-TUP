// Review only: a fresh, owned fixture laboratory on the existing review URL.
// Never imports, resets, starts or alters the accepted 4225 dataset/checkpoint.
import {createRequire} from 'node:module';
import {mkdir,mkdtemp,writeFile,readFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:net';
import {root,withFirestoreLab} from '../c05-plan/firestore-lab.mjs';
import {scenario,principal,row,profile} from '../c05-plan/fixtures.mjs';
import {createRetirementOperator} from './service.mjs';
import {callableServer,staticServer,listen} from './http.mjs';
import {sourceVersion} from '../../release-review/source-version.mjs';

const require=createRequire(resolve(root,'package.json'));
const fr=createRequire(resolve(root,'functions/package.json'));
const admin=fr('firebase-admin'),{getFirestore}=fr('firebase-admin/firestore');
const {createSecurityService}=fr('./security/service');
const {createCycleService}=fr('./cycles/service');
const P=fr('./security/policy');
const project='demo-spai-r04-c05-plan-source';
const url='http://127.0.0.1:4225';
const build=resolve(root,'.local/l03-review-build-20261111/browser');
await readFile(join(build,'index.html'));
for(const port of [4225,21001,25099]){
  const probe=createServer();
  await new Promise((ok,no)=>{probe.once('error',no);probe.listen(port,'127.0.0.1',ok)});
  await new Promise(ok=>probe.close(ok));
}
const parent=resolve(root,'.local/l03-review');await mkdir(parent,{recursive:true});
const folder=await mkdtemp(join(parent,'review-'));
const version=sourceVersion(root),compilation='l03-systems-local-'+version.applicationFingerprint.slice(0,12);
await writeFile(join(folder,'source-version.json'),JSON.stringify(version,null,2),{flag:'wx'});
Object.assign(process.env,{FIRESTORE_EMULATOR_HOST:'127.0.0.1:24080',FIREBASE_AUTH_EMULATOR_HOST:'127.0.0.1:25099',SPAI_LOCAL_MODE:'true'});
console.log(JSON.stringify({state:'STARTING',url,folder,compilation}));

await withFirestoreLab(folder,async lab=>{
  const {AuthEmulator}=require('firebase-tools/lib/emulator/auth');
  const emulator=new AuthEmulator({host:'127.0.0.1',port:25099,projectId:project,singleProjectMode:'Error'});
  let app,http,fn,timer;
  try{
    await emulator.start();
    app=admin.initializeApp({projectId:project},'l03-review-'+randomUUID());
    const accounts=[
      {uid:principal.uid,email:'sistemas.l03@example.invalid',name:'Sistemas L03 DEMO'},
      {uid:'auxiliar-ficticio',email:'auxiliar.l03@example.invalid',name:'Sistemas 2 L03 DEMO'},
    ];
    for(const a of accounts)await app.auth().createUser({uid:a.uid,email:a.email,displayName:a.name,password:'Demo-only-2026!'});
    const source=lab.retirementSource('(default)'),db=getFirestore(app);
    const profiles={
      [principal.uid]:{...profile,...accounts[0],role:'Sistemas',revision:0,assignedPrograms:['*'],area:'Sistemas'},
      'auxiliar-ficticio':{...profile,...accounts[1],authUid:'auxiliar-ficticio',baseRole:'ADMIN_OPERATIVO',role:'Auxiliar de Sistemas',delegationId:'aux-ficticia',revision:0,assignedPrograms:['ADM'],area:'Sistemas'},
      'coord-ficticio':{...profile,authUid:'coord-ficticio',name:'Coordinación ficticia',email:'coordinacion.l03@example.invalid',role:'Coordinación Académica',baseRole:'COORDINACION_ACADEMICA',revision:0,assignedPrograms:['ADM']},
      'inactivo-ficticio':{...profile,authUid:'inactivo-ficticio',name:'Sistemas inactivo DEMO',email:'inactivo.l03@example.invalid',role:'Sistemas',status:'Inactivo',revision:0,assignedPrograms:['*']},
    };
    for(const u of Object.values(profiles)){
      const access=P.effective(u,null);
      Object.assign(u,{permissions:access.permissions,basePermissions:access.permissions,scope:access.scope,baseScope:access.scope,capabilities:access.capabilities,baseCapabilities:access.capabilities,access:Object.fromEntries(P.MODULES.map(k=>[k,access.permissions[k]!=='NONE']))});
    }
    await source.fixtures.write(scenario(source.read.namespace).map(r=>r.path.startsWith('usuarios/')?row(r.path,profiles[r.path.split('/')[1]]):r));
    const security=createSecurityService(db),cycles=createCycleService(db);
    // Explicit conversion of this NEW fixture only. No login alias grants access.
    const conversion=await security.execute(principal,{action:'unifySystems',targetId:'auxiliar-ficticio',expectedRevision:0,operationId:randomUUID(),confirm:true,reason:'Unificación aprobada de cuenta ficticia para revisión local; conserva identidad e historial.'});
    await writeFile(join(folder,'fixture-unification.json'),JSON.stringify(conversion,null,2),{flag:'wx'});
    const operator=await createRetirementOperator({source,destination:name=>lab.target(name).destination,folder:join(folder,'operator'),version});
    const calls=[];
    fn=await listen(callableServer({auth:app.auth(),operator,cycleContext:a=>cycles.inspect(a),calls,reviewOrigin:url,handlers:{
      securityDirectory:a=>security.list(a),securityCommand:(a,d)=>security.execute(a,d),cycleCommand:(a,d)=>cycles.execute(a,d),
    }}),21001);
    const metadata={state:'READY',url,pid:process.pid,project,folder,build,head:version.head,applicationFingerprint:version.applicationFingerprint,compilation,
      emulators:{auth:25099,firestore:24080,restoreDestination:26080,functions:21001},
      fixtureOnly:true,acceptedDataModified:false,acceptedCheckpoint:'.local/unified/checkpoints/2026-11-10T22-59-27-365Z-NsppwJ',
      scope:['Usuarios — unificación en Sistemas','Ciclos — operador L03 local'],startedAt:new Date().toISOString()};
    await writeFile(join(build,'l03-review.json'),JSON.stringify(metadata,null,2));
    http=await listen(staticServer(build),4225);
    await writeFile(join(parent,'running.json'),JSON.stringify(metadata,null,2));
    await writeFile(join(folder,'running.json'),JSON.stringify(metadata,null,2),{flag:'wx'});
    let saving=false;
    const checkpoint=async()=>{
      if(saving)return;saving=true;
      try{
        const snapshot=await source.read.scan();
        await writeFile(join(folder,'fixture-checkpoint.json'),JSON.stringify({savedAt:new Date().toISOString(),...snapshot,calls},null,2));
      }finally{saving=false;}
    };
    await checkpoint();
    timer=setInterval(()=>checkpoint().catch(e=>console.error('CHECKPOINT_FAILED',e.message)),30000);
    console.log(JSON.stringify(metadata));
    await new Promise(ok=>{process.once('SIGINT',ok);process.once('SIGTERM',ok)});
    clearInterval(timer);await checkpoint();
  }finally{
    clearInterval(timer);
    for(const server of [http,fn])if(server){server.closeAllConnections();await new Promise(ok=>server.close(ok));}
    await app?.delete();await emulator.stop();
  }
},{realRules:true,ports:[24080,24081,26080,26081]});
