import {readdir,readFile,writeFile,mkdir,lstat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,join,relative} from 'node:path';
const root=resolve(import.meta.dirname,'../../..');
const targets=['src','public','functions','tools/e2-r04','tools/e2-r05','firestore.rules','firestore.indexes.json','angular.json','package.json'];
const files=[];
async function visit(path){
 const st=await lstat(path);if(st.isSymbolicLink())return;
 if(st.isDirectory())for(const entry of await readdir(path)){
  if(['node_modules','.git','.local','dist'].includes(entry))continue;
  await visit(join(path,entry));
 }else if(st.isFile()){
  const data=await readFile(path);files.push({path:relative(root,path).replaceAll('\\','/'),sha256:createHash('sha256').update(data).digest('hex'),bytes:data.length});
 }
}
for(const target of targets){try{await visit(join(root,target))}catch(e){if(e.code!=='ENOENT')throw e;}}
files.sort((a,b)=>a.path.localeCompare(b.path,'en'));
const fingerprint=createHash('sha256').update(files.map(f=>f.path+'\t'+f.sha256).join('\n')).digest('hex');
const folder=join(root,'docs/evidence/r04-r05-20261112');await mkdir(folder,{recursive:true});
const result={scope:'Código y configuración de candidata aislada; no identifica demo ni producción',baseGit:'347097660b6d31d71a7c18807930e679a23751ad',
  note:'Base Git no contiene los cambios locales; se excluyen dependencias, build, datos, respaldos y demos',fingerprint,algorithm:'SHA-256 de rutas y SHA-256 de contenidos, separados por tabulador y líneas LF',files};
await writeFile(join(folder,'manifest-v2.json'),JSON.stringify(result,null,2),{flag:'wx'});
console.log(JSON.stringify({fingerprint,files:files.length,path:join(folder,'manifest-v2.json')}));
