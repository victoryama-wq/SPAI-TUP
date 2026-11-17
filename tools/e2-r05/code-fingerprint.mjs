import {createHash} from 'node:crypto';
import {readdir,readFile} from 'node:fs/promises';
import {extname,resolve} from 'node:path';

// Identifies source and public assets, not the Git base, test data, build,
// dependencies, reports or any credential-like file.
const root=resolve(import.meta.dirname,'../..');
const allowed=new Set(['.ts','.js','.json','.html','.css','.scss','.svg','.png','.jpg','.jpeg','.ico','.webp','.woff','.woff2']);
const excluded=/(?:service[-_]?account|credential|secret|private|password|token|firebase-adminsdk)/i;
const paths=[];
async function visit(folder){
 for(const item of await readdir(resolve(root,folder),{withFileTypes:true})){
  if(excluded.test(item.name)||['node_modules','dist','.local','.angular'].includes(item.name))continue;
  const path=folder+'/'+item.name;
  if(item.isDirectory())await visit(path);else if(item.isFile()&&allowed.has(extname(item.name).toLowerCase()))paths.push(path);
 }
}
for(const folder of ['src','functions','public'])await visit(folder);
for(const file of ['angular.json','firebase.json','firestore.rules','firestore.indexes.json','storage.rules','package.json','package-lock.json','tsconfig.json','tsconfig.app.json'])paths.push(file);
paths.sort((a,b)=>a<b?-1:a>b?1:0);
const entries=[];for(const path of paths){const content=await readFile(resolve(root,path));entries.push(path+'\t'+createHash('sha256').update(content).digest('hex'));}
console.log(`Código y recursos: ${paths.length} archivos; SHA-256 ${createHash('sha256').update(entries.join('\n'),'utf8').digest('hex')}`);
