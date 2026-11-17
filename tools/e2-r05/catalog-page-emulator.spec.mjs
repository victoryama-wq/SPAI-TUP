import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,mkdtemp} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {withFirestoreLab} from '../e2-r04/c05-plan/firestore-lab.mjs';
const root=resolve(import.meta.dirname,'../..');
const admin=createRequire(resolve(root,'../SPAI-TUP-R04-RAT04-03-INTEGRACION/functions/package.json'))('firebase-admin');
const {createCatalogPage}=createRequire(import.meta.url)('../../functions/r05/catalog-page.js');
const parent=resolve(root,'.local/r05-catalog-page-lab');await mkdir(parent,{recursive:true});const folder=await mkdtemp(join(parent,'run-'));let app;
try{await withFirestoreLab(folder,async lab=>{
 assert.notEqual(lab.ports.origin,4225);assert.notEqual(lab.ports.target,4225);process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:'+lab.ports.origin;
 app=admin.initializeApp({projectId:'demo-spai-r04-c05-plan-source'},'r05-catalog-page-'+Date.now());const db=app.firestore();
 const programs=Array.from({length:35},(_,i)=>`P${String(i).padStart(2,'0')}`);
 await db.doc('usuarios/operator').set({authUid:'operator',status:'Activo',permissionSchemaVersion:2,baseRole:'ADMIN_OPERATIVO',delegationId:'grant',name:'Operador ficticio'});
 await db.doc('delegaciones/grant').set({id:'grant',userId:'operator',status:'ACTIVE',permissions:{moodle:'VIEW',nomenclaturas:'VIEW'},scope:{programs}});
 await db.doc('usuarios/reader').set({authUid:'reader',status:'Activo',permissionSchemaVersion:2,baseRole:'COORDINACION_ACADEMICA',permissions:{moodle:'VIEW',nomenclaturas:'VIEW'}});
 for(const [i,program] of programs.entries()){
  await db.doc(`nomenclaturas_programas/n${String(i).padStart(2,'0')}`).set({abbreviation:`N${String(i).padStart(2,'0')}`,programCode:program,status:i%2?'INACTIVA':'ACTIVA'});
  await db.doc(`moodle_categorias/c${String(i).padStart(2,'0')}`).set({programCode:program,categoryNumber:String(i),status:i%2?'Inactivo':'Activo'});
 }
 await db.doc('moodle_categorias/hidden').set({programCode:'ZZZ',categoryNumber:'999',status:'Activo'});
 const page=createCatalogPage(db,{documentId:()=>admin.firestore.FieldPath.documentId()});
 await assert.rejects(page({uid:'reader'},{kind:'categorias'}),e=>e.code==='permission-denied');
 for(const kind of ['nomenclaturas','categorias']){
  let cursor=null,found=[];do{const result=await page({uid:'operator'},{kind,size:8,...(cursor?{cursor}:{})});assert.equal(result.total,35);found.push(...result.rows.map(row=>row.id));cursor=result.next;}while(cursor);
  assert.equal(found.length,35);assert.equal(new Set(found).size,35);assert(!found.includes('hidden'));
 }
 const first=await page({uid:'operator'},{kind:'nomenclaturas',size:3,status:'ACTIVA'});assert.equal(first.total,18);assert(first.next);
 await assert.rejects(page({uid:'operator'},{kind:'nomenclaturas',size:3,status:'INACTIVA',cursor:first.next}),e=>e.code==='invalid-argument');
 const single=await page({uid:'operator'},{kind:'categorias',program:'P04',prefix:'P0'});assert.equal(single.total,1);
 await assert.rejects(page({uid:'operator'},{kind:'categorias',program:'ZZZ'}),e=>e.code==='permission-denied');
 await db.doc('moodle_plantillas/legacy1').set({programCode:'P00',templateCourse:'LEGADA_A',status:'Activo'});
 await db.doc('moodle_plantillas/legacy2').set({programCode:'P00',templateCourse:'LEGADA_B',status:'Activo'});
 await db.doc('moodle_catalogos_plantillas/pending').set({lotId:'pending',state:'PREPARANDO'});
 await db.doc('moodle_catalogos_plantillas/pending/filas/row').set({programCode:'P00',templateCourse:'NO_ACTIVA',status:'Activo'});
 const legacy=await page({uid:'operator'},{kind:'plantillas',size:1});assert.equal(legacy.total,2);assert.equal(legacy.rows[0].templateCourse,'LEGADA_A');assert(legacy.next);
 await db.doc('moodle_catalogos_plantillas/active').set({lotId:'active',state:'ACTIVO'});
 await db.doc('moodle_catalogos_plantillas/active/filas/row').set({programCode:'P00',templateCourse:'ACTIVA',status:'Activo'});
 await db.doc('configuracion/moodle_catalogo_plantillas').set({catalogoActivoVersionId:'active'});
 const active=await page({uid:'operator'},{kind:'plantillas'});assert.equal(active.total,1);assert.equal(active.rows[0].templateCourse,'ACTIVA');
 await assert.rejects(page({uid:'operator'},{kind:'plantillas',size:1,cursor:legacy.next}),e=>e.code==='invalid-argument');
 await db.doc('delegaciones/grant').update({status:'REVOKED'});await assert.rejects(page({uid:'operator'},{kind:'categorias'}),e=>e.code==='permission-denied');
 console.log('catalog-page-emulator: PASS (nomenclaturas, categorías, ámbitos, filtros y cursores)');
},{realRules:true});}finally{if(app)await app.delete();delete process.env.FIRESTORE_EMULATOR_HOST;}
