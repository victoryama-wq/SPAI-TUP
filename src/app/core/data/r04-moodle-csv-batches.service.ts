import {computed, effect, inject, Injectable, signal} from '@angular/core';
import {UserSessionService} from '../auth/user-session.service';

export interface MoodleCsvMember {
  id: string;
  revision: number;
  category: string;
  template: string;
}
export interface MoodleCsvBatch {
  id: string;
  fileName: string;
  cycle: string;
  generatedAt: string;
  members: MoodleCsvMember[];
  completedIds: string[];
}

/** Tab-local CSV membership, never an academic backup or proof of a Moodle upload. */
@Injectable({providedIn: 'root'})
export class R04MoodleCsvBatchesService {
  private readonly session = inject(UserSessionService);
  private readonly saved = signal<MoodleCsvBatch[]>([]);
  private readonly owner = signal('');
  readonly batches = computed(() => this.owner() === this.session.session()?.authUid ? this.saved() : []);
  readonly storageWarning = signal('');

  constructor() {
    effect(() => {
      const uid = this.session.session()?.authUid || '';
      if (uid === this.owner()) return;
      this.owner.set(uid);
      this.saved.set([]);
      this.storageWarning.set('');
      if (!uid) return;
      try {
        const data = JSON.parse(sessionStorage.getItem(this.key(uid)) || 'null');
        if (data?.version === 1 && data.uid === uid && Array.isArray(data.batches)) {
          this.saved.set(data.batches.filter((batch: MoodleCsvBatch) =>
            typeof batch.id === 'string' && typeof batch.fileName === 'string'
            && typeof batch.cycle === 'string' && typeof batch.generatedAt === 'string'
            && Array.isArray(batch.completedIds) && batch.completedIds.every(id => typeof id === 'string')
            && Array.isArray(batch.members) && batch.members.length > 0
            && batch.members.every(member => typeof member.id === 'string' && Number.isInteger(member.revision)
              && typeof member.category === 'string' && typeof member.template === 'string')));
        }
      } catch { this.storageWarning.set('No se pudo recuperar el seguimiento de CSV de esta pestaña. No se reconstruirá a partir de la vista.'); }
    });
  }

  record(batch: MoodleCsvBatch): void {
    if (!this.owner() || this.owner() !== this.session.session()?.authUid) throw Error('La sesión cambió; vuelve a generar el CSV.');
    this.saved.update(batches => [...batches, batch]);
    this.persist();
  }

  complete(batchId: string, ids: string[]): void {
    const batch = this.batches().find(item => item.id === batchId);
    const added = ids.filter(id => batch?.members.some(member => member.id === id) && !batch.completedIds.includes(id));
    if (!batch || !added.length) return;
    this.saved.update(batches => batches.map(item => item.id === batchId
      ? {...item, completedIds: [...item.completedIds, ...added]} : item));
    this.persist();
  }

  private key(uid: string): string { return 'spai-r04-moodle-csv-' + uid; }
  private persist(): void {
    try {
      sessionStorage.setItem(this.key(this.owner()), JSON.stringify({version: 1, uid: this.owner(), batches: this.saved()}));
      this.storageWarning.set('');
    } catch { this.storageWarning.set('El seguimiento está disponible sólo mientras permanezcas en este panel: no se pudo guardarlo en esta pestaña.'); }
  }
}
