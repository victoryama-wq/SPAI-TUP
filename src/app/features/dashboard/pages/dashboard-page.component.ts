import {R03OperationNoticeComponent} from '../../../shared/r03-operation-notice.component';
import {R04DeletionService} from '../../../core/data/r04-deletion.service';
import {R03OperationsService} from '../../../core/data/r03-operations.service';
import {ActivatedRoute, Router} from '@angular/router';
import {toSignal} from '@angular/core/rxjs-interop';
import { confirmedMetric } from '../../../core/data/confirmed-metric';
import { hasAccess, isSystems } from '../../users/data/module-permission.service';
import { Component, computed, inject, OnDestroy, signal } from '@angular/core';
import { UserSessionService } from '../../../core/auth/user-session.service';
import { AcademicAssignment, AssignmentsRepository } from '../../assignments/data/assignments.repository';
import { AcademicCycle, CyclesRepository } from '../../cycles/data/cycles.repository';
import { GroupsRepository } from '../../groups/data/groups.repository';
import { NomenclaturesRepository } from '../../nomenclatures/data/nomenclatures.repository';
import { ProgramsRepository } from '../../nomenclatures/data/programs.repository';
import { SharedRequestsRepository } from '../../requests/data/shared-requests.repository';
import { SubjectsRepository } from '../../subjects/data/subjects.repository';
import { TeachersRepository } from '../../teachers/data/teachers.repository';
import { CustomRolesRepository } from '../../users/data/custom-roles.repository';
import { AppUser, ModuleAccess, UsersRepository } from '../../users/data/users.repository';
import { SystemNotificationsRepository } from '../../../core/data/system-notifications.repository';
import {
  AgendaColumn,
  AgendaNoteColor,
  AgendaPriority,
  AgendaScope,
  OperationalAgendaItem,
  OperationalAgendaRepository,
} from '../data/operational-agenda.repository';
import {
  SystemRequestsRepository,
  SystemRequestStatus,
} from '../../system-requests/data/system-requests.repository';

interface MetricCard {
  label: string;
  value: string;
  hint: string;
  icon: string;
}

interface ConsultationModule {
  key: ModuleKey;
  label: string;
}

interface ResearchProgramSummary {
  program: string;
  label: string;
  count: number;
}

interface RealProgressCard {
  label: string;
  value: string;
  hint: string;
  icon: string;
  tone?: 'success' | 'warning' | 'info';
}

interface DashboardUser {
  greeting: 'Bienvenida' | 'Bienvenido';
  roleTitle: string;
  name: string;
  accessLabel: string;
  lastAccess: string;
}

interface QuickSystemRequestAction {
  type: 'REABRIR_CAPTURA'|'ALTA_GRUPO'|'ASIGNACION_ESPECIAL'|'VINCULAR_GRUPO';
  label: string;
  description: string;
  placeholder: string;
}

interface RecentSystemRequest {
  id: string;
  key: string;
  title: string;
  detail: string;
  response: string;
  status: SystemRequestStatus|'ACEPTADA';
  statusLabel: string;
  updatedAt: string;
  updatedLabel: string;
}

interface AgendaForm {
  scope: AgendaScope;
  title: string;
  detail: string;
  column: AgendaColumn;
  priority: AgendaPriority;
  noteColor: AgendaNoteColor;
  dueDate: string;
}

interface AgendaCalendarDay {
  key: string;
  dayNumber: number;
  isCurrentMonth: boolean;
  activities: OperationalAgendaItem[];
}

type ModuleKey = keyof ModuleAccess;

@Component({
  selector: 'spai-dashboard-page',
  imports:[R03OperationNoticeComponent],
  providers: [
    AssignmentsRepository,
    CustomRolesRepository,
    GroupsRepository,
    NomenclaturesRepository,
    ProgramsRepository,
    SharedRequestsRepository,
    SubjectsRepository,
    TeachersRepository,
    UsersRepository,
  ],
  templateUrl: './dashboard-page.component.html',
  styleUrl: './dashboard-page.component.css',
})
export class DashboardPageComponent implements OnDestroy {
  private readonly userSessionService = inject(UserSessionService);
  private readonly usersRepository = inject(UsersRepository);
  private readonly customRolesRepository = inject(CustomRolesRepository);
  private readonly cyclesRepository = inject(CyclesRepository);
  private readonly nomenclaturesRepository = inject(NomenclaturesRepository);
  private readonly programsRepository = inject(ProgramsRepository);
  private readonly groupsRepository = inject(GroupsRepository);
  private readonly teachersRepository = inject(TeachersRepository);
  private readonly subjectsRepository = inject(SubjectsRepository);
  private readonly assignmentsRepository = inject(AssignmentsRepository);
  private readonly sharedRequestsRepository = inject(SharedRequestsRepository);
  private readonly systemRequestsRepository = inject(SystemRequestsRepository);
  private readonly deletionRequests = inject(R04DeletionService);
  readonly deletionReadState = signal<'idle'|'loading'|'ready'|'error'>('idle');
  private readonly systemNotificationsRepository = inject(SystemNotificationsRepository);
  private readonly operationalAgendaRepository = inject(OperationalAgendaRepository);
  readonly isQuickRequestMenuOpen = signal(false);
  readonly selectedQuickRequest = signal<QuickSystemRequestAction | null>(null);
  readonly operations=inject(R03OperationsService);
  readonly quickPrograms=computed(()=>{
    const scope=this.userSessionService.session()?.appUser?.scope?.programs??[];
    return scope.includes('*')?this.programsRepository.programs().filter(p=>p.status==='Activo').map(p=>p.code):scope;
  });
  readonly quickProgram=signal('');
  readonly quickGroupCode=signal('');
  readonly quickSection=signal('');
  readonly quickModality=signal('Escolarizado');
  readonly quickSubject=signal('');
  readonly quickDestination=signal('');
  readonly quickTeacher=signal('');
  readonly quickId=signal('');
  readonly quickEnrollments=signal('');
  readonly quickSource=signal<AcademicAssignment|null>(null);
  readonly quickAssignments=computed(()=>this.assignmentsRepository.assignments().filter(a=>!a.deletedAt && !a.sourceAssignmentId && a.cycle===this.activeCycle()?.code));
  readonly quickGroups=computed(()=>this.groupsRepository.groups().filter(g=>g.status==='Activo' && g.cycleCode===this.activeCycle()?.code &&
    g.programAbbreviation===this.quickProgram() && (this.selectedQuickRequest()?.type!=='ASIGNACION_ESPECIAL' ||
    (!['Escolarizado','Ejecutivo'].includes(g.modality) && /C\.A\.?$/i.test(g.section)))));
  readonly quickSubjects=computed(()=>this.subjectsRepository.subjects().filter(s=>s.status==='Activo'));
  readonly quickTeachers=computed(()=>this.teachersRepository.teachers().filter(t=>t.status==='VALIDADO'));
  private readonly dashboardRoute=inject(ActivatedRoute);
  private readonly dashboardRouter=inject(Router);
  private readonly dashboardParams=toSignal(this.dashboardRoute.queryParamMap,{initialValue:this.dashboardRoute.snapshot.queryParamMap});
  readonly focusedRequest=computed(()=>this.dashboardParams().get('seguimiento')||'');
  readonly showAllOwn=signal(false);
  readonly ownSystemState=this.systemRequestsRepository.readState;
  readonly ownSharedState=this.sharedRequestsRepository.readState;
  readonly ownSystemMessage=this.systemRequestsRepository.readMessage;
  readonly ownSharedMessage=this.sharedRequestsRepository.readMessage;
  readonly ownRequestsReady=computed(()=>this.systemRequestsRepository.ready() && this.sharedRequestsRepository.ready());
  readonly quickRequestDetail = signal('');
  readonly quickRequestError = signal('');
  readonly quickSuccess = signal('');
  readonly isSavingQuickRequest = signal(false);
  readonly agendaScope = signal<AgendaScope>('EQUIPO');
  readonly agendaEditorItem = signal<OperationalAgendaItem | null>(null);
  readonly isAgendaEditorOpen = signal(false);
  readonly agendaMoveColumn = signal<AgendaColumn | null>(null);
  readonly agendaDraggingItemId = signal('');
  readonly agendaDropTargetId = signal('');
  readonly isSavingAgendaItem = signal(false);
  readonly agendaActionItemId = signal('');
  readonly isAgendaCalendarVisible = signal(false);
  readonly agendaCalendarCursor = signal(this.currentMonthCursor());
  readonly agendaForm = signal<AgendaForm>(this.emptyAgendaForm('EQUIPO'));
  readonly agendaError = signal('');
  readonly agendaFeedback = signal('');
  private agendaFeedbackTimeout: ReturnType<typeof setTimeout> | null = null;
  readonly agendaItems = this.operationalAgendaRepository.items;
  readonly agendaReadError = this.operationalAgendaRepository.readError;
  readonly agendaColumns: ReadonlyArray<{ key: AgendaColumn; label: string; tone: string }> = [
    { key: 'PENDIENTE', label: 'Pendiente', tone: 'pending' },
    { key: 'EN_PROCESO', label: 'En proceso', tone: 'progress' },
    { key: 'PARA_REVISAR', label: 'Para revisar', tone: 'review' },
    { key: 'LISTO', label: 'Listo', tone: 'done' },
  ];
  readonly agendaNoteColors: ReadonlyArray<{ key: AgendaNoteColor; label: string; cssClass: string }> = [
    { key: 'AMARILLO', label: 'Amarillo', cssClass: 'note-yellow' },
    { key: 'AZUL', label: 'Azul', cssClass: 'note-blue' },
    { key: 'VERDE', label: 'Verde', cssClass: 'note-green' },
    { key: 'ROSA', label: 'Rosa', cssClass: 'note-rose' },
    { key: 'LILA', label: 'Lila', cssClass: 'note-lilac' },
  ];

