import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {inventory} from './inventory.mjs';
import {scenario,input,row} from './fixtures.mjs';
const sha=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const ns='projects/demo-spai-r04-c05-plan-source/databases/c05-fixture',at='2026-11-12T00:00:00.000Z';
const actorId='sistemas-ficticio',batchId='lote-categorias',operationId=sha([actorId,batchId,0]);
const command={categoryNumber:'9001',programCode:'ADM',programName:'Administración',status:'Activo'};
const rows=[{rowNumber:2,command}], result={state:'CONFIRMED',action:'save',id:'9001-adm'};
const receipt={schemaVersion:1,actorId,operationId,fingerprint:'a'.repeat(64),action:'save',categoryId:result.id,programs:['ADM'],fields:['categoryNumber'],createdAt:at,result};
const batch={schemaVersion:1,actorId,batchId,fingerprint:sha(canonical(rows)),state:'COMPLETADO',rows,validated:1,next:1,results:[{index:0,result}],failure:null,createdAt:at,updatedAt:at};
const receiptPath='moodle_operaciones_categorias/'+sha([actorId,operationId]),batchPath='importaciones_categorias_r05/'+sha([actorId,batchId]);
function evaluate(extra){return inventory({namespace:ns,rows:[...scenario(ns),...extra].map(r=>({...r,exists:true,createTime:at,updateTime:at}))},input);}
function reason(g,p,s){return g.blockers.some(x=>x.path===p&&x.reasons.includes(s));}
const good=evaluate([row(receiptPath,receipt),row(batchPath,batch)]);
assert.equal(good.entries.find(x=>x.path===receiptPath).classification,'CONSERVAR');
assert.equal(good.entries.find(x=>x.path===batchPath).classification,'CONSERVAR');
assert(reason(evaluate([row(batchPath,batch)]),batchPath,'RECIBO_R05_NO_COINCIDE'));
assert(reason(evaluate([row(receiptPath,{...receipt,unknown:true}),row(batchPath,batch)]),receiptPath,'ESQUEMA_R05_SIN_POLITICA'));
assert(reason(evaluate([row(receiptPath,receipt),row(batchPath,{...batch,state:'LISTO',next:0,results:[]})]),batchPath,'LOTE_R05_EN_CURSO'));
const nested=evaluate([row(receiptPath,receipt),row(receiptPath+'/desconocida/doc',{x:'y'})]);
assert(nested.blockers.some(x=>x.path===receiptPath+'/desconocida/doc'));
const programBatchId='lote-programas',programOp=sha([actorId,programBatchId,0]);
const programRow={program:{code:'ADM',name:'Administración',academicArea:'Social',programType:'Licenciatura',modality:'ESCOLARIZADO',coordinator:'',status:'Activo'},
 nomenclature:{abbreviation:'ADM',programCode:'ADM',programName:'Administración',planName:'Plan',planCode:'P1',status:'Activo',notes:''}};
