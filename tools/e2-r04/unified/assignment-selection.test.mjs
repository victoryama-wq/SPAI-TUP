// Targeted repository lifecycle test: no live service, emulator or 4225.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {resolve,join} from 'node:path';
import {root} from '../c05-plan/firestore-lab.mjs';
const req=createRequire(join(root,'package.json')),ts=req('typescript');
const callbacks=[],cleanups=[];let snapshots=0,queryAllowed=true,authenticated=true,listener;
const user={},session={session:()=>user},auth={isAuthenticated:()=>authenticated};
const signal=value=>{const fn=()=>value;fn.set=next=>{value=next;};fn.update=f=>{value=f(value);};fn.asReadonly=()=>fn;return fn;};
const DestroyRef={},UserSessionService={},AuthService={};
const angular={signal,computed:f=>f,effect:f=>callbacks.push(f),DestroyRef,inject:token=>token===DestroyRef?{onDestroy:()=>{}}:token===UserSessionService?session:auth};
const firebase={onSnapshot:(_query,_options,next)=>{snapshots++;listener=next;return()=>{};}};
const dependencies={'@angular/core':angular,'firebase/firestore':firebase,'../auth/user-session.service':{UserSessionService},
 '../auth/auth.service':{AuthService},'./authorized-query':{authorizedQuery:()=>queryAllowed?{}:null}};
const source=await readFile(join(root,'src/app/core/data/firestore.repository.ts'),'utf8');
const output=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const exported={};new Function('require','exports','window',output)(name=>{assert(name in dependencies,name);return dependencies[name];},exported,{addEventListener:()=>{},removeEventListener:()=>{}});
class Selection extends exported.FirestoreRepository{
 confirmed=false;available=false;key='none';
 constructor(){super({},'asignaciones');}
 selectionReady(){return this.confirmed;}
 selectionAvailable(){return this.available;}
 selectionKey(){return this.key;}
}
const repo=new Selection(),run=()=>{while(cleanups.length)cleanups.pop()();callbacks[0](fn=>cleanups.push(fn));};
const cases=[],pass=name=>cases.push({name,state:'PASS'});
run();assert.equal(snapshots,0);assert.equal(repo.readState(),'loading');assert.deepEqual(repo.items(),[]);
pass('No subscription before server cycle confirmation');
repo.confirmed=true;run();assert.equal(snapshots,0);assert.equal(repo.ready(),true);assert.deepEqual(repo.items(),[]);
pass('Authorized module with no eligible cycle has an empty result, not a sentinel query or a permissions error');
repo.available=true;repo.key='29-2';run();assert.equal(snapshots,1);
listener({metadata:{fromCache:false,hasPendingWrites:false},docs:[{id:'fixture',data:()=>({cycle:'29-2'})}]});assert.equal(repo.items().length,1);
repo.confirmed=false;run();assert.deepEqual(repo.items(),[]);assert.equal(repo.ready(),false);
pass('Confirmed cycle subscribes normally; unconfirmed transition withdraws previous rows');
repo.confirmed=true;repo.available=false;queryAllowed=false;run();assert.equal(repo.readState(),'restricted');assert.deepEqual(repo.items(),[]);assert.equal(snapshots,1);
pass('No-selection handling never turns a denied module into an authorized one');
while(cleanups.length)cleanups.pop()();
const report={cases,method:'TypeScript-transpiled repository with injected subscription/session doubles',realFirebaseTouched:false,live4225Accessed:false,humanAcceptance:false,executor:'Codex'};
const folder=resolve(process.argv[2]);await mkdir(folder,{recursive:true});await writeFile(join(folder,'assignment-selection-validation.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));
