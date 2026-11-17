// Owned loopback emulators only. No exports, deletes, real credentials or downloads.
import { createRequire } from 'node:module';
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
export const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
export const here = dirname(fileURLToPath(import.meta.url));
export const dependencyRoot = resolve(root, '../SPAI-TUP-CONTINUIDAD');
export const localRequire = createRequire(resolve(dependencyRoot, 'package.json'));
export const project = 'demo-spai-dcopy-ui';
export const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true }).trim();
// Snapshot candidates have no Git identity. Never attribute their code to a
// reference commit; their directed runner records a content fingerprint instead.
export const sha = existsSync(resolve(root,'.git')) ? git(['rev-parse', 'HEAD']) : null;
export const build = sha ? 'dcopy-integrated-local-' + sha.slice(0, 12) : 'dcopy-uncommitted-snapshot';
export async function freePort() {
  const s = createServer(); await new Promise((ok,no) => { s.once('error',no); s.listen(0,'127.0.0.1',ok); });
  const n = s.address().port; await new Promise(ok=>s.close(ok)); return n;
}
function value(v) {
  if (v === null) return {nullValue:null};
  if (typeof v === 'string') return {stringValue:v};
  if (typeof v === 'boolean') return {booleanValue:v};
  if (typeof v === 'number') return {integerValue:String(v)};
  if (Array.isArray(v)) return {arrayValue:{values:v.map(value)}};
  return {mapValue:{fields:Object.fromEntries(Object.entries(v).map(([k,x])=>[k,value(x)]))}};
}
function decode(v) {
  if ('mapValue' in v) return Object.fromEntries(Object.entries(v.mapValue.fields||{}).map(([k,x])=>[k,decode(x)]));
  if ('arrayValue' in v) return (v.arrayValue.values||[]).map(decode);
  if ('integerValue' in v) return Number(v.integerValue);
  return Object.values(v)[0];
}
export async function startEnvironment(folder,options={}) {
  const project=options.projectId??'demo-spai-dcopy-ui';
  if(!/^demo-[a-z0-9-]+$/.test(project))throw Error('DEMO_PROJECT_REQUIRED');
  mkdirSync(folder,{recursive:true});
  const java = resolve(dependencyRoot,'tools/runtime/jdk-21.0.13+9/bin/java.exe');
  const jar = resolve(process.env.USERPROFILE,'.cache/firebase/emulators/cloud-firestore-emulator-v1.22.0.jar');
  if (![java,jar].every(existsSync)) throw Error('DEPENDENCIAS_LOCALES_AUSENTES');
  const fsPort=await freePort(), wsPort=await freePort(), authPort=await freePort();
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^(GOOGLE_|FIREBASE_|GCLOUD_|CLOUDSDK_|JAVA_TOOL_OPTIONS|JDK_JAVA_OPTIONS|_JAVA_OPTIONS)/i.test(k)));
  Object.assign(env,{TEMP:folder,TMP:folder,TMPDIR:folder});
  const child=spawn(java,['-Djdk.net.unixdomain.tmpdir='+folder,'-Duser.language=en','-jar',jar,'--host','127.0.0.1','--port',String(fsPort),'--websocket_port',String(wsPort),'--project_id',project,'--single_project_mode','true','--single_project_mode_error','true','--rules',resolve(here,'lab.rules')],{cwd:folder,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
  let log='',startupError; child.once('error',e=>startupError=e);
  const exited=new Promise(ok=>child.once('close',ok));
  for(const s of [child.stdout,child.stderr])s.on('data',d=>log+=d);
  const {AuthEmulator}=localRequire('firebase-tools/lib/emulator/auth');
  const authEmulator=new AuthEmulator({host:'127.0.0.1',port:authPort,projectId:project,singleProjectMode:'Error'});
  let app;
  const stop=async()=>{await app?.delete(); await authEmulator.stop();if(child.exitCode===null)child.kill();await exited;};
  try {
    for(let i=0;i<300&&!log.includes('Dev App Server is now running');i++){if(startupError||child.exitCode!==null)throw Error('FIRESTORE_START_FAILED:'+log);await delay(100);}
    if(!log.includes('Dev App Server is now running'))throw Error('FIRESTORE_TIMEOUT:'+log);
    await authEmulator.start();
    process.env.FIREBASE_AUTH_EMULATOR_HOST='127.0.0.1:'+authPort;
    const admin=createRequire(resolve(dependencyRoot,'functions/package.json'))('firebase-admin');
    app=admin.initializeApp({projectId:project},'dcopy-'+fsPort);
    const auth=app.auth();
    const base=`http://127.0.0.1:${fsPort}/v1/projects/${project}/databases/(default)/documents`;
    const emulatorBase=`http://127.0.0.1:${fsPort}/emulator/v1/projects/${project}`;
    const rulesSource=readFileSync(resolve(here,'lab.rules'),'utf8'),rulesTraces=[];
    const loadRules=async(content=rulesSource)=>{const r=await fetch(emulatorBase+':securityRules',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({rules:{files:[{name:'lab.rules',content}]}})});if(r.status!==200)throw Error('RULES_LOAD_FAILED:'+await r.text());};
    const request=async(path,{token='owner',method='GET',body}={})=>{
      if(!/^[a-z_]+\/[a-zA-Z0-9_-]+$/.test(path))throw Error('RUTA_LAB_INVALIDA');
      // Reset ONLY coverage by reinstalling the same laboratory policy; no data reset.
      // Authenticated Rules requests in this harness are serialized.
      if(token!=='owner')await loadRules();
      const r=await fetch(base+'/'+path,{method,redirect:'error',signal:AbortSignal.timeout(10000),headers:{authorization:'Bearer '+token,'content-type':'application/json'},...(body?{body:JSON.stringify({fields:value(body).mapValue.fields})}:{})});
      const data=await r.json();
      if(token!=='owner'){
        const coverage=await fetch(emulatorBase+':ruleCoverage').then(r=>r.json());
        rulesTraces.push({path,method,actor:JSON.parse(Buffer.from(token.split('.')[1],'base64url')).user_id,response:{status:r.status,body:data.error?{error:data.error}:{authorized:true}},coverage,requestBound:true});
      }
      return {status:r.status,code:data.error?.status,data:data.fields?decode({mapValue:{fields:data.fields}}):undefined,message:data.error?.message};
    };
    const put=async(path,body)=>{const r=await request(path,{method:'PATCH',body});if(r.status!==200)throw Error(JSON.stringify(r));};
    const get=async path=>{const r=await request(path);if(r.status!==200)throw Error('READ_FAILED:'+r.status);return r.data;};
    const login=async id=>{
      const r=await fetch(`http://127.0.0.1:${authPort}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fixture-only`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:id+'@fixture.invalid',password:'Fixture-only-2026!',returnSecureToken:true})});
      const v=await r.json();if(!r.ok)throw Error('AUTH_EMULATOR_LOGIN_FAILED');return v.idToken;
    };
    return {auth,request,get,put,login,stop,log:()=>log,rulesTraces,ports:{fsPort,authPort,wsPort},base,project};
  }catch(e){await stop();throw e;}
}
