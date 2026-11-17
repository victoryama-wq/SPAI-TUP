import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {inventory} from './inventory.mjs';
import {scenario,input,row,fields} from './fixtures.mjs';
const sha=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const ns='projects/demo-spai-r04-c05-plan-source/databases/c05-fixture';
const lot='tpl-'+'a'.repeat(40),rowId=lot+'-00001',op='fixture-op',actor='sistemas-ficticio',opId=sha([actor,op]);
const content={templateCourse:'FIXTURE',name:'Plantilla ficticia',modality:'Demo',programCode:'',status:'Activo'};
const tpl={...content,catalogVersionId:lot,catalogState:'PREPARANDO',internalId:'TPL-X',createdBy:actor};
const batch={schemaVersion:1,lotId:lot,state:'ACTIVO',fingerprint:'b'.repeat(64),actorId:actor,rowCount:1,stagedCount:1,contentDigest:sha([content]),errorCount:0,
  baseVersion:null,legacyFingerprint:null,validatedPrograms:[],result:{state:'PREPARADO',lotId:lot,rowCount:1,errorCount:0,rows:[{rowNumber:2,templateCourse:'FIXTURE',errors:[]}]}};
const entry={kind:'CSV_PREPARADO',operationId:op,actorId:actor,preparedAt:'2026-11-12T00:00:00.000Z',templateId:rowId,templateCourse:'FIXTURE',name:'Plantilla ficticia',catalogVersionId:lot,catalogOrigin:'LOTE'};
const operation={schemaVersion:1,operationId:op,actorId:actor,cycle:'26-3',catalogVersionId:lot,fingerprint:'c'.repeat(64),state:'LISTO',rowCount:1,stagedCount:1};
const additional=[row('moodle_catalogos_plantillas/'+lot,batch),row('moodle_catalogos_plantillas/'+lot+'/filas/'+rowId,tpl),row('configuracion/moodle_catalogo_plantillas',{schemaVersion:1,catalogoActivoVersionId:lot}),row('moodle_exportaciones_r05/'+opId,operation)];
const time='2026-11-12T00:00:00.000Z';
function run(extra=additional,modify=()=>{}){const rs=scenario(ns).concat(extra).map(r=>({...r,exists:true,createTime:time,updateTime:time}));
 const assignment=rs.find(x=>x.path==='asignaciones/base');assignment.fields={...assignment.fields,...fields({moodleTemplateHistory:[entry]})};modify(rs);return inventory({namespace:ns,rows:rs},input);}
const outcomes=[];function check(id,fn){fn();outcomes.push({id,status:'PASS'});}
check('R05_GLOBAL_Y_HISTORIA',()=>{const g=run();for(const p of additional.map(x=>x.path))assert.equal(g.entries.find(x=>x.path===p)?.classification,'CONSERVAR');
 assert(!g.entries.find(x=>x.path==='asignaciones/base').reasons.some(x=>x.startsWith('HISTORIAL_PLANTILLA')));});
check('EXPORTACION_EN_CURSO_BLOQUEA',()=>{const g=run(additional.map(x=>x.path==='moodle_exportaciones_r05/'+opId?row(x.path,{...operation,state:'PREPARANDO',stagedCount:0}):x));
 assert(g.blockers.some(x=>x.path==='moodle_exportaciones_r05/'+opId&&x.reasons.includes('EXPORTACION_MOODLE_EN_CURSO')));});
check('SUBCOLECCION_DESCONOCIDA_BLOQUEA',()=>{const g=run([...additional,row('moodle_catalogos_plantillas/'+lot+'/desconocida/doc',{value:'X'})]);
 assert(g.blockers.some(x=>x.path.includes('/desconocida/')));});
check('LOTE_INCOMPLETO_BLOQUEA',()=>{const g=run(additional.filter(x=>!x.path.includes('/filas/')));assert(g.blockers.some(x=>x.path==='moodle_catalogos_plantillas/'+lot));});
check('HISTORIAL_INCONSISTENTE_BLOQUEA',()=>{const g=run(additional,rs=>{const a=rs.find(x=>x.path==='asignaciones/base');a.fields={...a.fields,...fields({moodleTemplateHistory:[{...entry,actorId:'otro'}]})}});
 assert(g.blockers.some(x=>x.path==='asignaciones/base'&&x.reasons.includes('HISTORIAL_PLANTILLA_SIN_OPERACION')));});
check('CANCELADO_SIN_CICLO_ES_GLOBAL',()=>{const id=sha([actor,'fixture-cancel']);const g=run([...additional,row('moodle_exportaciones_r05/'+id,{schemaVersion:1,actorId:actor,operationId:'fixture-cancel',state:'CANCELADO',cancelledAt:time})]);
 assert.equal(g.entries.find(x=>x.path==='moodle_exportaciones_r05/'+id)?.classification,'CONSERVAR');});
check('PUNTERO_INCORRECTO_BLOQUEA',()=>{const g=run(additional.map(x=>x.path==='configuracion/moodle_catalogo_plantillas'?row(x.path,{schemaVersion:1,catalogoActivoVersionId:'tpl-'+'b'.repeat(40)}):x));
 assert(g.blockers.some(x=>x.path==='configuracion/moodle_catalogo_plantillas'));});
const declared={state:'DECLARADA',refId:opId,operationId:op,actorId:actor,preparedAt:entry.preparedAt,templateId:entry.templateId,
 templateCourse:entry.templateCourse,name:entry.name,catalogVersionId:lot,catalogOrigin:'LOTE',declaredAt:time,declaredBy:actor,declaredLocally:true};
check('DECLARACION_CARGA_CONSERVA_REFERENCIA',()=>{const g=run(additional,rs=>{const a=rs.find(x=>x.path==='asignaciones/base');a.fields={...a.fields,...fields({moodleLoadedTemplate:declared})}});
 assert(!g.entries.find(x=>x.path==='asignaciones/base').reasons.some(x=>x.startsWith('DECLARACION_PLANTILLA')));});
check('DECLARACION_CARGA_CONTRADICTORIA_BLOQUEA',()=>{const g=run(additional,rs=>{const a=rs.find(x=>x.path==='asignaciones/base');a.fields={...a.fields,...fields({moodleLoadedTemplate:{...declared,templateId:'otra'}})}});
 assert(g.blockers.some(x=>x.path==='asignaciones/base'&&x.reasons.includes('DECLARACION_PLANTILLA_SIN_RESPALDO')));});
check('DECLARACION_SIN_REFERENCIA_VALIDA',()=>{const g=run(additional,rs=>{const a=rs.find(x=>x.path==='asignaciones/base');a.fields={...a.fields,...fields({moodleLoadedTemplate:{state:'SIN_REFERENCIA',reason:'Sin dato histórico disponible',declaredAt:time,declaredBy:actor,declaredLocally:true}})}});
 assert(!g.entries.find(x=>x.path==='asignaciones/base').reasons.some(x=>x.startsWith('DECLARACION_PLANTILLA')));});
console.log(JSON.stringify({mode:'PRUEBA CON DATOS FICTICIOS',outcomes,realDestruction:false},null,2));
