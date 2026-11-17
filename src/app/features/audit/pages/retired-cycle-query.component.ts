import { ChangeDetectorRef, Component, DestroyRef, HostListener, inject, signal, effect, untracked } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { httpsCallable } from 'firebase/functions';
import { FIREBASE_FUNCTIONS } from '../../../core/firebase/firebase.tokens';
import { CopyApiError, CopyControlService } from '../../../core/data/copy-control.service';
import { UserSessionService } from '../../../core/auth/user-session.service';
import { consolidatedLocal } from '../../../core/data/consolidated-local';
import {r04FirebasePrepared} from '../../../core/data/retirement-operator-local';

type Cycle = {id:string;code:string;selectionBinding?:string|null};
type Section = 'groups'|'assignments';
type State = 'idle'|'loading'|'ready'|'error'|'denied'|'expired';
type Row = {id:string;program:string;name?:string;group?:string;subject?:string;moodleId?:string;previousStatus?:string;sharedGroups?:string[]};
type Page = {cycle:Cycle;openedAt:string;expiresAt:string;serverAt:string;section:Section;rows:Row[];offset:number;next:number|null;total:number};
type Reply = Page & {cycles:Cycle[]};

@Component({
  selector:'spai-retired-cycle-query',
  imports:[DatePipe,FormsModule],
  templateUrl:'./retired-cycle-query.component.html',
  styleUrl:'./retired-cycle-query.component.css',
})
export class RetiredCycleQueryComponent {
  readonly firebaseCustody=r04FirebasePrepared();
  private readonly request=httpsCallable<Record<string,unknown>,Reply>(inject(FIREBASE_FUNCTIONS),'rat04RetiredCycleQuery',{timeout:10000});
  private readonly copyControl=inject(CopyControlService);
  private readonly session=inject(UserSessionService);
  private readonly changeDetector=inject(ChangeDetectorRef);
  readonly deleteTarget=signal<Cycle|null>(null);
  readonly deleting=signal(false);
  readonly deleteMessage=signal('');
  readonly awaitingDeletion=signal(false);
  readonly canVerifyDeletion=signal(false);
  readonly canResumeDeletion=signal(false);
  deleteReason=''; deleteConfirmed=false;
  private pendingDeletion:{cycleId:string;reason:string;operationId:string;selectionBinding?:string|null}|null=null;
  private deletionSerial=0;
  private disposed=false;
  readonly cycles=signal<Cycle[]>([]);
  readonly selected=signal<Cycle|null>(null);
  readonly page=signal<Page|null>(null);
  readonly state=signal<State>('loading');
  readonly message=signal('');
  private serial=0;
  private heartbeat: ReturnType<typeof setTimeout>|undefined;
  private lease: ReturnType<typeof setTimeout>|undefined;
  private deadline: ReturnType<typeof setTimeout>|undefined;
  private deadlineAt=Infinity;
  constructor(){
    effect(()=>{
      const ready=this.session.authorizationReady(), account=this.session.session();
      const identity=JSON.stringify([account?.authUid,account?.appUser]);void identity;
      untracked(()=>{
        this.cancel();this.clearDeletionView();this.cycles.set([]);this.selected.set(null);this.page.set(null);
        if(ready&&account?.appUser&&!document.hidden){this.recoverDeletion();void this.list();}
      });
    });
    inject(DestroyRef).onDestroy(()=>{this.disposed=true;this.cancel();this.clearDeletionView();});
  }
  private deletionKey(){const uid=this.session.session()?.authUid;return uid?`spai:r04:fixture-cycle-deletion:${location.origin}:${uid}`:null;}
  private recoverDeletion(){
    const key=this.deletionKey();if(!key)return;
    try{const value=JSON.parse(sessionStorage.getItem(key)||'null');
      if(value&&typeof value.cycleId==='string'&&typeof value.operationId==='string'){
        this.pendingDeletion={cycleId:value.cycleId,operationId:value.operationId,reason:''};this.awaitingDeletion.set(true);
      }
    }catch{/* The server remains authoritative. */}
  }
  private clearDeletionView(){++this.deletionSerial;this.deleteTarget.set(null);this.deleting.set(false);this.deleteMessage.set('');this.deleteReason='';this.deleteConfirmed=false;this.pendingDeletion=null;this.awaitingDeletion.set(false);this.canVerifyDeletion.set(false);this.canResumeDeletion.set(false);}
  private deletionCurrent(n:number){return !this.disposed&&!document.hidden&&n===this.deletionSerial;}
  private clearReceiptHint(){const key=this.deletionKey();try{if(key)sessionStorage.removeItem(key);}catch{/* Storage cleanup cannot undo a server-confirmed receipt. */}}
  private finishDeletion(){this.clearReceiptHint();this.pendingDeletion=null;this.awaitingDeletion.set(false);this.canVerifyDeletion.set(false);this.canResumeDeletion.set(false);this.deleteTarget.set(null);}
  private cancel(){++this.serial;clearTimeout(this.heartbeat);clearTimeout(this.lease);clearTimeout(this.deadline);}
  private fail(error:unknown){
    this.cancel();this.page.set(null);
    const e=(error??{}) as {code?:string;message?:string};
    if(e.code==='functions/permission-denied'||e.code==='functions/unauthenticated'){
      this.clearDeletionView();
      this.cycles.set([]);this.selected.set(null);this.state.set('denied');this.message.set('No tienes autorización vigente para consultar este archivo.');
    }else if(e.message?.includes('R04_NOT_ACTIVATED')){
      this.cycles.set([]);this.selected.set(null);this.state.set('error');this.message.set('La recuperación de ciclos retirados aún no está activada. No se han modificado los datos.');
    }else if(e.message?.includes('PLAZO_VENCIDO')){
      this.state.set('expired');this.message.set('El plazo de consulta venció. La copia no se elimina por cerrar esta vista.');
    }else if(e.message?.includes('COPY_ACCESS_CLOSED')){
      this.state.set('error');this.message.set('Consulta bloqueada: esta copia tiene una reserva vigente. Se retiraron los datos de la pantalla. Podrás reintentar cuando se libere la reserva; se volverán a comprobar tu autorización y la copia.');
    }else{
      this.state.set('error');this.message.set(e.code==='functions/failed-precondition'&&e.message
        ? e.message.replace(/^[A-Z_]+:\s*/,'') : 'No se pudo verificar la consulta privada. No se mostrarán datos hasta verificarla nuevamente.');
    }
  }
  async list(){
    if(document.hidden||this.disposed)return;
    this.cancel();const n=this.serial;this.cycles.set([]);this.page.set(null);this.selected.set(null);this.deadlineAt=Infinity;this.state.set('loading');this.message.set('');
    try{const {data}=await this.request({action:'list'});if(n===this.serial&&!document.hidden){this.cycles.set(data.cycles);this.state.set('idle');}}
    catch(e){if(n===this.serial)this.fail(e);}
  }
  async open(cycle:Cycle){
    this.deadlineAt=Infinity;this.selected.set(cycle);await this.read('open','groups',0);
  }
  canDeleteFixture(cycle:Cycle){return (consolidatedLocal()||r04FirebasePrepared())&&this.state()==='idle'&&!this.awaitingDeletion()&&this.cycles().some(c=>c.id===cycle.id&&c.selectionBinding===cycle.selectionBinding)&&/^[a-zA-Z0-9_-]{1,128}$/.test(cycle.id)&&/^[a-f0-9]{64}$/.test(cycle.selectionBinding||'');}
  askDelete(cycle:Cycle){
    if(!this.canDeleteFixture(cycle))return;
    if(this.pendingDeletion&&this.pendingDeletion.cycleId!==cycle.id)return;
    this.deleteReason='';this.deleteConfirmed=false;this.deleteMessage.set('');this.deleteTarget.set(cycle);
  }
  closeDelete(){if(!this.deleting())this.deleteTarget.set(null);}
  async deleteFixture(){
    const cycle=this.deleteTarget();if(!cycle||!this.canDeleteFixture(cycle)||this.deleting()||this.pendingDeletion||!this.deleteConfirmed||this.deleteReason.trim().length<4)return;
    const pending=this.pendingDeletion??{cycleId:cycle.id,reason:this.deleteReason.trim(),selectionBinding:cycle.selectionBinding,operationId:(consolidatedLocal()?'fixture-r04-delete-':'r04-delete-')+crypto.randomUUID()};
    const key=this.deletionKey();if(!key)return;
    try{sessionStorage.setItem(key,JSON.stringify({cycleId:pending.cycleId,operationId:pending.operationId}));}catch{this.deleteMessage.set('No se pudo conservar el identificador de la operación. No se envió la eliminación.');return;}
    this.pendingDeletion=pending;const n=++this.deletionSerial;
    this.deleting.set(true);this.deleteMessage.set('');
    try{
      const result=await this.copyControl.request<{status:string;notice:string}>('/retired-fixture/delete',{...pending,confirmed:true});
      if(!this.deletionCurrent(n))return;
      if(result.status==='VERIFICADO'){
        this.finishDeletion();await this.list();if(this.deletionCurrent(n))this.message.set(this.state()==='error'?'Eliminación confirmada. Falló la consulta posterior; reintenta sólo la lectura.':this.firebaseCustody?'Eliminación verificada del archivo y manifiesto seleccionados en Firebase. Consulta el recibo del resultado.':'Se eliminó la copia seleccionada de la demo. No modifica el hosting ni otros respaldos.');
      }else{this.awaitingDeletion.set(true);this.deleteMessage.set('Resultado pendiente de comprobar. No se volverá a ejecutar la eliminación.');}
    }catch(error){
      if(!this.deletionCurrent(n))return;
      // A definitive response followed by a server-confirmed absence of an
      // operation means validation failed before the reservation was created.
      if(error instanceof CopyApiError){
        try{const status=await this.copyControl.request<{status:string}>('/retired-fixture/delete',{action:'status',cycleId:pending.cycleId,operationId:pending.operationId});
          if(!this.deletionCurrent(n))return;
          if(status.status==='NO_ENCONTRADO'){
            this.pendingDeletion=null;this.clearReceiptHint();
            this.awaitingDeletion.set(false);
            this.deleteMessage.set(error.code==='COPIAS_INDIVIDUALES_REQUIEREN_PROTECCION'
              ?'No se puede eliminar: contiene registros recuperables o información de conservación que requiere revisión. No se modificó el ciclo.'
              :this.deletionDiagnostic(error,'No se pudo autorizar o verificar esta copia. No se modificó el ciclo.'));
            return;
          }
        }catch{/* An unavailable receipt must remain unknown. */}
      }
      if(this.deletionCurrent(n)){this.awaitingDeletion.set(true);this.deleteMessage.set('No se pudo confirmar el resultado. Consulta el estado; no se volverá a ejecutar la eliminación.');}
    }
    finally{if(n===this.deletionSerial)this.deleting.set(false);}
  }
  async checkDeletion(verify=false,resume=false){
    const pending=this.pendingDeletion;if(!pending||this.deleting()||document.hidden||this.disposed)return;
    if(verify&&!this.canVerifyDeletion())return;
    if(resume&&!this.canResumeDeletion())return;
    const n=++this.deletionSerial;this.deleting.set(true);
    try{
      const result=await this.copyControl.request<{status:string;canVerify?:boolean;canResume?:boolean;notice?:string}>('/retired-fixture/delete',{action:resume?'resume':verify?'verify':'status',cycleId:pending.cycleId,operationId:pending.operationId});
      if(!this.deletionCurrent(n))return;
      if(result.status==='VERIFICADO'){
        this.finishDeletion();await this.list();
        if(this.deletionCurrent(n))this.message.set(this.state()==='error'?'Eliminación confirmada. Falló la consulta posterior; reintenta sólo la lectura.':this.firebaseCustody?'Eliminación verificada del archivo y manifiesto seleccionados en Firebase. Consulta el recibo del resultado.':'Se eliminó la copia seleccionada de la demo. No modifica el hosting ni otros respaldos.');
      }else {this.canVerifyDeletion.set(result.canVerify===true);this.canResumeDeletion.set(result.canResume===true);this.deleteMessage.set(result.notice||(result.canResume?'La eliminación no llegó a iniciarse. Puedes reanudar el mismo trabajo; se volverán a validar tu permiso y la copia.':result.canVerify?'El trabajo requiere verificar el resultado registrado. Verificar no repite la eliminación.':'El resultado sigue sin confirmarse. No repitas la eliminación.'));}
    }catch(error){if(this.deletionCurrent(n))this.deleteMessage.set(this.deletionDiagnostic(error,'No se pudo consultar el resultado. No repitas la eliminación.'));}
    finally{if(n===this.deletionSerial)this.deleting.set(false);}
  }
  private deletionDiagnostic(error:unknown,fallback:string){
    if(!(error instanceof CopyApiError))return fallback;
    const code=error.code;
    if(/^(DERIVADOS_REQUIEREN_EVIDENCIA_FISICA|INVENTARIO_DERIVADO_INCOMPLETO|RESULTADO_SIN_VERIFICAR):/.test(code))return code.slice(code.indexOf(':')+1).trim();
    if(code==='IDENTIDAD_FISICA_CAMBIO'||code==='COPIA_FICTICIA_CAMBIO')return 'La copia presente no coincide con la identidad registrada antes del intento. Se conserva el bloqueo; no se repetirá la eliminación.';
    if(code==='EJECUTOR_FISICO_OBSOLETO'||code==='RECIBO_NO_PERMITE_REANUDAR')return 'El intento perdió su autorización de ejecución. Consulta y verifica el mismo trabajo antes de continuar.';
    return fallback;
  }
  async read(action:'open'|'page',section:Section,offset:number){
    const c=this.selected();if(!c||document.hidden)return;
    this.cancel();const n=this.serial,start=performance.now();
    this.page.set(null);this.state.set('loading');this.message.set('');
    try{
      const {data}=await this.request({action,cycleId:c.id,section,offset});
      if(n!==this.serial||document.hidden)return;
      if(!this.validateTiming(data,start,n))return;
      this.page.set(data);this.state.set('ready');
      this.heartbeat=setTimeout(()=>void this.check(n),4000);
    }catch(e){if(n===this.serial)this.fail(e);}
  }
  private validateTiming(data:Pick<Page,'expiresAt'|'serverAt'>,start:number,n:number){
    const expires=Date.parse(data.expiresAt),server=Date.parse(data.serverAt);
    this.deadlineAt=Math.min(this.deadlineAt,start+expires-server);
    const remaining=this.deadlineAt-performance.now();
    clearTimeout(this.deadline);clearTimeout(this.lease);
    if(!Number.isFinite(remaining)||remaining<=0){this.fail({message:'PLAZO_VENCIDO'});return false;}
    this.deadline=setTimeout(()=>{if(n===this.serial)this.fail({message:'PLAZO_VENCIDO'});},remaining);
    // A stalled or disconnected revalidation must not leave a page visible indefinitely.
    this.lease=setTimeout(()=>{if(n===this.serial)this.fail(null);},6500);
    return true;
  }
  private async check(n:number){
    const c=this.selected();if(n!==this.serial||!c||document.hidden)return;
    const start=performance.now();
    try{
      const {data}=await this.request({action:'check',cycleId:c.id});
      if(n===this.serial&&!document.hidden&&this.validateTiming(data,start,n))this.heartbeat=setTimeout(()=>void this.check(n),4000);
    }catch(e){if(n===this.serial)this.fail(e);}
  }
  @HostListener('document:visibilitychange')
  onVisibility(){
    if(document.hidden){this.onPageHide();}
    else {this.recoverDeletion();void this.list();}
  }
  @HostListener('window:pagehide')
  onPageHide(){
    this.cancel();this.clearDeletionView();this.cycles.set([]);this.selected.set(null);this.page.set(null);this.state.set('idle');
    // Signals schedule a later render, which BFCache can freeze before it runs.
    // Remove private rows/dialogs from the DOM before the native pagehide returns.
    if(!this.disposed)this.changeDetector.detectChanges();
  }
  label(value:string|undefined){
    return ({EN_CAPTURA:'En captura',EN_REVISION:'En revisión',CON_OBSERVACION:'En revisión',CARGADO_MOODLE:'Cargado en Moodle',VALIDADO:'Cargado en Moodle'} as Record<string,string>)[value||'']||value||'No registrado';
  }
}
