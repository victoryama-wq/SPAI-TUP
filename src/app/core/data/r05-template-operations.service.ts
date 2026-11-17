import { computed, effect, inject, Injectable, signal } from '@angular/core';
import { httpsCallable } from 'firebase/functions';
import { UserSessionService } from '../auth/user-session.service';
import { FIREBASE_FUNCTIONS } from '../firebase/firebase.tokens';
import { randomId } from '../utils/random-id';

type Command=Record<string,unknown>&{action:'save';operationId:string};
type Pending={uid:string;command:Command};

@Injectable({providedIn:'root'})
export class R05TemplateOperationsService {
 private readonly session=inject(UserSessionService);
 private readonly functions=inject(FIREBASE_FUNCTIONS);
 private readonly unresolved=signal<Pending|null>(null);
 private owner='';
 readonly busy=signal(false);
 readonly journalError=signal(false);
 readonly pending=computed(()=>this.unresolved()?.uid===this.session.session()?.authUid?this.unresolved():null);
 constructor(){effect(()=>this.ensureOwner(this.session.session()?.authUid||''));}
 private ensureOwner(uid:string):void{
  if(uid===this.owner)return;this.owner=uid;this.unresolved.set(null);this.journalError.set(false);
  if(uid)try{const raw=sessionStorage.getItem('spai-r05-template-'+uid);if(raw){const value=JSON.parse(raw);
   if(value?.uid===uid&&typeof value.command?.operationId==='string'&&value.command?.action==='save')this.unresolved.set(value);else this.journalError.set(true);
  }}catch{this.journalError.set(true);}
 }
 private clear(uid:string):void{try{sessionStorage.removeItem('spai-r05-template-'+uid);}catch{/* Receipt remains safe to retry. */}}
 async save(data:Record<string,unknown>):Promise<void>{
  const uid=this.session.session()?.authUid;if(!uid)throw Error('Inicia sesión.');this.ensureOwner(uid);
  if(this.journalError()||this.pending()||this.busy())throw Error('Aclara primero el intento de plantilla pendiente.');
  const pending={uid,command:JSON.parse(JSON.stringify({...data,action:'save',operationId:randomId()})) as Command};
  try{sessionStorage.setItem('spai-r05-template-'+uid,JSON.stringify(pending));}catch{throw Error('No se pudo conservar el intento; no se envió la operación.');}
  await this.send(pending);
 }
 async retry():Promise<void>{const pending=this.pending();if(!pending||this.busy())throw Error('No hay un intento pendiente.');await this.send(pending);}
 private async send(pending:Pending):Promise<void>{
  this.busy.set(true);
  try{const result=(await httpsCallable<Command,{state:string}>(this.functions,'r05TemplateCommand',{timeout:120000})(pending.command)).data;
   if(result.state!=='CONFIRMED')throw Error('Resultado sin confirmación.');
   if(this.session.session()?.authUid===pending.uid){this.clear(pending.uid);this.unresolved.set(null);}
  }catch(error){const code=String((error as {code?:string})?.code||'');
   if(this.session.session()?.authUid===pending.uid){if(!code||/unavailable|deadline|internal|network|unknown/.test(code))this.unresolved.set(pending);
    else{this.clear(pending.uid);this.unresolved.set(null);}}
   throw error;
  }finally{this.busy.set(false);}
 }
}
