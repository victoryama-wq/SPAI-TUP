// Same explicit laboratory correspondence as the accepted UI; no production grants.
export const caps = ['SUMMARY','DETAIL','PREPARE','AUTHORIZE','QUERY'];
export const profiles = {
  AG:{name:'Sistemas DEMO',role:'ADMIN_GENERAL',caps,scopes:['ADM','DER']},
  AD:{name:'Auxiliar delegado DEMO',role:'ADMIN_OPERATIVO',caps,scopes:['ADM']},
  AC:{name:'Auxiliar consulta DEMO',role:'ADMIN_OPERATIVO',caps:['SUMMARY'],scopes:['ADM']},
  AR:{name:'Auxiliar recuperación DEMO',role:'ADMIN_OPERATIVO',caps:['RECOVER'],scopes:['ADM']},
  N:{name:'Coordinación DEMO',role:'COORDINACION_ACADEMICA',caps:['EDIT'],scopes:['ADM']},
  OTHER:{name:'Otro ámbito DEMO',role:'ADMIN_OPERATIVO',caps,scopes:['DER']},
  PREP:{name:'Preparador DEMO',role:'ADMIN_OPERATIVO',caps:['SUMMARY','DETAIL','PREPARE'],scopes:['ADM']},
};
export const fail=(code,status=409)=>{throw Object.assign(Error(code),{status});};
export async function seedAccounts(env) {
  for(const [uid,p] of Object.entries(profiles)) {
    await env.auth.createUser({uid,email:uid+'@fixture.invalid',password:'Fixture-only-2026!',displayName:p.name});
    await env.put('lab_profiles/'+uid,{...p,active:true,until:Date.now()+86400000,revision:1});
  }
}
export async function principal(env,token,cap,scopes=['ADM']) {
  let t,u;try{t=await env.auth.verifyIdToken(token);u=await env.auth.getUser(t.uid);}catch{fail('AUTH_REQUIRED',401);}
  if(u.disabled)fail('AUTH_REVOKED',403);
  const p=await env.get('lab_profiles/'+t.uid);
  if(!p.active||p.until<=Date.now()||!['ADMIN_GENERAL','ADMIN_OPERATIVO'].includes(p.role)||!p.caps.includes(cap))fail('CAPABILITY_REQUIRED:'+cap,403);
  if(!scopes.every(s=>p.scopes.includes(s)||(p.role==='ADMIN_GENERAL'&&p.scopes.includes('*'))))fail('OUT_OF_SCOPE',403);
  return {...p,uid:t.uid};
}
