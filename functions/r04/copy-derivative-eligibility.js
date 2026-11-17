'use strict';
const Records=require('./copy-records');
// Catalogue markers are not physical files. Never infer a path from locationId,
// nor convert a marker removal into a destruction certificate. Inspect the full
// descendant closure, including inverse links, before authorizing one copy.
function derivativeAssessment(copyId,documents){
  const rows=documents.map(d=>({id:d.id,data:typeof d.data==='function'?d.data():d.data}));
  const invalid=rows.filter(r=>!Records.supported('r04_copy_derivatives',r.id,r.data));
  if(invalid.length)return {allowed:false,code:'INVENTARIO_DERIVADO_INCOMPLETO',blockers:invalid.map(r=>({copyId:r.id,cause:'Esquema o identidad no verificable; no puede determinarse su pertenencia.'}))};
  const reached=new Set([copyId]),members=[];let progress=true;
  while(progress){progress=false;for(const r of rows){if(reached.has(r.data.parentCopyId)&&!reached.has(r.id)){reached.add(r.id);members.push(r);progress=true;}}}
  return {allowed:members.length===0,code:members.length?'DERIVADOS_REQUIEREN_EVIDENCIA_FISICA':null,blockers:members.map(r=>({
    copyId:r.id,generation:r.data.generation,kind:r.data.kind,
    cause:r.data.kind==='PROTECTED_CHECKPOINT'
      ?'Evidencia protegida: no está incluida en la autorización de esta copia y debe conservarse.'
      :'Marcador de simulación: falta correspondencia verificable con contenido, ubicación y versión física bajo custodia; no se puede borrar por inferencia.'
  }))};
}
function assertNoUnresolvedDerivatives(copyId,documents){
  const result=derivativeAssessment(copyId,documents);if(result.allowed)return result;
  const details=result.blockers.slice(0,6).map(b=>`${b.copyId}${b.generation?' (generación '+b.generation+')':''}: ${b.cause}`).join(' ');
  const error=Error(`${result.code}: ${details}${result.blockers.length>6?' Hay más derivados pendientes en el inventario.':''}`);
  error.code='failed-precondition';error.reasonCode=result.code;error.status=409;throw error;
}
module.exports={derivativeAssessment,assertNoUnresolvedDerivatives};
