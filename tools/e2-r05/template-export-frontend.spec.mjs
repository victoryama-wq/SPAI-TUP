import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';

const source=await readFile(new URL('../../src/app/features/moodle/pages/moodle-page.component.ts',import.meta.url),'utf8');
const parsed=ts.createSourceFile('moodle.ts',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
const cls=parsed.statements.find(s=>ts.isClassDeclaration(s)&&s.name?.text==='MoodlePageComponent');
const method=cls.members.find(m=>ts.isMethodDeclaration(m)&&m.name?.getText(parsed)==='exportSelectedCsv');assert(method);
const js=ts.transpileModule(`class Probe { ${method.getText(parsed)} }; globalThis.Probe=Probe`,
  {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None}}).outputText;
const stored=new Map(),calls=[];let mode='uncertain',template={id:'t',templateCourse:'SHORT',name:'Nombre'},category='5';
const sessionStorage={getItem:key=>stored.get(key)||null,setItem:(key,value)=>stored.set(key,value),removeItem:key=>stored.delete(key)};
const rows=[{id:'a',revision:3,cycle:'27-1'}];
const httpsCallable=(_functions,name)=>async request=>{
  calls.push({name,request});
  if(name==='r04ExportCheck')return {data:{rows}};
  if(request.action==='cancel')return {data:{state:'CANCELADO',operationId:request.operationId}};
  if(mode==='uncertain'){const e=Error('red interrumpida');e.code='functions/unavailable';throw e;}
  if(mode==='rejected'){const e=Error('catálogo cambiado');e.code='functions/aborted';throw e;}
  if(mode==='change')template={...template,id:'other'};
  return {data:{state:'LISTO',operationId:request.operationId,rowCount:request.items.length}};
};
const context={httpsCallable,sessionStorage,randomId:()=> 'same-operation'};vm.runInNewContext(js,context);
const downloads=[],messages=[];
const page=Object.assign(new context.Probe(),{
  canExportBatch:()=>true,exportContextStillCurrent:()=>()=>true,selectedMoodleAssignments:()=>rows,
  activeCycleCode:()=> '27-1',session:()=>({authUid:'fixture'}),r04Functions:{},
  templateCatalogService:{activeVersionId:()=> 'v1'},categoryForAssignment:()=>({categoryNumber:category}),
  templateForAssignment:()=>template,moodleShortname:()=> 'COURSE',moodleFullname:()=> 'Curso',
  escapeCsvValue:value=>String(value),downloadTextFile:(...args)=>downloads.push(args),
  showMessage:(message,type)=>messages.push({message,type}),errorMessage:error=>error.message,
});
await page.exportSelectedCsv();
assert.equal(downloads.length,0);assert.equal(stored.size,1);assert.match(messages.at(-1).message,/No se generó el CSV/);
const first=calls.find(call=>call.name==='r05TemplateExport').request;
mode='success';await page.exportSelectedCsv();
const attempts=calls.filter(call=>call.name==='r05TemplateExport');
assert.equal(attempts.length,2);assert.deepEqual(JSON.parse(JSON.stringify(attempts[1].request)),JSON.parse(JSON.stringify(first)));
assert.equal(downloads.length,1);assert.equal(stored.size,0);
mode='uncertain';await page.exportSelectedCsv();assert.equal(stored.size,1);
category='6';await page.exportSelectedCsv();assert.equal(stored.size,0);
assert.equal(calls.at(-1).request.action,'cancel');assert.equal(downloads.length,1);
mode='change';await page.exportSelectedCsv();assert.equal(downloads.length,1);
assert.match(messages.at(-1).message,/cambió una plantilla/);
mode='rejected';template={id:'t',templateCourse:'SHORT',name:'Nombre'};await page.exportSelectedCsv();
assert.equal(calls.at(-1).request.action,'cancel');assert.equal(stored.size,0);assert.equal(downloads.length,1);
console.log('template-export-frontend: PASS (respuesta incierta, reintento idéntico, cancelación y selección cambiada)');