  readonly currentUser = computed<DashboardUser>(() => {
    const session = this.userSessionService.session();
    const appUser = session?.appUser;
    const isActiveAppUser = appUser?.status === 'Activo';

    return {
      greeting: this.greetingForUser(appUser?.name ?? '', appUser?.greetingGender),
      roleTitle: isActiveAppUser ? appUser.role : 'SPAI TUP',
      name: isActiveAppUser ? appUser.name : '',
      accessLabel: isActiveAppUser ? 'Panel operativo' : 'Sesion Firebase',
      lastAccess: session ? 'Hoy' : 'Pendiente de iniciar sesion',
    };
  });

  get welcomeMessage(): string {
    const user = this.currentUser();

    return [user.greeting, user.roleTitle, user.name].filter(Boolean).join(' ');
  }

  get compactWelcomeMessage(): string {
    const user = this.currentUser();
    const name = user.name.trim();

    return name ? `${user.greeting}, ${name}` : user.greeting;
  }

  get agendaActiveCycleCodeLabel(): string {
    return this.activeCycle()?.code ?? 'Pendiente';
  }

  get agendaCaptureCloseLabel(): string {
    const closeAt = this.activeCycle()?.tentativeCaptureCloseAt;

    return closeAt ? this.formatDisplayDate(closeAt).toUpperCase() : 'PENDIENTE';
  }

  readonly dashboardMetrics = computed(() =>
    this.canShowOperationalAgenda()
      ? this.metrics().filter((metric) => metric.label !== 'Ciclo activo')
      : this.metrics(),
  );
  readonly customRoleModules = computed<ConsultationModule[]>(() => {
    const appUser = this.userSessionService.session()?.appUser;
    const modules: ReadonlyArray<ConsultationModule> = [
      { key: 'nomenclaturas', label: 'Nomenclaturas' },
      { key: 'grupos', label: 'Grupos' },
      { key: 'docentes', label: 'Docentes' },
      { key: 'asignaturas', label: 'Asignaturas' },
      { key: 'asignaciones', label: 'Asignaciones' },
      { key: 'solicitudes', label: 'Mis solicitudes en el Dashboard' },
      { key: 'ligasMeet', label: 'Ligas Meet' },
      { key: 'moodle', label: 'Moodle' },
      { key: 'bitacora', label: 'Bitácora' },
    ];

    return modules.filter((module) => this.hasModuleAccess(appUser, module.key));
  });
  readonly isResearchCoordinationRole = computed(() => {
    const appUser = this.userSessionService.session()?.appUser;

    return this.isCustomConsultationRoleForUser(appUser)
      && this.normalizeSearchText(appUser?.role ?? '').includes('investigacion');
  });
  readonly researchAssignments = computed(() => {
    const activeCycleCode = this.activeCycle()?.code ?? '';

    return this.assignmentsRepository.assignments()
      .filter((assignment) => !activeCycleCode || assignment.cycle === activeCycleCode)
      .filter((assignment) => this.normalizeSearchText(assignment.subjectName).includes('investigacion'));
  });
  readonly researchAssignmentsTotal = computed(() => this.researchAssignments().length);
  readonly researchAssignmentsByProgram = computed<ResearchProgramSummary[]>(() => {
    const programLabels = new Map(
      this.programsRepository.programs().map((program) => [
        program.code.trim().toUpperCase(),
        `${program.code.trim().toUpperCase()} — ${program.name.trim()}`,
      ]),
    );
    const counts = new Map<string, number>();

    for (const assignment of this.researchAssignments()) {
      const program = assignment.program.trim().toUpperCase() || 'SIN_CARRERA';
      counts.set(program, (counts.get(program) ?? 0) + 1);
    }

    return Array.from(counts.entries())
      .map(([program, count]) => ({
        program,
        label: programLabels.get(program) ?? (program === 'SIN_CARRERA' ? 'Sin carrera definida' : program),
        count,
      }))
      .sort((first, second) => second.count - first.count || first.label.localeCompare(second.label, 'es'));
  });

