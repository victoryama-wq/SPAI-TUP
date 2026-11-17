import {computed,effect,inject,Injectable,signal} from '@angular/core';
import {httpsCallable} from 'firebase/functions';
import {FIREBASE_FUNCTIONS} from '../firebase/firebase.tokens';
import {UserSessionService} from '../auth/user-session.service';
import {randomId} from '../utils/random-id';

export interface R03Result {state:'CONFIRMED'|'UNKNOWN'|'WITHDRAWN';operationId:string;entity?:string;entityId?:string;requestId?:string;revision?:number;}
export type R03Command=Record<string,unknown>&{action:string;operationId:string};
type Pending={uid:string;command:R03Command;replayable:boolean};

@Injectable({providedIn:'root'})
export class R03OperationsService {
  private readonly functions=inject(FIREBASE_FUNCTIONS);
  private readonly session=inject(UserSessionService);
  private readonly unresolved=signal<Pending|null>(null);
  readonly querying=signal(false);
  readonly submitting=signal(false);
  readonly notice=signal('');
  readonly queryState=signal<'IDLE'|'NO_RECEIPT'|'QUERY_FAILED'>('IDLE');
  readonly readRetry=signal<(()=>Promise<void>)|null>(null);
  readonly readRetryKey=signal('');
  readonly reading=signal(false);
  private owner:string|undefined;
  readonly unknown=computed(()=>this.unresolved()?.uid===this.session.session()?.authUid?this.unresolved():null);
  readonly lastResult=signal<R03Result|null>(null);

  constructor(){effect(()=>{
    const uid=this.session.session()?.authUid;if(uid===this.owner)return;this.owner=uid;
    this.unresolved.set(null);this.notice.set('');this.lastResult.set(null);this.readRetry.set(null);this.readRetryKey.set('');this.queryState.set('IDLE');
    if(uid)try{
      const raw=sessionStorage.getItem('spai-r03-unknown-'+uid);if(!raw)return;
      let command:R03Command={action:'query-only',operationId:raw},replayable=false;
      try{const saved=JSON.parse(raw);if(saved.uid===uid && typeof saved.command?.operationId==='string'){
        command=saved.command;replayable=saved.version===1 && saved.replayable===true && command.action!=='query-only';
      }}catch{/* Earlier candidates stored only the ID: never invent its payload. */}
      this.unresolved.set({uid,command,replayable});
      this.notice.set(replayable?'Hay una operación pendiente de aclarar. Consulta su resultado o reintenta exactamente el mismo intento.':'No se conserva la petición completa. Sólo puedes consultar o retirar el intento en servidor; no se reconstruirá su contenido.');
    }catch{this.notice.set('No se pudo recuperar la operación local. No repitas el efecto: solicita revisión a Sistemas.');}
  });}

  private persistUnknown(pending:Pending):void{
    try{sessionStorage.setItem('spai-r03-unknown-'+pending.uid,JSON.stringify({version:1,...pending}));}
    catch{this.notice.set('No se pudo conservar la petición en esta pestaña. No cierres hasta aclarar el resultado.');}
  }
  private clearUnknown(uid:string):void{try{sessionStorage.removeItem('spai-r03-unknown-'+uid);}catch{}}
  private settle(pending:Pending,result:R03Result):void{
    if(this.session.session()?.authUid!==pending.uid)return;
    this.lastResult.set(result);this.clearUnknown(pending.uid);this.unresolved.set(null);this.queryState.set('IDLE');
    this.notice.set(result.state==='CONFIRMED'?'Operación confirmada. Actualiza la consulta; no repitas la operación.':'Intento retirado sin aplicar. El servidor bloqueará cualquier llegada tardía. Puedes revisar los datos y preparar una operación nueva.');
  }
  prepare(action:string,data:Record<string,unknown>={}):R03Command{return JSON.parse(JSON.stringify({...data,action,operationId:randomId()}));}

  async execute(command:R03Command):Promise<R03Result>{
    const uid=this.session.session()?.authUid;if(!uid)throw Error('Inicia sesión.');
    if(this.unknown())throw Error('Aclara primero la operación anterior: consulta, reintenta el mismo intento o retíralo en servidor.');
    if(this.submitting())throw Error('Hay una operación en curso. Espera su resultado.');
    const pending:Pending={uid,command:JSON.parse(JSON.stringify(command)),replayable:true};
    this.persistUnknown(pending);this.submitting.set(true);this.queryState.set('IDLE');
    try{
      const result=(await httpsCallable<R03Command,R03Result>(this.functions,'r03Command',{timeout:30000})(pending.command)).data;
      if(this.session.session()?.authUid!==uid)throw Error('La sesión cambió.');
      if(result.state!=='CONFIRMED')throw Error('Respuesta sin confirmación.');
      this.lastResult.set(result);this.clearUnknown(uid);this.notice.set('');return result;
    }catch(error){
      const code=String((error as {code?:string})?.code||'');
      if(this.session.session()?.authUid===uid){
        if(!code || /unavailable|deadline|internal|network|unknown/.test(code)){
          this.unresolved.set(pending);this.notice.set('Resultado desconocido. Esto no significa que haya fallado. Consulta o recupera el mismo intento.');
        }else this.clearUnknown(uid);
      }
      throw error;
    }finally{this.submitting.set(false);}
  }

