import {R03OperationsService} from '../../../core/data/r03-operations.service';
import { hasAccess } from '../../users/data/module-permission.service';
import { CyclesRepository } from '../../cycles/data/cycles.repository';
import { assignmentCycleWindow } from '../../cycles/data/assignment-cycle-window';
import { UserSessionService } from '../../../core/auth/user-session.service';
import { AuthService } from '../../../core/auth/auth.service';
import { computed, inject, Injectable, InjectionToken, linkedSignal, signal } from '@angular/core';
import { doc, getDocFromServer, setDoc, waitForPendingWrites, where } from 'firebase/firestore';
import { visibleAssignments } from './assignment-order';
import { FirestoreRepository } from '../../../core/data/firestore.repository';
import { FIREBASE_DB } from '../../../core/firebase/firebase.tokens';

export type AssignmentStatus = 'EN_CAPTURA' | 'EN_REVISION' | 'CARGADO_MOODLE' | 'VALIDADO' | 'CON_OBSERVACION';
export type AssignmentType = 'REGULAR' | 'ESPECIAL' | 'CURSO_ESPECIAL' | 'PROPEDEUTICO';

export interface MoodleTemplatePreparation {
  kind: 'CSV_PREPARADO';
  operationId: string;
  actorId: string;
  preparedAt: string;
  templateId: string;
  templateCourse: string;
  name: string;
  catalogVersionId: string | null;
  catalogOrigin: 'LOTE' | 'LEGADO';
}

export interface AcademicAssignment {
  moodleTemplateHistory?: MoodleTemplatePreparation[];
  moodleLoadedTemplate?: ({ state: 'DECLARADA'; refId: string; operationId: string; actorId: string;
    preparedAt: string; templateId: string; templateCourse: string; name: string;
    catalogVersionId: string | null; catalogOrigin: 'LOTE' | 'LEGADO' }
    | { state: 'SIN_REFERENCIA'; reason: string }) & { declaredAt: string; declaredBy: string; declaredLocally: true };
  pendingDeletionRequestId?:string|null;
  lastMoodleIdCorrection?:{actorId:string;version:number;requestId:string|null};
  moodleIdFollowUp?:{requestId:string;version:number;kind:'REVISION'|'ACTUALIZACION';unclassifiedPending?:boolean}|null;
  moodleRetirement?:{status:'PENDING'|'CONFIRMED';requiresReconciliation:boolean};
  lastMoodleIdAttention?:{correctionVersion:number};
  revision?:number;
  versionConciliacionMoodle?:number;
  estadoConciliacionMoodle?:'PENDIENTE_ACTUALIZACION_MOODLE'|'ACTUALIZACION_MOODLE_REALIZADA';
  camposPendientesMoodle?:string[];
  moodleConfirmation?:{version:number;at:string;actorId:string;actorName:string;observation:string;declaredLocally:boolean};
  id: string;
  cycle: string;
  program: string;
  group: string;
  subjectId: string;
  subjectName: string;
  moodleId: string;
  normalizedMoodleId: string;
  teacherMoodleUser: string;
  teacherName: string;
  status: AssignmentStatus;
  observations: string;
  assignmentType?: AssignmentType;
  shared: boolean;
  sourceAssignmentId: string;
  sharedGroups?: string[];
  sharedPrograms?: string[];
  special: boolean;
  studentEnrollments: string;
  createdBy: string;
  createdByName: string;
  createdByRole: string;
  createdByPrograms: string[];
  createdAt: string;
  updatedBy: string;
  updatedByName: string;
  updatedByRole: string;
  updatedAt: string;
  deletedAt?: string | null;
  deletedBy?: string;
  deletedByName?: string;
  deletedByRole?: string;
}

