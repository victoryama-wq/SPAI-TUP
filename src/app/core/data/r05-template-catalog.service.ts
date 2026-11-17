import { computed, effect, inject, Injectable, signal } from '@angular/core';
import { collection, doc, Firestore, getDocsFromServer, onSnapshot, orderBy, query, Query } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { AuthService } from '../auth/auth.service';
import { UserSessionService } from '../auth/user-session.service';
import { FIREBASE_DB, FIREBASE_FUNCTIONS } from '../firebase/firebase.tokens';
import { randomId } from '../utils/random-id';
import { MoodleCourseTemplate, MOODLE_TEMPLATES_COLLECTION, UpsertMoodleCourseTemplatePayload } from '../../features/moodle/data/moodle-templates.repository';

type CatalogState = 'loading' | 'ready' | 'restricted' | 'denied' | 'error';
export type TemplateCatalogRow = Pick<UpsertMoodleCourseTemplatePayload, 'templateCourse' | 'name' | 'modality' | 'programCode' | 'status'> & { rowNumber?: number };
export interface PreparedTemplateCatalog {
  state: 'PREPARADO' | 'RECHAZADO';
  lotId: string;
  rowCount: number;
  errorCount: number;
  rows: Array<{ rowNumber: number; templateCourse: string; errors: string[] }>;
}

@Injectable({ providedIn: 'root' })
export class R05TemplateCatalogService {
  private readonly db = inject(FIREBASE_DB);
  private readonly auth = inject(AuthService);
  private readonly session = inject(UserSessionService);
  private readonly rowsSignal = signal<MoodleCourseTemplate[]>([]);
  private readonly stateSignal = signal<CatalogState>('loading');
  private readonly errorSignal = signal('');
  private readonly activeVersionSignal = signal<string | null>(null);
  private currentQuery: Query | null = null;
  private generation = 0;
  private rowsGeneration = 0;

  readonly templates = this.rowsSignal.asReadonly();
  readonly activeVersionId = this.activeVersionSignal.asReadonly();
  readonly versioned = computed(() => this.activeVersionSignal() !== null);
  readonly readState = this.stateSignal.asReadonly();
  readonly ready = computed(() => this.stateSignal() === 'ready');
  readonly readError = this.errorSignal.asReadonly();
  readonly readMessage = computed(() => ({
    loading: 'Cargando catálogo vigente…', ready: '', restricted: 'Sin acceso al catálogo Moodle.', denied: 'Acceso denegado o revocado.', error: 'No se pudo consultar el catálogo vigente.',
  })[this.stateSignal()]);
  private readonly command = httpsCallable<Record<string, unknown>, any>(inject(FIREBASE_FUNCTIONS), 'r05TemplateCatalog', { timeout: 25000 });

  constructor() {
    effect((onCleanup) => {
      const generation = ++this.generation;
      const owner = this.session.session();
      const current = () => generation === this.generation && owner === this.session.session();
      this.rowsSignal.set([]);
      this.errorSignal.set('');
      this.activeVersionSignal.set(null);
      if (!this.auth.isAuthenticated() || !this.session.session()?.appUser) {
        this.stateSignal.set('restricted');
        return;
      }
      this.stateSignal.set('loading');
      let stopRows: (() => void) | null = null;
      const subscribeRows = (activeVersionId: string | null) => {
        stopRows?.();
        const rowsGeneration = ++this.rowsGeneration;
        this.rowsSignal.set([]);
        this.stateSignal.set('loading');
        this.activeVersionSignal.set(activeVersionId);
        this.currentQuery = activeVersionId
          ? query(collection(this.db, 'moodle_catalogos_plantillas', activeVersionId, 'filas'), orderBy('name', 'asc'))
          : query(collection(this.db, MOODLE_TEMPLATES_COLLECTION), orderBy('name', 'asc'));
        stopRows = onSnapshot(this.currentQuery, { includeMetadataChanges: true }, snapshot => {
          if (!current() || rowsGeneration !== this.rowsGeneration) return;
          if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) {
            this.rowsSignal.set([]);
            this.stateSignal.set('loading');
            return;
          }
          this.rowsSignal.set(snapshot.docs.map(item => ({ id: item.id, ...item.data() }) as MoodleCourseTemplate));
          this.errorSignal.set('');
          this.stateSignal.set('ready');
        }, error => { if (current() && rowsGeneration === this.rowsGeneration) this.fail(error); });
      };
      const stopPointer = onSnapshot(doc(this.db, 'configuracion/moodle_catalogo_plantillas'), { includeMetadataChanges: true }, snapshot => {
        if (!current()) return;
        if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) {
          stopRows?.();
          ++this.rowsGeneration;
          this.currentQuery = null;
          this.rowsSignal.set([]);
          this.activeVersionSignal.set(null);
          this.stateSignal.set('loading');
          return;
        }
        const active = snapshot.exists() && typeof snapshot.data()['catalogoActivoVersionId'] === 'string'
          ? snapshot.data()['catalogoActivoVersionId'] : null;
        subscribeRows(active);
      }, error => {
        if (!current()) return;
        stopRows?.();
        ++this.rowsGeneration;
        this.currentQuery = null;
        this.activeVersionSignal.set(null);
        this.fail(error);
      });
      onCleanup(() => { ++this.generation; ++this.rowsGeneration; stopRows?.(); stopPointer(); this.currentQuery = null; });
    });
  }

  async refreshFromServer(): Promise<void> {
    if (!this.currentQuery) throw new Error('El catálogo no está disponible para actualizar.');
    const target = this.currentQuery;
    const generation = this.generation;
    const rowsGeneration = this.rowsGeneration;
    const owner = this.session.session();
    const snapshot = await getDocsFromServer(target);
    if (generation !== this.generation || rowsGeneration !== this.rowsGeneration || target !== this.currentQuery || owner !== this.session.session()) {
      throw new Error('La sesión o el catálogo cambiaron. Reintenta la consulta.');
    }
    this.rowsSignal.set(snapshot.docs.map(item => ({ id: item.id, ...item.data() }) as MoodleCourseTemplate));
    this.stateSignal.set('ready');
  }

  async prepare(rows: TemplateCatalogRow[], operationId: string): Promise<PreparedTemplateCatalog> {
    return (await this.command({ action: 'prepare', operationId, rows })).data as PreparedTemplateCatalog;
  }

  async verify(lotId: string): Promise<void> {
    await this.command({ action: 'verify', operationId: randomId(), lotId });
  }

  async activate(lotId: string, expectedActiveVersionId: string | null): Promise<void> {
    await this.command({ action: 'activate', operationId: randomId(), lotId, expectedActiveVersionId });
  }

  private fail(error: { code?: string }): void {
    this.rowsSignal.set([]);
    this.stateSignal.set(error?.code === 'permission-denied' ? 'denied' : 'error');
    this.errorSignal.set(this.readMessage());
  }
}
