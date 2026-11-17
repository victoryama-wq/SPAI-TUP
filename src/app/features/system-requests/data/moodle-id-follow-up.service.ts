import { inject, Injectable } from '@angular/core';
import { doc, getDocFromServer } from 'firebase/firestore';
import { UserSessionService } from '../../../core/auth/user-session.service';
import { R03OperationsService } from '../../../core/data/r03-operations.service';
import { FIREBASE_DB } from '../../../core/firebase/firebase.tokens';
import { AppUser } from '../../users/data/users.repository';
import { canOpenSystemsInbox, hasAccess, hasCapability } from '../../users/data/module-permission.service';
import { SYSTEM_REQUESTS_COLLECTION, SystemRequest } from './system-requests.repository';

export interface MoodleIdFollowUpTarget {
  requestId: string;
  assignmentId?: string;
  version?: number;
  cycle?: string;
}

export type MoodleIdFollowUpRequest = SystemRequest & {
  idCorrection: NonNullable<SystemRequest['idCorrection']>;
};

export function canAttendMoodleIdFollowUp(user: AppUser | null | undefined): boolean {
  return user?.baseRole === 'ADMIN_GENERAL' && canOpenSystemsInbox(user)
    && hasAccess(user, 'solicitudes', true) && hasCapability(user, 'CONFIRM_MOODLE_UPDATE');
}

export function isActiveMoodleIdFollowUp(request: MoodleIdFollowUpRequest): boolean {
  return request.status === 'PENDIENTE' || request.status === 'EN_PROCESO';
}

@Injectable({ providedIn: 'root' })
export class MoodleIdFollowUpService {
  private readonly db = inject(FIREBASE_DB);
  private readonly session = inject(UserSessionService).session;
  private readonly operations = inject(R03OperationsService);

  async getFromServer(target: MoodleIdFollowUpTarget): Promise<MoodleIdFollowUpRequest> {
    const owner = this.session()?.authUid;
    if (!owner || !canOpenSystemsInbox(this.session()?.appUser) || !/^[\w.-]{1,180}$/.test(target.requestId)) {
      throw new Error('No puedes consultar esta solicitud.');
    }
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      const snapshot = await Promise.race([
        getDocFromServer(doc(this.db, SYSTEM_REQUESTS_COLLECTION, target.requestId)),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(new Error('No se recibió respuesta al consultar la solicitud.')), 12000);
        }),
      ]);
      if (this.session()?.authUid !== owner || !canOpenSystemsInbox(this.session()?.appUser)) {
        throw new Error('Tu acceso a la solicitud cambió.');
      }
      const request = snapshot.data() as SystemRequest | undefined;
      const correction = request?.idCorrection;
      if (!request || request.deletedAt || request.type !== 'SEGUIMIENTO_ID_MOODLE' || !correction
        || !['REVISION', 'ACTUALIZACION'].includes(request.followUpKind ?? '')
        || (target.assignmentId !== undefined && correction.assignmentId !== target.assignmentId)
        || (target.version !== undefined && correction.version !== target.version)
        || (target.cycle !== undefined && request.cycle !== target.cycle)) {
        throw new Error('La solicitud no está disponible para este seguimiento.');
      }
      return { ...request, id: snapshot.id, idCorrection: correction };
    } finally {
      clearTimeout(timeout);
    }
  }

  async attend(request: MoodleIdFollowUpRequest, reason: string): Promise<void> {
    if (!canAttendMoodleIdFollowUp(this.session()?.appUser) || !isActiveMoodleIdFollowUp(request)) {
      throw new Error('Ya no puedes atender esta solicitud.');
    }
    await this.operations.execute(this.operations.prepare('request.resolve', {
      model: 'system', targetId: request.id, expectedRevision: request.revision ?? 0,
      reason, payload: { confirmIdFollowUp: true },
    }));
  }
}
