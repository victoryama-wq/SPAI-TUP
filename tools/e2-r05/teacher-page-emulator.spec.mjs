import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,mkdtemp} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {withFirestoreLab} from '../e2-r04/c05-plan/firestore-lab.mjs';
const root=resolve(import.meta.dirname,'../..');
const admin=createRequire(resolve(root,'../SPAI-TUP-R04-RAT04-03-INTEGRACION/functions/package.json'))('firebase-admin');
const {createTeacherPage}=createRequire(import.meta.url)('../../functions/r05/teacher-page.js');
const parent=resolve(root,'.local/r05-teacher-page-lab');await mkdir(parent,{recursive:true});const folder=await mkdtemp(join(parent,'run-'));let app;
try{await withFirestoreLab(folder,async lab=>{
 assert.notEqual(lab.ports.origin,4225);assert.notEqual(lab.ports.target,4225);process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:'+lab.ports.origin;
 app=admin.initializeApp({projectId:'demo-spai-r04-c05-plan-source'},'r05-teacher-page-'+Date.now());const db=app.firestore();
 await db.doc('usuarios/systems').set({authUid:'systems',status:'Activo',permissionSchemaVersion:2,baseRole:'ADMIN_GENERAL',name:'Sistemas ficticio'});
 await db.doc('usuarios/operator').set({authUid:'operator',status:'Activo',permissionSchemaVersion:2,baseRole:'ADMIN_OPERATIVO',delegationId:'grant',name:'Operador ficticio'});
 await db.doc('delegaciones/grant').set({id:'grant',userId:'operator',status:'ACTIVE',permissions:{docentes:'VIEW'},scope:{teachers:['t1','t3']}});
 await db.doc('usuarios/custom').set({authUid:'custom',status:'Activo',permissionSchemaVersion:2,baseRole:'CUSTOM',permissions:{docentes:'VIEW'},scope:{teachers:['t2']}});
 await db.doc('usuarios/denied').set({authUid:'denied',status:'Activo',permissionSchemaVersion:2,baseRole:'CUSTOM',permissions:{docentes:'NONE'},scope:{teachers:['*']}});
 for(let i=1;i<=5;i++)await db.doc('docentes/t'+i).set({moodleUser:'t'+i,fullName:'DOCENTE '+i,status:i%2?'VALIDADO':'PENDIENTE',createdBy:i===4?'custom':'other',assignedCoordinatorIds:i===5?['custom']:[],createdAt:'2026-10-01T12:00:00.000Z'});
 await db.doc('docentes/temporalmente_sin_docente').set({moodleUser:'temporalmente_sin_docente',fullName:'TEMPORALMENTE SIN DOCENTE',status:'PENDIENTE',createdAt:'2026-10-01T12:00:00.000Z'});
 const page=createTeacherPage(db);await assert.rejects(page({uid:'denied'},{}),e=>e.code==='permission-denied');
 let result=await page({uid:'operator'},{size:1});assert.equal(result.total,2);assert.equal(result.rows[0].id,'t1');assert(result.next);
 const last=await page({uid:'operator'},{size:1,cursor:result.next});assert.equal(last.rows[0].id,'t3');assert.equal(last.next,null);
 await assert.rejects(page({uid:'operator'},{size:1,status:'PENDIENTE',cursor:result.next}),e=>e.code==='invalid-argument');
 result=await page({uid:'custom'},{});assert.equal(result.total,3);assert.deepEqual(result.rows.map(r=>r.id),['t2','t4','t5']);
 result=await page({uid:'systems'},{search:'docente 2',from:'2026-01-01T00:00:00.000Z',to:'2026-12-31T23:59:59.999Z'});assert.equal(result.total,1);assert.equal(result.rows[0].id,'t2');
 await db.doc('delegaciones/grant').update({status:'REVOKED'});await assert.rejects(page({uid:'operator'},{}),e=>e.code==='permission-denied');
 console.log('teacher-page-emulator: PASS (permisos, filtros, fechas, cursores y revocación)');
},{realRules:true});}finally{if(app)await app.delete();delete process.env.FIRESTORE_EMULATOR_HOST;}
