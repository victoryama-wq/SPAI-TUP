import { effect, inject, Injectable, NgZone, signal } from '@angular/core';
import { httpsCallable } from 'firebase/functions';
import { UserSessionService } from '../auth/user-session.service';
import { FIREBASE_FUNCTIONS } from '../firebase/firebase.tokens';
import { pendingBatch, prepareBatch, resolveBatch } from './r05-batch-journal';
import { hasAccess, hasCapability, isSystems } from '../../features/users/data/module-permission.service';

export type TeacherBatchRow={rowNumber:number;expectedUpdatedAt:string|null;teacher:{moodleUser:string;teacherCode:string;fullName:string;status:string;email:string;
 paymentType:string;category:string;phone:string;location:string;notes:string;coordinatorIds:string[]}};
export type TeacherBatch={batchId:string;state:string;total:number;next:number;
 rows:{rowNumber:number;moodleUser:string}[];results:{index:number;teacherId:string}[];
 failure:{index:number;message:string}|null};

@Injectable({providedIn:'root'})
export class R05TeacherBatchService {
 private readonly session=inject(UserSessionService);
 private readonly functions=inject(FIREBASE_FUNCTIONS);
 private readonly zone=inject(NgZone);
 private owner:object|null=null;
 private generation=0;
 readonly batches=signal<TeacherBatch[]>([]);
 readonly busy=signal(false);
 readonly loading=signal(false);
 readonly error=signal('');
 constructor(){effect(()=>{const current=this.session.session();if(current===this.owner)return;
  this.owner=current;++this.generation;this.batches.set([]);this.error.set('');
  if(current?.authUid&&isSystems(current.appUser)&&hasAccess(current.appUser,'docentes',true)&&hasCapability(current.appUser,'VALIDATE_TEACHERS'))void this.refresh().catch(()=>undefined);
 });}
 private call<T>(data:Record<string,unknown>):Promise<T>{return httpsCallable<Record<string,unknown>,T>(this.functions,'r05TeacherBatch',{timeout:120000})(data).then(r=>r.data);}
 async refresh():Promise<void>{
  const owner=this.session.session(),generation=++this.generation;if(!owner){this.batches.set([]);return;}
  this.loading.set(true);this.error.set('');
  try{const result=await this.call<{batches:TeacherBatch[]}>({action:'list'});
   if(generation===this.generation&&owner===this.session.session()){
    const pending=pendingBatch('teachers',owner.authUid);if(pending&&result.batches.some(batch=>batch.batchId===pending))resolveBatch('teachers',owner.authUid,pending);
    this.zone.run(()=>this.batches.set(result.batches));
   }
  }catch(error){if(generation===this.generation)this.zone.run(()=>{this.batches.set([]);this.error.set('No se pudieron consultar los lotes. Reintenta antes de cargar.');});throw error;}
  finally{if(generation===this.generation)this.zone.run(()=>this.loading.set(false));}
 }
 private update(batch:TeacherBatch):void{this.zone.run(()=>this.batches.update(items=>[batch,...items.filter(item=>item.batchId!==batch.batchId)]));}
 async begin(rows:TeacherBatchRow[]):Promise<TeacherBatch>{
  if(this.busy()||this.loading()||this.error())throw Error('Espera la consulta de lotes.');
  if(this.batches().some(item=>['LISTO','EJECUTANDO'].includes(item.state)))throw Error('Reanuda primero el lote pendiente.');
  const owner=this.session.session();if(!owner)throw Error('Inicia sesión.');this.busy.set(true);
  try{const id=prepareBatch('teachers',owner.authUid),batch=await this.call<TeacherBatch>({action:'begin',batchId:id,rows});
   if(owner!==this.session.session())throw Error('La sesión cambió; consulta los lotes antes de continuar.');resolveBatch('teachers',owner.authUid,id);this.update(batch);return batch;
  }catch(error){try{await this.refresh();}catch{/* Se conserva el error visible. */}throw error;}
  finally{this.busy.set(false);}
 }
 async run(batchId:string):Promise<TeacherBatch>{
  if(this.busy()||this.loading()||this.error())throw Error('No se puede continuar mientras la consulta está pendiente.');
  const owner=this.session.session();if(!owner)throw Error('Inicia sesión.');this.busy.set(true);
  try{let batch=this.batches().find(item=>item.batchId===batchId);if(!batch)throw Error('Lote no disponible.');
   while(['LISTO','EJECUTANDO'].includes(batch.state)){
    batch=await this.call<TeacherBatch>({action:'step',batchId});
    if(owner!==this.session.session())throw Error('La sesión cambió; consulta los lotes antes de continuar.');this.update(batch);
   }return batch;
  }catch(error){try{await this.refresh();}catch{/* Se conserva el error visible. */}throw error;}
  finally{this.busy.set(false);}
 }
}