export interface UpsertAssignmentPayload {
  expectedRevision?:number;
  reason?:string;
  id?: string | null;
  cycle: string;
  program: string;
  group: string;
  subjectId: string;
  subjectName: string;
  moodleId: string;
  teacherMoodleUser: string;
  teacherName: string;
  status: AssignmentStatus;
  observations: string;
  assignmentType?: AssignmentType;
  shared: boolean;
  sourceAssignmentId?: string;
  sharedGroups?: string[];
  sharedPrograms?: string[];
  special?: boolean;
  studentEnrollments?: string;
  createdBy: string;
  createdByName: string;
  createdByRole: string;
  createdByPrograms: string[];
}

export interface DeleteAssignmentPayload {
  deletedBy: string;
  deletedByName: string;
  deletedByRole: string;
}

export interface AssignmentStatusUpdatePayload {
  expectedRevision?:number;
  reason?:string;
  status: AssignmentStatus;
  templateExportRef?: string;
  unknownReason?: string;
  updatedBy: string;
  updatedByName: string;
  updatedByRole: string;
}

/** Cambios operativos expresamente permitidos a Coordinación durante Captura. */
export interface AssignmentOperationalUpdatePayload {
  expectedRevision?:number;
  reason?:string;
  group: string;
  program: string;
  teacherMoodleUser: string;
  teacherName: string;
  shared: boolean;
  sharedGroups: string[];
  sharedPrograms: string[];
  studentEnrollments: string;
  updatedBy: string;
  updatedByName: string;
  updatedByRole: string;
}

/** Cambio acotado disponible desde el catálogo global de Coordinación. */
export interface AssignmentAdditionalEnrollmentsUpdatePayload {
  expectedRevision?:number;
  reason?:string;
  studentEnrollments: string;
  updatedBy: string;
  updatedByName: string;
  updatedByRole: string;
}

export const ASSIGNMENTS_COLLECTION = 'asignaciones';
const ASSIGNMENT_SAVE_TIMEOUT_MS = 30000;
const ASSIGNMENT_VERIFY_TIMEOUT_MS = 10000;
const ASSIGNMENT_DELETE_TIMEOUT_MS = 12000;

// Only the Assignments page remembers a choice across profile-driven recreation.
// Other consumers keep their own operative view; no rows are stored here.
export const REMEMBER_ASSIGNMENT_CYCLE = new InjectionToken<boolean>('Remember assignment consultation cycle');
@Injectable({ providedIn: 'root' })
export class AssignmentCycleChoice {
  private readonly auth = inject(AuthService);
  readonly id = linkedSignal<string | undefined, string | null>({ source: () => this.auth.user()?.uid, computation: () => null });
}

@Injectable({ providedIn: 'root' })
export class AssignmentsRepository extends FirestoreRepository<AcademicAssignment> {
  private readonly cycleRepository = inject(CyclesRepository);
  private readonly selectionSession = inject(UserSessionService);
  private readonly selectionAuth = inject(AuthService);
  private readonly rememberChoice = inject(REMEMBER_ASSIGNMENT_CYCLE, { optional: true });
  private readonly requestedCycleId = this.rememberChoice ? inject(AssignmentCycleChoice).id : signal<string | null>(null);
  readonly consultableCycles = computed(() => {
    const user = this.selectionSession.session()?.appUser;
    if (!hasAccess(user, 'asignaciones') || !this.cycleRepository.contextReady()) return [];
    return assignmentCycleWindow(this.cycleRepository.cycles()).filter(c =>
      user?.baseRole === 'ADMIN_GENERAL' || user?.scope?.cycles?.some(code => code === '*' || code === c.code));
  });
  private readonly selectionSource = computed(() => ({
    uid: this.selectionAuth.user()?.uid,
    requested: this.requestedCycleId(),
    ready: !!this.selectionSession.session() && this.cycleRepository.contextReady(),
    ids: this.consultableCycles().map(c => c.id),
    operativeId: this.cycleRepository.activeCycle()?.id,
  }));
  readonly selectedCycleId = linkedSignal<ReturnType<typeof this.selectionSource>, string | null>({
    source: this.selectionSource,
    computation: (source, previous) => {
      const prior = source.uid === previous?.source.uid ? previous?.value ?? null : null;
      if (!source.ready) return source.requested ?? prior;
      const fallback = source.ids.find(id => id === source.operativeId) ?? (this.rememberChoice ? source.ids[0] : null) ?? null;
      if (!previous || source.requested !== previous.source.requested) return source.requested && source.ids.includes(source.requested) ? source.requested : fallback;
      if (prior && source.ids.includes(prior)) return prior;
      return fallback;
    },
  });
  readonly selectedCycle = computed(() => this.consultableCycles().find(c => c.id === this.selectedCycleId()) ?? null);
  protected override selectionReady(): boolean { return this.cycleRepository.contextReady(); }
  protected override selectionAvailable(): boolean { return !!this.selectedCycle(); }
  protected override selectionKey(): string { return this.selectedCycle()?.code ?? '_no_selected_cycle_'; }
  protected override selectionConstraints() { return [where('cycle', '==', this.selectedCycle()?.code ?? '_no_selected_cycle_')]; }
  selectCycle(id: string | null): void {
    if (id && this.consultableCycles().some(c => c.id === id)) this.requestedCycleId.set(id);
    else if (!id) this.requestedCycleId.set(null);
  }
  private readonly operations=inject(R03OperationsService);
  readonly assignments = computed(() => visibleAssignments(this.items()));
  protected override requiresCurrentServerSnapshot(): boolean { return true; }

