import { computed, effect, inject, Injectable, signal } from '@angular/core';
import { httpsCallable } from 'firebase/functions';
import { UserSessionService } from '../auth/user-session.service';
import { FIREBASE_FUNCTIONS } from '../firebase/firebase.tokens';
import { randomId } from '../utils/random-id';

type CategoryCommand = Record<string, unknown> & { action: 'save' | 'delete'; operationId: string };
type Pending = { uid: string; command: CategoryCommand };

@Injectable({providedIn:'root'})
export class R05CategoryOperationsService {
  private readonly session=inject(UserSessionService);
  private readonly functions=inject(FIREBASE_FUNCTIONS);
  private readonly unresolved=signal<Pending|null>(null);
  private owner='';
  readonly busy=signal(false);
  readonly journalError=signal(false);
  readonly pending=computed(()=>this.unresolved()?.uid===this.session.session()?.authUid?this.unresolved():null);
  constructor(){effect(()=>this.ensureOwner(this.session.session()?.authUid||''));}
  private ensureOwner(uid:string):void{
    if(uid===this.owner)return;
    this.owner=uid;this.unresolved.set(null);this.journalError.set(false);
    if(uid)try{
      const raw=sessionStorage.getItem('spai-r05-category-'+uid);
      if(raw){const value=JSON.parse(raw);
        if(value?.uid===uid&&typeof value.command?.operationId==='string'&&['save','delete'].includes(value.command?.action))this.unresolved.set(value);
        else this.journalError.set(true);
      }
    }catch{this.journalError.set(true);}
  }
  private persist(pending:Pending):void{
    try{sessionStorage.setItem('spai-r05-category-'+pending.uid,JSON.stringify(pending));}
    catch{throw Error('No se pudo conservar el intento. No se envió la operación.');}
  }
  private clear(uid:string):void{try{sessionStorage.removeItem('spai-r05-category-'+uid);}catch{/* receipt remains safe to retry */}}
  async execute(action:'save'|'delete',data:Record<string,unknown>):Promise<void>{
    const uid=this.session.session()?.authUid;if(!uid)throw Error('Inicia sesión.');
    this.ensureOwner(uid);
    if(this.journalError())throw Error('No se puede recuperar el intento anterior; solicita revisión antes de escribir.');
    if(this.pending())throw Error('Aclara primero la operación de categoría pendiente; reintenta el mismo intento.');
    if(this.busy())throw Error('Hay una operación de categoría en curso.');
    const pending={uid,command:JSON.parse(JSON.stringify({...data,action,operationId:randomId()})) as CategoryCommand};
    this.persist(pending);await this.send(pending);
  }
  async validate(data:Record<string,unknown>):Promise<void>{
    const uid=this.session.session()?.authUid;if(!uid)throw Error('Inicia sesión.');
    this.ensureOwner(uid);
    if(this.journalError()||this.pending()||this.busy())throw Error('Aclara la operación pendiente antes de validar.');
    this.busy.set(true);
    try{
      const result=(await httpsCallable<Record<string,unknown>,{state:string}>(this.functions,'r05CategoryCommand',{timeout:120000})
        ({...data,action:'validate',operationId:randomId()})).data;
      if(result.state!=='VALIDATED')throw Error('Validación sin confirmación.');
    }finally{this.busy.set(false);}
  }
  async retry():Promise<void>{const pending=this.pending();if(!pending||this.busy())return;await this.send(pending);}
  private async send(pending:Pending):Promise<void>{
    this.busy.set(true);
    try{
      const result=(await httpsCallable<CategoryCommand,{state:string}>(this.functions,'r05CategoryCommand',{timeout:120000})(pending.command)).data;
      if(result.state!=='CONFIRMED')throw Error('Resultado sin confirmación.');
      if(this.session.session()?.authUid===pending.uid){this.clear(pending.uid);this.unresolved.set(null);}
    }catch(error){
      const code=String((error as {code?:string})?.code||'');
      if(this.session.session()?.authUid===pending.uid){
        if(!code||/unavailable|deadline|internal|network|unknown/.test(code))this.unresolved.set(pending);
        else{this.clear(pending.uid);this.unresolved.set(null);}
      }
      throw error;
    }finally{this.busy.set(false);}
  }
}
