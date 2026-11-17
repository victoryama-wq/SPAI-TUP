import { computed, effect, inject, Injectable, signal } from '@angular/core';
import { httpsCallable } from 'firebase/functions';
import { FIREBASE_FUNCTIONS } from '../firebase/firebase.tokens';
import { UserSessionService } from '../auth/user-session.service';
import { randomId } from '../utils/random-id';

type Command = {
  action: 'r04.moodleRestoration.reconcile'; operationId: string; targetId: string;
  expectedRevision: number; reason: string;
  payload: { expectedMoodleId: string; courseReference: string; confirmed: boolean };
};
type Receipt = { state: 'CONFIRMED' | 'UNKNOWN'; operationId: string; entityId?: string; revision?: number };

@Injectable({ providedIn: 'root' })
export class R04MoodleReconciliationService {
  private readonly functions = inject(FIREBASE_FUNCTIONS);
  private readonly session = inject(UserSessionService);
  private readonly uid = computed(() => this.session.session()?.authUid);
  private readonly pending = signal<{ uid: string; command: Command } | null>(null);
  readonly unknown = computed(() => this.pending()?.uid === this.uid() ? this.pending()?.command : null);
  readonly busy = signal(false);
  readonly message = signal('');
  private owner?: string;

  constructor() { effect(() => this.syncOwner()); }

  private storageKey(uid: string) { return 'spai-r04-moodle-reconciliation-' + uid; }

  private syncOwner() {
    const uid = this.uid();
    if (uid === this.owner) return;
    this.owner = uid;
    this.pending.set(null);
    this.message.set('');
    if (!uid) return;
    try {
      const raw = sessionStorage.getItem(this.storageKey(uid));
      if (raw) this.pending.set({ uid, command: JSON.parse(raw) as Command });
    } catch { this.message.set('No se pudo recuperar un intento local. Solicita revisión antes de repetirlo.'); }
  }

  async confirm(targetId: string, expectedRevision: number, expectedMoodleId: string,
    courseReference: string, reason: string, confirmed: boolean): Promise<Receipt | null> {
    this.syncOwner();
    const uid = this.uid();
    if (!uid || this.busy() || this.unknown()) return null;
    const command: Command = { action: 'r04.moodleRestoration.reconcile', operationId: randomId(),
      targetId, expectedRevision, reason, payload: { expectedMoodleId, courseReference, confirmed } };
    try { sessionStorage.setItem(this.storageKey(uid), JSON.stringify(command)); }
    catch { throw Error('No se pudo conservar el intento local. No se envió la declaración.'); }
    return this.send(uid, command, false);
  }

  private clear(uid: string) {
    try { sessionStorage.removeItem(this.storageKey(uid)); } catch { /* The receipt is still authoritative. */ }
    this.pending.set(null);
  }

  private async send(uid: string, command: Command, replay: boolean): Promise<Receipt | null> {
    this.busy.set(true);
    this.message.set('');
    try {
      const result = (await httpsCallable<Command, Receipt>(this.functions, 'r04Command', { timeout: 20000 })(command)).data;
      if (uid !== this.uid()) return null;
      if (result.state !== 'CONFIRMED' || result.operationId !== command.operationId) throw Error('No se recibió el recibo de la declaración.');
      this.clear(uid);
      return result;
    } catch (error) {
      if (uid !== this.uid()) return null;
      const code = String((error as { code?: string }).code || '');
      if (replay || !code || /unavailable|deadline|internal|network|unknown/.test(code)) {
        this.pending.set({ uid, command });
        this.message.set('Resultado sin aclarar. Consulta el recibo o reintenta exactamente la misma declaración.');
        return null;
      }
      this.clear(uid);
      throw error;
    } finally { this.busy.set(false); }
  }

  async recover(retry: boolean): Promise<boolean> {
    const uid = this.uid(), command = this.unknown();
    if (!uid || !command || this.busy()) return false;
    if (retry) return !!(await this.send(uid, command, true));
    this.busy.set(true);
    try {
      const result = (await httpsCallable<{ operationId: string }, Receipt>(this.functions, 'r04Result', { timeout: 15000 })
        ({ operationId: command.operationId })).data;
      if (uid !== this.uid()) return false;
      if (result.state === 'CONFIRMED' && result.operationId === command.operationId) {
        this.clear(uid);
        this.message.set('');
        return true;
      }
      this.message.set('Aún no hay recibo. No prepares otra declaración; puedes reintentar el mismo intento.');
    } catch {
      if (uid === this.uid()) this.message.set('No se pudo consultar el recibo. Si cambió tu autorización, solicita revisión a Sistemas.');
    } finally { this.busy.set(false); }
    return false;
  }
}
