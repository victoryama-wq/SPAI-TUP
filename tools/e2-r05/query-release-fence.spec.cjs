'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'../..');
const cases=[
 ['grupos','group-page','createGroupPage',{}],
 ['asignaturas','subject-page','createSubjectPage',{}],
 ['docentes','teacher-page','createTeacherPage',{}],
 ...['nomenclaturas','categorias','plantillas'].map(kind=>[kind,'catalog-page','createCatalogPage',{kind}]),
 ['bitacora','audit-page','createAuditPage',{}],
];
// Real query factories, policy and retirement fence, with a recording in-memory
// transaction boundary. This does not claim Firestore concurrency/index coverage.
function boundary({locked=false,denied=false,ambiguous=false,unprepared=false}={}){
 const reads=[];
 const query=(collection,aggregate=false)=>({collection,aggregate,
  where(){return this;},orderBy(){return this;},startAfter(){return this;},limit(){return this;},
  count(){return query(collection,true);}});
 const db={doc:p=>({path:p}),collection:p=>query(p),async runTransaction(operation){
  return operation({async get(ref){
   reads.push(ref.path??ref.collection);
   if(ref.path==='r04_control/c05-laboratory-fence')return {exists:ambiguous,data:()=>({state:'FINISHED'})};
   if(ref.path==='r04_control/release-policy')return {exists:true,ref,data:()=>({schemaVersion:1,state:unprepared?'DRAFT':'READY',protectedCatalogs:true,retirementState:locked?'LOCKED':'OPEN'})};
   if(ref.path==='usuarios/ficticio')return {exists:true,data:()=>({authUid:'ficticio',permissionSchemaVersion:2,status:denied?'Inactivo':'Activo',baseRole:'ADMIN_GENERAL',name:'Usuario ficticio'})};
   if(ref.path==='configuracion/moodle_catalogo_plantillas')return {exists:false};
   if(ref.collection)return ref.aggregate?{data:()=>({count:0})}:{docs:[],size:0};
   throw Error('Unexpected read: '+ref.path);
  },create(){throw Error('Unexpected write');},set(){throw Error('Unexpected write');},update(){throw Error('Unexpected write');},delete(){throw Error('Unexpected delete');}});
 }};
 return {db,reads};
}
(async()=>{
 const results=[];
 for(const [name,file,factory,input] of cases){
  for(const scenario of ['LOCKED','READY','REVOKED','AMBIGUOUS','UNPREPARED']){
   const {db,reads}=boundary({locked:scenario==='LOCKED',denied:scenario==='REVOKED',ambiguous:scenario==='AMBIGUOUS',unprepared:scenario==='UNPREPARED'});
   const service=require(path.join(root,'functions/r05',file+'.js'))[factory](db,{documentId:()=> '__name__'});
   try{
    if(scenario==='READY'){
     const result=await service({uid:'ficticio'},input);
     assert.deepEqual(result.rows,[]);assert.equal(result.total,0);assert.equal(result.next,null);
    }else{
     const code={LOCKED:'RETIRO_EN_CURSO',AMBIGUOUS:'CONFIGURACION_AMBIGUA',UNPREPARED:'PUBLICACION_NO_PREPARADA'}[scenario];
     await assert.rejects(()=>service({uid:'ficticio'},input),error=>scenario==='REVOKED'?error.code==='permission-denied':error.code==='failed-precondition'&&error.message.includes(code));
     assert(reads.every(p=>p.startsWith('r04_control/')||scenario==='REVOKED'&&p==='usuarios/ficticio'),'Read academic data after blocked control/authority');
    }
    results.push({name,scenario,state:'PASS',reads});
   }catch(error){results.push({name,scenario,state:'FAIL',message:error.message,reads});}
  }
 }
 const report={generatedAt:new Date().toISOString(),scope:'R05 query factories + current R04 read fence; recording transaction double, fictitious data only',results,
  passed:results.filter(r=>r.state==='PASS').length,failed:results.filter(r=>r.state==='FAIL').length,
  firebaseAccess:false,realDataWrites:0,serversStarted:0,port4225Accessed:false,repeatedR04Suites:0};
 if(process.argv[2]){const out=path.resolve(process.argv[2]);fs.mkdirSync(path.dirname(out),{recursive:true});fs.writeFileSync(out,JSON.stringify(report,null,2)+'\n');}
 console.log(JSON.stringify({passed:report.passed,failed:report.failed,failures:results.filter(r=>r.state==='FAIL').map(r=>({name:r.name,scenario:r.scenario}))}));
 if(report.failed)process.exitCode=1;
})().catch(error=>{console.error(error);process.exitCode=1;});
