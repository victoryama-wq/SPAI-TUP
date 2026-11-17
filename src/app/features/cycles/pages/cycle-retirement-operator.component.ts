import { Component, DestroyRef, HostListener, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { UserSessionService } from '../../../core/auth/user-session.service';
import { CycleRetirementOperatorService, RetirementCycle, RetirementJob, RetirementPlan, RetirementReply, RetirementRequest } from '../../../core/data/cycle-retirement-operator.service';
import { environment } from '../../../../environments/environment';
import {retirementOperatorAvailable} from '../../../core/data/retirement-operator-local';

type DialogAction = 'prepare' | 'recoverPreparation' | 'confirm' | 'advance';
type PendingOperation = {operationId: string; planId?: string; action?: DialogAction};

@Component({
  selector: 'spai-cycle-retirement-operator',
  imports: [FormsModule],
  providers: [CycleRetirementOperatorService],
  templateUrl: './cycle-retirement-operator.component.html',
  styleUrl: './cycle-retirement-operator.component.css',
})
export class CycleRetirementOperatorComponent {
  readonly embedded = input(false);
  readonly selectedCycleId = input('');
  private readonly flow = inject(CycleRetirementOperatorService);
  private readonly session = inject(UserSessionService);
  readonly local = retirementOperatorAvailable();
  readonly simulated = environment.mode === 'local';
  private verified(plan:RetirementPlan){return ['VERIFICADO_ENSAYO_LOCAL','VERIFICADO_FIREBASE'].includes(plan.state);}
  readonly plans = signal<RetirementPlan[]>([]);
  readonly visiblePlans = computed(() => this.selectedCycleId() ? this.plans().filter(p => p.cycle.id === this.selectedCycleId()) : this.plans());
  readonly cycles = signal<RetirementCycle[]>([]);
  readonly selected = signal<RetirementPlan | null>(null);
  readonly state = signal<'idle' | 'loading' | 'ready' | 'error' | 'denied'>('idle');
  readonly busy = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly unknown = signal<PendingOperation | null>(null);
  readonly activeWork = computed(() => this.plans().some(p => p.job?.status === 'EN_RETIRO' || p.state === 'PREPARANDO'));
  reason = '';
  private sequence = 0;
  private disposed = false;

  constructor() {
    effect(() => {
      const ready = this.session.authorizationReady(), value = this.session.session();
      const stamp = JSON.stringify([value?.authUid, value?.appUser]);
      void stamp;
      untracked(() => {
        this.invalidate(true);
        if (this.local && ready && value?.appUser && !document.hidden) void this.refresh();
      });
    });
    inject(DestroyRef).onDestroy(() => { this.disposed = true; this.invalidate(true); });
  }

  private invalidate(clearOperation: boolean) {
    ++this.sequence;
    this.plans.set([]); this.cycles.set([]); this.selected.set(null);
    this.reason = ''; this.busy.set(false);
    this.notice.set(''); this.error.set(''); this.state.set('idle');
    if (clearOperation) this.unknown.set(null);
  }
  private owner() { return this.session.session()?.authUid; }
  private pendingKey(uid: string) { return `spai:l03:pending:${location.origin}:${environment.firebase.projectId}:${uid}`; }
  private rememberIdentity(operationId: string, uid: string) {
    // Identifiers only: this is a receipt lookup hint, never an authorization or cached plan.
    sessionStorage.setItem(this.pendingKey(uid), JSON.stringify({operationId, uid}));
  }
  private rememberedIdentity(uid: string | undefined): PendingOperation | null {
    if (!uid || !this.local) return null;
    try {
      const stored = JSON.parse(sessionStorage.getItem(this.pendingKey(uid)) ?? 'null');
      return stored?.uid === uid && typeof stored.operationId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(stored.operationId)
        ? {operationId: stored.operationId} : null;
    } catch { return null; }
  }
  private finishPending(operationId: string) {
    const uid = this.owner();
    if (uid && this.rememberedIdentity(uid)?.operationId === operationId) {
      try { sessionStorage.removeItem(this.pendingKey(uid)); } catch { /* A later receipt lookup is safe; never replay. */ }
    }
    this.unknown.set(null);
  }
  private current(sequence: number, uid: string | undefined) {
    return !this.disposed && !document.hidden && sequence === this.sequence && !!uid && uid === this.owner();
  }
  private failure(error: unknown) {
    const value = error as {code?: string; message?: string};
    if (['functions/permission-denied', 'functions/unauthenticated'].includes(value?.code ?? '')) {
      this.plans.set([]); this.cycles.set([]); this.selected.set(null);
      this.state.set('denied');
      this.error.set('Acceso no autorizado. El retiro integral requiere una cuenta vigente de Sistemas; editar o recuperar registros no concede esta operación.');
    } else {
      this.state.set('error'); this.error.set(value?.message || 'No se pudo confirmar la consulta. Reintenta sólo la lectura.');
    }
  }
  async refresh() {
    if (!this.local || !this.embedded() || !this.selectedCycleId() || this.busy() || document.hidden) return;
    const n = ++this.sequence, uid = this.owner();
    this.state.set('loading'); this.error.set('');
    // Never leave a previous response visible while this authorization is unconfirmed.
    this.plans.set([]); this.cycles.set([]); this.selected.set(null);
    try {
      const data = await this.flow.request({action: 'list'});
      if (!this.current(n, uid)) return;
      this.plans.set(data.plans ?? []); this.cycles.set(data.cycles ?? []);
      this.selectCurrentPlan();
      // Show a locally remembered identity only after this user's list is authorized.
      // The server receipt remains authoritative, including after a lost confirmed response.
      const remembered = this.rememberedIdentity(uid);
      const pending = data.pendingOperations?.find(p => p.state === 'UNKNOWN');
      this.unknown.set(null);
      if (remembered) this.unknown.set(remembered);
      else if (pending) this.unknown.set({operationId: pending.operationId, action: pending.action, planId: pending.planId});
      this.state.set('ready');

    } catch (e) { if (this.current(n, uid)) this.failure(e); }
  }
  private selectCurrentPlan() {
    const rows = this.visiblePlans();
    this.selected.set(rows.find(p => p.job?.status === 'EN_RETIRO') ??
      rows.find(p => p.state === 'PREPARANDO') ??
      rows.find(p => this.verified(p) && !p.job) ??
      rows.at(-1) ?? null);
  }
  hasSelectedCycle() { return this.cycles().some(c => c.id === this.selectedCycleId()); }
  resuming() { return this.visiblePlans().some(p => p.job?.status === 'EN_RETIRO' || p.state === 'PREPARANDO'); }
  private showRejection(message?: string) {
    // The original result is independent from a subsequent list refresh/error.
    this.notice.set(`Operación rechazada; no se aplicó el paso.${message ? ` ${message}` : ''}`);
    this.error.set(''); this.state.set('ready');
  }
  canStartSelected(): boolean {
    const length = this.reason.trim().length;
    return this.embedded() && this.state() === 'ready' && !this.busy() && !this.unknown()
      && length >= 4 && length <= 1000
      && this.cycles().some(c => c.id === this.selectedCycleId())
      && !this.plans().some(p => p.cycle.id !== this.selectedCycleId() && (p.job?.status === 'EN_RETIRO' || p.state === 'PREPARANDO'));
  }
  async retireSelected(): Promise<void> {
    if (!this.canStartSelected()) return;
    const cycle = this.cycles().find(c => c.id === this.selectedCycleId());
    const uid = this.owner(), sequence = ++this.sequence, reason = this.reason.trim();
    if (!cycle || !uid) return;
    this.busy.set(true); this.error.set(''); this.notice.set('');
    const step = async (request: RetirementRequest): Promise<RetirementReply | null> => {
      const operationId = crypto.randomUUID();
      const pending: PendingOperation = {operationId, action: request.action as DialogAction, ...(request.planId ? {planId: request.planId} : {})};
      try { this.rememberIdentity(operationId, uid); }
      catch { this.error.set('No se pudo guardar el identificador del trabajo. No se envió el siguiente paso.'); return null; }
      this.unknown.set(pending);
      try {
        const data = await this.flow.request({...request, operationId});
        if (!this.current(sequence, uid)) return null;
        if (data.state === 'UNKNOWN') { this.notice.set(''); this.error.set('El resultado no se confirmó. Consulta el recibo; no se repetirá automáticamente.'); return null; }
        if (data.state === 'REJECTED') { this.notice.set(''); this.finishPending(operationId); this.error.set(data.message || 'El servidor rechazó este paso.'); return null; }
        this.finishPending(operationId); this.applyResult(data); return data;
      } catch (error) {
        if (!this.current(sequence, uid)) return null;
        const failure = error as {code?: string; message?: string; details?: {noEffects?: boolean}};
        this.notice.set('');
        if (failure.details?.noEffects === true) { this.finishPending(operationId); this.error.set(failure.message || 'No se pudo completar el paso.'); }
        else if (['functions/permission-denied','functions/unauthenticated'].includes(failure.code ?? '')) this.failure(error);
        else this.error.set('El resultado no se confirmó. Consulta el recibo; no se repetirá automáticamente.');
        return null;
      }
    };
    try {
      let plan = this.visiblePlans().find(p => p.job?.status === 'EN_RETIRO') ??
        this.visiblePlans().find(p => !p.job && this.verified(p)) ??
        this.visiblePlans().find(p => p.state === 'PREPARANDO');
      if (!plan) {
        this.notice.set('Preparando y verificando la recuperación del ciclo…');
        const result = await step({action:'prepare', cycleId:cycle.id, cycleCode:cycle.code, expectedRevision:cycle.revision,reason,confirmed:true});
        if (!result || !this.current(sequence, uid)) return;
        plan = result.plan ?? result.result?.plan;
      } else if (plan.state === 'PREPARANDO') {
        this.notice.set('Comprobando la preparación existente…');
        const result = await step({action:'recoverPreparation', planId:plan.planId, reason, confirmed:true});
        if (!result || !this.current(sequence, uid)) return;
        plan = result.plan ?? result.result?.plan;
      }
      if (!plan) { this.error.set('No se recibió el estado del ciclo. Consulta el resultado antes de continuar.'); return; }
      if(!this.simulated&&plan.state==='PREPARANDO'){
        this.notice.set('Verificando la restauración de la copia. La preparación conserva el mismo ciclo y trabajo…');
        for(let attempt=0;attempt<12&&plan.state==='PREPARANDO';attempt++){
          await new Promise<void>(done=>setTimeout(done,2000));
          if(!this.current(sequence,uid))return;
          const status=await this.flow.request({action:'status',planId:plan.planId});
          if(!this.current(sequence,uid))return;
          if(status.plan){plan=status.plan;this.applyResult(status);}
        }
      }
      this.selected.set(plan);
      if (!plan.job && !this.verified(plan)) {
        if(plan.state==='PREPARANDO'){this.notice.set('La verificación sigue pendiente. Se conserva la preparación; puedes consultar y reanudar este mismo trabajo.');return;}
        this.notice.set('No se retiró el ciclo: hay información o dependencias que deben revisarse.'); return;
      }
      if (!plan.job) {
        this.notice.set('Copia verificada. Retirando el ciclo…');
        const result = await step({action:'confirm', planId:plan.planId, reason, confirmed:true});
        if (!result || !this.current(sequence, uid)) return;
        plan = result.plan ?? result.result?.plan ?? plan;
        if (result.job) plan = {...plan, job:result.job};
      }
      let remaining = (plan.job?.total ?? 0) + 1;
      while (plan.job?.status === 'EN_RETIRO' && remaining-- > 0) {
        const prior = plan.job.cursor;
        this.notice.set('Retirando el ciclo de forma segura…');
        const result = await step({action:'advance', planId:plan.planId, expectedCursor:prior, reason, confirmed:true});
        if (!result || !this.current(sequence, uid)) return;
        plan = result.plan ?? result.result?.plan ?? plan;
        if (result.job) plan = {...plan, job:result.job};
        if (plan.job?.status === 'EN_RETIRO' && plan.job.cursor <= prior) { this.error.set('El avance no pudo confirmarse. Consulta el estado antes de continuar.'); return; }
      }
      if (plan.job?.status === 'COMPLETADO' && plan.job.slotReleased === true) {
        this.notice.set('Ciclo retirado. Puedes consultarlo en Recuperación privada.'); this.selected.set(plan);
        this.cycles.update(rows => rows.filter(row => row.id !== cycle.id));
      } else this.error.set('El retiro quedó pendiente. Consulta su avance antes de continuar.');
    } finally { if (sequence === this.sequence) this.busy.set(false); }
  }
  async queryReceipt() {
    const pending = this.unknown();
    if (!pending || this.busy() || document.hidden) return;
    const n = ++this.sequence, uid = this.owner(); this.busy.set(true); this.error.set('');
    try {
      const data = await this.flow.request({action: 'receipt', operationId: pending.operationId, planId: pending.planId});
      if (!this.current(n, uid)) return;
      const receipt = data.receipt ?? data;
      if (receipt.state === 'CONFIRMED') {
        this.finishPending(pending.operationId); this.applyResult(receipt.result ?? data);
        this.notice.set('Resultado confirmado por el recibo original. No se repitió la operación.'); this.state.set('ready');
      } else if (receipt.state === 'REJECTED') {
        this.finishPending(pending.operationId); this.showRejection(receipt.message);
      } else this.error.set('El resultado sigue sin confirmarse. Conserva la operación pendiente; consultar no repite su ejecución.');
    } catch (e) { if (this.current(n, uid)) this.failure(e); }
    finally { if (n === this.sequence) this.busy.set(false); }
    if (this.current(n, uid) && !this.unknown()) await this.refresh();
  }
  private applyResult(data: RetirementReply, prior: RetirementPlan | null = this.selected()) {
    const result = data.result ?? data;
    const plan = result.plan ?? (result.job && prior ? {...prior, job: result.job} : null);
    if (!plan) return;
    const merged = {...plan, ...(result.job ? {job: result.job} : {})};
    this.plans.update(rows => [...rows.filter(p => p.planId !== merged.planId), merged]);
    this.selected.set(merged);
    if (merged.job?.status === 'COMPLETADO' && merged.job.slotReleased === true) {
      window.dispatchEvent(new Event('spai:retirement-completed'));
    }
  }
  label(plan: RetirementPlan) {
    if (plan.job?.status === 'COMPLETADO') return plan.job.slotReleased ? 'Retiro completado' : 'Finalización por verificar';
    if (plan.job?.status === 'EN_RETIRO') return 'Retiro en curso';
    return ({VERIFICADO_ENSAYO_LOCAL: 'Copia verificada · Ensayo local', VERIFICADO_FIREBASE:'Copia verificada', BLOQUEADO: 'Bloqueado', INVALIDADO: 'Plan invalidado', PREPARANDO: 'Preparación pendiente'} as Record<string, string>)[plan.state] || plan.state;
  }
  progressLabel(job: RetirementJob) { return `${job.cursor} / ${job.total + 1} pasos confirmados`; }
  @HostListener('document:visibilitychange')
  onVisibility() {
    if (document.hidden) this.invalidate(false);
    else if (this.local) void this.refresh();
  }
  @HostListener('window:pagehide')
  onPageHide() { this.invalidate(false); }
  @HostListener('window:pageshow')
  onPageShow() { if (!document.hidden && this.local) void this.refresh(); }
}
