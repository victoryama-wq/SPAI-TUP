import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import test from 'node:test';
const req=createRequire(import.meta.url),ts=req('typescript');let prepared=true;
const source=readFileSync(fileURLToPath(new URL('../../../src/app/features/users/data/module-permission.service.ts',import.meta.url)),'utf8'),exports={};
const dependencies={'@angular/core':{Injectable:()=>v=>v},'../../../../environments/environment':{environment:{mode:'production'}},'../../../core/data/consolidated-local':{consolidatedLocal:()=>false},'../../../core/data/retirement-operator-local':{r04FirebasePrepared:()=>prepared}};
new Function('require','exports','window',ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,experimentalDecorators:true}}).outputText)(n=>{assert(n in dependencies,n);return dependencies[n];},exports,{location:{port:''}});
test('Original recovery section is available to institutional Systems, including auxiliary display labels',()=>{
 const systems={status:'Activo',permissionSchemaVersion:2,baseRole:'ADMIN_GENERAL',role:'Auxiliar de Sistemas'};
 assert.equal(exports.canQueryRetiredCycles(systems),true);assert.equal(exports.canQueryRetiredCycles({...systems,status:'Inactivo'}),false);
 assert.equal(exports.canQueryRetiredCycles({...systems,delegationActive:false}),false);
 for(const role of ['COORDINACION_ACADEMICA','CUSTOM','ALTA_DOCENTES'])assert.equal(exports.canQueryRetiredCycles({...systems,baseRole:role}),false);
 prepared=false;assert.equal(exports.canQueryRetiredCycles(systems),false);prepared=true;
});
