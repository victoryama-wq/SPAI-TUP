// Additive transfer between verified fictitious local working copies.
// Never overwrites a document, imports authority/control, or replays old events.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
const root=resolve(import.meta.dirname,'../../..');
const meta=JSON.parse(await readFile(join(root,'.local/unified-working/current.json'),'utf8'));
assert.equal(meta.realDestruction,false);
const folder=join(meta.folder,'recovery-checkpoint-inspection');
const old=JSON.parse(await readFile(join(folder,'firestore-private.json'),'utf8'));
const allowed=new Set(['asignaciones','asignaturas','bitacora','docentes','eventos_r03','grupos','moodle_categorias','moodle_plantillas','nomenclaturas_programas','notificaciones','operaciones_r03','operaciones_r04','programas','recuperacion_asignaciones','retiros_moodle_r04','solicitudes_baja_r04','solicitudes_compartidas']);
const base='http://127.0.0.1:60080/v1/projects/demo-spai-tup/databases/(default)/documents';
async function req(path,body){const r=await fetch(base+path,{method:body?'POST':'GET',headers:{authorization:'Bearer owner','content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(30000)});if(r.status===404)return null;assert(r.ok,await r.clone().text());return r.json();}
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const hash=x=>createHash('sha256').update(JSON.stringify(canonical(x))).digest('hex');
const existing=[];async function scan(parent=''){let token;do{const cs=await req((parent?'/'+parent:'')+':listCollectionIds',{pageSize:100,...(token?{pageToken:token}:{})});for(const c of cs.collectionIds??[]){let next;do{const p=[parent,c].filter(Boolean).join('/'),rows=await req('/'+p+'?'+new URLSearchParams({pageSize:'200',showMissing:'true',...(next?{pageToken:next}:{})}));for(const d of rows.documents??[]){existing.push(d);await scan(d.name.split('/documents/')[1]);}next=rows.nextPageToken;}while(next);}token=cs.nextPageToken;}while(token);}
await scan();const current=new Map(existing.map(d=>[d.name.split('/documents/')[1],d]));
// Preserve the exact two current cycles. Archived fixture references must resolve.
const currentCycles=existing.filter(d=>d.name.includes('/documents/ciclos/'));
assert.equal(currentCycles.length,2);
for(const d of old.filter(d=>d.name.includes('/documents/ciclos/'))){const c=current.get(d.name.split('/documents/')[1]);assert(c&&c.fields.code.stringValue===d.fields.code.stringValue,'Cycle identity conflict');}
const add=[],skipped=[],conflicts=[];
for(const d of old){const p=d.name.split('/documents/')[1];if(!allowed.has(p.split('/')[0])){skipped.push(p);continue;}const c=current.get(p);if(c){if(hash(c.fields)!==hash(d.fields))conflicts.push(p);continue;}add.push({path:p,fields:d.fields});}
const plan={source:'session-save-20261107-a1ebfa4',target:'owned unified working copy',before:existing.length,toAdd:add.length,counts:{},preservedConflicts:conflicts,excludedAuthorityAndControl:skipped,backgroundReplay:false};
for(const d of add){const c=d.path.split('/')[0];plan.counts[c]=(plan.counts[c]??0)+1;}
await writeFile(join(folder,'merge-plan.json'),JSON.stringify(plan,null,2));
if(process.argv.includes('--apply')){
 const hub='http://127.0.0.1:56400';
 async function toggle(path){const r=await fetch(hub+path,{method:'PUT',redirect:'error',signal:AbortSignal.timeout(30000)});assert(r.ok,await r.text());}
 await toggle('/functions/disableBackgroundTriggers');
 try{
  for(let i=0;i<add.length;i+=100)await req(':commit',{writes:add.slice(i,i+100).map(d=>({update:{name:'projects/demo-spai-tup/databases/(default)/documents/'+d.path,fields:d.fields},currentDocument:{exists:false}}))});
  for(const d of existing){const after=await req('/'+d.name.split('/documents/')[1]);assert.equal(hash(after.fields),hash(d.fields),'Existing document changed');}
  for(const d of add){const after=await req('/'+d.path);assert.equal(hash(after.fields),hash(d.fields),'Archive transfer mismatch');}
  await writeFile(join(folder,'merge-result.json'),JSON.stringify({...plan,verifiedAt:new Date().toISOString(),added:add.length,existingUnchanged:true,sourceFilesUnchanged:true},null,2));
 }finally{await toggle('/functions/enableBackgroundTriggers');}
}
console.log(JSON.stringify({before:plan.before,toAdd:plan.toAdd,counts:plan.counts,preservedConflicts:plan.preservedConflicts,applied:process.argv.includes('--apply')}));
