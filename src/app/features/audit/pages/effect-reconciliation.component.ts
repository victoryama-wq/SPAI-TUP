import { CommonModule } from '@angular/common';
import { afterRenderEffect, Component, computed, effect, ElementRef, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { httpsCallable } from 'firebase/functions';
import { UserSessionService } from '../../../core/auth/user-session.service';
import { FIREBASE_FUNCTIONS } from '../../../core/firebase/firebase.tokens';

interface Entry {
  operationId: string; kind: string; targetId: string | null; recipient: string | null; status: string; attempt: string | null;
  canResolve: boolean; uncertain: boolean; label: string | null; destination: string | null; startedAt: string | null;
  lastError: string | null; receipt: string | null;
  providerProof?: string | null;
  resolution: { outcome: string; reason: string; evidence: string; observation: string; actor: {name:string}; at: string } | null;
}

@Component({
  selector: 'spai-effect-reconciliation',
  imports: [CommonModule, FormsModule],
  templateUrl: './effect-reconciliation.component.html',
  styleUrl: './effect-reconciliation.component.css',
})
export class EffectReconciliationComponent {
  private readonly session = inject(UserSessionService);
  private readonly request = httpsCallable<Record<string, unknown>, unknown>(inject(FIREBASE_FUNCTIONS), 'c05ReconcileEffect', {timeout: 15000});
  private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('dialog');
  private opener: HTMLElement | null = null;
  private epoch = 0;
  private owner = '';
  private unknownAttempts = new Map<string,string>();
  readonly records = signal<Entry[]>([]);
  readonly selected = signal<Entry|null>(null);
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly unavailable = signal(false);
  readonly modalError = signal('');
  readonly message = signal('');
  readonly uncertainOnly = signal(false);
  readonly list = computed(() => this.records().filter(r => !this.uncertainOnly() || r.uncertain));
  readonly outcome = signal('');
  readonly reason = signal('');
  readonly evidence = signal('');
  readonly quiesced = signal(false);
  readonly unknown = signal(false);
  readonly valid = computed(() => Boolean(this.selected()?.canResolve && this.outcome()
    && this.reason().trim().length >= 4 && this.evidence().trim().length >= 4 && this.quiesced()));
  constructor() {
    effect(() => {
      const s = this.session.session(), key = JSON.stringify([s?.authUid, s?.appUser]);
      if (key === this.owner) return;
      this.owner = key; this.epoch++; this.records.set([]); this.selected.set(null);
      this.unknownAttempts = new Map();
      this.busy.set(false); this.loading.set(false); this.message.set(''); this.error.set(''); this.unavailable.set(false); this.resetForm();
      if (s?.authUid) void this.refresh();
    });
    afterRenderEffect(() => {
      const el = this.dialog()?.nativeElement;
      if (this.selected() && el && !el.open) el.showModal();
      if (!this.selected() && el?.open) {el.close(); this.opener?.focus(); this.opener = null;}
    });
  }
  private resetForm() {
    this.outcome.set(''); this.reason.set(''); this.evidence.set(''); this.quiesced.set(false);
    this.modalError.set(''); this.unknown.set(false);
  }
  async refresh() {
    if (this.loading()) return;
    const epoch = this.epoch; this.loading.set(true); this.error.set('');
    try {
      const r = (await this.request({action:'list'})).data as {entries:Entry[]};
      if (epoch === this.epoch) { this.unavailable.set(false); this.records.set(r.entries); }
    } catch (e) {
      if (epoch === this.epoch) {
        this.records.set([]); this.selected.set(null);
        const error = e as {code?: string; message?: string};
        const unavailable = /failed-precondition$/.test(error.code || '') && (error.message || '').includes('PUBLICACION_NO_PREPARADA');
        this.unavailable.set(unavailable);
        this.error.set(unavailable ? '' : /permission-denied|unauthenticated/.test(error.code || '')
          ? 'Tu sesión no tiene autorización para consultar este seguimiento.'
          : 'No se pudo consultar el seguimiento. Comprueba la conexión e inténtalo de nuevo.');
      }
    } finally { if (epoch === this.epoch) this.loading.set(false); }
  }
  open(row: Entry, event: Event) {
    this.opener = event.currentTarget as HTMLElement; this.resetForm(); this.selected.set(row);
    if (row.canResolve && this.unknownAttempts.get(row.operationId)===row.attempt) {
      this.unknown.set(true); this.modalError.set('El intento anterior no tiene acuse. Consulta el resultado sin volver a confirmar.');
    }
  }
  private lostReply(row:Entry) {
    if(row.attempt)this.unknownAttempts.set(row.operationId,row.attempt);
    this.unknown.set(true); this.modalError.set('Resultado desconocido. Consulta el estado; no repitas la confirmación.');
  }
  close(event?: Event) {
    event?.preventDefault();
    if (!this.busy()) { this.selected.set(null); this.resetForm(); }
  }
  async resolve() {
    const row = this.selected();
    if (!row || this.busy() || !this.valid() || this.unknown()) return;
    const epoch = this.epoch;
    this.busy.set(true); this.modalError.set('');
    try {
      const r = (await this.request({action:'resolve',kind:row.kind,targetId:row.targetId,recipient:row.recipient,
        attempt:row.attempt,outcome:this.outcome(),reason:this.reason(),evidence:this.evidence(),quiesced:true})).data as Entry;
      if (epoch !== this.epoch) return;
      if (!r.resolution) { this.lostReply(row); return; }
      this.unknownAttempts.delete(row.operationId);
      this.selected.set(null); this.message.set('Resolución registrada en Bitácora. No se volvió a ejecutar la operación.');
      await this.refresh();
    } catch (e) {
      if (epoch !== this.epoch) return;
      const code = (e as {code?:string}).code || '';
      if (!code || /deadline|unavailable|internal|unknown/.test(code)) {
        this.lostReply(row);
      } else { this.modalError.set((e as Error).message); }
    } finally { if (epoch === this.epoch) this.busy.set(false); }
  }
  async inspect() {
    const row = this.selected(); if (!row || this.busy()) return;
    const epoch = this.epoch; this.busy.set(true);
    try {
      const next = (await this.request({action:'inspect',kind:row.kind,targetId:row.targetId,recipient:row.recipient})).data as Entry;
      if (epoch !== this.epoch) return;
      this.selected.set(next);
      if (!next.canResolve || next.attempt !== row.attempt) { this.unknownAttempts.delete(row.operationId);this.resetForm(); }
      else this.modalError.set('Aún no hay una resolución registrada. Actualiza la consulta; no vuelvas a enviar esta confirmación.');
      await this.refresh();
    } catch (e) { if (epoch === this.epoch) this.modalError.set((e as Error).message); }
    finally { if (epoch === this.epoch) this.busy.set(false); }
  }
  kind(row: Entry) { return row.kind === 'AUTH_DELETE' ? 'Authentication' : row.kind === 'LEGACY_MAIL' ? 'Correo institucional' : 'Aviso académico'; }
  status(row: Entry) {
    if (row.uncertain) return 'Resultado incierto';
    if (row.resolution?.observation === 'DECLARACION_RESPONSABLE') return row.resolution.outcome === 'CONFIRMED' ? 'Confirmado por declaración' : 'Fallo declarado';
    if (['CONFIRMED','EXTERNAL_CONFIRMED','COMPLETED','DELIVERED_SIMULATED'].includes(row.status)) return 'Confirmado';
    if (['FAILED','EXTERNAL_FAILED','FAILED_AUTH'].includes(row.status)) return 'Fallido';
    if (row.status === 'DELIVERY_NOT_CONFIGURED') return 'Sin envío configurado';
    return 'En curso o pendiente';
  }
}
