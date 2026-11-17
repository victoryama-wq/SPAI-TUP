import { effect, inject, Injectable, signal } from '@angular/core';
import { httpsCallable } from 'firebase/functions';
import { UserSessionService } from '../auth/user-session.service';
import { FIREBASE_FUNCTIONS } from '../firebase/firebase.tokens';
import { randomId } from '../utils/random-id';
import { hasAccess, hasCapability } from '../../features/users/data/module-permission.service';

export type CategoryBatch={batchId:string;state:string;validated:number;total:number;next:number;
 rows:{rowNumber:number;programCode:string}[];results:{index:number;result:{id:string}}[];
 failure:{index:number;code:string;message:string}|null};

@Injectable({providedIn:'root'})
export class R05CategoryBatchService {
 private readonly session=inject(UserSessionService);
 private readonly functions=inject(FIREBASE_FUNCTIONS);
 private owner:object|null=null;
 private generation=0;
 readonly batches=signal<CategoryBatch[]>([]);
 readonly busy=signal(false);
 readonly loading=signal(false);
 readonly error=signal('');
 constructor(){effect(()=>{const current=this.session.session();if(current===this.owner)return;
  this.owner=current;++this.generation;this.batches.set([]);this.error.set('');
  if(current?.authUid&&hasAccess(current.appUser,'moodle',true)&&hasCapability(current.appUser,'MANAGE_MOODLE_TEMPLATES'))void this.refresh().catch(()=>undefined);
 });}
 private call<T>(data:Record<string,unknown>):Promise<T>{return httpsCallable<Record<string,unknown>,T>(this.functions,'r05CategoryBatch',{timeout:120000})(data).then(r=>r.data);}
 async refresh():Promise<void>{
  const owner=this.session.session(),generation=++this.generation;if(!owner){this.batches.set([]);return;}
  this.loading.set(true);this.error.set('');
  try{const result=await this.call<{batches:CategoryBatch[]}>({action:'list'});
   if(generation===this.generation&&owner===this.session.session())this.batches.set(result.batches);
  }catch(error){if(generation===this.generation){this.batches.set([]);this.error.set('No se pudieron consultar los lotes de categorías. Reintenta antes de cargar.');}throw error;}
  finally{if(generation===this.generation)this.loading.set(false);}
 }
 private update(batch:CategoryBatch):void{this.batches.update(items=>[batch,...items.filter(item=>item.batchId!==batch.batchId)]);}
 async begin(rows:{rowNumber:number;command:Record<string,unknown>}[]):Promise<CategoryBatch>{
  if(this.busy()||this.loading()||this.error())throw Error('Espera la consulta de lotes.');
  if(this.batches().some(item=>['VALIDANDO','LISTO','EJECUTANDO'].includes(item.state)))throw Error('Reanuda primero el lote pendiente.');
  const owner=this.session.session();if(!owner)throw Error('Inicia sesión.');this.busy.set(true);
  try{const batch=await this.call<CategoryBatch>({action:'begin',batchId:randomId(),rows});
   if(owner!==this.session.session())throw Error('La sesión cambió; consulta los lotes antes de continuar.');this.update(batch);return batch;
  }catch(error){try{await this.refresh();}catch{/* Keep the visible read error. */}throw error;}
  finally{this.busy.set(false);}
 }
 async run(batchId:string):Promise<CategoryBatch>{
  if(this.busy()||this.loading()||this.error())throw Error('No se puede continuar mientras la consulta está pendiente.');
  const owner=this.session.session();if(!owner)throw Error('Inicia sesión.');this.busy.set(true);
  try{let batch=this.batches().find(item=>item.batchId===batchId);if(!batch)throw Error('Lote no disponible.');
   while(['VALIDANDO','LISTO','EJECUTANDO'].includes(batch.state)){
    batch=await this.call<CategoryBatch>({action:'step',batchId});
    if(owner!==this.session.session())throw Error('La sesión cambió; consulta los lotes antes de continuar.');this.update(batch);
   }return batch;
  }catch(error){try{await this.refresh();}catch{/* Keep the visible read error. */}throw error;}
  finally{this.busy.set(false);}
 }
}