  constructor() {
    // The complete authorized cycle is already loaded, without pagination.
    // Order that result locally to avoid an unprovisioned cycle/updatedAt index.
    super(inject(FIREBASE_DB), ASSIGNMENTS_COLLECTION);
  }

  async upsertAssignment(payload:UpsertAssignmentPayload):Promise<string>{
    if(payload.id){
      const item=this.assignments().find(x=>x.id===payload.id);if(!item)throw Error('Actualiza la asignación.');
      const expectedRevision=payload.expectedRevision??item.revision??0;
      if(expectedRevision!==(item.revision??0))throw Error('CONFLICTO_VERSION: actualiza y confirma de nuevo.');
      const changes:Record<string,unknown>={};
      for(const key of ['group','teacherMoodleUser','studentEnrollments','sharedGroups','observations'] as const)
        if(JSON.stringify(payload[key])!==JSON.stringify(item[key])&&payload[key]!==undefined)changes[key]=payload[key];
      if(!Object.keys(changes).length)return item.id;
      await this.operations.execute(this.operations.prepare('assignment.edit',{targetId:item.id,expectedRevision,payload:changes,reason:payload.reason??''}));
      return item.id;
    }
    const {cycle,program,group,subjectId,moodleId,teacherMoodleUser,sharedGroups,studentEnrollments,observations}=payload;
    const result=await this.operations.execute(this.operations.prepare('assignment.create',{reason:payload.reason??'',payload:{
      cycle,program,group,subjectId,moodleId,teacherMoodleUser,sharedGroups:sharedGroups??[],studentEnrollments:studentEnrollments??'',observations,
      assignmentType:payload.assignmentType??(payload.special?'ESPECIAL':'REGULAR')
    }}));
    return result.entityId!;
  }
  async countActiveAssignmentsByCreator(cycle: string, createdBy: string): Promise<number> {
    const snapshot = await this.withFirestoreTimeout(
      this.readAuthorized(where('cycle', '==', cycle.trim()), where('createdBy', '==', createdBy)),
      ASSIGNMENT_VERIFY_TIMEOUT_MS,
      'Firestore no respondio al calcular el avance de asignaciones.',
    );

    return snapshot.docs.filter((item) => !item.data()['deletedAt']).length;
  }

  hasMoodleIdConflict(cycle: string, moodleId: string, subjectId: string, excludedId?: string | null): boolean {
    const normalizedMoodleId = this.normalizeMoodleId(moodleId);
    const normalizedCycle = cycle.trim();
    const normalizedSubjectId = subjectId.trim().toUpperCase();

    return this.assignments().some((assignment) => {
      return assignment.id !== excludedId
        && !assignment.deletedAt
        && assignment.cycle === normalizedCycle
        && assignment.normalizedMoodleId === normalizedMoodleId
        && assignment.subjectId === normalizedSubjectId
        && !assignment.sourceAssignmentId;
    });
  }

