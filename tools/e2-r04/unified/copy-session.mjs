import {createRequire} from 'node:module';
const require=createRequire(new URL('../../../functions/package.json',import.meta.url));
const P=require('./security/policy');
/** Native current SPAI identity. This adapter has no fixture login or write API. */
export function spaiCopySession(auth,readProfile){
  return {auth,async get(path){
    if(!/^lab_profiles\/[\w-]+$/.test(path))throw Error('PROFILE_PATH_ONLY');
    const uid=path.split('/')[1],p=await readProfile(uid);
    if(!P.isGeneral(p)||p.authUid!==uid)throw Object.assign(Error('SYSTEMS_REQUIRED'),{status:403});
    return {uid,name:p.name,role:'ADMIN_GENERAL',active:true,until:Date.parse('2100-01-01T00:00:00Z'),
      revision:p.revision??0,caps:['SUMMARY','DETAIL','PREPARE','AUTHORIZE','QUERY'],scopes:P.effective(p,null).scope.programs};
  }};
}
