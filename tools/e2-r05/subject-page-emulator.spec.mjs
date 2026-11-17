import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,mkdtemp} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {withFirestoreLab} from '../e2-r04/c05-plan/firestore-lab.mjs';
const root=resolve(import.meta.dirname,'../..');
const admin=createRequire(resolve(root,'../SPAI-TUP-R04-RAT04-03-INTEGRACION/functions/package.json'))('firebase-admin');
const {createSubjectPage}=createRequire(import.meta.url)('../../functions/r05/subject-page.js');
const parent=resolve(root,'.local/r05-subject-page-lab');await mkdir(parent,{recursive:true});const folder=await mkdtemp(join(parent,'run-'));let app;
try{await withFirestoreLab(folder,async lab=>{
 assert.notEqual(lab.ports.origin,4225);assert.notEqual(lab.ports.target,4225);process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:'+lab.ports.origin;
 app=admin.initializeApp({projectId:'demo-spai-r04-c05-plan-source'},'r05-subject-page-'+Date.now());const db=app.firestore();
 await db.doc('usuarios/systems').set({authUid:'systems',status:'Activo',permissionSchemaVersion:2,baseRole:'ADMIN_GENERAL',name:'Sistemas ficticio'});
 await db.doc('usuarios/reader').set({authUid:'reader',status:'Activo',permissionSchemaVersion:2,baseRole:'CUSTOM',permissions:{asignaturas:'VIEW'},scope:{programs:['*']}});
 await db.doc('usuarios/denied').set({authUid:'denied',status:'Activo',permissionSchemaVersion:2,baseRole:'CUSTOM',permissions:{asignaturas:'NONE'},scope:{programs:['*']}});
 for(let i=0;i<7;i++){const id=`A${i}`;await db.doc('asignaturas/'+id).set({subjectId:id,name:`MATERIA ${i}`,status:i%2?'Inactivo':'Activo',updatedAt:'2026-10-01T12:00:00.000Z'});}
 const page=createSubjectPage(db,{documentId:()=>admin.firestore.FieldPath.documentId()});
 await assert.rejects(page({uid:'denied'},{}),e=>e.code==='permission-denied');
 let cursor=null,found=[];do{const result=await page({uid:'systems'},{size:2,...(cursor?{cursor}:{})});assert.equal(result.mode,'INDEXADO');assert.equal(result.total,7);found.push(...result.rows.map(row=>row.id));cursor=result.next;}while(cursor);
 assert.equal(found.length,7);assert.equal(new Set(found).size,7);
 let result=await page({uid:'reader'},{size:2,status:'Inactivo'});assert.equal(result.total,0);assert.deepEqual(result.rows,[]);
 result=await page({uid:'reader'},{size:2});assert.equal(result.total,4);assert(result.rows.every(row=>row.status==='Activo'));
 await assert.rejects(page({uid:'systems'},{size:2,status:'Inactivo',cursor:result.next}),e=>e.code==='invalid-argument');
 await db.doc('asignaturas/legacy').set({subjectId:'legacy',name:'CLÍNICA DEMO',status:'si',createdAt:'2026-09-01T00:00:00.000Z'});
 result=await page({uid:'reader'},{search:'clinica'});assert.equal(result.mode,'COMPATIBILIDAD');assert.equal(result.total,1);assert.equal(result.rows[0].id,'legacy');
 result=await page({uid:'reader'},{size:2});assert.equal(result.total,5);assert(result.rows.every(row=>['Activo','si'].includes(row.status)));
 await db.doc('usuarios/reader').update({status:'Inactivo'});await assert.rejects(page({uid:'reader'},{}),e=>e.code==='permission-denied');
 console.log('subject-page-emulator: PASS (filtros, páginas, conteos, legado y permisos)');
},{realRules:true});}finally{if(app)await app.delete();delete process.env.FIRESTORE_EMULATOR_HOST;}