  hasGroupSubjectConflict(cycle: string, group: string, subjectId: string, excludedId?: string | null): boolean {
    const normalizedCycle = cycle.trim();
    const normalizedGroup = group.trim().toUpperCase();
    const normalizedSubjectId = subjectId.trim().toUpperCase();

    if (!normalizedCycle || !normalizedGroup || !normalizedSubjectId) {
      return false;
    }

    return this.assignments().some((assignment) => {
      return assignment.id !== excludedId
        && !assignment.deletedAt
        && assignment.cycle === normalizedCycle
        && assignment.group === normalizedGroup
        && assignment.subjectId === normalizedSubjectId
        && !assignment.sourceAssignmentId;
    });
  }

  normalizeMoodleId(value: string): string {
    return value.trim().toLowerCase();
  }

  /**
   * Fuente autoritativa para las exportaciones de matriculación Moodle.
   * Consulta el servidor al momento de exportar para no reutilizar filas
   * eliminadas o inactivas que aún puedan permanecer temporalmente en la vista.
   */
  async getActiveLoadedAssignmentsForMoodle(cycle: string): Promise<AcademicAssignment[]> {
    const normalizedCycle = cycle.trim();

    if (!normalizedCycle) {
      return [];
    }

    const snapshot = await this.withFirestoreTimeout(
      this.readAuthorized(where('cycle', '==', normalizedCycle)),
      ASSIGNMENT_VERIFY_TIMEOUT_MS,
      'Firestore no respondio al confirmar las asignaciones para matriculacion Moodle.',
    );

    return snapshot.docs
      .map((item) => ({ id: item.id, ...item.data() }) as AcademicAssignment)
      .filter((assignment) => this.isActiveLoadedAssignmentForMoodle(assignment));
  }

  deleteAssignment(id: string, _payload: DeleteAssignmentPayload): Promise<void> {
    return this.withFirestoreTimeout(
      this.deleteDocument(id),
      ASSIGNMENT_DELETE_TIMEOUT_MS,
      'Firestore no respondio al eliminar la asignacion. Revisa conexion e intenta de nuevo.',
    );
  }

  async updateAssignmentStatus(id:string,payload:AssignmentStatusUpdatePayload):Promise<void>{
    const item=this.assignments().find(x=>x.id===id);if(!item)throw Error('Actualiza la asignación.');
    if(payload.status==='CARGADO_MOODLE'&&!payload.templateExportRef)throw Error('Selecciona o declara la referencia del CSV utilizado.');
    await this.operations.execute(this.operations.prepare('moodle.status',{targetId:id,expectedRevision:payload.expectedRevision??item.revision??0,
      payload:{status:payload.status,...(payload.templateExportRef?{templateExportRef:payload.templateExportRef}:{}),
        ...(payload.unknownReason?{unknownReason:payload.unknownReason}:{})}}));
  }
  async updateAssignmentOperationalData(id:string,payload:AssignmentOperationalUpdatePayload):Promise<void>{
    const item=this.assignments().find(x=>x.id===id);if(!item)throw Error('Actualiza la asignación.');
    if(payload.expectedRevision!==undefined && payload.expectedRevision!==(item.revision??0))throw Error('CONFLICTO_VERSION: actualiza y vuelve a confirmar.');
    const edits:Record<string,unknown>={};
    for(const key of ['group','teacherMoodleUser','sharedGroups','studentEnrollments'] as const)if(JSON.stringify(payload[key])!==JSON.stringify(item[key]))edits[key]=payload[key];
    if(!Object.keys(edits).length)return;
    await this.operations.execute(this.operations.prepare('assignment.edit',{targetId:id,expectedRevision:payload.expectedRevision??item.revision??0,payload:edits,reason:payload.reason??''}));
  }
  async updateAssignmentAdditionalEnrollments(id:string,payload:AssignmentAdditionalEnrollmentsUpdatePayload):Promise<void>{
    const item=this.assignments().find(x=>x.id===id);if(!item)throw Error('Actualiza la asignación.');
    await this.operations.execute(this.operations.prepare('enrollment.edit',{targetId:id,expectedRevision:payload.expectedRevision??item.revision??0,payload:{studentEnrollments:payload.studentEnrollments}}));
  }
  async linkGroup(item:AcademicAssignment,group:string,reason:string,legacy?:{id:string;revision?:number}):Promise<void>{
    await this.operations.execute(this.operations.prepare('share.link',{targetId:item.id,expectedRevision:item.revision??0,payload:{group},reason,
      ...(legacy?{legacyRequestId:legacy.id,expectedLegacyRevision:legacy.revision??0}:{})}));
  }
  async unlinkGroup(item:AcademicAssignment,group:string,reason:string):Promise<void>{
    await this.operations.execute(this.operations.prepare('share.unlink',{targetId:item.id,expectedRevision:item.revision??0,payload:{group},reason}));
  }
  async confirmMoodle(item:AcademicAssignment,reason:string):Promise<void>{
    await this.operations.execute(this.operations.prepare('moodle.confirm',{targetId:item.id,expectedRevision:item.revision??0,expectedMoodleVersion:item.versionConciliacionMoodle??0,reason}));
  }

