import {effect,inject,Injectable,signal} from '@angular/core';
import {httpsCallable} from 'firebase/functions';
import {FIREBASE_FUNCTIONS} from '../firebase/firebase.tokens';
import {UserSessionService} from '../auth/user-session.service';
import {randomId} from '../utils/random-id';
export interface DeletionRequest {id:string;status:string;revision:number;assignmentId:string;assignmentRevision:number;moodleId:string;subjectName:string;group:string;cycle:string;program:string;reason:string;requestedBy:string;requestedByName:string;requestedAt?:string;updatedAt?:string;lastResponse?:string;verification?:{result:string;actorName:string;at:string;simulated:boolean}|null;}
type Command=Record<string,unknown>&{operationId:string;action:string};
type Receipt={state:'CONFIRMED'|'UNKNOWN';operationId:string};
@Injectable({providedIn:'root'})
export class R04DeletionService {
  private readonly functions=inject(FIREBASE_FUNCTIONS);
  private readonly session=inject(UserSessionService);
  readonly requests=signal<DeletionRequest[]>([]);readonly error=signal('');readonly notice=signal('');readonly busy=signal(false);
  readonly unknown=signal<Command|null>(null);private owner:string|undefined;
  constructor(){effect(()=>{const uid=this.session.session()?.authUid;if(uid===this.owner)return;this.owner=uid;this.requests.set([]);this.error.set('');this.notice.set('');this.unknown.set(null);
    if(uid)try{const s=sessionStorage.getItem('spai-r04-'+uid);if(s)this.unknown.set(JSON.parse(s));}catch{this.error.set('No se pudo recuperar el intento local. Solicita revisión antes de repetir la baja.');}
  });}
  async refresh():Promise<void>{const uid=this.session.session()?.authUid;if(!uid)return;
    const r=await httpsCallable<unknown,{requests:DeletionRequest[]}>(this.functions,'r04Requests',{timeout:15000})({});if(this.session.session()?.authUid===uid)this.requests.set(r.data.requests);}
  async execute(action:string,data:Record<string,unknown>):Promise<boolean>{if(this.unknown())throw Error('Consulta o reintenta exactamente la operación pendiente.');return this.send({...data,action,operationId:randomId()});}
  private async send(command:Command):Promise<boolean>{
    if(this.busy())return false;const uid=this.session.session()?.authUid;if(!uid)throw Error('Inicia sesión.');
    this.busy.set(true);this.error.set('');sessionStorage.setItem('spai-r04-'+uid,JSON.stringify(command));
    try{const result=(await httpsCallable<Command,Receipt>(this.functions,'r04Command',{timeout:20000})(command)).data;
      if(this.session.session()?.authUid!==uid)return false;
      if(result.state!=='CONFIRMED')throw Error('Respuesta sin confirmación.');
      this.unknown.set(null);sessionStorage.removeItem('spai-r04-'+uid);this.notice.set(this.confirmation(command));
      if(command.action!=='r04.delete.loaded'&&command.action!=='r04.delete.capture')try{await this.refresh();}catch{this.notice.set('Operación confirmada; falló la consulta posterior. Reintenta sólo Actualizar seguimiento.');}return true;
    }catch(e){if(this.session.session()?.authUid===uid){const code=String((e as {code?:string}).code||'');
      if(!code||/unavailable|deadline|internal|network|unknown/.test(code)){this.unknown.set(command);this.error.set('Resultado desconocido: consulta o reintenta el mismo intento. No prepares otra baja.');}
      else {this.unknown.set(null);sessionStorage.removeItem('spai-r04-'+uid);this.error.set(String((e as Error).message));}}
      return false;
    }finally{this.busy.set(false);}
  }
  async query():Promise<boolean>{const c=this.unknown(),uid=this.session.session()?.authUid;if(!c||!uid||this.busy())return false;this.busy.set(true);
    try{const r=(await httpsCallable<unknown,Receipt>(this.functions,'r04Result',{timeout:15000})({operationId:c.operationId})).data;if(this.session.session()?.authUid!==uid)return false;
      if(r.state==='CONFIRMED'){this.unknown.set(null);sessionStorage.removeItem('spai-r04-'+uid);this.error.set('');this.notice.set(this.confirmation(c));if(c.action!=='r04.delete.loaded'&&c.action!=='r04.delete.capture')try{await this.refresh();}catch{this.notice.set('Operación confirmada; falló la consulta posterior. Reintenta sólo Actualizar seguimiento.');}return true;}
      else this.notice.set('Aún no existe recibo. Puedes recuperar exactamente el mismo intento, sin cambiar sus parámetros.');
    }catch{if(this.session.session()?.authUid===uid)this.error.set('No se pudo consultar el resultado. Conserva el identificador y solicita revisión si tu permiso fue revocado.');}finally{this.busy.set(false);}return false;}
  retry():Promise<boolean>{const c=this.unknown();return c?this.send(c):Promise.resolve(false);}
  private confirmation(command:Command):string{
    const action=command.action,payload=command['payload'] as {decision?:string;result?:string}|undefined;
    if(action==='r04.delete.resolve'&&payload?.decision==='APPROVE'&&payload.result==='BAJA_SPAI_CONSERVAR_HISTORICO')return 'Baja confirmada sólo en SPAI. Histórico y Moodle conservados. Recuperación disponible durante 30 días desde la confirmación.';
    if(action==='r04.delete.loaded')return 'Baja confirmada en SPAI. Retiro en Moodle pendiente.';
    if(action==='r04.delete.capture')return 'Baja confirmada en SPAI, sin recuperación.';
    return 'Operación confirmada.';
  }
}
