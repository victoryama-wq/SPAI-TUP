import { effect, inject, Injectable, NgZone, signal } from '@angular/core';
import { httpsCallable } from 'firebase/functions';
import { UserSessionService } from '../auth/user-session.service';
import { FIREBASE_FUNCTIONS } from '../firebase/firebase.tokens';
import { pendingBatch, prepareBatch, resolveBatch } from './r05-batch-journal';
import { hasAccess, isSystems } from '../../features/users/data/module-permission.service';
import { UpsertGroupPayload } from '../../features/groups/data/groups.repository';

export type GroupBatchRow={rowNumber:number;group:UpsertGroupPayload;expectedUpdatedAt:string|null};
export type GroupBatch={batchId:string;state:string;total:number;next:number;
 rows:{rowNumber:number;fullGroup:string}[];results:{index:number;groupId:string}[];
 failure:{index:number;message:string}|null};

@Injectable({providedIn:'root'})
export class R05GroupBatchService {
 private readonly session=inject(UserSessionService);
 private readonly functions=inject(FIREBASE_FUNCTIONS);
 private readonly zone=inject(NgZone);
 private owner:object|null=null;
 private generation=0;
 readonly batches=signal<GroupBatch[]>([]);
 readonly busy=signal(false);
 readonly loading=signal(false);
 readonly error=signal('');
 constructor(){effect(()=>{const current=this.session.session();if(current===this.owner)return;
  this.owner=current;++this.generation;this.batches.set([]);this.error.set('');
  if(current?.authUid&&isSystems(current.appUser)&&hasAccess(current.appUser,'grupos',true))void this.refresh().catch(()=>undefined);
 });}
 private call<T>(data:Record<string,unknown>):Promise<T>{return httpsCallable<Record<string,unknown>,T>(this.functions,'r05GroupBatch',{timeout:120000})(data).then(r=>r.data);}
 async refresh():Promise<void>{
  const owner=this.session.session(),generation=++this.generation;if(!owner){this.batches.set([]);return;}
  this.loading.set(true);this.error.set('');
  try{const result=await this.call<{batches:GroupBatch[]}>({action:'list'});
   if(generation===this.generation&&owner===this.session.session()){
    const pending=pendingBatch('groups',owner.authUid);if(pending&&result.batches.some(batch=>batch.batchId===pending))resolveBatch('groups',owner.authUid,pending);
    this.zone.run(()=>this.batches.set(result.batches));
   }
  }catch(error){if(generation===this.generation)this.zone.run(()=>{this.batches.set([]);this.error.set('No se pudieron consultar los lotes. Reintenta antes de cargar.');});throw error;}
  finally{if(generation===this.generation)this.zone.run(()=>this.loading.set(false));}
 }
 private update(batch:GroupBatch):void{this.zone.run(()=>this.batches.update(items=>[batch,...items.filter(item=>item.batchId!==batch.batchId)]));}
 async begin(rows:GroupBatchRow[]):Promise<GroupBatch>{
  if(this.busy()||this.loading()||this.error())throw Error('Espera la consulta de lotes.');
  if(this.batches().some(item=>['LISTO','EJECUTANDO'].includes(item.state)))throw Error('Reanuda primero el lote pendiente.');
  const owner=this.session.session();if(!owner)throw Error('Inicia sesión.');this.busy.set(true);
  try{const id=prepareBatch('groups',owner.authUid),batch=await this.call<GroupBatch>({action:'begin',batchId:id,rows});
   if(owner!==this.session.session())throw Error('La sesión cambió; consulta los lotes antes de continuar.');resolveBatch('groups',owner.authUid,id);this.update(batch);return batch;
  }catch(error){try{await this.refresh();}catch{/* Se conserva el error visible. */}throw error;}
  finally{this.busy.set(false);}
 }
 async run(batchId:string):Promise<GroupBatch>{
  if(this.busy()||this.loading()||this.error())throw Error('No se puede continuar mientras la consulta está pendiente.');
  const owner=this.session.session();if(!owner)throw Error('Inicia sesión.');this.busy.set(true);
  try{let batch=this.batches().find(item=>item.batchId===batchId);if(!batch)throw Error('Lote no disponible.');
   while(['LISTO','EJECUTANDO'].includes(batch.state)){
    batch=await this.call<GroupBatch>({action:'step',batchId});
    if(owner!==this.session.session())throw Error('La sesión cambió; consulta los lotes antes de continuar.');this.update(batch);
   }return batch;
  }catch(error){try{await this.refresh();}catch{/* Se conserva el error visible. */}throw error;}
  finally{this.busy.set(false);}
 }
}
