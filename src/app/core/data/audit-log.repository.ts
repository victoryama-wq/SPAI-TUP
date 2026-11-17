import { computed, inject, Injectable } from '@angular/core';
import { httpsCallable } from 'firebase/functions';
import { FIREBASE_FUNCTIONS } from '../firebase/firebase.tokens';
import { environment } from '../../../environments/environment';
import { randomId } from '../utils/random-id';
import { auditPresentation } from './audit-display';
import { orderBy } from 'firebase/firestore';
import { FIREBASE_DB } from '../firebase/firebase.tokens';
import { FirestoreRepository } from './firestore.repository';

export interface AuditLogEntry {
  id: string;
  module: string;
  action: string;
  description: string;
  user: string;
  userRole: string;
  entity: string;
  entityId: string;
  metadata: Record<string, unknown>;
  createdAt: string;
  reason?: string;
  cycle?: string;
  previous?: Record<string, unknown>;
  next?: Record<string, unknown> | null;
  source?: 'SERVIDOR' | 'CLIENTE';
  integrity?: 'VERIFICADO_SERVIDOR' | 'NO_VERIFICADO';
}

export interface CreateAuditLogPayload {
  module: string;
  action: string;
  description: string;
  user: string;
  userRole: string;
  entity: string;
  entityId: string;
  metadata?: Record<string, unknown>;
}

export const AUDIT_LOG_COLLECTION = 'bitacora';

@Injectable({ providedIn: 'root' })
export class AuditLogRepository extends FirestoreRepository<AuditLogEntry> {
  private readonly functions = inject(FIREBASE_FUNCTIONS);
  readonly entries = computed(() => this.items().map(entry => auditPresentation(
    entry as unknown as Record<string, unknown>, this.items() as unknown as Record<string, unknown>[],
  ) as unknown as AuditLogEntry));
  readonly entriesReadError = this.readError;

  constructor() {
    super(inject(FIREBASE_DB), AUDIT_LOG_COLLECTION, orderBy('createdAt', 'desc'));
  }

  register(payload: CreateAuditLogPayload): Promise<void> {
    if (environment.production && (environment as {r04FirebasePrepared?:boolean}).r04FirebasePrepared
      && payload.module !== 'Asignaciones') {
      return httpsCallable(this.functions,'c05CatalogOperation')({action:'audit.client',operationId:randomId(),
        payload:{module:payload.module,action:payload.action,entity:payload.entity,entityId:payload.entityId}}).then(()=>undefined);
    }
    // Asignaciones ya se registra desde Cloud Functions despues de la
    // confirmacion real de Firestore. Evitamos duplicar o simular evidencia
    // desde la pantalla del usuario.
    if (payload.module === 'Asignaciones') {
      return Promise.resolve();
    }

    return this.addDocument({
      module: payload.module,
      action: payload.action,
      description: payload.description,
      user: payload.user,
      userRole: payload.userRole,
      entity: payload.entity,
      entityId: payload.entityId,
      metadata: payload.metadata ?? {},
      createdAt: new Date().toISOString(),
      source: 'CLIENTE',
      integrity: 'NO_VERIFICADO',
    }).then(() => undefined);
  }
}
