// Prueba dirigida de los métodos reales de la interfaz con servicios ficticios en memoria.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {webcrypto} from 'node:crypto';
import vm from 'node:vm';
import ts from 'typescript';
const source=await readFile(new URL('../../../src/app/features/cycles/pages/cycle-retirement-operator.component.ts',import.meta.url),'utf8');
const file=ts.createSourceFile('operator.ts',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
const klass=file.statements.find(s=>ts.isClassDeclaration(s)&&s.name?.text==='CycleRetirementOperatorComponent');assert(klass);
const keys=['canStartSelected','retireSelected','applyResult'];
const methods=keys.map(k=>{const m=klass.members.find(x=>ts.isMethodDeclaration(x)&&x.name?.getText(file)===k);assert(m,k);return m.getText(file);});
const js=ts.transpileModule(`class Probe { ${methods.join('\n')} }; globalThis.Probe=Probe;`,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None}}).outputText;
const events=[];const context={crypto:webcrypto,window:{dispatchEvent:e=>events.push(e.type)},Event:class{constructor(type){this.type=type;}}};vm.runInNewContext(js,context);
function signal(value){const fn=()=>value;fn.set=v=>{value=v};fn.update=f=>{value=f(value)};return fn;}
function fixture(handler,plans=[]){
 const calls=[],p=Object.assign(new context.Probe(),{embedded:()=>true,state:signal('ready'),busy:signal(false),unknown:signal(null),error:signal(''),notice:signal(''),selected:signal(null),plans:signal(plans),cycles:signal([{id:'fake-26-3',code:'26-3',revision:7}]),selectedCycleId:()=>'fake-26-3',reason:'Motivo ficticio',sequence:0,owner:()=> 'system-fixture',current:()=>true,rememberIdentity(){},finishPending(){this.unknown.set(null)},failure(e){this.error.set(e.message)},flow:{request:async q=>{calls.push(q);return handler(q)}}});
 p.visiblePlans=()=>p.plans().filter(x=>x.cycle.id===p.selectedCycleId());return {p,calls};
}
const cycle={id:'fake-26-3',code:'26-3'},base={planId:'fake-plan',cycle,state:'VERIFICADO_ENSAYO_LOCAL',blockers:[]};
{
 const f=fixture(q=>q.action==='prepare'?{state:'CONFIRMED',plan:base}:q.action==='confirm'?{state:'CONFIRMED',plan:base,job:{status:'EN_RETIRO',cursor:0,total:1,slotReleased:false}}:q.action==='advance'?{state:'CONFIRMED',plan:base,job:q.expectedCursor===0?{status:'EN_RETIRO',cursor:1,total:1,slotReleased:false}:{status:'COMPLETADO',cursor:2,total:1,slotReleased:true}}:null);
 await f.p.retireSelected();assert.deepEqual(f.calls.map(x=>x.action),['prepare','confirm','advance','advance']);assert.deepEqual(f.calls.slice(2).map(x=>x.expectedCursor),[0,1]);assert.equal(f.calls[0].cycleId,cycle.id);assert.equal(f.calls[0].expectedRevision,7);assert.equal(new Set(f.calls.map(x=>x.operationId)).size,4);assert(f.calls.slice(1).every(x=>x.reason==='Motivo ficticio'&&x.confirmed===true));assert.match(f.p.notice(),/Ciclo retirado/);assert.equal(f.p.canStartSelected(),false);assert(events.includes('spai:retirement-completed'));console.log('PASS: una confirmación, ciclo seleccionado, copia y lotes secuenciales');
}
{
 const f=fixture(()=>({state:'CONFIRMED',plan:{...base,state:'BLOQUEADO',blockers:[{reason:'Dependencia'}]}}));await f.p.retireSelected();assert.deepEqual(f.calls.map(x=>x.action),['prepare']);assert.match(f.p.notice(),/No se retiró/);console.log('PASS: impedimento detiene el retiro');
}
{
 const f=fixture(q=>q.action==='prepare'?{state:'CONFIRMED',plan:base}:{state:'UNKNOWN'});await f.p.retireSelected();assert.deepEqual(f.calls.map(x=>x.action),['prepare','confirm']);assert(f.p.unknown());assert.match(f.p.error(),/no se confirmó/);await f.p.retireSelected();assert.equal(f.calls.length,2);console.log('PASS: respuesta incierta no se repite ni continúa');
}
{
 const running={...base,job:{status:'EN_RETIRO',cursor:1,total:1,slotReleased:false}};const f=fixture(()=>({state:'CONFIRMED',plan:base,job:{status:'COMPLETADO',cursor:2,total:1,slotReleased:true}}),[running]);await f.p.retireSelected();assert.deepEqual(f.calls.map(x=>x.action),['advance']);assert.equal(f.calls[0].planId,'fake-plan');assert.equal(f.calls[0].expectedCursor,1);console.log('PASS: reanudación usa el mismo plan sin copiar de nuevo');
}
{
 const f=fixture(()=>{throw Object.assign(new Error('Permiso revocado'),{details:{noEffects:true}})});await f.p.retireSelected();assert.equal(f.calls.length,1);assert.equal(f.p.unknown(),null);assert.match(f.p.error(),/Permiso revocado/);console.log('PASS: rechazo conocido detiene los pasos');
}
