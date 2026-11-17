import {effect,inject,Injectable,signal} from '@angular/core';
import {httpsCallable} from 'firebase/functions';
import {FIREBASE_FUNCTIONS} from '../firebase/firebase.tokens';
import {UserSessionService} from '../auth/user-session.service';
import {randomId} from '../utils/random-id';
import {environment} from '../../../environments/environment';

export interface RecoverySummary {
  expiration?:{state:string;code?:string}|null;
  id:string;assignmentId:string;moodleId:string;subjectName:string;cycle:string;group:string;state:string;revision:number;
  deletedAt:string;deletedByName:string;deletedReason:string;restoreBefore:string|null;restoredAt:string|null;
  retirementStatus:'PENDING'|'CONFIRMED'|null;
}
export interface RecoveryDetail {
  readAccess:{generation:string;revision:number;fingerprint:string;epoch:number};
  record:RecoverySummary & {generation:string;requestId:string;restoreReason?:string;snapshot:{moodleId:string;status:string;revision?:number;subjectId?:string;teacherName?:string;studentEnrollments?:string;sharedGroups?:string[];moodleIdFollowUp?:unknown};verification?:{result:string}};
  archiveHash:string;cycleRevision:number|null;cycleStatus:string|null;academicAllowed:boolean;restoreBlockedReason:string;
  retirement:{status:'PENDING'|'CONFIRMED';revision:number;declaration:{actorName:string;at:string;reason:string;simulated:boolean}|null}|null;
  retirementBlockedReason:string;
}
type RestoreCommand={action:string;operationId:string;targetId:string;expectedRevision:number;expectedAssignmentRevision?:number;reason:string;payload:Record<string,unknown>};
@Injectable({providedIn:'root'})
export class R04RecoveryService {
  private readonly functions=inject(FIREBASE_FUNCTIONS);
  private readonly session=inject(UserSessionService);
  readonly records=signal<RecoverySummary[]>([]);readonly error=signal('');readonly notice=signal('');
  readonly loading=signal(false);readonly ready=signal(false);readonly busy=signal(false);readonly unknown=signal<RestoreCommand|null>(null);
  private owner='';private readSequence=0;
  constructor(){effect(()=>this.syncOwner());}
  private syncOwner(){
    const s=this.session.session(),stamp=JSON.stringify([s?.authUid,s?.appUser?.baseRole,s?.appUser?.status,s?.appUser?.capabilities,s?.appUser?.scope,s?.appUser?.delegationActive]);
    if(stamp===this.owner)return;this.owner=stamp;this.readSequence++;this.records.set([]);this.ready.set(false);this.loading.set(false);this.error.set('');this.notice.set('');this.unknown.set(null);
    if(s?.authUid)try{const raw=sessionStorage.getItem('spai-r04-restore-'+s.authUid);if(raw)this.unknown.set(JSON.parse(raw));}catch{this.error.set('No se pudo recuperar el intento de restauración. Solicita revisión antes de repetirlo.');}
  }
  private sessionKey(){const s=this.session.session();return JSON.stringify([s?.authUid,s?.appUser]);}
  async refresh(){this.syncOwner();const owner=this.sessionKey(),sequence=++this.readSequence;this.loading.set(true);this.error.set('');
    try{const r=(await httpsCallable<unknown,{records:RecoverySummary[]}>(this.functions,'r04RecoveryList',{timeout:15000})({})).data;
      if(owner===this.sessionKey()&&sequence===this.readSequence){this.records.set(r.records);this.ready.set(true);}
    }catch(e){if(owner===this.sessionKey()&&sequence===this.readSequence){this.records.set([]);this.ready.set(false);this.error.set(String((e as Error).message));}}
    finally{if(sequence===this.readSequence)this.loading.set(false);}
  }
  async detail(id:string):Promise<RecoveryDetail>{return (await httpsCallable<unknown,RecoveryDetail>(this.functions,'r04RecoveryDetail',{timeout:15000})({targetId:id})).data;}
  async checkDetail(detail:RecoveryDetail):Promise<{checkedAt:number;validForMs:number}>{
    return (await httpsCallable<unknown,{checkedAt:number;validForMs:number}>(this.functions,'r04RecoveryAccess',{timeout:6000})({targetId:detail.record.id,readAccess:detail.readAccess})).data;
  }
  async restore(detail:RecoveryDetail,reason:string,confirmed:boolean){
    if(this.unknown())throw Error('Resuelve el intento desconocido antes de preparar otra restauración.');
    return this.send({action:'r04.assignment.restore',operationId:randomId(),targetId:detail.record.id,expectedRevision:detail.record.revision,
      expectedAssignmentRevision:detail.record.snapshot.revision||0,reason,payload:{generation:detail.record.generation,archiveHash:detail.archiveHash,expectedCycleRevision:detail.cycleRevision,confirmed}});
  }
  async confirmRetirement(detail:RecoveryDetail,reason:string,confirmed:boolean){
    if(this.unknown()||!detail.retirement)throw Error('No se puede preparar otra operación sin resolver el intento pendiente.');
    return this.send({action:'r04.moodleRetirement.confirm',operationId:randomId(),targetId:detail.record.id,
      expectedRevision:detail.retirement.revision,reason,payload:{confirmed,simulated:environment.mode==='local'}});
  }
  async destroyLocal(detail:RecoveryDetail,reason:string,confirmed:boolean){
    if(this.unknown())throw Error('Consulta primero el resultado pendiente.');
    return this.send({action:'r04.copy.destroyLocal',operationId:randomId(),targetId:detail.record.id,expectedRevision:detail.record.revision,reason,
      payload:{generation:detail.record.generation,archiveHash:detail.archiveHash,confirmed}});
  }
  private confirmedNotice(c:RestoreCommand){return c.action==='r04.copy.destroyLocal'?(environment.mode==='local'?'Copia ficticia eliminada del entorno local.':'Copia individual eliminada definitivamente. No podrás restaurar la asignación desde esta copia.')+' No modifica Moodle ni otros respaldos.':c.action==='r04.moodleRetirement.confirm'?'Declaración de retiro en Moodle registrada.':'Asignación restaurada.';}
  private forget(uid:string){try{sessionStorage.removeItem('spai-r04-restore-'+uid);}catch{/* Keep a confirmed result even if local cleanup fails. */}}
  private async send(command:RestoreCommand){if(this.busy())return false;const uid=this.session.session()?.authUid,owner=this.sessionKey();if(!uid)return false;
    this.error.set('');try{sessionStorage.setItem('spai-r04-restore-'+uid,JSON.stringify(command));}catch{this.error.set('No se pudo conservar el intento local; no se envió la operación.');return false;}this.busy.set(true);
    try{const r=(await httpsCallable<unknown,{state:string}>(this.functions,'r04Command',{timeout:20000})(command)).data;
      if(owner!==this.sessionKey())return false;if(r.state!=='CONFIRMED')throw Error('No se recibió confirmación.');
      this.unknown.set(null);this.forget(uid);const notice=this.confirmedNotice(command);
      this.notice.set(notice+' No repitas la operación.');
      await this.refresh();if(this.error())this.notice.set(notice+' Falló la consulta posterior. Reintenta únicamente Actualizar papelera.');return true;
    }catch(e){if(owner===this.sessionKey()){
      const code=String((e as {code?:string}).code||'');if(!code||/unavailable|deadline|internal|network|unknown/.test(code)){
        this.unknown.set(command);this.error.set('Resultado desconocido. Consulta el resultado o reintenta exactamente la misma operación.');
      }else{this.unknown.set(null);this.forget(uid);this.error.set(String((e as Error).message));}}
      return false;
    }finally{this.busy.set(false);}
  }
  async query():Promise<boolean>{const c=this.unknown(),uid=this.session.session()?.authUid,owner=this.sessionKey();if(!c||!uid||this.busy())return false;this.busy.set(true);
    try{const r=(await httpsCallable<unknown,{state:string}>(this.functions,'r04Result',{timeout:15000})({operationId:c.operationId})).data;if(owner!==this.sessionKey())return false;
      if(r.state==='CONFIRMED'){this.unknown.set(null);this.forget(uid);this.error.set('');this.notice.set(this.confirmedNotice(c)+' No repitas la operación.');await this.refresh();if(this.error())this.notice.set(this.confirmedNotice(c)+' Falló la consulta posterior. Reintenta únicamente Actualizar papelera.');return true;}
      else this.notice.set('Aún no hay recibo. Conserva el mismo intento y sus parámetros; no prepares otra operación.');
    }catch{if(owner===this.sessionKey())this.error.set('No se pudo consultar el resultado. No prepares otro intento; solicita revisión si cambió tu autorización.');}
    finally{this.busy.set(false);}return false;
  }
  retry(){const c=this.unknown();return c?this.send(c):Promise.resolve(false);}
}
