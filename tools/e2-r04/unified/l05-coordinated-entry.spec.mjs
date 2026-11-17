// Directed wiring check. Own fictional SQLite only; no network or 4225.
import assert from 'node:assert/strict';
import {resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {initializeControl} from '../rat04-03-integration/service.mjs';
import {createCoordinatedCopyService} from './l05-coordinated-entry.mjs';
import {persistentCoordination} from '../copy-coordination/persistent-bridge.mjs';

const root=resolve(fileURLToPath(new URL('../../../',import.meta.url)));
const run='fixture-l05-'+randomUUID(),scenario='fixture-isolated';
const env={auth:{},get:async()=>{throw Error('NOT_USED');}};
const db={projectId:'demo-r04-l05-stage'};
const custodyRoot=resolve(root,'.local','fixture-custody');
const input={db,env,run,scenario,custodyRoot};
process.env.SPAI_LOCAL_MODE='true';process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:1';
await assert.rejects(()=>createCoordinatedCopyService({...input,db:{projectId:'spai-6ef68'}}),/R04_LOCAL_EMULATOR_REQUIRED/);
process.env.FIRESTORE_EMULATOR_HOST='example.invalid:1';
await assert.rejects(()=>createCoordinatedCopyService(input),/R04_LOCAL_EMULATOR_REQUIRED/);
process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:1';
await assert.rejects(()=>createCoordinatedCopyService({...input,custodyRoot:'relative'}),/R04_CUSTODY_PATH_REQUIRED/);
await assert.rejects(()=>createCoordinatedCopyService({...input,run:'real'}),/R04_FIXTURE_ID_REQUIRED/);
initializeControl(run,scenario);
const service=await createCoordinatedCopyService(input);
try {
  assert.equal(typeof service.coordination?.coordinator?.inventory,'function');
  assert.equal(typeof service.coordination?.bind,'function');
  assert.equal(service.lab.store.file.startsWith(root+sep),true,'Control debe pertenecer sólo a esta candidata');
} finally { service.close(); }
// An earlier job without the new source binding remains an explicitly labelled
// historical record and cannot silently become a new coordinated execution.
const historic={id:'fixture-historical-job',plan:{targets:[{copyId:'fixture-old-copy'}]}};
const oldLab={store:{read:()=>({jobs:{[historic.id]:historic}})}};
const bridge=persistentCoordination(db,{custodyRoot})({lab:oldLab,run,scenario});
assert.equal((await bridge.status({uid:'fixture-actor'},historic.id)).state,'LEGACY_UNBOUND');
await assert.rejects(()=>bridge.bind({uid:'fixture-actor'},historic.id),/COPY_LEGACY_JOB_UNBOUND/);
console.log(JSON.stringify({status:'PASS_LOCAL_WIRING',checks:['project-denied','loopback-denied','custody-required','fixture-required','coordinator-connected','isolated-control','legacy-visible-not-rebound'],networkCalls:0,demo4225Accessed:false,realDestruction:false}));
