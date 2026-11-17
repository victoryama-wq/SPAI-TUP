import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import test from 'node:test';
const req=createRequire(import.meta.url),ts=req('typescript'),exports={};
const source=readFileSync(fileURLToPath(new URL('../../../src/app/features/assignments/data/assignment-order.ts',import.meta.url)),'utf8');
new Function('exports',ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(exports);
test('Complete authorized result preserves date order, tie order, deletion filter and input immutability',()=>{
 const rows=[{id:'A',updatedAt:'2026-01-01T00:00:00Z'},{id:'z',updatedAt:'2026-02-01T00:00:00Z'},
 {id:'a',updatedAt:'2026-02-01T00:00:00Z'},{id:'deleted',updatedAt:'2027-01-01T00:00:00Z',deletedAt:'2026-01-01T00:00:00Z'},
 {id:'missing'},{id:'null',updatedAt:null}];
 const before=structuredClone(rows);assert.deepEqual(exports.visibleAssignments(rows).map(r=>r.id),['z','a','A','null']);assert.deepEqual(rows,before);
});
test('Unconfirmed or withdrawn server result stays empty; no retained rows or invented timestamp',()=>{
 const row={id:'one',updatedAt:'2026-01-01T00:00:00Z'};assert.equal(exports.visibleAssignments([row])[0],row);
 assert.deepEqual(exports.visibleAssignments([]),[]);assert.deepEqual(exports.visibleAssignments([{id:'undated'}]),[]);
});
test('Legacy Timestamp values preserve Firestore type order, nanoseconds and equal-date document ties',()=>{
 const rows=[{id:'a',updatedAt:{seconds:2,nanoseconds:3}},{id:'z',updatedAt:{seconds:2,nanoseconds:3}},
 {id:'newer',updatedAt:{seconds:2,nanoseconds:4}},{id:'null',updatedAt:null},{id:'string',updatedAt:'2026-01-01T00:00:00Z'}];
 assert.deepEqual(exports.visibleAssignments(rows).map(r=>r.id),['string','newer','z','a','null']);
});
