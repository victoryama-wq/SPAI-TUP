// Operational packaging of the existing inventory/codec; no R05 endpoints or fixture runner.
// R05 administrative evidence is global and must never be retired with a cycle.
import {createHash} from 'node:crypto';
import nomenclatures from '../../r05/nomenclature-batch.js';
import categories from '../../r05/category-batch.js';
import subjects from '../../r05/subject-batch.js';
import groups from '../../r05/group-batch.js';
import teachers from '../../r05/teacher-batch.js';
const sha=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const text=x=>typeof x==='string'&&x.length>0;
const keys=(o,allowed)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>allowed.includes(k));
const list=(x,allowed)=>Array.isArray(x)&&x.every(v=>allowed.includes(v));
const programs=x=>Array.isArray(x)&&x.every(text);
const base=(id,a,allowed)=>keys(a,allowed)&&a.schemaVersion===1&&text(a.actorId)&&text(a.operationId)&&
  id===sha([a.actorId,a.operationId])&&hex(a.fingerprint)&&text(a.createdAt)&&programs(a.programs);

export const collections=new Set(['moodle_operaciones_categorias','moodle_operaciones_plantillas','operaciones_catalogos_r05',
  'importaciones_nomenclaturas_r05','importaciones_categorias_r05','importaciones_asignaturas_r05',
  'importaciones_grupos_r05','importaciones_docentes_r05']);
export function validateR05Global(k,id,a){
  if(k==='moodle_operaciones_categorias')return base(id,a,'schemaVersion actorId operationId fingerprint action categoryId programs fields createdAt result'.split(' '))&&
    ['save','delete'].includes(a.action)&&text(a.categoryId)&&list(a.fields,['categoryNumber','programCode','programName','status'])&&
    keys(a.result,['state','id','action'])&&a.result.state==='CONFIRMED'&&a.result.id===a.categoryId&&a.result.action===a.action;
  if(k==='moodle_operaciones_plantillas')return base(id,a,'schemaVersion actorId operationId fingerprint templateId programs fields createdAt result'.split(' '))&&
    text(a.templateId)&&list(a.fields,['templateCourse','name','modality','programCode','status'])&&keys(a.result,['state','action','id'])&&
    a.result.state==='CONFIRMED'&&a.result.action==='save'&&a.result.id===a.templateId;
  if(k==='operaciones_catalogos_r05')return base(id,a,'schemaVersion actorId operationId fingerprint action programs fields createdAt result'.split(' '))&&
    ['save','deleteNomenclature','deleteProgram'].includes(a.action)&&a.programs.length===1&&
    list(a.fields,'code name academicArea programType modality coordinator status abbreviation programCode programName planName planCode notes'.split(' '))&&
    keys(a.result,'state action programId nomenclatureId created programUpdatedAt nomenclatureUpdatedAt'.split(' '))&&
    a.result.state==='CONFIRMED'&&a.result.action===a.action&&a.result.programId===a.programs[0]&&
    (a.result.nomenclatureId===null||typeof a.result.nomenclatureId==='string')&&typeof a.result.created==='boolean'&&
    (a.result.programUpdatedAt===null||typeof a.result.programUpdatedAt==='string')&&
    (a.result.nomenclatureUpdatedAt===null||typeof a.result.nomenclatureUpdatedAt==='string');
  if(k==='importaciones_nomenclaturas_r05')return nomenclatures.validBatch(a,id);
  if(k==='importaciones_categorias_r05')return categories.validBatch(a,id);
  if(k==='importaciones_asignaturas_r05')return subjects.validBatch(a,id);
  if(k==='importaciones_grupos_r05')return groups.validBatch(a,id);
  if(k==='importaciones_docentes_r05')return teachers.validBatch(a,id);
  return false;
}
export function batchAudits(k,a){
  const types={importaciones_asignaturas_r05:{prefix:'asignatura_csv_',action:'ASIGNATURA_CSV_GUARDADA',entity:'asignaturas',key:'subjectId'},
    importaciones_grupos_r05:{prefix:'grupo_csv_',action:'GRUPO_CSV_GUARDADO',entity:'grupos',key:'groupId'},
    importaciones_docentes_r05:{prefix:'docente_csv_',action:'DOCENTE_CSV_GUARDADO',entity:'docentes',key:'teacherId'}};
  const type=types[k];if(!type)return [];
  return a.results.map(result=>({path:'bitacora/'+type.prefix+sha([a.actorId,a.batchId,result.index]),
    actorId:a.actorId,batchId:a.batchId,action:type.action,entity:type.entity,entityId:result[type.key],
    rowNumber:a.rows[result.index].rowNumber,...(type.key==='groupId'?{cycle:a.rows[result.index].group.cycleCode}:{})}));
}
export function batchReceipts(k,a){
  if(!['importaciones_nomenclaturas_r05','importaciones_categorias_r05'].includes(k))return [];
  const col=k==='importaciones_nomenclaturas_r05'?'operaciones_catalogos_r05':'moodle_operaciones_categorias';
  const fields=k==='importaciones_nomenclaturas_r05'?'state action programId nomenclatureId created programUpdatedAt nomenclatureUpdatedAt'.split(' '):['state','action','id'];
  return a.results.map(entry=>{const op=sha([a.actorId,a.batchId,entry.index]);return {path:col+'/'+sha([a.actorId,op]),actorId:a.actorId,operationId:op,result:entry.result,fields};});
}
