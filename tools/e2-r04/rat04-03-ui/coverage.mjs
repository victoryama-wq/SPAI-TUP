import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { digest } from '../rat04-03-evaluator/evaluator.mjs';
export function coverage50(root,results,rulesPass){
  const source='docs/evidence/rat04-03-memory/run-20261110-memory/results.json';
  const prior=JSON.parse(readFileSync(resolve(root,source),'utf8'));
  const infra=new Set(['DCOPY-05','DCOPY-32','DCOPY-33','DCOPY-34','DCOPY-36']);
  const current=new Map(results.map(r=>[r.id,r]));
  const rows=prior.coverage.map(c=>{
    let coverage=['CRITERIO_CUBIERTO_EN_MODELO','CUBIERTO_EN_EVALUADOR'].includes(c.modelCoverage)?'COMPLETA_EN_SIMULACION':c.modelCoverage==='NO_EJECUTADO'?'NO_EJECUTADA':'PARCIAL';
    if(infra.has(c.id))coverage='DEPENDIENTE_DE_INFRAESTRUCTURA';
    let remaining=c.remaining,added='No repetido; evidencia previa conservada.';
    const r=current.get(c.id);
    if(r){
      added=r.status;
      if(r.status==='PASS_SIMULACION'&&rulesPass){
        coverage=c.id==='DCOPY-45'?'PARCIAL':'COMPLETA_EN_SIMULACION';
        remaining=c.id==='DCOPY-45'?'Offline/recarga reales y no-store comprobados; lifecycle pagehide/pageshow.persisted simulado. Falta observar ocultación real y admisión/retorno BFCache real en navegador. No acredita cachés de infraestructura ni revocación de bytes ya recibidos.':'Criterio cubierto en la superficie aislada; integrar con permisos/Rules/UI operativos y persistencia durable antes de promover. No infraestructura.';
      }else{coverage='PARCIAL';remaining='Fallo o traza no concluyente: revisar resultados de esta ejecución.';}
    }
    if(c.id==='DCOPY-19'&&current.get('DCOPY-43')?.status==='PASS_SIMULACION'){
      coverage='COMPLETA_EN_SIMULACION';added='Motivo obligatorio y ausencia de preselección en navegador; actor autenticado.';remaining='Integración operativa y persistencia pendientes. Modelo previo conservado.';
    }
    if(c.id==='DCOPY-35'||c.id==='DCOPY-44')added+=' Ampliada presentación de incertidumbre/cierre de vista; sin acreditar remanentes o todos los lectores reales.';
    return {id:c.id,coverage,priorSha:prior.provenance.evaluatedSha,priorModel:c.modelCoverage,added,remaining,infrastructure:'NO_VALIDADA',humanAcceptance:'NO_ATRIBUIDA'};
  });
  return {previous:{source,sha:prior.provenance.evaluatedSha,digest:digest(prior),reusedWithoutRerun:true},rows,counts:rows.reduce((a,r)=>(a[r.coverage]=(a[r.coverage]||0)+1,a),{})};
}
export function markdown(report){return '# RAT04-03 · Matriz de 50 casos, cobertura vigente\n\n'+
  `SHA evaluado: \`${report.sha}\`. Compilación: \`${report.build}\`. **SIMULACIÓN SIN BORRADO REAL. R04 abierto.**\n\n`+
  'La cobertura completa se limita al modelo/superficie de laboratorio descritos; no equivale a requisito operativo cerrado. Las ejecuciones anteriores conservan su SHA y no se suman como nuevos requisitos.\n\n'+
  '| Caso | Cobertura vigente | Aporte de esta ejecución | Pendiente / límite |\n| --- | --- | --- | --- |\n'+
  report.coverage.rows.map(c=>`| ${c.id} | ${c.coverage} | ${c.added} | ${c.remaining} |`).join('\n')+'\n\n'+
  `Distribución de los 50 IDs: ${JSON.stringify(report.coverage.counts)}. Cero PASS de infraestructura. Sin aceptación humana atribuida.\n\n`+
  'Fuentes: results.json de esta carpeta (trazas y controles); '+report.coverage.previous.source+' (SHA '+report.coverage.previous.sha+').\n';}
