import {readFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
const workspace=resolve(import.meta.dirname,'../../../../..');
const r05=join(workspace,'SPAI-TUP-R05-CANDIDATE');
const root=resolve(import.meta.dirname,'../../..');
const patches=['docs/evidence/r05-20261112/R05-integracion-v2.patch','docs/evidence/r05-20261112/R05-delta-v2-r05-importadores-consulta.patch'];
const paths=new Set();
for(const patch of patches){const text=await readFile(join(r05,patch),'utf8');for(const m of text.matchAll(/^diff --git a\/(.+?) b\/(.+)$/gm))paths.add(m[2].trim());}
const different=[],missing=[],same=[];
for(const p of [...paths].sort()){
 try{const a=(await readFile(join(root,p),'utf8')).replace(/\r\n/g,'\n'),b=(await readFile(join(r05,p),'utf8')).replace(/\r\n/g,'\n');(a===b?same:different).push(p);}
 catch(e){if(e.code==='ENOENT')missing.push(p);else throw e;}
}
console.log(JSON.stringify({compared:paths.size,same:same.length,different,missing},null,2));
