import assert from 'node:assert/strict';
import {fenceAllowsNewRetirement} from './retire.mjs';
import {fenceAllowsNewPlan} from './plan.mjs';
assert.equal(fenceAllowsNewRetirement('OPEN'),true);
assert.equal(fenceAllowsNewRetirement('FINISHED'),true);
for(const state of ['LOCKED',undefined,null,'INCIERTO'])assert.equal(fenceAllowsNewRetirement(state),false);
for(const state of ['OPEN','FINISHED'])assert.equal(fenceAllowsNewPlan(state),true);
for(const state of ['LOCKED',undefined,null,'INCIERTO'])assert.equal(fenceAllowsNewPlan(state),false);
console.log('PASS: nuevo retiro después de finalizar; bloqueo de retiro en curso o desconocido.');