  async queryResult():Promise<void>{
    const pending=this.unknown();if(!pending||this.querying()||this.submitting())return;this.querying.set(true);
    try{
      const result=(await httpsCallable<{operationId:string},R03Result>(this.functions,'r03Result',{timeout:30000})({operationId:pending.command.operationId})).data;
      if(this.unknown()!==pending)return;
      if(result.state==='CONFIRMED'||result.state==='WITHDRAWN')this.settle(pending,result);
      else{this.queryState.set('NO_RECEIPT');this.notice.set('Consulta completada: todavía no hay recibo. No es un fracaso definitivo. Puedes reintentar exactamente la misma petición o retirar este intento para impedir una llegada tardía.');}
    }catch{
      if(this.unknown()===pending){this.queryState.set('QUERY_FAILED');this.notice.set('La consulta falló; no se pudo comprobar si existe recibo. Conserva el identificador. Si tu permiso fue revocado, solicita revisión a Sistemas.');}
    }finally{this.querying.set(false);}
  }

  async retryUnknown():Promise<void>{
    const pending=this.unknown();if(!pending?.replayable||this.submitting()||this.querying())return;
    this.submitting.set(true);
    try{
      const result=(await httpsCallable<R03Command,R03Result>(this.functions,'r03Command',{timeout:30000})(pending.command)).data;
      if(this.unknown()===pending && (result.state==='CONFIRMED'||result.state==='WITHDRAWN'))this.settle(pending,result);
    }catch{if(this.unknown()===pending)this.notice.set('El mismo intento no quedó aclarado. No se cambió su identificador ni sus parámetros. Consulta el resultado o retíralo antes de preparar otro.');}
    finally{this.submitting.set(false);}
  }

  async withdrawUnknown():Promise<void>{
    const pending=this.unknown();if(!pending||this.submitting()||this.querying())return;
    this.submitting.set(true);
    try{
      const result=(await httpsCallable<{operationId:string;reason:string},R03Result>(this.functions,'r03Withdraw',{timeout:30000})({operationId:pending.command.operationId,reason:'Retirada explícita del intento pendiente por su solicitante.'})).data;
      if(this.unknown()===pending && (result.state==='CONFIRMED'||result.state==='WITHDRAWN'))this.settle(pending,result);
    }catch{if(this.unknown()===pending)this.notice.set('No se confirmó la retirada. Conserva el identificador y consulta su resultado; no se habilitará una repetición distinta. Si no recuperas acceso, solicita revisión a Sistemas.');}
    finally{this.submitting.set(false);}
  }

  async retryRead(currentRead?:()=>Promise<void>,queryKey=this.readRetryKey()):Promise<void>{
    if(!this.readRetry()||this.reading()||queryKey!==this.readRetryKey())return;
    // Page-scoped repositories are replaced when the verified session changes.
    // The current page supplies its fresh, still-authorized query, never a write.
    const read=currentRead??this.readRetry()!,uid=this.session.session()?.authUid;
    this.reading.set(true);
    try{await this.refreshAfterConfirmation(read,queryKey);if(this.session.session()?.authUid===uid&&!this.readRetry())this.notice.set('Consulta actualizada. La operación permanece confirmada.');}
    finally{this.reading.set(false);}
  }
  async refreshAfterConfirmation(refresh:()=>Promise<void>,queryKey=''):Promise<void>{
    const uid=this.session.session()?.authUid;
    try{
      // An existing Firestore listener can still hold its last server snapshot
      // while the browser is offline. Do not present that as a new refresh.
      if(typeof navigator!=='undefined' && navigator.onLine===false)throw Error('El navegador está sin conexión.');
      await refresh();if(this.session.session()?.authUid===uid){this.readRetry.set(null);this.readRetryKey.set('');}
    }catch{if(this.session.session()?.authUid===uid){this.readRetry.set(refresh);this.readRetryKey.set(queryKey);this.notice.set('La operación se confirmó; no pudimos actualizar la vista. Reintenta únicamente la consulta.');}}
  }
}
