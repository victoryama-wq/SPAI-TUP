import { computed, effect, inject, Injectable, signal } from '@angular/core';
import { httpsCallable } from 'firebase/functions';
import { UserSessionService } from '../auth/user-session.service';
import { FIREBASE_FUNCTIONS } from '../firebase/firebase.tokens';
import { randomId } from '../utils/random-id';

type Action='save'|'deleteNomenclature'|'deleteProgram';
type Command=Record<string,unknown>&{action:Action;operationId:string};
type Pending={uid:string;command:Command};
export type ProgramCommandResult={state:string;action:string;programId:string;nomenclatureId:string|null;created:boolean;programUpdatedAt:string|null;nomenclatureUpdatedAt:string|null};

@Injectable({providedIn:'root'})
export class R05ProgramOperationsService {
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
      const raw=sessionStorage.getItem('spai-r05-program-'+uid);
      if(raw){const value=JSON.parse(raw);
        if(value?.uid===uid&&typeof value.command?.operationId==='string'&&['save','deleteNomenclature','deleteProgram'].includes(value.command?.action))this.unresolved.set(value);
        else this.journalError.set(true);
      }
    }catch{this.journalError.set(true);}
  }
  private clear(uid:string):void{try{sessionStorage.removeItem('spai-r05-program-'+uid);}catch{/* Receipt remains safe to retry. */}}
  async execute(action:Action,data:Record<string,unknown>):Promise<ProgramCommandResult>{
    const uid=this.session.session()?.authUid;if(!uid)throw Error('Inicia sesión.');this.ensureOwner(uid);
    if(this.journalError()||this.pending()||this.busy())throw Error('Aclara primero el intento de catálogo pendiente.');
    const pending={uid,command:JSON.parse(JSON.stringify({...data,action,operationId:randomId()})) as Command};
    try{sessionStorage.setItem('spai-r05-program-'+uid,JSON.stringify(pending));}
    catch{throw Error('No se pudo conservar el intento; no se envió la operación.');}
    return this.send(pending);
  }
  async validate(data:Record<string,unknown>):Promise<void>{
    const uid=this.session.session()?.authUid;if(!uid)throw Error('Inicia sesión.');this.ensureOwner(uid);
    if(this.journalError()||this.pending()||this.busy())throw Error('Aclara primero el intento de catálogo pendiente.');
    this.busy.set(true);
    try{const result=(await httpsCallable<Record<string,unknown>,{state:string}>(this.functions,'r05ProgramCommand',{timeout:120000})
      ({...data,action:'validate',operationId:randomId()})).data;
      if(result.state!=='VALIDATED')throw Error('Validación sin confirmación.');
    }finally{this.busy.set(false);}
  }
  async retry():Promise<ProgramCommandResult>{const pending=this.pending();if(!pending||this.busy())throw Error('No hay un intento pendiente.');return this.send(pending);}
  private async send(pending:Pending):Promise<ProgramCommandResult>{
    this.busy.set(true);
    try{const result=(await httpsCallable<Command,ProgramCommandResult>(this.functions,'r05ProgramCommand',{timeout:120000})(pending.command)).data;
      if(result.state!=='CONFIRMED')throw Error('Resultado sin confirmación.');
      if(this.session.session()?.authUid===pending.uid){this.clear(pending.uid);this.unresolved.set(null);}return result;
    }catch(error){const code=String((error as {code?:string})?.code||'');
      if(this.session.session()?.authUid===pending.uid){
        if(!code||/unavailable|deadline|internal|network|unknown/.test(code))this.unresolved.set(pending);
        else{this.clear(pending.uid);this.unresolved.set(null);}
      }throw error;
    }finally{this.busy.set(false);}
  }
}
