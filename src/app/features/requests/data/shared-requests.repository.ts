import {R03OperationsService} from '../../../core/data/r03-operations.service';
import { inject, Injectable } from '@angular/core';
import { orderBy } from 'firebase/firestore';
import { FirestoreRepository } from '../../../core/data/firestore.repository';
import { FIREBASE_DB } from '../../../core/firebase/firebase.tokens';

export type SharedRequestStatus = 'PENDIENTE' | 'ACEPTADA' | 'RECHAZADA' | 'CANCELADA';
export type OperationalRequestType = 'COMPARTIR_CLASE' | 'REABRIR_CAPTURA' | 'ALTA_GRUPO' | 'ASIGNACION_ESPECIAL';

export interface SharedClassRequest {
  revision?: number;
  legacyManagement?: {kind: string; operationId: string; actorId: string; at: string};
  id: string;
  requestType?: OperationalRequestType;
  cycle: string;
  sourceAssignmentId: string;
  destinationAssignmentId: string;
  sourceCoordination: string;
  destinationCoordination: string;
  sourceProgram: string;
  destinationProgram: string;
  sourceGroup: string;
  destinationGroup: string;
  subjectId: string;
  subjectName: string;
  moodleId: string;
  teacherMoodleUser: string;
  teacherName: string;
  targetCycle?: string;
  requestedProgram?: string;
  reason?: string;
  groupFullGroup?: string;
  groupCode?: string;
  groupSection?: string;
  groupProgramName?: string;
  groupModality?: string;
  groupShift?: string;
  groupAcademicArea?: string;
  specialSubjectId?: string;
  specialSubjectName?: string;
  specialMoodleId?: string;
  specialTeacherMoodleUser?: string;
  specialTeacherName?: string;
  specialStudentEnrollments?: string;
  createdEntityId?: string;
  status: SharedRequestStatus;
  requestMessage: string;
  responseObservations: string;
  requestedBy: string;
  requestedByName: string;
  requestedByRole: string;
  requestedAt: string;
  respondedBy: string;
  respondedByName: string;
  respondedByRole: string;
  respondedAt: string;
  updatedAt: string;
}

export interface RequestActorData {
  userId: string;
  userName: string;
  userRole: string;
}

export interface CreateSharedRequestPayload {
  requestType?: OperationalRequestType;
  cycle: string;
  sourceAssignmentId?: string;
  sourceCoordination?: string;
  destinationCoordination?: string;
  sourceProgram?: string;
  destinationProgram?: string;
  sourceGroup?: string;
  destinationGroup?: string;
  subjectId?: string;
  subjectName?: string;
  moodleId?: string;
  teacherMoodleUser?: string;
  teacherName?: string;
  targetCycle?: string;
  requestedProgram?: string;
  reason?: string;
  groupFullGroup?: string;
  groupCode?: string;
  groupSection?: string;
  groupProgramName?: string;
  groupModality?: string;
  groupShift?: string;
  groupAcademicArea?: string;
  specialSubjectId?: string;
  specialSubjectName?: string;
  specialMoodleId?: string;
  specialTeacherMoodleUser?: string;
  specialTeacherName?: string;
  specialStudentEnrollments?: string;
  requestMessage?: string;
  actor: RequestActorData;
}

export const SHARED_REQUESTS_COLLECTION = 'solicitudes_compartidas';

@Injectable({ providedIn: 'root' })
export class SharedRequestsRepository extends FirestoreRepository<SharedClassRequest> {
  readonly requests = this.items;
  private readonly operations=inject(R03OperationsService);

  constructor() {
    super(inject(FIREBASE_DB), SHARED_REQUESTS_COLLECTION, orderBy('updatedAt', 'desc'));
  }

  async createRequest(payload: CreateSharedRequestPayload): Promise<string> {
    const {actor,...business}=payload;
    const result=await this.operations.execute(this.operations.prepare('request.create',{model:'shared',payload:business}));
    return result.requestId!;
  }

  async acceptRequest(requestId:string,_assignmentId:string,reason:string,_actor:RequestActorData,_createdId='',expectedRevision?:number,expectedCycleRevision?:number):Promise<void>{
    const request=this.requests().find(r=>r.id===requestId);
    if(!request)throw Error('Actualiza la solicitud antes de confirmar.');
    if((request.requestType??'COMPARTIR_CLASE')==='COMPARTIR_CLASE')throw Error('Usa Vincular como nueva operación.');
    await this.operations.execute(this.operations.prepare('request.resolve',{model:'shared',targetId:requestId,expectedRevision:expectedRevision??request.revision??0,expectedCycleRevision,reason}));
  }
  async rejectRequest(requestId:string,reason:string,_actor:RequestActorData,expectedRevision?:number):Promise<void>{
    await this.manage(requestId,'REJECT',reason,expectedRevision);
  }
  async cancelRequest(requestId:string,_actor:RequestActorData,reason:string,expectedRevision?:number):Promise<void>{
    await this.manage(requestId,'CANCEL',reason,expectedRevision);
  }
  private async manage(requestId:string,decision:string,reason:string,expectedRevision?:number):Promise<void>{
    const request=this.requests().find(r=>r.id===requestId);
    if(!request)throw Error('Solicitud no disponible.');
    await this.operations.execute(this.operations.prepare('request.manage',{model:'shared',targetId:requestId,expectedRevision:expectedRevision??request.revision??0,reason,payload:{decision}}));
  }

  hasPendingDuplicate(sourceAssignmentId: string, destinationGroup: string): boolean {
    const normalizedGroup = destinationGroup.trim().toUpperCase();

return this.requests().some((request) => {
      return request.status === 'PENDIENTE'
        && request.sourceAssignmentId === sourceAssignmentId
        && request.destinationGroup === normalizedGroup;
    });
  }

}