const programResult={state:'CONFIRMED',action:'save',programId:'ADM',nomenclatureId:'ADM',created:false,programUpdatedAt:at,nomenclatureUpdatedAt:at};
const programReceipt={schemaVersion:1,actorId,operationId:programOp,fingerprint:'b'.repeat(64),action:'save',programs:['ADM'],fields:['name'],createdAt:at,result:programResult};
const programBatch={schemaVersion:1,actorId,batchId:programBatchId,fingerprint:sha(canonical([programRow])),state:'COMPLETADO',rows:[programRow],validated:1,next:1,results:[{index:0,result:programResult}],failure:null,createdAt:at,updatedAt:at};
const programPath='operaciones_catalogos_r05/'+sha([actorId,programOp]),programBatchPath='importaciones_nomenclaturas_r05/'+sha([actorId,programBatchId]);
const programsGood=evaluate([row(programPath,programReceipt),row(programBatchPath,programBatch)]);
assert.equal(programsGood.entries.find(x=>x.path===programBatchPath).classification,'CONSERVAR');
assert(reason(evaluate([row(programBatchPath,programBatch)]),programBatchPath,'RECIBO_R05_NO_COINCIDE'));
const templateOp='plantilla-ficticia',templatePath='moodle_operaciones_plantillas/'+sha([actorId,templateOp]);
const templateReceipt={schemaVersion:1,actorId,operationId:templateOp,fingerprint:'c'.repeat(64),templateId:'tpl-demo',programs:['ADM'],fields:['name'],createdAt:at,result:{state:'CONFIRMED',action:'save',id:'tpl-demo'}};
assert.equal(evaluate([row(templatePath,templateReceipt)]).entries.find(x=>x.path===templatePath).classification,'CONSERVAR');
assert(reason(evaluate([row(templatePath,{...templateReceipt,result:{...templateReceipt.result,id:'otro'}})]),templatePath,'ESQUEMA_R05_SIN_POLITICA'));
const groupBatchId='lote-grupos',groupId='26_3_ADM_21_01';
const group={fullGroup:'26-3 ADM 21 01',cycleCode:'26-3',programAbbreviation:'ADM',groupCode:'21',section:'01',programName:'Administración',modality:'Ejecutivo',shift:'Matutino',academicArea:'Social',status:'Activo'};
const groupRows=[{rowNumber:2,group,expectedUpdatedAt:null}],groupAuditPath='bitacora/grupo_csv_'+sha([actorId,groupBatchId,0]);
const groupBatch={schemaVersion:1,actorId,batchId:groupBatchId,fingerprint:sha(groupRows),state:'COMPLETADO',rows:groupRows,next:1,results:[{index:0,groupId}],failure:null,createdAt:at,updatedAt:at};
const groupAudit={module:'Grupos',action:'GRUPO_CSV_GUARDADO',actorId,user:'Sistemas ficticio',entity:'grupos',entityId:groupId,cycle:'26-3',createdAt:at,batchId:groupBatchId,rowNumber:2,source:'SERVIDOR',integrity:'VERIFICADO_SERVIDOR'};
const groupBatchPath='importaciones_grupos_r05/'+sha([actorId,groupBatchId]), groupPath='grupos/'+groupId;
const groupGood=evaluate([row(groupPath,group),row(groupBatchPath,groupBatch),row(groupAuditPath,groupAudit)]);
assert.equal(groupGood.entries.find(x=>x.path===groupBatchPath).classification,'CONSERVAR');
assert.equal(groupGood.entries.find(x=>x.path===groupAuditPath).classification,'CONSERVAR');
assert.equal(groupGood.entries.find(x=>x.path===groupPath).classification,'ARCHIVAR');
assert(reason(evaluate([row(groupPath,group),row(groupBatchPath,groupBatch)]),groupBatchPath,'BITACORA_R05_NO_COINCIDE'));
for(const item of [
 {type:'asignaturas',batchId:'lote-asignaturas',key:'subjectId',id:'XTEST',prefix:'asignatura_csv_',action:'ASIGNATURA_CSV_GUARDADA',
  rows:[{rowNumber:2,subjectId:'XTEST',name:'Materia ficticia',status:'Activo',expectedUpdatedAt:null}],catalog:{subjectId:'XTEST',name:'Materia ficticia',status:'Activo'}},
 {type:'docentes',batchId:'lote-docentes',key:'teacherId',id:'docente-ensayo-r05',prefix:'docente_csv_',action:'DOCENTE_CSV_GUARDADO',
  rows:[{rowNumber:2,teacher:{moodleUser:'docente-ensayo-r05',teacherCode:'',fullName:'Docente ficticio',status:'PENDIENTE',email:'',paymentType:'',category:'',phone:'',location:'',notes:'',coordinatorIds:[]},expectedUpdatedAt:null}],catalog:{moodleUser:'docente-ensayo-r05',fullName:'Docente ficticio',status:'PENDIENTE'}}
]){
 const importPath='importaciones_'+item.type+'_r05/'+sha([actorId,item.batchId]);
 const auditPath='bitacora/'+item.prefix+sha([actorId,item.batchId,0]);
 const importBatch={schemaVersion:1,actorId,batchId:item.batchId,fingerprint:sha(item.rows),state:'COMPLETADO',rows:item.rows,next:1,results:[{index:0,[item.key]:item.id}],failure:null,createdAt:at,updatedAt:at};
 const audit={action:item.action,actorId,batchId:item.batchId,entity:item.type,entityId:item.id,rowNumber:2,createdAt:at};
 const g=evaluate([row(item.type+'/'+item.id,item.catalog),row(importPath,importBatch),row(auditPath,audit)]);
 assert.equal(g.entries.find(x=>x.path===importPath).classification,'CONSERVAR',item.type);
 assert.equal(g.entries.find(x=>x.path===auditPath).classification,'CONSERVAR',item.type);
 assert(reason(evaluate([row(item.type+'/'+item.id,item.catalog),row(importPath,importBatch)]),importPath,'BITACORA_R05_NO_COINCIDE'));
}
console.log('PASS: recibos y lotes globales conservados; vínculos ausentes, estados en curso, esquemas y descendientes desconocidos bloqueados.');
