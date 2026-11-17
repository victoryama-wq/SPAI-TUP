import {inject, Injectable} from '@angular/core';
import {FIREBASE_AUTH,FIREBASE_FUNCTIONS} from '../firebase/firebase.tokens';
import {httpsCallable} from 'firebase/functions';
import {r04FirebasePrepared} from './retirement-operator-local';
import {consolidatedLocal} from './consolidated-local';

export interface CopyRow {id:string;generation:number;storageGeneration:number;sourceGeneration?:string;sourceStorageGeneration?:string;parentCopyId?:string;kind:string;label:string;available:boolean;selectable:boolean;reason:string;retainedUntil?:string;}
export interface CopyPlan {id:string;hash:string;state:string;authorizedOperation?:string;copies:{id:string;contentGeneration:number;storageGeneration:number;sourceGeneration?:string;sourceStorageGeneration?:string}[];preserved:string[];blockers:string[];}
export interface CopyJob {jobId:string;state:string;actor:string;progress:number;total:number;pendingEvidence:boolean;block:string|null;}
export interface CopyDetail {id:string;state:string;manifestHash:string;version:string;actor:{id:string;name:string};plan:{reason:string;copyIds:string[];preservationIds?:string[];retainedCopyIds?:string[];targets:{copyId:string;contentGeneration:number;storageGeneration:number}[]};steps:Record<string,{copyId:string;state:string;attempts:number}>;receipt?:{label:string;at:string;preservedCopyIds?:string[];otherKnownCopyIds?:string[]};coordination?:{state:string;binding?:string;notice?:string;readers:{ticketId:string;expiresAt:number|null}[]};}
export interface CopyReply {id?:string;state?:string;operationUnknown?:boolean;commandReceipt?:{operationId:string;state:string;at:string};}
export class CopyApiError extends Error {constructor(public code:string,public status:number){super(code);}}

/** Native SPAI session; no second login, credentials, selectable adapter or delete endpoint. */
@Injectable({providedIn:'root'})
export class CopyControlService {
  private readonly auth=inject(FIREBASE_AUTH);
  private readonly functions=inject(FIREBASE_FUNCTIONS);
  async request<T>(path:string,body?:unknown):Promise<T>{
    if(!consolidatedLocal()){
      if(!r04FirebasePrepared()||path!=='/retired-fixture/delete'||body===undefined)throw new CopyApiError('UNAVAILABLE',403);
      return (await httpsCallable<unknown,T>(this.functions,'r04CycleCopyDelete',{timeout:120000})(body)).data;
    }
    await this.auth.authStateReady();const user=this.auth.currentUser;
    if(!user)throw new CopyApiError('AUTH_REQUIRED',401);
    const token=await user.getIdToken();
    const r=await fetch('/api'+path,{method:body===undefined?'GET':'POST',cache:'no-store',redirect:'error',
      headers:{authorization:'Bearer '+token,'content-type':'application/json'},
      ...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(20000)});
    const data=await r.json();
    if(this.auth.currentUser?.uid!==user.uid)throw new CopyApiError('ACTOR_CHANGED',401);
    if(!r.ok)throw new CopyApiError(data.code??'REQUEST_FAILED',r.status);
    return data as T;
  }
}
