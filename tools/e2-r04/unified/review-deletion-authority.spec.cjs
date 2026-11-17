'use strict';
// Real service and authority policy. Read-only in-memory transaction double; no Firebase client.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createR04Service}=require('../../../functions/r04/service');
const rows={
 'r04_control/release-policy':{schemaVersion:1,state:'READY',protectedCatalogs:true,retirementState:'OPEN'},
 'usuarios/fixture-systems':{name:'Sistemas ficticio',role:'Auxiliar de Sistemas',baseRole:'ADMIN_GENERAL',status:'Activo',permissionSchemaVersion:2},
 'asignaciones/fixture-review':{moodleId:'FICTICIO-REVISION',cycle:'29-2',program:'LIC',status:'EN_REVISION',revision:2,sourceAssignmentId:''}
};
const writes=[],reads=[],db={projectId:'demo-spai-tup',doc:p=>({path:p,id:p.split('/').at(-1)})};
db.runTransaction=async fn=>fn({get:async ref=>{reads.push(ref.path);return {id:ref.id,ref,exists:Object.hasOwn(rows,ref.path),data:()=>structuredClone(rows[ref.path])};},
 set:(...a)=>{writes.push(a);throw Error('Unexpected write');},create:(...a)=>{writes.push(a);throw Error('Unexpected write');},update:(...a)=>{writes.push(a);throw Error('Unexpected write');},delete:(...a)=>{writes.push(a);throw Error('Unexpected write');}});
(async()=>{
 const service=createR04Service(db),cases=[];
 for(const [action,expected] of [['r04.delete.request',/Requiere Coordinación autorizada/],['r04.delete.loaded',/Cargado en Moodle/],['r04.delete.capture',/captura/i]]){
  await assert.rejects(service.execute({uid:'fixture-systems'},{action,operationId:action.replaceAll('.','-'),targetId:'fixture-review',expectedRevision:2,reason:'Comprobación ficticia sin efectos',payload:action==='r04.delete.request'?{}:{confirmed:true,expectedCycleRevision:1}}),expected);
  cases.push({action,status:'PASS',result:'Rejected by unchanged service before effects'});
 }
 assert.deepEqual(writes,[]);
 const out=path.resolve(process.argv[2]);fs.mkdirSync(path.dirname(out),{recursive:true});
 fs.writeFileSync(out,JSON.stringify({at:new Date().toISOString(),executor:'Codex',cases,reads,writes:0,firebaseAccessed:false,humanAcceptance:false},null,2)+'\n');console.log(JSON.stringify(cases));
})().catch(e=>{console.error(e);process.exitCode=1;});
