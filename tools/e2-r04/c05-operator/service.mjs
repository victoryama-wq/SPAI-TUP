// Local operator adapter. Not exported/deployed by Functions; only owned demo-* gateways.
import {mkdir,readFile,readdir,writeFile,rename} from 'node:fs/promises';
import {resolve,join,basename,sep} from 'node:path';
import {randomUUID} from 'node:crypto';
import {actorFrom,preparePlan,recoverPreparation} from '../c05-plan/plan.mjs';
import {experimentalRetirement} from '../c05-plan/retire.mjs';
import {fingerprint,interpret} from '../c05-plan/wire.mjs';
import {planError,consolidatedSource} from '../c05-plan/firestore-lab.mjs';

const need=(ok,code,msg)=>{if(!ok)throw planError(code,msg)};
const safe=x=>typeof x==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(x);
const plain=r=>r?.exists?interpret(r.fields):null;
const domain='projects/demo-spai-r04-c05-plan-source/databases/';
export async function createRetirementOperator({source,destination,folder,version,hooks={}}){
  version={head:version.head,applicationFingerprint:version.applicationFingerprint,worktreeModified:true};
  need(consolidatedSource(source.read.namespace)||(source.read.namespace.startsWith(domain)&&/^(c05-retire-[a-z0-9-]+|\(default\))$/.test(source.read.namespace.slice(domain.length))),
    'ENTORNO_NO_PERMITIDO','El operador sólo admite emuladores ficticios independientes.');
  need(/^[a-f0-9]{64}$/.test(version.applicationFingerprint),'VERSION_INVALIDA','Falta la huella del código local.');
  const records=join(folder,'operator-records'),artifacts=join(folder,'operator-artifacts');
  await mkdir(records,{recursive:true});await mkdir(artifacts,{recursive:true});
  const load=async id=>{try{return JSON.parse(await readFile(join(records,id+'.json'),'utf8'))}catch(e){if(e.code==='ENOENT')return null;throw e}};
  async function save(id,row,create=false){
    if(create)return writeFile(join(records,id+'.json'),JSON.stringify(row,null,2),{flag:'wx',mode:0o600});
    const tmp=join(records,id+'.'+randomUUID()+'.tmp');
    await writeFile(tmp,JSON.stringify(row,null,2),{flag:'wx',mode:0o600});await rename(tmp,join(records,id+'.json'));
  }
  async function authorize(principal){
    need(safe(principal?.uid),'unauthenticated','Se requiere autenticación validada por el servidor local.');
    try{return actorFrom(await source.read.get('usuarios/'+principal.uid),principal.uid)}
    catch(e){throw planError('permission-denied','L03_AUTORIDAD: requiere una cuenta vigente de Sistemas. Editar o recuperar registros no concede esta operación.');}
  }
  async function bundle(planId){
    need(safe(planId),'invalid-argument','Plan inválido.');
    const path=resolve(artifacts,planId);need(path.startsWith(resolve(artifacts)+sep),'invalid-argument','Ruta inválida.');
    let manifest;try{manifest=JSON.parse(await readFile(join(path,'manifiesto.json'),'utf8'))}
    catch(e){if(e.code!=='ENOENT')throw e;manifest=JSON.parse(await readFile(join(path,'operator-reservation.json'),'utf8'));}
    return {folder:path,manifest};
  }
  async function summary(b){
    const m=b.manifest;
    // A valid inventory can still fail while copying/restoring. Its empty
    // blockers array must not hide the failure recorded by the preparation.
    const blockers=[...(m.blockers??[])];
    if(m.failure&&!blockers.some(x=>x.code===m.failure))blockers.push({code:m.failure,reason:m.failureDetail??'La preparación falló; no se autoriza el retiro.'});
    if(m.state==='PREPARANDO'&&!blockers.length)blockers.push({code:'PREPARACION_INCOMPLETA',reason:'La preparación no terminó. No se autoriza ejecutar ni generar otra copia automáticamente.'});
    const s={planId:m.planId,cycle:m.cycle??{id:m.requestedCycle?.cycleId,code:m.requestedCycle?.cycleCode},state:m.state,
      blockers,counts:m.counts??{},copySha:m.artifact?.sha256??null,
      manifestSha:fingerprint(m),codeIdentity:version,custody:'SIMULADA_LOCAL'};
    if(m.state==='VERIFICADO_ENSAYO_LOCAL'){
      const worker=experimentalRetirement(source.retirement,b);
      const job=plain(await source.read.get('r04_control/c05-laboratory-job-'+worker.jobId));
      if(job)s.job={...job,slotReleased:job.status==='COMPLETADO'&&plain(await source.read.get('r04_control/c05-laboratory-fence'))?.state==='FINISHED'};
    }
    // Never send source snapshots or artifact locations to the browser.
    return s;
  }
  const recordKey=(uid,id)=>fingerprint([uid,id]);
  async function rejectUnstarted(principal,input,error){
    // Claim the operation atomically, rather than load(null) followed by a
    // rejection: another request with the same identity may already be running.
    // Only a successful exclusive reservation proves this new operation never
    // reached the engine. Existing UNKNOWN/CONFIRMED receipts are never changed.
    if(!['invalid-argument','permission-denied'].includes(error.code)||!safe(principal?.uid)||!safe(input?.operationId)||
      !input||typeof input!=='object'||Array.isArray(input)||['list','status','receipt'].includes(input.action))return;
    try{
      const rejected={state:'REJECTED',phase:'PREFLIGHT',noEffects:true,action:typeof input.action==='string'?input.action:null,
        operationId:input.operationId,intent:fingerprint(input),actor:{uid:principal.uid},codeIdentity:version,
        ...(safe(input.planId)?{planId:input.planId}:{}),reason:typeof input.reason==='string'?input.reason:null,message:error.message};
      await save(recordKey(principal.uid,input.operationId),rejected,true);
      error.noEffects=true;
    }catch{
      // EEXIST, I/O failure or an unrepresentable input gives no proof that this
      // operation is new. Keep its outcome untouched and report the original error.
    }
  }
  async function preflight(principal,input){
    try{
      const actor=await authorize(principal);
      need(input&&typeof input==='object'&&!Array.isArray(input),'invalid-argument','Entrada inválida.');
      const {action}=input;
      need(['list','status','receipt','prepare','recoverPreparation','confirm','advance'].includes(action),'invalid-argument','Acción desconocida.');
      if(['prepare','recoverPreparation','confirm','advance'].includes(action)){
        need(safe(input.operationId),'invalid-argument','operationId obligatorio.');
        if(action==='confirm'||action==='advance'||action==='recoverPreparation')need(input.confirmed===true&&typeof input.reason==='string'&&input.reason.trim().length>=4&&input.reason.length<=1000,
          'invalid-argument','Motivo y confirmación expresa obligatorios.');
      }
      return {actor,action};
    }catch(error){await rejectUnstarted(principal,input,error);throw error;}
  }
  async function receipt(principal,operationId){
    await authorize(principal);need(safe(operationId),'invalid-argument','Falta operationId.');
    const r=await load(recordKey(principal.uid,operationId));
    if(!r)return {state:'UNKNOWN',message:'No existe un recibo confirmado. No se ejecutó ninguna acción al consultar.'};
    if(r.state==='CONFIRMED'||r.state==='REJECTED')return r;
    // A lost response is recovered by reads only, never by re-executing.
    if(r.planId){
      const b=await bundle(r.planId),p=await summary(b);
      if(['prepare','recoverPreparation'].includes(r.action)&&p.state!=='PREPARANDO'){
        const complete={...r,state:'CONFIRMED',result:{plan:p}};
        await save(recordKey(principal.uid,operationId),complete);return complete;
      }
      if(['prepare','recoverPreparation'].includes(r.action))return {...r,state:'UNKNOWN',message:'Preparación incompleta. Se conserva su identidad; requiere recuperación explícita, no se vuelve a ejecutar al consultar.'};
      const w=experimentalRetirement(source.retirement,b);
      const found=r.action==='confirm'?p.job:plain(await source.read.get('r04_control/c05-laboratory-receipt-'+w.jobId+'-'+r.expectedCursor));
      if(found&&found.operationId===r.operationId&&found.actor?.uid===principal.uid){
        const complete={...r,state:'CONFIRMED',result:{plan:p,job:p.job,receipt:found}};
        await authorize(principal);await save(recordKey(principal.uid,operationId),complete);return complete;
      }
    }
    return {...r,state:'UNKNOWN',message:'Resultado sin confirmar. Conserva este identificador; no vuelvas a preparar ni ejecutar automáticamente.'};
  }
  async function execute(principal,input){
    const {actor,action}=await preflight(principal,input);
    if(action==='receipt')return receipt(principal,input.operationId);
    if(action==='list'){
      const plans=[];
      for(const name of await readdir(artifacts)){if(!safe(name))continue;
        try{plans.push(await summary(await bundle(name)))}catch(e){if(e.code!=='ENOENT')throw e;}}
      const cut=await source.read.scan();await authorize(principal);
      const pendingOperations=[];
      for(const file of await readdir(records))if(/^[a-f0-9]{64}\.json$/.test(file)){
        const r=await load(file.slice(0,-5));if(r.actor?.uid===principal.uid&&r.state==='UNKNOWN')pendingOperations.push({operationId:r.operationId,action:r.action,planId:r.planId,state:'UNKNOWN'});
      }
      await authorize(principal);
      return {plans,pendingOperations,cycles:cut.rows.filter(r=>r.exists&&/^ciclos\/[^/]+$/.test(r.path)).map(r=>{const d=plain(r);return {id:r.path.split('/')[1],code:d.code,revision:d.revision??0,status:d.status}}),codeIdentity:version};
    }
    if(action==='status'){
      const b=await bundle(input.planId),plan=await summary(b);
      if(plan.job)plan.job=await experimentalRetirement(source.retirement,b).status(principal);
      await authorize(principal);return {plan,job:plan.job};
    }
    const key=recordKey(principal.uid,input.operationId),intent=fingerprint(input),prior=await load(key);
    if(prior){need(prior.intent===intent,'already-exists','operationId reutilizado con parámetros distintos.');return receipt(principal,input.operationId);}
    const stored={state:'UNKNOWN',action,operationId:input.operationId,intent,actor,codeIdentity:version,
      ...(input.planId?{planId:input.planId}:{}),...(Number.isInteger(input.expectedCursor)?{expectedCursor:input.expectedCursor}:{}),reason:input.reason?.trim()??null};
    try{await save(key,stored,true)}catch(e){if(e.code==='EEXIST')return execute(principal,input);throw e;}
    let engineReturned=false;
    try{
      let b,job,step;
      if(action==='prepare'){
        const target=destination('c05-operator-'+key.slice(0,24));
        b=await preparePlan({source:source.read,destination:target,principal,input,outputRoot:artifacts,gitSha:version.head,codeIdentity:version,hooks:{onReserved:async({planId,folder})=>{
          stored.planId=planId;await save(key,stored);
          await writeFile(join(folder,'operator-reservation.json'),JSON.stringify({planId,state:'PREPARANDO',requestedCycle:input,codeIdentity:version,targetNamespace:target.namespace}),{flag:'wx',mode:0o600});
          await hooks.afterReserved?.({planId,folder});
        },beforeRestore:hooks.beforeRestore,afterRestore:hooks.afterRestore}});
        stored.planId=b.manifest.planId;await save(key,stored);
      }else if(action==='recoverPreparation'){
        b=await bundle(input.planId);
        const reservation=JSON.parse(await readFile(join(b.folder,'operator-reservation.json'),'utf8'));
        const namespace=reservation.targetNamespace;
        need(typeof namespace==='string'&&/^projects\/demo-spai-r04-c05-plan-target\/databases\/c05-operator-[a-f0-9]{24}$/.test(namespace),'MANIFIESTO_INVALIDO','La preparación antigua no identifica un destino recuperable; requiere diagnóstico.');
        b=await recoverPreparation({folder:b.folder,source:source.read,destination:destination(namespace.split('/').at(-1)),principal,reason:stored.reason,operationId:input.operationId,codeIdentity:version});
      }else{
        b=await bundle(input.planId);const w=experimentalRetirement(source.retirement,b);
        if(action==='confirm'){await hooks.publishVerified?.(b);job=await w.start(principal,{...hooks.start,reason:stored.reason,operationId:input.operationId,codeIdentity:version.applicationFingerprint});engineReturned=true;job=await w.status(principal);}
        else{step=await w.advance(principal,input.expectedCursor,{...hooks.advance,reason:stored.reason,operationId:input.operationId});engineReturned=true;job=await w.status(principal);}
      }
      await authorize(principal);
      const original=step??job,replayed=!!original&&original.operationId!==input.operationId;
      const plan=await summary(b),result={plan,...(job?{job}:{}),...(step?{receipt:step}:{}),...(replayed?{replayed:true,originalOperationId:original.operationId,message:'El paso ya estaba confirmado: se recupera su recibo original, sin aplicar otro motivo ni actor.'}:{})};
      const done={...stored,state:'CONFIRMED',result};await save(key,done);await hooks.afterSaved?.(done);
      return {state:'CONFIRMED',...result};
    }catch(e){
      // Known precondition failures have no effect; transport/IO failures stay uncertain.
      const recovered=await receipt(principal,input.operationId).catch(()=>null);
      if(recovered?.state==='CONFIRMED')throw e; // response lost: caller must explicitly consult receipt
      if(action==='prepare'&&e.code==='ENTRADA_INVALIDA'&&!stored.planId){
        await save(key,{...stored,state:'REJECTED',phase:'PREFLIGHT',noEffects:true,message:e.message});e.noEffects=true;
      }
      if(!engineReturned&&['PERMISO_PLAN','permission-denied','ORIGEN_CAMBIO','ORIGEN_CERCADO','DEPENDENCIAS_SIN_RESOLVER','MANIFIESTO_INVALIDO','COPIA_INVALIDA','CURSOR_INVALIDO','TRABAJADORES_SIN_DRENAR','REFERENCIA_CONSERVADA'].includes(e.code)){
        await save(key,{...stored,state:'REJECTED',message:e.message});e.noEffects=true;
      }
      throw e;
    }
  }
  return Object.freeze({execute,receipt,authorize});
}
