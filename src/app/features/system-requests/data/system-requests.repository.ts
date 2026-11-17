import {R03OperationsService} from '../../../core/data/r03-operations.service';
import { computed, effect, inject, Injectable, signal } from '@angular/core';
import { collection, deleteDoc, doc, onSnapshot, orderBy, query, QueryConstraint, setDoc, updateDoc, where } from 'firebase/firestore';
import { UserSession, UserSessionService } from '../../../core/auth/user-session.service';
import { FIREBASE_DB } from '../../../core/firebase/firebase.tokens';
import { hasAccess } from '../../users/data/module-permission.service';

export type SystemRequestType = 'REABRIR_CAPTURA' | 'ALTA_GRUPO' | 'CAMBIAR_ID_ASIGNATURA' | 'DOCENTE_NUEVO' | 'ASIGNACION_ESPECIAL' | 'SEGUIMIENTO_ID_MOODLE';
export type SystemRequestStatus = 'PENDIENTE' | 'EN_PROCESO' | 'ATENDIDA' | 'RECHAZADA' | 'CANCELADA';

export interface SystemRequest {
  followUpKind?:'ACTUALIZACION'|'REVISION';
  idCorrection?:{assignmentId:string;previousId:string;newId:string;version:number;reason:string};
  idAttention?:{appliedToCurrentWarning:boolean;declaredLocally:boolean};
  revision?:number;
  teacherId?:string;
  requestedProgram?:string;
  id: string;
  type: SystemRequestType;
  title: string;
  detail: string;
  cycle: string;
  requestedBy: string;
  requestedByName: string;
  requestedByRole: string;
  requestedByPrograms: string[];
  status: SystemRequestStatus;
  systemResponse: string;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string;
  deletedBy?: string;
}

export interface CreateSystemRequestPayload {
  groupFullGroup?:string;groupCode?:string;groupSection?:string;groupModality?:string;
  teacherId?:string;
  subjectId?:string;
  requestedProgram?:string;
  type: SystemRequestType;
  title: string;
  detail: string;
  cycle: string;
  requestedBy: string;
  requestedByName: string;
  requestedByRole: string;
  requestedByPrograms: string[];
}

export interface UpdateSystemRequestStatusPayload {
  confirmIdFollowUp?:boolean;
  expectedRevision?:number;
  expectedCycleRevision?:number;
  expectedTeacherRevision?:number;
  teacherId?:string;
  status: Exclude<SystemRequestStatus, 'PENDIENTE'>;
  systemResponse: string;
  respondedBy: string;
  respondedByName: string;
  respondedByRole: string;
}

export const SYSTEM_REQUESTS_COLLECTION = 'solicitudes_sistemas';

@Injectable({ providedIn: 'root' })
export class SystemRequestsRepository {
  private readonly firestore = inject(FIREBASE_DB);
  private readonly operations=inject(R03OperationsService);
  private readonly userSessionService = inject(UserSessionService);
  private readonly requestsSignal = signal<SystemRequest[]>([]);
  private readonly state = signal<'loading' | 'ready' | 'restricted' | 'denied' | 'error'>('loading');
  private readonly retryVersion = signal(0);
  readonly readState = computed(() => this.dataOwner() === this.userSessionService.session() ? this.state() : 'loading');
  readonly ready = computed(() => this.readState() === 'ready');
  readonly readMessage = computed(() => ({loading:'Cargando solicitudes autorizadas…',ready:'',restricted:'Sin permiso de consulta. Solicita revisión a Administración General.',denied:'Acceso denegado o revocado. Solicita revisión de tus permisos.',error:'No se pudo completar la consulta. Reintenta o recarga la página.'})[this.readState()]);
  retry(): void { this.retryVersion.update(value => value + 1); }

  private readonly dataOwner = signal<UserSession | null>(null);
  readonly requests = computed(() => this.dataOwner() === this.userSessionService.session() && this.ready() ? this.requestsSignal() : []);

