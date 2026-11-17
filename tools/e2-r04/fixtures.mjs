import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {root,config,localEnvironment,accounts,password} from '../local/config.mjs';
import {fixtures} from '../local/fixtures.mjs';
if(process.env.SPAI_LOCAL_TEST_SLOT!=='r04-revision'||config.firestore!==24080)throw Error('Sólo R04 aislada.');
Object.assign(process.env,localEnvironment());
const require=createRequire(resolve(root,'functions/package.json')),admin=require('firebase-admin'),app=admin.initializeApp({projectId:'demo-spai-tup'},'r04-fixtures'),db=app.firestore();
try{
 const hub=await fetch('http://127.0.0.1:20400/emulators').then(r=>r.json());if(hub.firestore?.port!==24080||hub.auth?.port!==25099)throw Error('Hub incorrecto.');
 if((await db.listCollections()).length||(await app.auth().listUsers(1)).users.length)throw Error('No se reemplazan fixtures de una instancia no vacía.');
 const docs=fixtures().filter(x=>!['26-3','27-2'].some(c=>x.path.includes(c)||x.data.cycle===c||x.data.cycleCode===c));
 const base=docs.find(x=>x.path==='asignaciones/demo-asignacion-a').data;
 for(const [key,n] of [['r04-revision-a','701'],['r04-revision-b','702'],['r04-revision-c','703']])docs.push({path:'asignaciones/'+key,data:{...base,moodleId:n,normalizedMoodleId:n,status:'EN_REVISION',revision:1,shared:false,sharedGroups:[],sharedPrograms:[],sourceAssignmentId:'',assignmentType:'REGULAR',versionConciliacionMoodle:0}});
 const aux=docs.find(x=>x.path==='usuarios/demo-auxiliar');
 aux.data={...aux.data,delegationId:'r04-delegacion',permissions:Object.fromEntries(Object.keys(aux.data.permissions).map(k=>[k,'EDIT'])),scope:{programs:['*'],cycles:['*'],teachers:['*'],fields:['*']},capabilities:['RESOLVE_ASSIGNMENT_DELETION','CONFIRM_MOODLE_UPDATE']};
 docs.push({path:'delegaciones/r04-delegacion',data:{id:'r04-delegacion',userId:'demo-auxiliar',status:'ACTIVE',permissions:aux.data.permissions,scope:aux.data.scope,capabilities:aux.data.capabilities,expiresAtMillis:Date.now()+7*86400000,grantedBy:'demo-sistemas'}});
 docs.push({path:'demo_escenario/r04',data:{scenario:'r04-revision',synthetic:true,createdAt:new Date().toISOString()}});
 await db.runTransaction(async tx=>{for(const d of docs)tx.set(db.doc(d.path),d.data);});
 for(const a of accounts)await app.auth().createUser({uid:a.uid,email:a.email,displayName:a.name,password,emailVerified:true});
 await require('./cycles/service').createCycleService(db).inspect({uid:'demo-sistemas'});
 console.log(JSON.stringify({scenario:'r04-revision',documents:docs.length,accounts:accounts.length,review:['701','702','703']}));
}finally{await app.delete();}
