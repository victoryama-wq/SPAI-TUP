import {afterRenderEffect,Component,computed,DestroyRef,effect,ElementRef,inject,signal,untracked,viewChild} from '@angular/core';
import {FormsModule} from '@angular/forms';
import {UserSessionService} from '../../../core/auth/user-session.service';
import {CopyApiError,CopyControlService,CopyDetail,CopyJob,CopyPlan,CopyReply,CopyRow} from '../../../core/data/copy-control.service';
import {consolidatedLocal} from '../../../core/data/consolidated-local';
type Action=''|'select'|'authorize'|'detail'|'execute'|'resume'|'verify'|'reauthorize'|'cancel-reader';

@Component({selector:'spai-copy-control',imports:[FormsModule],templateUrl:'./copy-control.component.html',styleUrl:'./copy-control.component.css'})
export class CopyControlComponent {
  private readonly api=inject(CopyControlService);private readonly session=inject(UserSessionService);
  readonly jobs=signal<CopyJob[]>([]);readonly plans=signal<CopyPlan[]>([]);readonly copies=signal<CopyRow[]>([]);
  readonly loading=signal(false);readonly busy=signal(false);readonly ready=signal(false);readonly censusBlocked=signal(true);
  readonly error=signal('');readonly notice=signal('');readonly modalError=signal('');readonly pending=signal('');
  readonly action=signal<Action>('');readonly detail=signal<CopyDetail|null>(null);readonly plan=signal<CopyPlan|null>(null);
  readonly selected=signal<string[]>([]);readonly dialog=viewChild<ElementRef<HTMLDialogElement>>('copyDialog');
  readonly canUse=computed(()=>{const p=this.session.session()?.appUser;return consolidatedLocal()&&p?.baseRole==='ADMIN_GENERAL'&&p.status==='Activo'&&!p.identityAliasOf;});
  readonly openPlans=computed(()=>this.plans().filter(p=>!p.authorizedOperation));
  readonly steps=computed(()=>Object.values(this.detail()?.steps??{}));
  readonly preservedCopies=computed(()=>this.detail()?.receipt?.preservedCopyIds??this.detail()?.plan.preservationIds);
  readonly remainingCopies=computed(()=>{
    const d=this.detail(),ids=d?.receipt?.otherKnownCopyIds??d?.plan.retainedCopyIds;
    return ids?.filter(id=>!this.preservedCopies()?.includes(id));
  });
  readonly title=computed(()=>({select:'Seleccionar copias',authorize:'Autorizar trabajo simulado',detail:'Detalle del trabajo',execute:'Ejecutar simulación',resume:'Reanudar el mismo trabajo',verify:'Verificar resultado simulado',reauthorize:'Actualizar autorización','cancel-reader':'Invalidar una lectura interrumpida'})[this.action()||'detail']);
  readonly buttonLabel=computed(()=>({select:'Preparar selección',authorize:'Autorizar simulación',execute:'Confirmar simulación',resume:'Reanudar simulación',verify:'Verificar evidencia',reauthorize:'Actualizar autorización',detail:'Cerrar','cancel-reader':'Invalidar permiso de lectura'})[this.action()||'detail']);
  ticketId='';
  reason='';confirmed=false;private epoch=0;private uid='';private operationId='';private opener:HTMLElement|null=null;private pollBusy=false;
  constructor(){
    effect(()=>{const s=this.session.session();const stamp=JSON.stringify([s?.authUid,s?.appUser]);void stamp;
      untracked(()=>{this.clearPrivate();if(this.uid!==(s?.authUid??'')){this.uid=s?.authUid??'';this.notice.set('');this.pending.set(this.readPending());}
        if(this.canUse()&&!document.hidden)void this.refresh();});});
    afterRenderEffect(()=>{const d=this.dialog()?.nativeElement;if(!d)return;
      if(this.action()&&!d.open){d.showModal();d.querySelector<HTMLElement>('[data-initial-focus]')?.focus();}
      else if(!this.action()&&d.open){d.close();if(this.opener?.isConnected)this.opener.focus();this.opener=null;}
    });
    const hide=()=>this.clearPrivate();const show=()=>{if(document.hidden)hide();else{this.clearPrivate();void this.refresh();}};
    const pageshow=(e:PageTransitionEvent)=>{if(e.persisted)show();};
    document.addEventListener('visibilitychange',show);window.addEventListener('offline',hide);window.addEventListener('online',show);window.addEventListener('pagehide',hide);window.addEventListener('pageshow',pageshow);
    const timer=setInterval(async()=>{if(this.pollBusy||this.busy()||!this.ready()||document.hidden)return;this.pollBusy=true;
      try{await this.api.request('/session');}catch(e){this.clearPrivate();this.error.set(this.message(e));}finally{this.pollBusy=false;}},5000);
    inject(DestroyRef).onDestroy(()=>{clearInterval(timer);document.removeEventListener('visibilitychange',show);window.removeEventListener('offline',hide);window.removeEventListener('online',show);window.removeEventListener('pagehide',hide);window.removeEventListener('pageshow',pageshow);this.clearPrivate();});
  }
  private key(){return 'spai.copy.operation.'+this.uid;}
  private readPending(){try{const v=sessionStorage.getItem(this.key())??'';return /^fixture:ui-[\w-]+$/.test(v)?v:'';}catch{return '';}}
  private remember(id:string){this.pending.set(id);try{if(id)sessionStorage.setItem(this.key(),id);else sessionStorage.removeItem(this.key());}catch{/* The opaque receipt ID remains available on this visit. */}}
  private clearPrivate(){this.epoch++;this.ready.set(false);this.censusBlocked.set(true);this.loading.set(false);this.jobs.set([]);this.plans.set([]);this.copies.set([]);this.action.set('');this.detail.set(null);this.plan.set(null);this.selected.set([]);this.reason='';this.confirmed=false;this.modalError.set('');}
  async refresh(){if(!this.canUse()||document.hidden||this.busy())return;const epoch=++this.epoch;this.loading.set(true);this.error.set('');
    try{await this.api.request('/session');const [jobs,plans]=await Promise.all([this.api.request<CopyJob[]>('/jobs'),this.api.request<CopyPlan[]>('/plans')]);
      let copies:CopyRow[]=[],censusError='';
      try{copies=await this.api.request<CopyRow[]>('/catalog');}catch(e){
        // A changed census blocks new selections, not authorized access to the
        // original persistent job. Security/network failures still clear all.
        if(!(e instanceof CopyApiError)||[401,403].includes(e.status)||!/^(COPY_|COPIA_)/.test(e.code))throw e;
        censusError=this.message(e);
      }
      if(epoch!==this.epoch)return;this.jobs.set(jobs);this.plans.set(plans);this.copies.set(copies);this.censusBlocked.set(!!censusError);this.ready.set(true);if(censusError)this.error.set(censusError);
    }catch(e){if(epoch===this.epoch){this.clearPrivate();this.error.set((this.notice()?'El resultado confirmado se conserva. Falló la consulta posterior. ':'')+this.message(e));}}
    finally{if(epoch===this.epoch)this.loading.set(false);}
  }
  private begin(action:Action,event?:Event){this.opener=event?.currentTarget instanceof HTMLElement?event.currentTarget:null;this.reason='';this.confirmed=false;this.modalError.set('');this.operationId='fixture:ui-'+crypto.randomUUID();this.action.set(action);}
  select(event?:Event){if(!this.ready()||this.censusBlocked()||this.busy()||this.pending())return;this.detail.set(null);this.plan.set(null);this.selected.set([]);this.begin('select',event);}
  toggle(id:string,checked:boolean){this.selected.update(xs=>checked?[...new Set([...xs,id])]:xs.filter(x=>x!==id));}
  authorize(plan:CopyPlan,event?:Event){if(this.censusBlocked()||this.pending()||this.busy())return;this.plan.set(plan);this.detail.set(null);this.begin('authorize',event);}
  async open(job:CopyJob,action:Action,event?:Event){if(!this.ready()||this.busy()||(action!=='detail'&&this.pending()))return;this.detail.set(null);this.plan.set(null);this.begin(action,event);const epoch=this.epoch;
    try{const d=await this.api.request<CopyDetail>('/jobs/'+job.jobId+'/detail');if(epoch===this.epoch&&this.action()===action)this.detail.set(d);}
    catch(e){if(epoch===this.epoch)this.modalError.set(this.message(e));}
  }
  close(event?:Event){event?.preventDefault();if(this.busy())return;this.action.set('');this.detail.set(null);this.plan.set(null);this.reason='';this.confirmed=false;this.modalError.set('');}
  cancelReader(ticketId:string,event?:Event){if(this.busy()||this.pending())return;this.ticketId=ticketId;this.begin('cancel-reader',event);}
  valid(){return !this.busy()&&!this.pending()&&this.ready()&&(this.action()==='select'?this.selected().length>0:this.confirmed&&this.reason.trim().length>=4&&!!(this.plan()||this.detail()));}
  async confirm(){if(!this.valid())return;const a=this.action(),epoch=this.epoch,d=this.detail(),p=this.plan();let path:string,body:unknown;
    if(a==='select'){path='/prepare';body={operationId:this.operationId,copyIds:this.selected()};}
    else if(a==='authorize'&&p){path='/authorize';body={operationId:this.operationId,planId:p.id,hash:p.hash,reason:this.reason.trim(),confirmed:this.confirmed};}
    else if(d){path='/jobs/'+d.id+'/'+a;body={operationId:this.operationId,version:d.version,hash:d.manifestHash,reason:this.reason.trim(),confirmed:this.confirmed,...(a==='cancel-reader'?{ticketId:this.ticketId}:{})};}
    else return;
    this.busy.set(true);this.modalError.set('');this.remember(this.operationId);let prepared:CopyPlan|null=null;
    try{const result=await this.api.request<CopyReply & Partial<CopyPlan>>(path,body);if(epoch!==this.epoch)return;
      if(result.operationUnknown){this.error.set('Resultado pendiente de comprobar. Consulta el recibo; no repitas la acción.');this.action.set('');return;}
      this.remember('');this.notice.set(a==='select'?'Selección preparada. Aún no está autorizada ni ejecutada.':'Resultado confirmado: '+this.label(result.state??'CONFIRMADO')+'. No se borraron datos ni archivos reales.');
      if(a==='select')prepared=result as CopyPlan;this.action.set('');
    }catch(e){if(epoch!==this.epoch)return;
      if(e instanceof CopyApiError){this.remember('');if([401,403].includes(e.status)){this.clearPrivate();this.error.set(this.message(e));}else this.modalError.set(this.message(e));}
      else {this.action.set('');this.error.set('No se recibió confirmación. El resultado es desconocido: consulta el recibo antes de continuar.');}
    }finally{this.busy.set(false);}
    if(epoch!==this.epoch)return;await this.refresh();if(prepared&&this.ready())this.authorize(prepared);
  }
  async queryReceipt(){const id=this.pending();if(!id||this.busy()||!this.ready())return;this.busy.set(true);const epoch=this.epoch;
    try{const r=await this.api.request<CopyReply>('/operations/'+id);if(epoch!==this.epoch)return;
      if(r.operationUnknown)this.error.set('El servidor aún no tiene un resultado concluyente. Conserva el mismo trabajo; no repitas la ejecución.');
      else{this.remember('');this.error.set('');this.notice.set('Recibo recuperado: '+this.label(r.state??'CONFIRMADO')+'. Sólo se consultó el resultado.');}
    }catch(e){if(epoch===this.epoch)this.error.set(this.message(e));}finally{this.busy.set(false);}
    if(epoch===this.epoch&&!this.pending())await this.refresh();
  }
  label(state:string){return ({LISTO_PARA_AUTORIZAR:'Pendiente de autorización',AUTORIZADO:'Autorizado',DRENANDO:'Preparando ejecución',EN_EJECUCION:'En ejecución simulada',INTERRUMPIDO:'Interrumpido',REQUIERE_CONCILIACION:'Resultado por verificar',VERIFICANDO:'Pendiente de verificación',SUSPENDIDO_AUTORIZACION:'Autorización pendiente',COMPLETADO_VERIFICADO_SIMULADO:'Completado y verificado · Simulado',DESTRUIDA_VERIFICADA_SIMULADA:'Verificada · Simulada',DESTRUCCION_REPORTADA:'Resultado por verificar',RESULTADO_INCIERTO:'Resultado incierto',PENDIENTE:'Pendiente',INTENCION_DURABLE:'Paso pendiente de comprobar',DESPACHADA:'Respuesta por comprobar'} as Record<string,string>)[state]??state;}
  canExecute(j:CopyJob){return j.state==='AUTORIZADO'&&!j.pendingEvidence;}
  canResume(j:CopyJob){return ['INTERRUMPIDO','EN_EJECUCION','DRENANDO'].includes(j.state)&&!j.pendingEvidence;}
  canVerify(j:CopyJob){return j.pendingEvidence||['VERIFICANDO','REQUIERE_CONCILIACION'].includes(j.state);}
  canRenew(j:CopyJob){return !j.state.startsWith('COMPLETADO')&&!j.state.startsWith('INVALIDADO');}
  private message(e:unknown){const code=e instanceof Error?e.message:String(e);
    if(e instanceof CopyApiError&&[401,403].includes(e.status))return 'Acceso no autorizado o revocado. Se requiere una cuenta de Sistemas vigente.';
    if(/COPY_PACKAGE_MEMBERS_UNSUPPORTED|COPY_DATE_REQUIRED/.test(code))return 'Hay copias dentro de un ciclo que no tienen datos suficientes para comprobar su plazo de conservación. La preparación de nuevas selecciones está bloqueada; no se ha eliminado ninguna copia. Los trabajos anteriores siguen disponibles para consulta.';
    if(/COPY_IDENTITY_OR_SCHEMA_UNSUPPORTED/.test(code))return 'Hay una copia con formato o identidad que no se puede verificar. La preparación de nuevas selecciones está bloqueada; no se ha eliminado ninguna copia.';
    if(/VERSION|MANIFEST|INVENTORY_CHANGED/.test(code))return 'Los datos o su versión cambiaron. Actualiza la consulta antes de confirmar de nuevo.';
    if(/COPY_NOT_AVAILABLE/.test(code))return 'La copia seleccionada ya no está disponible. Actualiza el listado.';
    if(/VERIFY_ONLY/.test(code))return 'El resultado debe verificarse; no se permite repetir la ejecución.';
    if(/COPY_READERS_NOT_DRAINED/.test(code))return 'Hay una lectura en curso. Espera su vencimiento breve o consulta el detalle para invalidar expresamente su permiso. No se ejecutó este paso.';
    if(/COPY_LEGACY_JOB_UNBOUND/.test(code))return 'El trabajo anterior se conserva, pero no puede vincularse automáticamente a otras copias.';
    if(/COPY_SOURCE|COPY_PARENT|COPY_DERIVED|COPY_CENSUS/.test(code))return 'El origen o sus copias cambiaron. El trabajo se conserva bloqueado; no se repite ni se reemplaza su manifiesto.';
    if(/fetch|network|timeout|abort/i.test(code))return 'No fue posible revalidar el acceso. Revisa la conexión y reintenta sólo la consulta.';
    return 'No se pudo completar esta petición: '+code;
  }
}
