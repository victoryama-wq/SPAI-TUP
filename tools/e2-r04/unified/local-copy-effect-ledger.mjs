// Exact local file effect receipts. Not an institutional storage adapter.
// A synchronous SQLite critical section serializes inspection, fencing and
// unlink across processes. No asynchronous callback runs inside that section.
import {DatabaseSync} from 'node:sqlite';
import {lstatSync,realpathSync,readFileSync,unlinkSync} from 'node:fs';
import {resolve,join,dirname,toNamespacedPath} from 'node:path';
import {createHash} from 'node:crypto';
const hash=v=>createHash('sha256').update(v).digest('hex');
const check=(v,m)=>{if(!v)throw Error(m);};
const identical=(a,b)=>JSON.stringify(a)===JSON.stringify(b);

export function localCopyEffectLedger(custodyRoot){
  const root=resolve(custodyRoot),path=join(root,'.r04-local-effect-receipts.sqlite');
  check(realpathSync(root).toLowerCase()===root.toLowerCase(),'CUSTODIA_LOCAL_NO_CANONICA');
  try{const s=lstatSync(path);check(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1,'RECIBOS_LOCALES_INVALIDOS');}catch(e){if(e.code!=='ENOENT')throw e;}
  const sql=new DatabaseSync(toNamespacedPath(path));sql.exec('PRAGMA busy_timeout=10000; PRAGMA synchronous=FULL;');
  sql.exec('CREATE TABLE IF NOT EXISTS effects (id TEXT PRIMARY KEY, value TEXT NOT NULL)');
  const get=id=>{const r=sql.prepare('SELECT value FROM effects WHERE id=?').get(id);return r?JSON.parse(r.value):null;};
  const put=r=>sql.prepare('INSERT INTO effects(id,value) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value').run(r.operationId,JSON.stringify(r));
  const transaction=f=>{sql.exec('BEGIN IMMEDIATE');try{const r=f();sql.exec('COMMIT');return r;}catch(e){sql.exec('ROLLBACK');throw e;}};
  function fileFor(binding){
    check(/^[a-f0-9]{64}$/.test(binding.planSha)&&/^[a-f0-9]{64}$/.test(binding.copySha),'IDENTIDAD_COPIA_INVALIDA');
    const folder=join(root,binding.planSha),file=join(folder,'copia.json');
    check(dirname(folder)===root&&realpathSync(folder).toLowerCase()===folder.toLowerCase(),'RUTA_FICTICIA_INVALIDA');return file;
  }
  function inspect(binding){
    const file=fileFor(binding);let s;
    try{s=lstatSync(file,{bigint:true});}catch(e){if(e.code==='ENOENT')return null;throw e;}
    check(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1n&&realpathSync(file).toLowerCase()===file.toLowerCase(),'ARCHIVO_FICTICIO_INVALIDO');
    const fingerprint=hash(readFileSync(file));check(fingerprint===binding.copySha,'COPIA_FICTICIA_CAMBIO');
    return {dev:String(s.dev),ino:String(s.ino),birthtimeNs:String(s.birthtimeNs),size:String(s.size),hash:fingerprint};
  }
  const proof=r=>({schema:1,operationId:r.operationId,bindingHash:r.bindingHash,fence:r.fence,result:r.result,
    identityHash:hash(JSON.stringify(r.identity)),at:r.at,scope:'ARCHIVO_LOCAL_SELECCIONADO',environment:'PRUEBA_CON_DATOS_FICTICIOS',simulated:false,fixtureOnly:true});
  function load(operationId,binding){const r=get(operationId);check(r&&identical(r.binding,binding),'RECIBO_FISICO_AUSENTE_O_NO_COINCIDE');return r;}
  return {
    prepare(operationId,binding){return transaction(()=>{
      const prior=get(operationId);if(prior){check(identical(prior.binding,binding),'RECIBO_FISICO_NO_COINCIDE');return proof(prior);}
      const identity=inspect(binding);check(identity,'COPIA_FICTICIA_AUSENTE');
      const r={operationId,binding,bindingHash:hash(JSON.stringify(binding)),identity,fence:1,result:'PREPARED',at:new Date().toISOString()};put(r);return proof(r);
    });},
    // Re-arm only after verification has fenced ALL earlier dispatch tokens.
    rearm(operationId,binding,expectedFence){return transaction(()=>{
      const r=load(operationId,binding);check(r.fence===expectedFence&&r.result==='NO_EFFECT_PROVEN','RECIBO_NO_PERMITE_REANUDAR');
      check(identical(inspect(binding),r.identity),'IDENTIDAD_FISICA_CAMBIO');r.fence++;r.result='PREPARED';r.at=new Date().toISOString();put(r);return proof(r);
    });},
    dispatch(operationId,binding,fence){return transaction(()=>{
      const r=load(operationId,binding);check(r.fence===fence&&r.result==='PREPARED','EJECUTOR_FISICO_OBSOLETO');
      check(identical(inspect(binding),r.identity),'IDENTIDAD_FISICA_CAMBIO');
      unlinkSync(fileFor(binding));r.result='ABSENCE_CONFIRMED';r.at=new Date().toISOString();put(r);return proof(r);
    });},
    verify(operationId,binding){return transaction(()=>{
      const r=load(operationId,binding),current=inspect(binding);
      if(current){check(r.result!=='ABSENCE_CONFIRMED'&&identical(current,r.identity),'IDENTIDAD_FISICA_CAMBIO');r.result='NO_EFFECT_PROVEN';}
      else{r.result='ABSENCE_CONFIRMED';}
      // This also invalidates a paused process whose effect has not run yet.
      r.fence++;r.at=new Date().toISOString();put(r);return proof(r);
    });},
    read(operationId,binding){return transaction(()=>{const r=load(operationId,binding);return proof(r);});},
    close(){sql.close();}
  };
}
