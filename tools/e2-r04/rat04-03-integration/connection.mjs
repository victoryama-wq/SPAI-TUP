// Attach only to the emulator pair owned by the parent harness. Never discover production.
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { dependencyRoot } from '../rat04-03-ui/environment.mjs';
export function connect({fsPort,authPort,project}) {
  if(project!=='demo-spai-dcopy-ui'||![fsPort,authPort].every(n=>Number.isInteger(n)&&n>1024&&n<65536))throw Error('OWNED_EMULATORS_REQUIRED');
  process.env.FIREBASE_AUTH_EMULATOR_HOST='127.0.0.1:'+authPort;
  for(const k of Object.keys(process.env))if(/^(GOOGLE_|GCLOUD_|CLOUDSDK_)/i.test(k))delete process.env[k];
  const admin=createRequire(resolve(dependencyRoot,'functions/package.json'))('firebase-admin');
  const app=admin.initializeApp({projectId:project},'integration-'+process.pid),auth=app.auth();
  const decode=v=>'mapValue'in v?Object.fromEntries(Object.entries(v.mapValue.fields||{}).map(([k,x])=>[k,decode(x)])):'arrayValue'in v?(v.arrayValue.values||[]).map(decode):'integerValue'in v?Number(v.integerValue):Object.values(v)[0];
  return {auth,
    async get(path) {
      if(!/^lab_profiles\/[\w-]+$/.test(path))throw Error('PROFILE_PATH_ONLY');
      const r=await fetch(`http://127.0.0.1:${fsPort}/v1/projects/${project}/databases/(default)/documents/${path}`,{headers:{authorization:'Bearer owner'},signal:AbortSignal.timeout(5000),redirect:'error'});
      const v=await r.json();if(!r.ok)throw Error('AUTHORITY_UNAVAILABLE');return decode({mapValue:{fields:v.fields}});
    },
    async login(id) {
      const r=await fetch(`http://127.0.0.1:${authPort}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fixture-only`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:id+'@fixture.invalid',password:'Fixture-only-2026!',returnSecureToken:true}),signal:AbortSignal.timeout(5000),redirect:'error'});
      const v=await r.json();if(!r.ok)throw Error('AUTH_EMULATOR_LOGIN_FAILED');return v.idToken;
    },close:()=>app.delete()};
}