  constructor() {
    effect((onCleanup) => {
      this.retryVersion();
      this.state.set('restricted');
      const session = this.userSessionService.session();
      const appUser = session?.appUser;
      this.dataOwner.set(session);
      this.requestsSignal.set([]);

      if (!session) {
        this.requestsSignal.set([]);
        return;
      }

      if (!appUser) {
        return;
      }

      if (!hasAccess(appUser, 'solicitudes')) {
        this.requestsSignal.set([]);
        return;
      }

      const constraints: QueryConstraint[] = appUser.baseRole === 'ADMIN_GENERAL' || (appUser.baseRole === 'ADMIN_OPERATIVO' && appUser.scope?.programs.includes('*'))
        ? [orderBy('createdAt', 'desc')]
        : [where('requestedBy', '==', session.authUid)];
      const requestsQuery = query(collection(this.firestore, SYSTEM_REQUESTS_COLLECTION), ...constraints);
      this.state.set('loading');
      let disposed = false;
      const timeout = setTimeout(() => { if (!disposed && session === this.userSessionService.session()) this.state.set('error'); }, 15000);
      const unsubscribe = onSnapshot(
        requestsQuery, { includeMetadataChanges: true },
        (snapshot) => {
          if (disposed || session !== this.userSessionService.session() || snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return;
          clearTimeout(timeout); this.state.set('ready');
          this.requestsSignal.set(
            snapshot.docs
              .map((item) => ({ id: item.id, ...item.data() }) as SystemRequest)
              .filter((request) => !request.deletedAt)
              .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
          );
        },
        error => {
          if (disposed || session !== this.userSessionService.session()) return;
          clearTimeout(timeout); this.requestsSignal.set([]);
          console.error('No se pudo leer solicitudes_sistemas', error);
          this.state.set(error.code === 'permission-denied' ? 'denied' : 'error');
        },
      );

      onCleanup(() => { disposed = true; clearTimeout(timeout); unsubscribe(); this.requestsSignal.set([]); });
    });
  }

  async createRequest(payload:CreateSystemRequestPayload):Promise<string>{
    const {requestedBy,requestedByName,requestedByRole,requestedByPrograms,...business}=payload;
    const program=payload.requestedProgram??requestedByPrograms.filter(p=>p!=='*')[0];
    if(!program)throw Error('Selecciona un programa concreto para la solicitud.');
    const result=await this.operations.execute(this.operations.prepare('request.create',{model:'system',payload:{...business,requestedProgram:program}}));
    return result.requestId!;
  }

  async updateRequestStatus(requestId:string,payload:UpdateSystemRequestStatusPayload):Promise<void>{
    const request=this.requests().find(r=>r.id===requestId);if(!request)throw Error('Actualiza la solicitud.');
    const action=payload.status==='ATENDIDA'?'request.resolve':'request.manage';
await this.operations.execute(this.operations.prepare(action,{model:'system',targetId:requestId,expectedRevision:payload.expectedRevision??request.revision??0,
      ...(payload.expectedCycleRevision!==undefined?{expectedCycleRevision:payload.expectedCycleRevision}:{}),
      reason:payload.systemResponse,payload:{decision:payload.status==='EN_PROCESO'?'PROCESS':payload.status==='CANCELADA'?'CANCEL':'REJECT',
      ...(request.type==='SEGUIMIENTO_ID_MOODLE'?{confirmIdFollowUp:payload.confirmIdFollowUp===true}:{}),
      ...(payload.expectedTeacherRevision!==undefined?{expectedTeacherRevision:payload.expectedTeacherRevision}:{}),...(payload.teacherId?{teacherId:payload.teacherId}:{})}}));
  }
  async removeRequest(_id:string,_actor:string):Promise<void>{
    throw Error('La historia se conserva. Usa cancelación administrativa con motivo.');
  }
}
