import { computed, effect, inject, Injectable, signal } from '@angular/core';
import {
  addDoc,
  arrayUnion,
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { UserSession, UserSessionService } from '../auth/user-session.service';
import { FIREBASE_DB } from '../firebase/firebase.tokens';
import { AppUser } from '../../features/users/data/users.repository';

export interface SystemNotification {
  id: string;
  title: string;
  message: string;
  target: 'SISTEMAS' | 'COORDINACION_ACADEMICA';
  targetUserId?: string;
  type: 'SEGURIDAD' | 'DOCENTE_NUEVO' | 'DOCENTE_VALIDADO' | 'ASIGNACIONES_HITO' | 'CLASE_COMPARTIDA' | 'SOLICITUD_SISTEMAS' | 'AGENDA_EQUIPO' | 'ASIGNACION_MODIFICADA';
  entity: string;
  entityId: string;
  actorId: string;
  actorName: string;
  actorRole: string;
  readBy: string[];
  createdAt: string;
  milestone?: number;
  r03EventId?: string;
  actorArea?: string;
  emailStatus?: string;
  emailAttempts?: number;
  emailError?: string | null;
}

export interface CreateSystemNotificationPayload {
  title: string;
  message: string;
  type: SystemNotification['type'];
  entity: string;
  entityId: string;
  actorId: string;
  actorName: string;
  actorRole: string;
  milestone?: number;
}

export interface CreateAcademicNotificationPayload extends CreateSystemNotificationPayload {
  targetUserId: string;
}

export const SYSTEM_NOTIFICATIONS_COLLECTION = 'notificaciones';

@Injectable({ providedIn: 'root' })
export class SystemNotificationsRepository {
  private readonly firestore = inject(FIREBASE_DB);
  private readonly userSessionService = inject(UserSessionService);
  private readonly notificationsSignal = signal<SystemNotification[]>([]);
  private readonly locallyReadNotificationIds = signal<ReadonlySet<string>>(new Set());

  private readonly securityNotifications = signal<SystemNotification[]>([]);
  private readonly dataOwner = signal<UserSession | null>(null);
  readonly notifications = computed(() => this.dataOwner() === this.userSessionService.session() ? [...this.notificationsSignal(), ...this.securityNotifications()] : []);
  readonly unreadCount = computed(() => {
    const session = this.userSessionService.session();
    const appUser = session?.appUser;

    if (!appUser || !session) {
      return 0;
    }

    return this.notifications().filter((notification) => !this.wasReadByCurrentUser(notification, appUser.id, session.authUid)).length;
  });

  constructor() {
    effect((onCleanup) => {
      const session = this.userSessionService.session();
      const appUser = session?.appUser;
      this.dataOwner.set(session);

      this.securityNotifications.set([]);
      this.notificationsSignal.set([]);
      this.locallyReadNotificationIds.set(new Set());
      if (!session || appUser?.status !== 'Activo' || appUser.permissionSchemaVersion !== 2 || appUser.identityAliasOf || appUser.delegationActive === false) {
        this.notificationsSignal.set([]);
        return;
      }

      const securityUnsubscribe = onSnapshot(query(collection(this.firestore, 'avisos_seguridad'), where('recipient', '==', session.authUid), limit(100)), snapshot => {
        if (session !== this.userSessionService.session()) return;
        this.securityNotifications.set(snapshot.docs.map(item => {
          const data = item.data();
          return { id: `security:${item.id}`, title: 'Cambio administrativo', message: `${data['action']}: ${data['reviewIds']?.length ?? 0} revisiones de roles. Consulta Usuarios.`, type: 'SEGURIDAD', target: 'SISTEMAS', entity: 'usuarios', entityId: data['eventId'], actorId: data['actor'].uid, actorName: data['actor'].name, actorRole: data['actor'].role, readBy: data['read'] ? [session.authUid] : [], createdAt: data['createdAt'] };
        }));
      }, () => this.securityNotifications.set([]));
      const notificationsQuery = this.isSystemsUser(appUser)
        ? query(
            collection(this.firestore, SYSTEM_NOTIFICATIONS_COLLECTION),
            orderBy('createdAt', 'desc'),
            limit(100),
          )
        : query(
            collection(this.firestore, SYSTEM_NOTIFICATIONS_COLLECTION),
            where('target', '==', 'COORDINACION_ACADEMICA'),
            where('targetUserId', 'in', this.notificationTargetIds(session.authUid, session.email, appUser)),
            limit(25),
          );
      const unsubscribe = onSnapshot(
        notificationsQuery,
        (snapshot) => {
          if (session !== this.userSessionService.session()) return;
          this.notificationsSignal.set(
            snapshot.docs
              .map((item) => ({ id: item.id, ...item.data() }) as SystemNotification)
              .filter((notification) => this.canSeeNotification(notification, session.authUid, session.email, appUser))
              .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
          );
        },
        (error) => {
          console.error('No se pudieron leer las notificaciones del sistema', error);
          this.notificationsSignal.set([]);
        },
      );

      onCleanup(() => { securityUnsubscribe(); unsubscribe(); this.notificationsSignal.set([]); this.securityNotifications.set([]); });
    });
  }

  create(payload: CreateSystemNotificationPayload): Promise<unknown> {
    const data = {
      title: payload.title,
      message: payload.message,
      target: 'SISTEMAS',
      type: payload.type,
      entity: payload.entity,
      entityId: payload.entityId,
      actorId: payload.actorId,
      actorName: payload.actorName,
      actorRole: payload.actorRole,
      readBy: [],
      createdAt: new Date().toISOString(),
    };
    const prefix = payload.type === 'AGENDA_EQUIPO' && payload.entity === 'agenda_operativa_equipo' ? 'agenda_'
      : payload.type === 'DOCENTE_NUEVO' && payload.entity === 'docentes' ? 'docente_nuevo_' : '';
    return prefix
      ? setDoc(doc(this.firestore, SYSTEM_NOTIFICATIONS_COLLECTION, prefix + payload.entityId), data)
      : addDoc(collection(this.firestore, SYSTEM_NOTIFICATIONS_COLLECTION), data);
  }

  createForAcademicCoordinator(payload: CreateAcademicNotificationPayload): Promise<unknown> {
    return addDoc(collection(this.firestore, SYSTEM_NOTIFICATIONS_COLLECTION), {
      title: payload.title,
      message: payload.message,
      target: 'COORDINACION_ACADEMICA',
      targetUserId: payload.targetUserId,
      type: payload.type,
      entity: payload.entity,
      entityId: payload.entityId,
      actorId: payload.actorId,
      actorName: payload.actorName,
      actorRole: payload.actorRole,
      readBy: [],
      createdAt: new Date().toISOString(),
    });
  }

  createForAcademicCoordinatorOnce(
    notificationId: string,
    payload: CreateAcademicNotificationPayload,
  ): Promise<void> {
    return setDoc(doc(this.firestore, SYSTEM_NOTIFICATIONS_COLLECTION, notificationId), {
      title: payload.title,
      message: payload.message,
      target: 'COORDINACION_ACADEMICA',
      targetUserId: payload.targetUserId,
      type: payload.type,
      entity: payload.entity,
      entityId: payload.entityId,
      actorId: payload.actorId,
      actorName: payload.actorName,
      actorRole: payload.actorRole,
      readBy: [],
      createdAt: new Date().toISOString(),
    });
  }

  createOnce(notificationId: string, payload: CreateSystemNotificationPayload): Promise<void | undefined> {
    const notificationRef = doc(this.firestore, SYSTEM_NOTIFICATIONS_COLLECTION, notificationId);

    return setDoc(
      notificationRef,
      {
        title: payload.title,
        message: payload.message,
        target: 'SISTEMAS',
        type: payload.type,
        entity: payload.entity,
        entityId: payload.entityId,
        actorId: payload.actorId,
        actorName: payload.actorName,
        actorRole: payload.actorRole,
        ...(payload.milestone ? { milestone: payload.milestone } : {}),
        readBy: [],
        createdAt: new Date().toISOString(),
      },
    ).catch(() => undefined);
  }

  markAsRead(notificationId: string): Promise<void> | void {
    if (notificationId.startsWith('security:')) return updateDoc(doc(this.firestore, 'avisos_seguridad', notificationId.slice(9)), { read: true });
    const session = this.userSessionService.session();
    const appUser = session?.appUser;

    if (!appUser || !session) {
      return;
    }

    const readIds = Array.from(new Set([appUser.id, session.authUid]));

    this.locallyReadNotificationIds.update((notificationIds) => {
      const nextNotificationIds = new Set(notificationIds);
      nextNotificationIds.add(notificationId);

      return nextNotificationIds;
    });

    this.notificationsSignal.update((notifications) =>
      notifications.map((notification) => {
        if (notification.id !== notificationId || this.wasReadByCurrentUser(notification, appUser.id, session.authUid)) {
          return notification;
        }

        return {
          ...notification,
          readBy: Array.from(new Set([...notification.readBy, ...readIds])),
        };
      }),
    );

    return updateDoc(doc(this.firestore, SYSTEM_NOTIFICATIONS_COLLECTION, notificationId), {
      readBy: arrayUnion(...readIds),
    }).catch(() => undefined);
  }

  markAllAsRead(): void {
    const session = this.userSessionService.session();
    const appUser = session?.appUser;

    if (!appUser || !session) {
      return;
    }

    this.notifications()
      .filter((notification) => !this.wasReadByCurrentUser(notification, appUser.id, session.authUid))
      .forEach((notification) => {
      void this.markAsRead(notification.id);
    });
  }

  isReadByUser(notification: SystemNotification, appUserId: string, authUid: string): boolean {
    return this.wasReadByCurrentUser(notification, appUserId, authUid);
  }

  private isSystemsUser(user: AppUser): boolean {
    return user.baseRole === 'ADMIN_GENERAL' || (user.baseRole === 'ADMIN_OPERATIVO' && Boolean(user.scope?.programs.includes('*')) && Boolean(user.capabilities?.length));
  }

  private canSeeNotification(
    notification: SystemNotification,
    authUid: string,
    email: string,
    appUser: AppUser,
  ): boolean {
    if (notification.target === 'SISTEMAS') {
      return this.isSystemsUser(appUser);
    }

    return notification.target === 'COORDINACION_ACADEMICA'
      && this.notificationTargetIds(authUid, email, appUser).includes(notification.targetUserId ?? '');
  }

  private notificationTargetIds(
    authUid: string,
    email: string,
    appUser: { id: string; authUid: string | null; email: string; assignedPrograms: string[] },
  ): string[] {
    return [authUid];
  }

  private wasReadByCurrentUser(notification: SystemNotification, appUserId: string, authUid: string): boolean {
    const readBy = Array.isArray(notification.readBy) ? notification.readBy : [];

    return this.locallyReadNotificationIds().has(notification.id)
      || readBy.includes(appUserId)
      || readBy.includes(authUid);
  }

  private normalizeRole(role: string): string {
    return role
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
  }
}
