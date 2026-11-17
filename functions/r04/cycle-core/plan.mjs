import {fingerprint,interpret} from './wire.mjs';
import {planError} from './common.mjs';
import policy from '../../security/policy.js';
export const SCHEMA='spai-r04-c05-retirement-plan/v1';
export const snapshotDigest=({namespace,rows})=>fingerprint({namespace,rows});
export function actorFrom(row,uid){
 const p=row?.exists?interpret(row.fields):null;
 if(!policy.isGeneral(p)||p.authUid!==uid||!p.name?.trim())throw planError('PERMISO_PLAN','Se requiere Sistemas vigente.');
 return {uid,name:p.name.trim(),role:p.baseRole};
}
export function counts(entries){
 const result={archivar:0,conservar:0,bloquear:0,documentos:0,rutasSinDocumento:0,contextoCatalogoEnCopia:0,documentosEnCopia:0};
 for(const e of entries){result[e.classification.toLowerCase()]++;result[e.exists?'documentos':'rutasSinDocumento']++;if(e.copy)result.documentosEnCopia++;if(e.copy==='CONTEXTO_CATALOGO')result.contextoCatalogoEnCopia++;}
 return result;
}