  readonly metrics = computed<MetricCard[]>(() => {
    const appUser = this.userSessionService.session()?.appUser;
    const isAcademicCoordinator = appUser?.baseRole === 'COORDINACION_ACADEMICA';
    const users = this.usersRepository.users();
    const cycles = this.cyclesRepository.cycles();
    const teachers = this.teachersRepository.teachers();
    const assignments = this.assignmentsRepository.assignments();
    const activeCycle = this.activeCycle();
    const activeCycleCode = activeCycle?.code ?? '';
    const cycleAssignments = activeCycleCode
      ? assignments.filter((assignment) => assignment.cycle === activeCycleCode)
      : [];

    if (this.isCustomConsultationRoleForUser(appUser)) {
      const consultationMetrics: MetricCard[] = [
        {
          label: 'Usuarios activos',
          ...confirmedMetric(String(users.filter((user) => user.status === 'Activo').length), 'Coleccion usuarios', this.usersRepository),
          icon: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M19 8v6M22 11h-6',
        },
        {
          label: 'Ciclos registrados',
          ...confirmedMetric(String(cycles.length), 'Coleccion ciclos', this.cyclesRepository),
          icon: 'M7 3v4M17 3v4M4 9h16M5 5h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z',
        },
        {
          label: 'Ciclo activo',
          ...confirmedMetric(activeCycle?.code ?? '--', this.activeCycleHint(activeCycle), this.cyclesRepository),
          icon: 'M12 8v4l3 3M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0',
        },
        {
          label: 'Roles personalizados',
          ...confirmedMetric(String(this.customRolesRepository.roleTemplates().length), 'Coleccion roles_personalizados', this.customRolesRepository),
          icon: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z',
        },
      ];

      if (this.hasModuleAccess(appUser, 'docentes')) {
        consultationMetrics.push({
          label: 'Docentes totales',
          ...confirmedMetric(String(teachers.length), 'Catalogo global de docentes', this.teachersRepository),
          icon: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8',
        });
      }

      if (this.hasModuleAccess(appUser, 'asignaciones')) {
        consultationMetrics.push({
          label: 'Asignaciones registradas',
          ...confirmedMetric(String(assignments.length), 'Catalogo global de asignaciones', this.assignmentsRepository),
          icon: 'M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11',
        });
      }

      return consultationMetrics;
    }

    if (isAcademicCoordinator) {
      const assignedPrograms = this.academicProgramCodesForCurrentUser();
      const assignedProgramsCount = assignedPrograms.length;

      return [
        {
          label: 'Docentes registrados',
          ...confirmedMetric(String(teachers.length), 'Catalogo global de docentes', this.teachersRepository),
          icon: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8',
        },
        {
          label: 'Ciclos registrados',
          ...confirmedMetric(String(cycles.length), 'Consulta operativa', this.cyclesRepository),
          icon: 'M7 3v4M17 3v4M4 9h16M5 5h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z',
        },
        {
          label: 'Ciclo activo',
          ...confirmedMetric(activeCycle?.code ?? '--', this.activeCycleHint(activeCycle), this.cyclesRepository),
          icon: 'M12 8v4l3 3M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0',
        },
        {
          label: 'Programas asignados',
          value: String(assignedProgramsCount),
          hint: assignedPrograms.length ? assignedPrograms.join(', ') : 'Sin programas asignados',
          icon: 'M4 19.5A2.5 2.5 0 0 1 6.5 17H20M4 4.5A2.5 2.5 0 0 1 6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5z',
        },
      ];
    }

    return [
      {
        label: 'Usuarios activos',
        ...confirmedMetric(String(users.filter((user) => user.status === 'Activo').length), 'Coleccion usuarios', this.usersRepository),
        icon: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M19 8v6M22 11h-6',
      },
      {
        label: 'Ciclos registrados',
        ...confirmedMetric(String(cycles.length), 'Coleccion ciclos', this.cyclesRepository),
        icon: 'M7 3v4M17 3v4M4 9h16M5 5h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z',
      },
      {
        label: 'Ciclo activo',
        ...confirmedMetric(activeCycle?.code ?? '--', this.activeCycleHint(activeCycle), this.cyclesRepository),
        icon: 'M12 8v4l3 3M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0',
      },
      {
        label: 'Roles personalizados',
        ...confirmedMetric(String(this.customRolesRepository.roleTemplates().length), 'Coleccion roles_personalizados', this.customRolesRepository),
        icon: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z',
      },
    ];
  });