  async deleteAssignments(ids: string[], payload: DeleteAssignmentPayload): Promise<void> {
    await Promise.all(ids.map((id) => this.deleteAssignment(id, payload)));
  }

  private normalizeName(value: string): string {
    return value.trim().replace(/\s+/g, ' ').toUpperCase();
  }

  private isActiveLoadedAssignmentForMoodle(assignment: AcademicAssignment): boolean {
    if(assignment.moodleRetirement?.requiresReconciliation)return false;
    const lifecycle = assignment as unknown as Record<string, unknown>;
    const status = String(
      lifecycle['status']
        ?? lifecycle['assignmentStatus']
        ?? lifecycle['lifecycleStatus']
        ?? '',
    ).trim().toUpperCase();

    return !assignment.sourceAssignmentId
      && lifecycle['active'] !== false
      && lifecycle['isActive'] !== false
      && lifecycle['deleted'] !== true
      && lifecycle['isDeleted'] !== true
      && lifecycle['deletedAt'] == null
      && lifecycle['removedAt'] == null
      && lifecycle['archived'] !== true
      && lifecycle['archivedAt'] == null
      && !['ELIMINADA', 'ELIMINADO', 'BORRADA', 'BORRADO', 'INACTIVA', 'INACTIVO'].includes(status)
      && ['CARGADO_MOODLE', 'VALIDADO'].includes(status);
  }

  private normalizeList(values: string[]): string[] {
    return Array.from(new Set(
      values.map((value) => value.trim().toUpperCase()).filter(Boolean),
    ));
  }

  private async findAssignmentById(id: string): Promise<AcademicAssignment | null> {
    const snapshot = await this.withFirestoreTimeout(
      getDocFromServer(doc(this.firestore, this.collectionPath, id)),
      ASSIGNMENT_VERIFY_TIMEOUT_MS,
      'No se pudo confirmar la asignacion existente en Firestore.',
    );

    return snapshot.exists() ? ({ id: snapshot.id, ...snapshot.data() } as AcademicAssignment) : null;
  }

  private findMatchingAssignmentInList(
    payload: Pick<
      AcademicAssignment,
      'cycle' | 'program' | 'group' | 'subjectId' | 'normalizedMoodleId' | 'assignmentType' | 'studentEnrollments'
    >,
    assignments: AcademicAssignment[],
  ): AcademicAssignment | null {
    const targetType = payload.assignmentType ?? 'REGULAR';
    const targetEnrollments = this.normalizeComparison(payload.studentEnrollments ?? '');

    return assignments
      .filter((assignment) => !assignment.deletedAt)
      .find((assignment) => {
        const existingType = assignment.assignmentType ?? (assignment.special ? 'ESPECIAL' : 'REGULAR');

        return assignment.cycle === payload.cycle
          && assignment.group === payload.group
          && assignment.program === payload.program
          && assignment.subjectId === payload.subjectId
          && assignment.normalizedMoodleId === payload.normalizedMoodleId
          && existingType === targetType
          && (!payload.group ? this.normalizeComparison(assignment.studentEnrollments ?? '') === targetEnrollments : true);
      }) ?? null;
  }

