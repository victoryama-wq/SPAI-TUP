import {environment} from '../../../environments/environment';
export const retirementOperatorLocal=()=>environment.mode==='local'&&'retirementOperatorLocal' in environment&&environment.retirementOperatorLocal===true;
export const r04FirebasePrepared=()=>environment.mode==='production'&&environment.firebase.projectId==='spai-6ef68'&&'r04FirebasePrepared' in environment&&environment.r04FirebasePrepared===true;
export const retirementOperatorAvailable=()=>retirementOperatorLocal()||r04FirebasePrepared();
