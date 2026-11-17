// Read-only observations of the original academic DB and accepted lab state.
// Only writes a new local report/checkpoint, never source documents or rules.
import {DatabaseSync,backup} from 'node:sqlite';
import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
const root=resolve(import.meta.dirname,'../../..'),stage=process.argv[2];
if(!['before','after','after-final'].includes(stage))throw Error('Use before, after or after-final');
const dir=resolve(root,'.local/unified/preservation');mkdirSync(dir,{recursive:true});
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b)).map(([k,x])=>[k,canonical(x)])):v;
const hash=v=>createHash('sha256').update(JSON.stringify(canonical(v))).digest('hex');
const base='http://127.0.0.1:60080/v1/projects/demo-spai-tup/databases/(default)/documents';
async function req(url,body){const r=await fetch(url,{method:body?'POST':'GET',headers:{Authorization:'Bearer owner','Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(15000),redirect:'error'});if(!r.ok)throw Error('SNAPSHOT_READ_FAILED:'+r.status);return r.json();}
const docs=[];
async function scan(parent=''){
  let token;do{
    const cols=await req(base+(parent?'/'+parent:'')+':listCollectionIds',{pageSize:100,...(token?{pageToken:token}:{})});
    for(const col of cols.collectionIds||[]){const path=[parent,col].filter(Boolean).join('/');let page;
      do{const q=new URLSearchParams({pageSize:'300',showMissing:'true',...(page?{pageToken:page}:{})});const batch=await req(base+'/'+path+'?'+q);
        for(const d of batch.documents||[]){const p=d.name.split('/documents/')[1];docs.push({path:p,hash:hash(d.fields??null),updateTime:d.updateTime??null});await scan(p);}
        page=batch.nextPageToken;
      }while(page);
    }token=cols.nextPageToken;
  }while(token);
}
await scan();docs.sort((a,b)=>a.path.localeCompare(b.path));
const file=resolve(root,'.local/rat04-03-persistence/fixture-335eaa12-67d2-4b4d-be21-5d8a4728c734/fixture-review/control-simulado.sqlite');
const db=new DatabaseSync(file,{readOnly:true}),state=JSON.parse(db.prepare('SELECT state FROM control WHERE id=1').get().state);
const lab={jobs:state.jobs,plans:state.integration.plans,requests:state.integration.requests,trace:state.integration.trace,
  objects:db.prepare('SELECT * FROM objects ORDER BY object_key').all(),receipts:db.prepare('SELECT * FROM provider_receipts ORDER BY attempt_id').all()};
if(stage==='before'){
  const checkpoint=resolve(dir,'accepted-lab.sqlite');if(existsSync(checkpoint))throw Error('CHECKPOINT_EXISTS_DO_NOT_REPLACE');
  await backup(db,checkpoint);
}
db.close();
const result={at:new Date().toISOString(),academicCount:docs.length,academicHash:hash(docs),academicPaths:docs,
  labHash:hash(lab),jobs:Object.values(lab.jobs).map(j=>({id:j.id,state:j.state,operationId:j.operationId})),
  notice:'Read-only source observation. No restore, seed, query opening or business command.'};
if(stage.startsWith('after')){
  const before=JSON.parse(readFileSync(resolve(dir,'before.json'),'utf8'));
  result.preserved=before.academicHash===result.academicHash&&before.labHash===result.labHash;
  if(!result.preserved)process.exitCode=1;
}
const out=resolve(dir,stage+'.json');if(existsSync(out))throw Error('OBSERVATION_EXISTS_DO_NOT_OVERWRITE');
writeFileSync(out,JSON.stringify(result,null,2));
console.log(JSON.stringify({academicCount:result.academicCount,academicHash:result.academicHash,labHash:result.labHash,jobs:result.jobs,preserved:result.preserved}));
