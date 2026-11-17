import assert from 'node:assert/strict';
import {inventory} from './inventory.mjs';
import {scenario,row,input} from './fixtures.mjs';
const ns='projects/demo-spai-r04-c05-plan-source/databases/c05-retire-foreign-test';
const base=scenario(ns).map(x=>({...x,exists:true,updateTime:'2026-11-12T00:00:00Z'}));
const foreign=row('asignaciones/ultimo',{cycle:'27-1',program:'DER',group:'27-1 ADM 11 01',subjectId:'DEMO101',
  teacherMoodleUser:'docente-ficticio',moodleId:'OTRO-FICTICIO',status:'EN_REVISION',shared:false,sharedGroups:[],
  moodleIdFollowUp:{requestId:'missing-followup',kind:'REVISION'}});
function run(value){return inventory({namespace:ns,rows:base.map(x=>x.path===foreign.path?{...value,exists:true,updateTime:x.updateTime}:x)},input);}
const result=run(foreign),entry=result.entries.find(x=>x.path===foreign.path);
assert.equal(entry.classification,'CONSERVAR');assert(entry.warnings.some(x=>x.startsWith('OTRO_CICLO:')));
const crossed=row('asignaciones/ultimo',{cycle:'27-1',program:'DER',group:'27-1 ADM 11 01',subjectId:'DEMO101',
  teacherMoodleUser:'docente-ficticio',moodleId:'OTRO-FICTICIO',status:'EN_REVISION',shared:true,sharedGroups:['26-3 ADM 11 01']});
const blocked=run(crossed).entries.find(x=>x.path===crossed.path);
assert.equal(blocked.classification,'BLOQUEAR');assert(blocked.reasons.includes('VINCULO_CRUZADO_O_CONTRADICTORIO'));
console.log('PASS: errores comprobados del otro ciclo se conservan; vínculo cruzado permanece bloqueado.');
