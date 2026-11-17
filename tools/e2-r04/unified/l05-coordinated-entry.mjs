// Entry adapter for the isolated R04/L05 candidate. No listener, data import or deletion adapter.
import {isAbsolute,resolve} from 'node:path';
import {createService} from '../rat04-03-integration/service.mjs';
import {persistentCoordination} from '../copy-coordination/persistent-bridge.mjs';

export async function createCoordinatedCopyService({db,env,run,scenario,custodyRoot}) {
  if(!db||typeof db.projectId!=='string'||!/^demo-[a-z0-9-]+$/.test(db.projectId)
    ||process.env.SPAI_LOCAL_MODE!=='true'||!/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST||'')) {
    throw new Error('R04_LOCAL_EMULATOR_REQUIRED');
  }
  if(typeof custodyRoot!=='string'||!isAbsolute(custodyRoot)||!custodyRoot.trim())throw new Error('R04_CUSTODY_PATH_REQUIRED');
  if(!/^fixture-[a-zA-Z0-9_-]{1,96}$/.test(run||'')||!/^fixture-[a-zA-Z0-9_-]{1,96}$/.test(scenario||''))throw new Error('R04_FIXTURE_ID_REQUIRED');
  return createService(env,{run,scenario,coordinationFactory:persistentCoordination(db,{custodyRoot:resolve(custodyRoot)})});
}
