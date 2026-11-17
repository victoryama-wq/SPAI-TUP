import { effect, inject, Injectable, signal } from '@angular/core';
import { httpsCallable } from 'firebase/functions';
import { UserSessionService } from '../auth/user-session.service';
import { FIREBASE_FUNCTIONS } from '../firebase/firebase.tokens';
import { randomId } from '../utils/random-id';
import { hasAccess, isSystems } from '../../features/users/data/module-permission.service';

export type NomenclatureBatch={batchId:string;state:string;validated:number;total:number;next:number;
  rows:{index:number;abbreviation:string}[];results:{index:number;result:{created:boolean}}[];
  failure:{index:number;code:string;message:string}|null};

@Injectable({providedIn:'root'})
export class R05NomenclatureBatchService {
  private readonly session=inject(UserSessionService);
  private readonly functions=inject(FIREBASE_FUNCTIONS);
  private sessionOwner:object|null=null;
  private generation=0;
  readonly batches=signal<NomenclatureBatch[]>([]);
  readonly busy=signal(false);
  readonly error=signal('');
  readonly loading=signal(false);
  constructor(){effect(()=>{const current=this.session.session(),uid=current?.authUid||'';if(current===this.sessionOwner)return;
    this.sessionOwner=current;++this.generation;this.batches.set([]);this.error.set('');
    if(uid&&isSystems(current?.appUser)&&hasAccess(current?.appUser,'nomenclaturas',true))void this.refresh().catch(()=>undefined);});}
  private call<T>(data:Record<string,unknown>):Promise<T>{
    return httpsCallable<Record<string,unknown>,T>(this.functions,'r05NomenclatureBatch',{timeout:120000})(data).then(result=>result.data);
  }
  async refresh():Promise<void>{
    const uid=this.session.session()?.authUid,generation=++this.generation;if(!uid){this.batches.set([]);return;}
    this.loading.set(true);this.error.set('');
    try{const result=await this.call<{batches:NomenclatureBatch[]}>({action:'list'});
      if(generation===this.generation&&uid===this.session.session()?.authUid)this.batches.set(result.batches);
    }catch(error){if(generation===this.generation){this.batches.set([]);this.error.set('No se pudieron consultar los lotes. Reintenta antes de iniciar otra carga.');}throw error;}
    finally{if(generation===this.generation)this.loading.set(false);}
  }
  private update(batch:NomenclatureBatch):void{this.batches.update(items=>[batch,...items.filter(item=>item.batchId!==batch.batchId)]);}
  async begin(rows:Record<string,unknown>[]):Promise<NomenclatureBatch>{
    if(this.busy()||this.loading()||this.error())throw Error('Espera la consulta de lotes antes de iniciar.');
    if(this.batches().some(item=>['VALIDANDO','LISTO','EJECUTANDO'].includes(item.state)))throw Error('Reanuda primero el lote pendiente.');
    const uid=this.session.session()?.authUid;if(!uid)throw Error('Inicia sesión.');
    this.busy.set(true);
    try{const batch=await this.call<NomenclatureBatch>({action:'begin',batchId:randomId(),rows});
      if(uid!==this.session.session()?.authUid)throw Error('La sesión cambió; consulta los lotes antes de continuar.');
      this.update(batch);return batch;
    }catch(error){try{await this.refresh();}catch{/* Preserve the visible read error. */}throw error;}
    finally{this.busy.set(false);}
  }
  async run(batchId:string):Promise<NomenclatureBatch>{
    if(this.busy()||this.loading()||this.error())throw Error('No se puede continuar mientras la consulta está pendiente.');
    const uid=this.session.session()?.authUid;if(!uid)throw Error('Inicia sesión.');this.busy.set(true);
    try{let batch=this.batches().find(item=>item.batchId===batchId);if(!batch)throw Error('Lote no disponible.');
      while(['VALIDANDO','LISTO','EJECUTANDO'].includes(batch.state)){
        batch=await this.call<NomenclatureBatch>({action:'step',batchId});
        if(uid!==this.session.session()?.authUid)throw Error('La sesión cambió; consulta los lotes antes de continuar.');
        this.update(batch);
      }return batch;
    }catch(error){try{await this.refresh();}catch{/* Preserve the visible read error. */}throw error;}
    finally{this.busy.set(false);}
  }
}