  private async findExistingAssignmentForPayload(
    payload: Pick<
      AcademicAssignment,
      'cycle' | 'program' | 'group' | 'subjectId' | 'normalizedMoodleId' | 'assignmentType' | 'studentEnrollments'
    >,
  ): Promise<AcademicAssignment | null> {
    try {
      const snapshot = await this.withFirestoreTimeout(
        this.readAuthorized(
          where('cycle', '==', payload.cycle),
          where('group', '==', payload.group),
          where('program', '==', payload.program),
        ),
        ASSIGNMENT_VERIFY_TIMEOUT_MS,
        'No se pudo revisar si la asignacion ya existia.',
      );

      return this.findMatchingAssignmentInList(
        payload,
        snapshot.docs.map((item) => ({ id: item.id, ...item.data() }) as AcademicAssignment),
      );
    } catch (error) {
      console.warn('No se pudo revisar duplicados de asignacion antes de guardar.', error);
      throw new Error('No se pudo completar la comprobación autorizada de asignaciones. Reintenta antes de guardar.');
    }
  }

  private async verifyAssignmentPersisted(
    id: string,
    expected: Pick<
      AcademicAssignment,
      'cycle' | 'program' | 'group' | 'subjectId' | 'normalizedMoodleId' | 'updatedAt'
    >,
  ): Promise<void> {
    const snapshot = await this.withFirestoreTimeout(
      getDocFromServer(doc(this.firestore, this.collectionPath, id)),
      ASSIGNMENT_VERIFY_TIMEOUT_MS,
      'Firestore recibio la solicitud, pero no se pudo confirmar el guardado desde servidor.',
    );

    if (!snapshot.exists()) {
      throw new Error('Firestore no devolvio la asignacion guardada. No se marco como guardada.');
    }

    const saved = snapshot.data();
    const confirmed = saved['cycle'] === expected.cycle
      && saved['program'] === expected.program
      && saved['group'] === expected.group
      && saved['subjectId'] === expected.subjectId
      && saved['normalizedMoodleId'] === expected.normalizedMoodleId
      && saved['updatedAt'] === expected.updatedAt
      && !saved['deletedAt'];

    if (!confirmed) {
      throw new Error('Firestore respondio, pero la asignacion no coincide con la informacion guardada.');
    }
  }

  private buildAssignmentDocumentId(
    payload: Pick<
      AcademicAssignment,
      'cycle' | 'program' | 'group' | 'subjectId' | 'normalizedMoodleId' | 'assignmentType' | 'studentEnrollments'
    >,
  ): string {
    const baseParts = [
      payload.cycle,
      payload.program,
      payload.group || 'SIN_GRUPO',
      payload.subjectId,
      payload.normalizedMoodleId,
      payload.assignmentType ?? 'REGULAR',
      payload.group ? '' : (payload.studentEnrollments ?? ''),
    ];

    return this.normalizeDocumentId(baseParts.join('__'));
  }

  private normalizeDocumentId(value: string): string {
    const normalized = value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 180);

    return normalized || `asignacion-${Date.now()}`;
  }

  private normalizeComparison(value: string): string {
    return value.trim().toUpperCase().replace(/\s+/g, ' ');
  }

  private withFirestoreTimeout<T>(operation: Promise<T>, timeoutMs: number, message: string): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error(message));
      }, timeoutMs);

      operation
        .then((value) => {
          clearTimeout(timeout);
          resolve(value);
        })
        .catch((error) => {
          clearTimeout(timeout);
          reject(error);
        });
    });
  }
}