  readonly activeCycle = this.cyclesRepository.activeCycle;
  readonly isAcademicCoordinator = computed(() => {
    const appUser = this.userSessionService.session()?.appUser;

    return appUser?.status === 'Activo' && appUser.baseRole === 'COORDINACION_ACADEMICA';
  });
  readonly isCustomConsultationRole = computed(() =>
    this.isCustomConsultationRoleForUser(this.userSessionService.session()?.appUser),
  );
  readonly canEditAgenda = computed(() => isSystems(this.userSessionService.session()?.appUser) && hasAccess(this.userSessionService.session()?.appUser, 'dashboard', true));
  readonly canShowOperationalAgenda = computed(() => {
    const appUser = this.userSessionService.session()?.appUser;

    return appUser?.status === 'Activo'
      && isSystems(appUser) && hasAccess(appUser, 'dashboard');
  });
  readonly visibleAgendaItems = computed(() =>
    this.agendaItems().filter((item) => item.scope === this.agendaScope()),
  );
  readonly agendaCalendarTitle = computed(() => {
    const [year, month] = this.agendaCalendarCursor().split('-').map(Number);

    return new Intl.DateTimeFormat('es-MX', { month: 'long', year: 'numeric' })
      .format(new Date(year, month - 1, 1));
  });
  readonly agendaCalendarDays = computed<AgendaCalendarDay[]>(() => {
    const [year, month] = this.agendaCalendarCursor().split('-').map(Number);
    const firstDay = new Date(year, month - 1, 1);
    const firstWeekday = (firstDay.getDay() + 6) % 7;
    const activitiesByDate = new Map<string, OperationalAgendaItem[]>();

    this.visibleAgendaItems().forEach((item) => {
      if (item.dueDate) {
        activitiesByDate.set(item.dueDate, [...(activitiesByDate.get(item.dueDate) ?? []), item]);
      }
    });

    return Array.from({ length: 42 }, (_, index) => {
      const date = new Date(year, month - 1, index - firstWeekday + 1);
      const key = this.dateKey(date);

      return {
        key,
        dayNumber: date.getDate(),
        isCurrentMonth: date.getMonth() === month - 1,
        activities: activitiesByDate.get(key) ?? [],
      };
    });
  });
  readonly agendaSummary = computed(() => {
    const items = this.visibleAgendaItems();
    const today = this.currentDateKey();
    const closeDate = this.activeCycle()?.tentativeCaptureCloseAt;
    const closeTime = closeDate ? new Date(`${closeDate}T12:00:00`).getTime() : Number.NaN;
    const daysUntilClose = Number.isNaN(closeTime)
      ? null
      : Math.max(0, Math.ceil((closeTime - new Date().setHours(0, 0, 0, 0)) / 86_400_000));

    return {
      pending: items.filter((item) => item.column !== 'LISTO').length,
      dueToday: items.filter((item) => item.dueDate === today).length,
      completed: items.filter((item) => item.column === 'LISTO').length,
      inProgress: items.filter((item) => item.column === 'EN_PROCESO').length,
      review: items.filter((item) => item.column === 'PARA_REVISAR').length,
      daysUntilClose,
    };
  });
  readonly recentAgendaItems = computed(() =>
    [...this.visibleAgendaItems()]
      .sort((first, second) => second.updatedAt.localeCompare(first.updatedAt))
      .slice(0, 3),
  );
  readonly upcomingAgendaItems = computed(() =>
    [...this.visibleAgendaItems()]
      .filter((item) => !!item.dueDate && item.column !== 'LISTO')
      .sort((first, second) => (first.dueDate ?? '').localeCompare(second.dueDate ?? ''))
      .slice(0, 3),
  );
  readonly canShowQuickRequests = computed(() => {
    const appUser = this.userSessionService.session()?.appUser;

    return hasAccess(appUser,'solicitudes') && (this.isAcademicCoordinator() || this.isCustomConsultationRoleForUser(appUser));
  });
  readonly canSendQuickRequest=computed(()=>this.isAcademicCoordinator() && hasAccess(this.userSessionService.session()?.appUser,'solicitudes',true));
  readonly canLinkOwnGroup=computed(()=>this.canSendQuickRequest() && hasAccess(this.userSessionService.session()?.appUser,'asignaciones',true));
  readonly showRealProgressPanel = computed(() => !this.isCustomConsultationRole());
  readonly quickRequestActions: QuickSystemRequestAction[] = [
    {
      type: 'REABRIR_CAPTURA',
      label: 'Reabrir captura',
      description: 'Solicita a Sistemas habilitar captura del ciclo.',
      placeholder: 'Indica que necesitas reabrir y el motivo de la solicitud.',
    },
    {
      type: 'ALTA_GRUPO',
      label: 'Alta de grupo',
      description: 'Pide que Sistemas registre un grupo faltante.',
      placeholder: 'Escribe ciclo, programa, grupo completo y cualquier dato necesario.',
    },
    {
      type: 'ASIGNACION_ESPECIAL', label: 'Solicitar asignación especial',
      description: 'Envía a Sistemas el grupo, la materia y el docente.',
      placeholder: 'Explica por qué necesitas la asignación especial.',
    },
    {
      type: 'VINCULAR_GRUPO', label: 'Vincular mi grupo',
      description: 'Vínculo directo con una clase, sin generar una solicitud.',
      placeholder: 'Indica el motivo del vínculo.',
    },
  ];
  readonly ownRequests = computed<RecentSystemRequest[]>(() => {
    const session = this.userSessionService.session();

    if (!session) {
      return [];
    }

    const system=this.systemRequestsRepository.requests()
      .filter((request) => request.requestedBy === session.authUid)
      .map((request) => ({
        id:request.id,key:'system:'+request.id,title:request.title,detail:request.detail,response:request.systemResponse,
        status:request.status,statusLabel:this.requestStatusLabel(request.status),updatedAt:request.updatedAt||request.createdAt||'',
        updatedLabel:this.shortDate(request.updatedAt||request.createdAt),
      }));
    const titles={COMPARTIR_CLASE:'Compartir clase',REABRIR_CAPTURA:'Reabrir captura',ALTA_GRUPO:'Alta de grupo',ASIGNACION_ESPECIAL:'Asignación especial'};
    const shared=this.sharedRequestsRepository.requests().filter(r=>r.requestedBy===session.authUid).map(r=>({
      id:r.id,key:'shared:'+r.id,title:titles[r.requestType??'COMPARTIR_CLASE'],detail:r.reason||r.requestMessage,
      response:r.responseObservations,status:r.status,statusLabel:r.status==='ACEPTADA'?'Aceptada':this.requestStatusLabel(r.status),
      updatedAt:r.updatedAt||r.respondedAt||r.requestedAt||'',updatedLabel:this.shortDate(r.updatedAt||r.respondedAt||r.requestedAt),
    }));
    const deletion=(this.deletionReadState()==='ready'?this.deletionRequests.requests():[]).filter(r=>r.requestedBy===session.authUid).map(r=>({
      id:r.id,key:'deletion:'+r.id,title:'Baja de asignación',detail:[r.subjectName,r.moodleId,r.reason].filter(Boolean).join(' · '),
      response:r.lastResponse||'',status:r.status==='APROBADA'?'ATENDIDA' as const:r.status==='RECHAZADA'?'RECHAZADA' as const:'PENDIENTE' as const,
      statusLabel:r.status==='APROBADA'?'Aprobada':r.status==='RECHAZADA'?'Rechazada':'Pendiente',
      updatedAt:r.updatedAt||r.requestedAt||'',updatedLabel:this.shortDate(r.updatedAt||r.requestedAt||''),
    }));
    return [...system,...shared,...deletion].sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)||a.key.localeCompare(b.key));
  });
  readonly recentSystemRequests=computed(()=>this.focusedRequest()?this.ownRequests().filter(r=>r.key==='system:'+this.focusedRequest()):
    this.showAllOwn()?this.ownRequests():this.ownRequests().slice(0,5));
  readonly activeSystemRequestsCount = computed(() =>
    this.ownRequests().filter((request) => ['PENDIENTE', 'EN_PROCESO'].includes(request.status)).length,
  );

  readonly realProgress = computed<RealProgressCard[]>(() => {
    const appUser = this.userSessionService.session()?.appUser;
    const isAcademicCoordinator = appUser?.baseRole === 'COORDINACION_ACADEMICA';
    const activeCycleCode = this.activeCycle()?.code ?? '';
    const users = this.usersRepository.users();
    const nomenclatures = this.nomenclaturesRepository.nomenclatures();
    const groups = this.groupsRepository.groups();
    const teachers = this.teachersRepository.teachers();
    const subjects = this.subjectsRepository.subjects();
    const assignments = this.assignmentsRepository.assignments();
    const requests = this.sharedRequestsRepository.requests();
    const cycleGroups = activeCycleCode
      ? groups.filter((group) => group.cycleCode === activeCycleCode)
      : [];
    const cycleAssignments = activeCycleCode
      ? assignments.filter((assignment) => assignment.cycle === activeCycleCode)
      : [];
    const activeNomenclatures = nomenclatures.filter((item) => item.status === 'ACTIVA').length;
    const activeUsers = users.filter((user) => user.status === 'Activo').length;
    const validatedTeachers = teachers.filter((teacher) => teacher.status === 'VALIDADO').length;
    const pendingTeachers = teachers.filter((teacher) => teacher.status === 'PENDIENTE').length;
    const activeSubjects = subjects.filter((subject) => subject.status === 'Activo').length;
    const pendingRequests = requests.filter((request) => request.status === 'PENDIENTE').length;
    const moodleLoadedAssignments = cycleAssignments
      .filter((assignment) => assignment.status === 'CARGADO_MOODLE' || assignment.status === 'VALIDADO')
      .length;
    const assignedPrograms = this.academicProgramCodesForCurrentUser();
    const assignedProgramsCount = assignedPrograms.length;
    const coordinatorAssignments = isAcademicCoordinator
      ? assignments.filter((assignment) => assignedPrograms.includes(assignment.program.trim().toUpperCase()))
      : [];
    const coordinatorSubjectCount = new Set(coordinatorAssignments.map((assignment) => assignment.subjectId)).size;

    const progressCards: RealProgressCard[] = [
      {
        label: isAcademicCoordinator ? 'Programas asignados' : 'Usuarios registrados',
        ...confirmedMetric(isAcademicCoordinator ? String(assignedProgramsCount) : String(users.length), isAcademicCoordinator ? 'Programas visibles para tu coordinacion' : `${activeUsers} activos en Firestore`, ...(isAcademicCoordinator ? [] : [this.usersRepository])),
        icon: isAcademicCoordinator
          ? 'M4 19.5A2.5 2.5 0 0 1 6.5 17H20M4 4.5A2.5 2.5 0 0 1 6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5z'
          : 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M19 8v6M22 11h-6',
        tone: isAcademicCoordinator ? (assignedProgramsCount > 0 ? 'success' : 'info') : activeUsers > 0 ? 'success' : 'info',
      },
      ...(
        isAcademicCoordinator
          ? []
          : [
              {
                label: 'Nomenclaturas',
                ...confirmedMetric(String(nomenclatures.length), `${activeNomenclatures} activas`, this.nomenclaturesRepository),
                icon: 'M7 7h10M7 12h10M7 17h7M5 3h14a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z',
                tone: activeNomenclatures > 0 ? 'success' : 'info',
              } satisfies RealProgressCard,
            ]
      ),
      {
        label: 'Grupos del ciclo activo',
        ...confirmedMetric(String(cycleGroups.length), activeCycleCode ? `Ciclo ${activeCycleCode}` : 'Sin ciclo activo', this.cyclesRepository, this.groupsRepository),
        icon: 'M17 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M21 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75',
        tone: cycleGroups.length > 0 ? 'success' : 'info',
      },
      {
        label: 'Docentes',
        ...confirmedMetric(String(teachers.length), `${validatedTeachers} validados, ${pendingTeachers} pendientes`, this.teachersRepository),
        icon: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8',
        tone: pendingTeachers > 0 ? 'warning' : validatedTeachers > 0 ? 'success' : 'info',
      },
      {
        label: 'Asignaturas',
        ...confirmedMetric(String(isAcademicCoordinator ? coordinatorSubjectCount : subjects.length), isAcademicCoordinator
          ? `${coordinatorAssignments.length} asignaciones en tus programas`
          : `${activeSubjects} activas en catalogo`, ...(isAcademicCoordinator ? [this.assignmentsRepository] : [this.subjectsRepository])),
        icon: 'M4 19.5A2.5 2.5 0 0 1 6.5 17H20M4 4.5A2.5 2.5 0 0 1 6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5z',
        tone: (isAcademicCoordinator ? coordinatorSubjectCount : activeSubjects) > 0 ? 'success' : 'info',
      },
      {
        label: 'Asignaciones del ciclo',
        ...confirmedMetric(String(cycleAssignments.length), `${moodleLoadedAssignments} cargadas en Moodle`, this.cyclesRepository, this.assignmentsRepository),
        icon: 'M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11',
        tone: cycleAssignments.length > 0 ? 'success' : 'info',
      },
      {
        label: 'Solicitudes pendientes',
        ...confirmedMetric(String(pendingRequests), `${requests.length} solicitudes registradas`, this.sharedRequestsRepository),
        icon: 'M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z',
        tone: pendingRequests > 0 ? 'warning' : 'success',
      },
    ];

    return progressCards;
  });

  openQuickRequestMenu(): void {
    if(!this.canShowQuickRequests())return;
    this.quickSuccess.set('');
    this.showAllOwn.set(false);
    this.isQuickRequestMenuOpen.set(true);
    this.selectedQuickRequest.set(null);
    this.quickRequestDetail.set('');
    this.quickRequestError.set('');
    void this.refreshDeletionRequests();
  }

  async refreshDeletionRequests():Promise<void>{
    if(!this.isAcademicCoordinator()||this.deletionReadState()==='loading')return;
    const uid=this.userSessionService.session()?.authUid;
    this.deletionReadState.set('loading');
    try{await this.deletionRequests.refresh();if(uid===this.userSessionService.session()?.authUid)this.deletionReadState.set('ready');}
    catch{if(uid===this.userSessionService.session()?.authUid)this.deletionReadState.set('error');}
  }

  private clearFocusedRequest():void{
    if(this.focusedRequest()) void this.dashboardRouter.navigate([],{relativeTo:this.dashboardRoute,queryParams:{seguimiento:null},queryParamsHandling:'merge',replaceUrl:true});
  }
  allMyRequests():void{this.isQuickRequestMenuOpen.set(true);this.showAllOwn.set(true);this.clearFocusedRequest();}
  retryOwnRequests():void{this.systemRequestsRepository.retry();void this.sharedRequestsRepository.refreshFromServer().catch(()=>undefined);void this.refreshDeletionRequests();}
  selectQuickSource(id:string):void{const a=this.quickAssignments().find(x=>x.id===id);this.quickSource.set(a?{...a}:null);}
  openQuickRequest(action: QuickSystemRequestAction): void {
    if(!this.canSendQuickRequest() || (action.type==='VINCULAR_GRUPO' && !this.canLinkOwnGroup()))return;
    this.clearFocusedRequest();
    this.quickProgram.set(this.quickPrograms().length===1?this.quickPrograms()[0]:'');
    this.quickGroupCode.set('');this.quickSection.set('');this.quickSubject.set('');
    this.quickDestination.set('');this.quickTeacher.set('');this.quickId.set('');this.quickEnrollments.set('');this.quickSource.set(null);
    this.isQuickRequestMenuOpen.set(false);
    this.selectedQuickRequest.set(action);
    this.quickRequestDetail.set('');
    this.quickRequestError.set('');
  }

  closeQuickRequest(): void {
    if (this.isSavingQuickRequest()) {
      return;
    }

    this.clearFocusedRequest();
    this.isQuickRequestMenuOpen.set(false);
    this.selectedQuickRequest.set(null);
    this.quickRequestDetail.set('');
    this.quickRequestError.set('');
  }

  backToQuickRequestMenu(): void {
    if (this.isSavingQuickRequest()) {
      return;
    }

    this.isQuickRequestMenuOpen.set(true);
    this.selectedQuickRequest.set(null);
    this.quickRequestDetail.set('');
    this.quickRequestError.set('');
  }

  updateQuickRequestDetail(event: Event): void {
    const input = event.target as HTMLTextAreaElement;
    this.quickRequestDetail.set(input.value);
    this.quickRequestError.set('');
  }

  async saveQuickRequest(): Promise<void> {
    const action = this.selectedQuickRequest();
    const session = this.userSessionService.session();
    const appUser = session?.appUser;
    const detail = this.quickRequestDetail().trim();
    if(!this.canSendQuickRequest()||this.isSavingQuickRequest()||this.operations.unknown())return;
    if(!this.quickProgram()){this.quickRequestError.set('Selecciona el programa.');return;}

    if (!action || !appUser || !session) {
      return;
    }

    if (detail.length < 10) {
      this.quickRequestError.set('Agrega un poco mas de detalle para que Sistemas pueda atender la solicitud.');
      return;
    }

    this.isSavingQuickRequest.set(true);
    this.quickRequestError.set('');

    try {
      const requestedPrograms = this.academicProgramCodesForCurrentUser();
      const cycle=this.activeCycle()?.code;
      if(!cycle || !this.quickPrograms().includes(this.quickProgram()))throw Error('Revisa el ciclo y el programa autorizado.');
      if(action.type==='VINCULAR_GRUPO' || action.type==='ASIGNACION_ESPECIAL'){
        const group=this.quickGroups().find(g=>g.fullGroup===this.quickDestination());
        if(!group)throw Error('Selecciona un grupo permitido de tu programa.');
        if(action.type==='VINCULAR_GRUPO'){
          const source=this.quickSource();if(!source || !this.canLinkOwnGroup())throw Error('Selecciona una asignación base autorizada.');
          await this.assignmentsRepository.linkGroup(source,group.fullGroup,detail);
        }else{
          if(!this.quickSubjects().some(s=>s.subjectId===this.quickSubject()) || !this.quickTeachers().some(t=>t.id===this.quickTeacher()) || !this.quickId().trim() || !this.quickEnrollments().trim())throw Error('Completa materia, docente, ID Moodle y matrículas.');
          await this.sharedRequestsRepository.createRequest({requestType:action.type,cycle,requestedProgram:this.quickProgram(),reason:detail,
            destinationGroup:group.fullGroup,specialSubjectId:this.quickSubject(),specialMoodleId:this.quickId(),specialTeacherMoodleUser:this.quickTeacher(),
            specialStudentEnrollments:this.quickEnrollments(),actor:{userId:session.authUid,userName:appUser.name,userRole:appUser.role}});
        }
      }else await this.systemRequestsRepository.createRequest({
        type: action.type,
        requestedProgram:this.quickProgram(),
        ...(action.type==='ALTA_GRUPO'?{groupCode:this.quickGroupCode(),groupSection:this.quickSection(),groupModality:this.quickModality(),groupFullGroup:`${this.activeCycle()?.code} ${this.quickProgram()} ${this.quickGroupCode()} ${this.quickSection()}`}:{}),
        title: action.label,
        detail,
        cycle,
        requestedBy: session.authUid,
        requestedByName: appUser.name,
        requestedByRole: appUser.role,
        requestedByPrograms: requestedPrograms,
      });


    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error desconocido';
      this.quickRequestError.set(
        `No se pudo enviar la solicitud. ${message}. UID: ${session.authUid} | Rol: ${appUser.role} | Estado: ${appUser.status}`,
      );
      return;
    } finally {
      this.isSavingQuickRequest.set(false);
    }

    this.closeQuickRequest();
    this.openQuickRequestMenu();
    this.quickSuccess.set(action.type==='VINCULAR_GRUPO'?'Vínculo confirmado. No se generó una solicitud.':'Solicitud registrada. Puedes seguir su estado aquí.');
  }

  setAgendaScope(scope: AgendaScope): void {
    this.agendaScope.set(scope);
    this.agendaFeedback.set('');
    this.agendaError.set('');
  }

  toggleAgendaCalendar(): void {
    this.isAgendaCalendarVisible.update((visible) => !visible);
  }

  changeAgendaCalendarMonth(offset: number): void {
    const [year, month] = this.agendaCalendarCursor().split('-').map(Number);
    const nextDate = new Date(year, month - 1 + offset, 1);

    this.agendaCalendarCursor.set(`${nextDate.getFullYear()}-${String(nextDate.getMonth() + 1).padStart(2, '0')}`);
  }

  agendaItemsForColumn(column: AgendaColumn): OperationalAgendaItem[] {
    const columnItems = this.visibleAgendaItems().filter((item) => item.column === column);
    const hasSavedOrderForEveryItem = columnItems.every((item) => Number.isFinite(item.sortOrder));

    return [...columnItems].sort((first, second) => {
      if (hasSavedOrderForEveryItem) {
        return (first.sortOrder ?? 0) - (second.sortOrder ?? 0);
      }

      return second.updatedAt.localeCompare(first.updatedAt);
    });
  }

  openNewAgendaItem(): void {
    if (!this.canEditAgenda()) return;
    const scope = this.agendaScope();

    this.agendaEditorItem.set(null);
    this.agendaForm.set(this.emptyAgendaForm(scope));
    this.agendaError.set('');
    this.isAgendaEditorOpen.set(true);
  }

  openAgendaEditor(item: OperationalAgendaItem): void {
    if (!this.canEditAgenda()) return;
    this.agendaEditorItem.set(item);
    this.agendaForm.set({
      scope: item.scope,
      title: item.title,
      detail: item.detail,
      column: item.column,
      priority: item.priority,
      noteColor: item.noteColor ?? 'AMARILLO',
      dueDate: item.dueDate ?? '',
    });
    this.agendaError.set('');
    this.isAgendaEditorOpen.set(true);
  }

  closeAgendaEditor(): void {
    if (this.isSavingAgendaItem()) {
      return;
    }

    this.isAgendaEditorOpen.set(false);
    this.agendaEditorItem.set(null);
    this.agendaError.set('');
  }

  updateAgendaTitle(event: Event): void {
    this.agendaForm.update((form) => ({ ...form, title: (event.target as HTMLInputElement).value }));
    this.agendaError.set('');
  }

  updateAgendaDetail(event: Event): void {
    this.agendaForm.update((form) => ({ ...form, detail: (event.target as HTMLTextAreaElement).value }));
  }

  updateAgendaScope(event: Event): void {
    this.agendaForm.update((form) => ({ ...form, scope: (event.target as HTMLSelectElement).value as AgendaScope }));
  }

  updateAgendaColumn(event: Event): void {
    this.agendaForm.update((form) => ({ ...form, column: (event.target as HTMLSelectElement).value as AgendaColumn }));
  }

  updateAgendaPriority(event: Event): void {
    this.agendaForm.update((form) => ({ ...form, priority: (event.target as HTMLSelectElement).value as AgendaPriority }));
  }

  updateAgendaNoteColor(noteColor: AgendaNoteColor): void {
    this.agendaForm.update((form) => ({ ...form, noteColor }));
  }

  updateAgendaDueDate(event: Event): void {
    this.agendaForm.update((form) => ({ ...form, dueDate: (event.target as HTMLInputElement).value }));
  }

  async saveAgendaItem(): Promise<void> {
    if (!this.canEditAgenda()) return;
    const form = this.agendaForm();
    const editingItem = this.agendaEditorItem();
    const title = form.title.trim();

    if (title.length < 3) {
      this.agendaError.set('Escribe un pendiente claro de al menos 3 caracteres.');
      return;
    }

    this.isSavingAgendaItem.set(true);
    this.agendaError.set('');
    this.clearAgendaFeedback();

    try {
      const payload = {
        ...form,
        scope: editingItem?.scope ?? form.scope,
        title,
        dueDate: form.dueDate || null,
      };

      if (editingItem) {
        await this.operationalAgendaRepository.update(editingItem, payload);
        this.showAgendaFeedback('Actividad actualizada correctamente.');
      } else {
        const activityId = await this.operationalAgendaRepository.create(payload);

        if (payload.scope === 'EQUIPO') {
          const session = this.userSessionService.session();
          const appUser = session?.appUser;

          if (session && appUser) {
            try {
              await this.systemNotificationsRepository.create({
                title,
                message: 'La actividad ya está disponible en la agenda operativa.',
                type: 'AGENDA_EQUIPO',
                entity: 'agenda_operativa_equipo',
                entityId: activityId,
                actorId: session.authUid,
                actorName: appUser.name,
                actorRole: appUser.role,
              });
              this.showAgendaFeedback('Actividad creada y notificación enviada al equipo de Sistemas.');
            } catch (notificationError) {
              console.warn('La actividad se guardó, pero no se pudo crear la notificación.', notificationError);
              this.showAgendaFeedback('Actividad creada. La notificación al equipo no pudo enviarse.');
            }
          }
        } else {
          this.showAgendaFeedback('Actividad privada creada correctamente.');
        }
      }

      // El cierre ocurre solo después de que Firestore confirmó la operación.
      // Se libera primero el estado de guardado para no activar el bloqueo de cierre.
      this.isSavingAgendaItem.set(false);
      this.closeAgendaEditor();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error desconocido';
      this.agendaError.set(`No se pudo guardar la actividad. ${message}`);
    } finally {
      this.isSavingAgendaItem.set(false);
    }
  }

  toggleAgendaMoveMode(column: AgendaColumn): void {
    if (!this.canEditAgenda()) return;
    if (this.agendaActionItemId()) {
      return;
    }

    this.agendaMoveColumn.update((activeColumn) => activeColumn === column ? null : column);
    this.agendaDraggingItemId.set('');
    this.agendaDropTargetId.set('');
  }

  isAgendaMoveMode(column: AgendaColumn): boolean {
    return this.agendaMoveColumn() === column;
  }

  startAgendaDrag(event: DragEvent, item: OperationalAgendaItem): void {
    if (!this.isAgendaMoveMode(item.column) || this.agendaActionItemId()) {
      event.preventDefault();
      return;
    }

    event.dataTransfer?.setData('text/plain', item.id);
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
    }
    this.agendaDraggingItemId.set(item.id);
  }

  previewAgendaDrop(event: DragEvent, target: OperationalAgendaItem): void {
    if (!this.isAgendaMoveMode(target.column) || this.agendaDraggingItemId() === target.id) {
      return;
    }

    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'move';
    }
    this.agendaDropTargetId.set(target.id);
  }

  clearAgendaDropPreview(): void {
    this.agendaDropTargetId.set('');
  }

  async dropAgendaItem(event: DragEvent, target: OperationalAgendaItem): Promise<void> {
    if (!this.canEditAgenda()) return;
    event.preventDefault();
    const draggedItemId = this.agendaDraggingItemId();
    const orderedItems = this.agendaItemsForColumn(target.column);
    const draggedItem = orderedItems.find((item) => item.id === draggedItemId);

    this.clearAgendaDropPreview();

    if (!draggedItem || draggedItem.id === target.id || !this.isAgendaMoveMode(target.column)) {
      return;
    }

    const targetElement = event.currentTarget as HTMLElement;
    const targetBounds = targetElement.getBoundingClientRect();
    const insertAfter = event.clientY > targetBounds.top + targetBounds.height / 2;
    const reorderedItems = orderedItems.filter((item) => item.id !== draggedItem.id);
    const targetIndex = reorderedItems.findIndex((item) => item.id === target.id);

    reorderedItems.splice(targetIndex + (insertAfter ? 1 : 0), 0, draggedItem);
    this.agendaActionItemId.set(draggedItem.id);
    this.agendaError.set('');

    try {
      const changed = await this.operationalAgendaRepository.reorder(draggedItem, reorderedItems);

      if (changed) {
        this.showAgendaFeedback('Orden de actividades actualizado correctamente.');
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error desconocido';
      this.agendaError.set(`No se pudo actualizar el orden de la actividad. ${message}`);
    } finally {
      this.agendaActionItemId.set('');
      this.agendaDraggingItemId.set('');
    }
  }

  endAgendaDrag(): void {
    this.agendaDraggingItemId.set('');
    this.clearAgendaDropPreview();
  }

  async advanceAgendaItem(item: OperationalAgendaItem): Promise<void> {
    if (!this.canEditAgenda()) return;
    const nextColumn = this.nextAgendaColumn(item.column);

    if (!nextColumn) {
      return;
    }

    this.agendaActionItemId.set(item.id);
    this.agendaError.set('');

    try {
      await this.operationalAgendaRepository.advance(item, nextColumn);
      this.showAgendaFeedback(`Actividad enviada a ${this.agendaColumnLabel(nextColumn)}.`);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error desconocido';
      this.agendaError.set(`No se pudo actualizar el seguimiento. ${message}`);
    } finally {
      this.agendaActionItemId.set('');
    }
  }

  async deleteAgendaItem(item: OperationalAgendaItem): Promise<void> {
    if (!this.canEditAgenda()) return;
    if (!window.confirm(`¿Eliminar la actividad “${item.title}”? Esta acción no se puede deshacer.`)) {
      return;
    }

    this.agendaActionItemId.set(item.id);
    this.agendaError.set('');

    try {
      await this.operationalAgendaRepository.delete(item);
      this.showAgendaFeedback('Actividad eliminada correctamente.');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error desconocido';
      this.agendaError.set(`No se pudo eliminar la actividad. ${message}`);
    } finally {
      this.agendaActionItemId.set('');
    }
  }

  agendaDueDateLabel(item: OperationalAgendaItem): string {
    return item.dueDate ? `Fecha límite: ${this.formatDisplayDate(item.dueDate)}` : 'Sin fecha límite';
  }

  agendaColumnLabel(column: AgendaColumn): string {
    return this.agendaColumns.find((item) => item.key === column)?.label ?? 'Actividad';
  }

  agendaNoteColorClass(noteColor: AgendaNoteColor | undefined): string {
    return this.agendaNoteColors.find((color) => color.key === noteColor)?.cssClass ?? 'note-yellow';
  }

  ngOnDestroy(): void {
    this.clearAgendaFeedback();
  }

  private emptyAgendaForm(scope: AgendaScope): AgendaForm {
    return {
      scope,
      title: '',
      detail: '',
      column: 'PENDIENTE',
      priority: 'MEDIA',
      noteColor: 'AMARILLO',
      dueDate: '',
    };
  }

  private showAgendaFeedback(message: string): void {
    this.clearAgendaFeedback();
    this.agendaFeedback.set(message);
    this.agendaFeedbackTimeout = setTimeout(() => {
      this.agendaFeedback.set('');
      this.agendaFeedbackTimeout = null;
    }, 5000);
  }

  private clearAgendaFeedback(): void {
    if (this.agendaFeedbackTimeout !== null) {
      clearTimeout(this.agendaFeedbackTimeout);
      this.agendaFeedbackTimeout = null;
    }
    this.agendaFeedback.set('');
  }

  private currentMonthCursor(): string {
    const today = new Date();

    return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
  }

  private dateKey(date: Date): string {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  private currentDateKey(): string {
    return this.dateKey(new Date());
  }

  nextAgendaColumnLabel(item: OperationalAgendaItem): string {
    const nextColumn = this.nextAgendaColumn(item.column);

    return nextColumn ? this.agendaColumnLabel(nextColumn) : 'Lista';
  }

  private nextAgendaColumn(column: AgendaColumn): AgendaColumn | null {
    const currentIndex = this.agendaColumns.findIndex((item) => item.key === column);

    return this.agendaColumns[currentIndex + 1]?.key ?? null;
  }

  private requestStatusLabel(status: SystemRequestStatus): string {
    const labels: Record<SystemRequestStatus, string> = {
      PENDIENTE: 'Pendiente',
      EN_PROCESO: 'En proceso',
      ATENDIDA: 'Atendida',
      CANCELADA:'Cancelada',
      RECHAZADA: 'Rechazada',
    };

    return labels[status];
  }

  private activeCycleHint(activeCycle: AcademicCycle | null): string {
    if (!activeCycle) {
      return 'Pendiente de activar';
    }

    if (!activeCycle.tentativeCaptureCloseAt) {
      return `${activeCycle.status} - sin Cierre de Captura`;
    }

    return `${activeCycle.status} - Cierre de Captura ${this.formatDisplayDate(activeCycle.tentativeCaptureCloseAt)}`;
  }

  formatDisplayDate(value: string): string {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? new Date(`${value}T12:00:00`)
      : new Date(value);

    return new Intl.DateTimeFormat('es-MX', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }).format(date);
  }

  private academicProgramCodesForCurrentUser(): string[] {
    const appUser = this.userSessionService.session()?.appUser;

    if (!appUser) {
      return [];
    }

    const userName = this.normalizeIdentity(appUser.name);
    const userEmail = this.normalizeIdentity(appUser.email);
    const directPrograms = Array.isArray(appUser.assignedPrograms)
      ? appUser.assignedPrograms.map((program) => program.trim().toUpperCase()).filter(Boolean)
      : [];
    const coordinatorPrograms = this.programsRepository.programs()
      .filter((program) => {
        const coordinator = this.normalizeIdentity(program.coordinator);

        return !!coordinator && (coordinator === userName || coordinator === userEmail);
      })
      .map((program) => program.code.trim().toUpperCase())
      .filter(Boolean);

    return Array.from(new Set([...directPrograms, ...coordinatorPrograms]))
      .sort((a, b) => a.localeCompare(b, 'es'));
  }

  private isCustomConsultationRoleForUser(appUser: AppUser | null | undefined): boolean {
    return appUser?.status === 'Activo' && appUser.baseRole === 'CUSTOM' && !Object.values(appUser.permissions ?? {}).includes('EDIT');
  }

  private hasModuleAccess(appUser: AppUser | null | undefined, module: ModuleKey): boolean {
    return hasAccess(appUser, module);
  }

  private normalizeIdentity(value: string): string {
    return value.trim().toLowerCase();
  }

  private normalizeSearchText(value: string): string {
    return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  }

  private greetingForUser(name: string, greetingGender?: string): 'Bienvenida' | 'Bienvenido' {
    if (greetingGender === 'Femenino') {
      return 'Bienvenida';
    }

    if (greetingGender === 'Masculino') {
      return 'Bienvenido';
    }

    const firstName = name.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
    const feminineNames = new Set([
      'lizett',
      'lizet',
      'lizeth',
      'lizbeth',
      'maria',
      'maría',
      'ana',
      'karla',
      'carla',
      'laura',
      'paola',
      'alejandra',
      'guadalupe',
    ]);

    return feminineNames.has(firstName) || firstName.endsWith('a') ? 'Bienvenida' : 'Bienvenido';
  }

  private shortDate(value: string): string {
    if (!value) {
      return 'Sin fecha';
    }

    return new Intl.DateTimeFormat('es-MX', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(value));
  }
}
