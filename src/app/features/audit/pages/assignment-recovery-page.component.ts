import {afterRenderEffect,Component,computed,DestroyRef,effect,ElementRef,HostListener,inject,input,signal,untracked,viewChild} from '@angular/core';
import {DatePipe} from '@angular/common';
import {FormsModule} from '@angular/forms';
import {NavigationEnd,Router,RouterLink} from '@angular/router';
import {toSignal} from '@angular/core/rxjs-interop';
import {filter,map} from 'rxjs';
import {UserSessionService} from '../../../core/auth/user-session.service';
import {R04RecoveryService,RecoverySummary,RecoveryDetail} from '../../../core/data/r04-recovery.service';
import {canOpenAssignmentRecovery,canQueryRetiredCycles,hasAccess,hasCapability} from '../../users/data/module-permission.service';
import {RetiredCycleQueryComponent} from './retired-cycle-query.component';
import {consolidatedLocal} from '../../../core/data/consolidated-local';
import {r04FirebasePrepared} from '../../../core/data/retirement-operator-local';

type RecoveryAction = '' | 'restore' | 'retirement' | 'destroy';

@Component({selector:'spai-assignment-recovery',imports:[DatePipe,FormsModule,RouterLink,RetiredCycleQueryComponent],templateUrl:'./assignment-recovery-page.component.html',styleUrl:'./assignment-recovery-page.component.css'})
export class AssignmentRecoveryPageComponent {
  readonly firebaseCustody=r04FirebasePrepared();
  readonly embedded=input(false);
  readonly flow=inject(R04RecoveryService);private readonly session=inject(UserSessionService);
  readonly canView=computed(()=>canOpenAssignmentRecovery(this.session.session()?.appUser));
  readonly canQueryCycles=computed(()=>canQueryRetiredCycles(this.session.session()?.appUser));
  private readonly router=inject(Router);
  // This pane is embedded in Bitácora, not instantiated by its own RouterOutlet.
  private readonly routeSection=toSignal(this.router.events.pipe(filter(e=>e instanceof NavigationEnd),map(e=>this.router.parseUrl(e.urlAfterRedirects).queryParams['seccion'])),{initialValue:new URLSearchParams(window.location.search).get('seccion')});
  readonly tab=signal<'assignments'|'cycles'>('assignments');
  readonly showCycles=computed(()=>this.canQueryCycles()&&(this.tab()==='cycles'||!this.canView()));
  readonly canAudit=computed(()=>hasAccess(this.session.session()?.appUser,'bitacora'));
  readonly canRestore=computed(()=>this.canView()&&hasCapability(this.session.session()?.appUser,'RECOVER_DELETED_RECORDS'));
  readonly canConfirmRetirement=computed(()=>this.canView()&&hasCapability(this.session.session()?.appUser,'CONFIRM_MOODLE_RETIREMENT'));
  readonly selected=signal<RecoverySummary|null>(null);readonly detail=signal<RecoveryDetail|null>(null);readonly detailError=signal('');readonly detailLoading=signal(false);
  readonly detailChecking=signal(false);
  private heartbeat:ReturnType<typeof setTimeout>|undefined;
  private readDeadline:ReturnType<typeof setTimeout>|undefined;
  private readValidUntil=0;
  private viewOwner='';
  readonly dialog=viewChild<ElementRef<HTMLDialogElement>>('recoveryDialog');
  readonly filter=signal('RECOVERABLE');readonly search=signal('');reason='';confirmed=false;private sequence=0;private opener:HTMLElement|null=null;
  retirementReason='';retirementConfirmed=false;
  readonly action=signal<RecoveryAction>('');
  readonly rows=computed(()=>this.flow.records().filter(r=>(!this.filter()||r.state===this.filter())&&[r.moodleId,r.subjectName,r.cycle,r.group].join(' ').toLowerCase().includes(this.search().trim().toLowerCase())));
  readonly recoverableCount=computed(()=>this.flow.records().filter(r=>r.state==='RECOVERABLE').length);
  readonly eligible=computed(()=>{const d=this.detail();return !!d&&this.canRestore()&&d.record.state==='RECOVERABLE'&&!!d.record.restoreBefore&&Date.parse(d.record.restoreBefore)>Date.now()&&d.academicAllowed;});
  readonly canRegisterRetirement=computed(()=>{const d=this.detail();return !!d&&this.canConfirmRetirement()
    &&['RECOVERABLE','EXPIRED'].includes(d.record.state)&&d.retirement?.status==='PENDING'&&!d.retirementBlockedReason;});
  readonly canDestroyCopy=computed(()=>{const d=this.detail();return (consolidatedLocal()||r04FirebasePrepared())&&this.session.session()?.appUser?.baseRole==='ADMIN_GENERAL'&&!!d
    &&d.record.state==='RECOVERABLE'&&!!d.record.restoreBefore&&d.retirement?.status!=='PENDING';});
  readonly operationError=computed(()=>{
    const error=this.flow.error(),d=this.detail();
    if(!error||!d||this.action()!=='restore'||!error.includes('CONFLICTO_RESTAURACION'))return error;
    if(error.includes('identificador interno'))return 'No se restauró: ya existe un registro con el mismo identificador en SPAI. La copia sigue en la papelera.';
    const group=this.selected()?.group,matter=d.record.snapshot.subjectId||this.selected()?.subjectName;
    const context=group&&matter?' Revisa la materia '+matter+' y el grupo '+group+' en Asignaciones.':' Revisa los datos en Asignaciones.';
    return 'No se restauró: ya existe una asignación o un vínculo equivalente en ese ciclo.'+context+' La copia sigue en la papelera.';
  });
  constructor(){inject(DestroyRef).onDestroy(()=>{this.sequence++;this.stopReadTimers();});effect(()=>{const selected=this.routeSection();this.tab.set(selected==='ciclos'?'cycles':'assignments');});
  effect(()=>{const s=this.session.session();const stamp=JSON.stringify([s?.authUid,s?.appUser?.baseRole,s?.appUser?.capabilities,s?.appUser?.scope,s?.appUser?.status,s?.appUser?.delegationActive]);
    if(stamp===this.viewOwner)return;this.viewOwner=stamp;
    untracked(()=>{this.clearView();if(this.canView())void this.flow.refresh();});
  });afterRenderEffect(()=>{const dialog=this.dialog()?.nativeElement;if(!dialog)return;
    if(this.selected()&&!dialog.open){dialog.showModal();dialog.querySelector<HTMLElement>('[data-initial-focus]')?.focus();}
    else if(!this.selected()&&dialog.open){dialog.close();if(this.opener?.isConnected)this.opener.focus();this.opener=null;}
  });}
  chooseTab(value:'assignments'|'cycles'){void this.router.navigate(['/bitacora/recuperacion'],{queryParams:{seccion:value==='cycles'?'ciclos':null},queryParamsHandling:'merge'});}
  async open(record:RecoverySummary,event?:Event){if(this.flow.busy()||!this.canView())return;this.opener=event?.currentTarget instanceof HTMLElement?event.currentTarget:null;
    this.selected.set(record);this.detail.set(null);this.resetAction();await this.loadDetail(record.id);
  }
  async loadDetail(id:string){if(this.selected()?.id!==id||!this.canView())return;
    this.stopReadTimers();const seq=++this.sequence,uid=this.session.session()?.authUid;this.detail.set(null);this.resetAction();this.detailChecking.set(false);this.detailLoading.set(true);this.detailError.set('');
    if(!navigator.onLine){this.invalidateDetail();return;}
    try{const d=await this.flow.detail(id);
      // Delivery may have waited in the network after the server closed its
      // ticket. Revalidate its exact binding before rendering it for the first time.
      if(seq===this.sequence&&this.selected()?.id===id&&uid===this.session.session()?.authUid&&this.canView())await this.checkDetail(d,seq,true);
    }catch(e){if(seq===this.sequence)this.invalidateDetail(e);}
    finally{if(seq===this.sequence)this.detailLoading.set(false);}
  }
  private stopReadTimers(){clearTimeout(this.heartbeat);clearTimeout(this.readDeadline);this.readValidUntil=0;}
  private currentRead(){return !this.detailChecking()&&performance.now()<this.readValidUntil;}
  private invalidateDetail(error?:unknown){
    this.sequence++;this.stopReadTimers();this.detail.set(null);this.detailChecking.set(false);this.detailLoading.set(false);this.resetAction();
    const e=error as {code?:string;message?:string}|undefined,message=e?.message||'';
    this.detailError.set(/COPY_ACCESS_CLOSED|COPY_RESERV/.test(message)?'Consulta bloqueada por una reserva de esta copia. Revalida cuando se resuelva.':
      /COPY_VIEW_CHANGED/.test(message)?'La copia o su vigencia cambió. Vuelve a consultar para verificar su generación actual.':
      /permission-denied|unauthenticated/.test(e?.code||'')?'La autorización ya no está vigente. No se muestra el contenido privado.':
      'No se pudo revalidar la consulta privada. Comprueba la conexión y vuelve a consultar; el contenido anterior se retiró.');
  }
  private async checkDetail(d:RecoveryDetail,seq:number,initial=false){
    if(seq!==this.sequence||!this.selected())return;
    if(!navigator.onLine){this.invalidateDetail();return;}
    this.detailChecking.set(true);const start=performance.now();
    // Initial delivery has no valid content yet. A renewal must keep the
    // previous deadline: starting a request never extends private access.
    if(initial)this.readDeadline=setTimeout(()=>{if(seq===this.sequence)this.invalidateDetail();},6000);
    try{const access=await this.flow.checkDetail(d);
      if(seq!==this.sequence)return;
      const remaining=Math.min(6000,access.validForMs)-(performance.now()-start);
      if(!navigator.onLine||!Number.isFinite(remaining)||remaining<=0){this.invalidateDetail();return;}
      clearTimeout(this.readDeadline);this.readValidUntil=performance.now()+remaining;
      this.readDeadline=setTimeout(()=>{if(seq===this.sequence)this.invalidateDetail();},remaining);
      if(initial)this.detail.set(d);this.detailChecking.set(false);
      this.heartbeat=setTimeout(()=>void this.checkDetail(d,seq),Math.min(3000,remaining/2));
    }catch(e){if(seq===this.sequence)this.invalidateDetail(e);}
  }
  @HostListener('window:offline')
  onOffline(){if(this.selected())this.invalidateDetail();}
  private resetAction(){this.action.set('');this.reason='';this.confirmed=false;this.retirementReason='';this.retirementConfirmed=false;}
  selectAction(value:RecoveryAction){
    if(this.flow.busy()||this.flow.unknown()||value===this.action())return;
    this.resetAction();this.detailError.set('');this.flow.error.set('');
    if((value==='restore'&&this.eligible())||(value==='retirement'&&this.canRegisterRetirement())||(value==='destroy'&&this.canDestroyCopy()))this.action.set(value);
  }
  private clearView(){this.sequence++;this.stopReadTimers();this.selected.set(null);this.detail.set(null);this.detailError.set('');this.detailLoading.set(false);this.detailChecking.set(false);this.resetAction();}
  close(event?:Event){event?.preventDefault();if(this.flow.busy())return;if(this.flow.error().includes('CONFLICTO_RESTAURACION'))this.flow.error.set('');this.clearView();}
  async restore(){const d=this.detail();if(!d||!this.currentRead()||this.action()!=='restore'||!this.eligible()||!this.confirmed||this.reason.trim().length<4)return;try{if(await this.flow.restore(d,this.reason,this.confirmed))this.close();}catch(e){this.detailError.set(String((e as Error).message));}}
  async destroyCopy(){const d=this.detail();if(!d||!this.currentRead()||this.action()!=='destroy'||!this.canDestroyCopy()||!this.confirmed||this.reason.trim().length<4)return;
    try{if(await this.flow.destroyLocal(d,this.reason,this.confirmed))this.close();}catch(e){this.detailError.set(String((e as Error).message));}}
  async confirmRetirement(){const d=this.detail();if(!d||!this.currentRead()||this.action()!=='retirement'||!this.canRegisterRetirement()||!this.retirementConfirmed||this.retirementReason.trim().length<4)return;
    try{if(await this.flow.confirmRetirement(d,this.retirementReason,this.retirementConfirmed))await this.refreshDeclaration(d.record.id);}catch(e){this.detailError.set(String((e as Error).message));}}
  private async refreshDeclaration(id:string){if(this.selected()?.id===id){this.resetAction();this.detail.set(null);await this.loadDetail(id);}}
  expirationStatus(code?:string){return ({
    DERIVADOS_REQUIEREN_EVIDENCIA_FISICA:'Eliminación bloqueada: falta verificar las copias derivadas.',
    RETIRED_PACKAGE_INVENTORY_UNVERIFIED:'Eliminación bloqueada: falta verificar el contenido de una copia de ciclo.',
    CYCLE_PACKAGE_CONTAINS_ASSIGNMENT:'Eliminación bloqueada: una copia de ciclo contiene esta asignación.',
    READ_IN_PROGRESS:'Eliminación pendiente: hay una consulta en curso.',
    COPY_RESERVED:'Eliminación pendiente: existe otra operación sobre esta copia.',
    RESOURCE_PRESENT_AFTER_COMMIT:'Eliminación incierta: el contenido sigue presente al verificar.'
  } as Record<string,string>)[code||'']||'Eliminación sin confirmar. Consulta el resultado en Bitácora.';}
  async retry(){const c=this.flow.unknown();if(await this.flow.retry()){if(c?.action==='r04.moodleRetirement.confirm')await this.refreshDeclaration(c.targetId);else this.close();}}
  async query(){const c=this.flow.unknown();if(await this.flow.query()){if(c?.action==='r04.moodleRetirement.confirm')await this.refreshDeclaration(c.targetId);else this.close();}}
  status(s:string){return ({EN_REVISION:'En revisión',CON_OBSERVACION:'En revisión',EN_CAPTURA:'En captura',CARGADO_MOODLE:'Cargado en Moodle',VALIDADO:'Cargado en Moodle',RECOVERABLE:'En papelera',RESTORED:'Restaurada',EXPIRED:'Contenido eliminado · seguimiento de Moodle'} as Record<string,string>)[s]||s||'No registrado';}
}
