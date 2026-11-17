import {R03OperationsService} from '../../../core/data/r03-operations.service';
import {parseCsvDocument, validateCsvStructure} from '../../../core/utils/csv';
import { randomId } from '../../../core/utils/random-id';
import { PreparedTemplateCatalog, R05TemplateCatalogService } from '../../../core/data/r05-template-catalog.service';
import { R05CategoryOperationsService } from '../../../core/data/r05-category-operations.service';
import { CategoryBatch, R05CategoryBatchService } from '../../../core/data/r05-category-batch.service';
import { R05TemplateOperationsService } from '../../../core/data/r05-template-operations.service';
import {httpsCallable} from 'firebase/functions';
import {FIREBASE_FUNCTIONS} from '../../../core/firebase/firebase.tokens';
import {R03BatchService} from '../../../core/data/r03-batch.service';
import {R03OperationNoticeComponent} from '../../../shared/r03-operation-notice.component';
import {R04MoodleReconciliationService} from '../../../core/data/r04-moodle-reconciliation.service';
import { canOpenSystemsInbox, hasAccess, isSystems, hasCapability } from '../../users/data/module-permission.service';
import { CommonModule } from '@angular/common';
import { afterRenderEffect, ChangeDetectorRef, Component, computed, DestroyRef, ElementRef, inject, NgZone, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { UserSessionService } from '../../../core/auth/user-session.service';
import { AcademicAssignment, AssignmentStatus, AssignmentsRepository } from '../../assignments/data/assignments.repository';
import { CyclesRepository } from '../../cycles/data/cycles.repository';
import { NomenclaturesRepository } from '../../nomenclatures/data/nomenclatures.repository';
import { MoodleIdFollowUpTarget } from '../../system-requests/data/moodle-id-follow-up.service';
import { MoodleIdFollowUpDialogComponent, MoodleIdFollowUpOutcome } from '../../system-requests/ui/moodle-id-follow-up-dialog.component';
import { MoodleLoadDeclarationComponent, MoodleLoadRow, MoodleLoadChoice, MoodleLoadOption } from './moodle-load-declaration.component';
import {
  MoodleCatalogStatus,
  MoodleCategoriesRepository,
  MoodleCategory,
  UpsertMoodleCategoryPayload,
} from '../data/moodle-categories.repository';
import {
  MoodleCourseTemplate,
  UpsertMoodleCourseTemplatePayload,
} from '../data/moodle-templates.repository';

type MoodleTab = 'catalogos' | 'lotes';
type MoodleModal = 'categoria' | 'plantilla' | null;
type MoodleBatchMode = 'Escolarizado' | 'Ejecutivo' | 'Virtual' | 'Salud' | 'Posgrados' | 'Especiales' | 'Inglés';
type MoodleBatchView = 'modalidad' | 'plantilla';
const CATEGORY_PAGE_SIZE_OPTIONS = [5, 10, 25];
const MOODLE_BATCH_MODES: MoodleBatchMode[] = ['Escolarizado', 'Ejecutivo', 'Virtual', 'Salud', 'Posgrados', 'Especiales', 'Inglés'];
const HEALTH_PROGRAM_CODES = new Set(['ENF', 'NUT', 'PSIC', 'EECI', 'EEQX', 'MADH']);
const TEMPLATE_BY_SUBJECT_NAME_PROGRAM_CODES = new Set(['EECI', 'EEQX', 'MADH']);
const TEMPLATE_BY_SUBJECT_CODE_PROGRAM_CODES = new Set(['MAYGDCH']);
const SPECIAL_ARCHITECTURE_DEMO_PROGRAM_CODES = new Set(['ARQ', 'LARQ']);
const ENGLISH_PROGRAM_CODES = new Set(['ING', 'ING-FCS']);
const HEALTH_TEXT_MARKERS = ['facultad de ciencias de la salud', 'ciencias de la salud', 'salud'];
const ENGLISH_TEXT_MARKERS = ['ingles', 'inglés'];
const POSTGRADUATE_TEXT_MARKERS = ['maestria', 'especialidad', 'especializacion', 'doctorado', 'posgrado'];
const NURSING_HEALTH_TEMPLATE = 'CURSO_DEMO_ENF';
const NUTRITION_HEALTH_TEMPLATE = 'CURSO_DEMO_NUT';
const HEALTH_SECTION_01_SHARED_TEMPLATE_BY_SUBJECT: Record<string, string> = {
  TALLERDECOMUNICACIONORALYESCRITA: 'PSIC03',
  ANTROPOLOGIASOCIAL: 'PSIC04',
};
const DEFAULT_TEMPLATE_BY_MODE: Partial<Record<MoodleBatchMode, string>> = {
  Escolarizado: 'CURSO_DEMO_ESCOLARIZADO',
};

const MOODLE_PENDING_FIELD_LABELS = new Map([
  ['moodleId', 'ID Moodle por actualizar'],
  ['studentEnrollments', 'Matrícula pendiente'],
  ['teacherMoodleUser', 'Docente pendiente de actualizar'],
  ['teacherName', 'Docente pendiente de actualizar'],
  ['group', 'Grupo base pendiente de actualizar'],
  ['program', 'Programa pendiente de actualizar'],
  ['sharedGroups', 'Grupos compartidos pendientes de actualizar'],
  ['sharedPrograms', 'Programas compartidos pendientes de actualizar'],
]);

type MoodlePendingDetail = { label: string; note?: string; followUp?: MoodleIdFollowUpTarget };

interface CategoryFormState {
  categoryNumber: string;
  programCode: string;
  programName: string;
  status: MoodleCatalogStatus;
}

interface TemplateFormState {
  templateCourse: string;
  modality: string;
  programCode: string;
  status: MoodleCatalogStatus;
}

interface ActorData {
  uid: string;
  name: string;
  role: string;
}

interface TemplateCsvPreviewRow extends UpsertMoodleCourseTemplatePayload {
  rowNumber: number;
}

interface ProgramOption {
  code: string;
  name: string;
  label: string;
}

const SPECIAL_MOODLE_PROGRAM_OPTIONS: ProgramOption[] = [
  {
    code: 'PROPEDEUTICOS_TUP',
    name: 'Propedeuticos TUP',
    label: 'PROPEDEUTICOS_TUP - Propedeuticos TUP',
  },
  {
    code: 'PROPEDEUTICOS_FCS',
    name: 'Propedeuticos Salud',
    label: 'PROPEDEUTICOS_FCS - Propedeuticos Salud',
  },
];

const CATEGORY_PROGRAM_ALIASES: Record<string, string> = {
  PROPEDEUTICOS_SALUD: 'PROPEDEUTICOS_FCS',
};

@Component({
  selector: 'spai-moodle-page',
  imports: [CommonModule, FormsModule, R03OperationNoticeComponent, MoodleIdFollowUpDialogComponent, MoodleLoadDeclarationComponent],
  providers: [
    AssignmentsRepository,
    MoodleCategoriesRepository,
    NomenclaturesRepository,
  ],
  templateUrl: './moodle-page.component.html',
  styleUrl: './moodle-page.component.css',
})
export class MoodlePageComponent {
  readonly refreshR03Query=()=>this.assignmentsRepository.refreshFromServer();
  readonly operations=inject(R03OperationsService);
  readonly batch=inject(R03BatchService);
  readonly categoryOperations=inject(R05CategoryOperationsService);
  readonly categoryBatch=inject(R05CategoryBatchService);
  readonly templateOperations=inject(R05TemplateOperationsService);
  categoryImportBusy = false;
  readonly loadDeclarationRows = signal<MoodleLoadRow[] | null>(null);
  loadDeclarationBusy = false;
  private loadDeclarationGeneration = 0;
  private loadDeclarationAssignments: AcademicAssignment[] = [];
  private loadDeclarationOwner: unknown = null;
  private loadDeclarationCycle = '';
  private readonly r04Functions=inject(FIREBASE_FUNCTIONS);
  readonly restoration=inject(R04MoodleReconciliationService);
  private readonly restoredCourseDialog=viewChild<ElementRef<HTMLDialogElement>>('restoredCourseDialog');
  private readonly pendingChangesDialog=viewChild<ElementRef<HTMLDialogElement>>('pendingChangesDialog');
  private readonly moodleUpdateDialog=viewChild<ElementRef<HTMLDialogElement>>('moodleUpdateDialog');
  private readonly destroyRef = inject(DestroyRef);
  private readonly zone = inject(NgZone);
  private readonly changeDetector = inject(ChangeDetectorRef);
  pendingChanges:{subjectName:string;moodleId:string;details:MoodlePendingDetail[]}|null=null;
  readonly selectedIdFollowUp = signal<MoodleIdFollowUpTarget | null>(null);
  restoredCourse:AcademicAssignment|null=null;
  restoredCourseReference='';
  restoredCourseReason='';
  restoredCourseConfirmed=false;
  restoredCourseUpdateConfirmed=false;
  restoredCourseError='';
  readonly restoredCourseStage = signal<'idle' | 'reconciling' | 'updating'>('idle');
  readonly restorationFlowBusy = computed(() => this.restoredCourseStage() !== 'idle' || this.restoration.busy());
  readonly restorationNotice=signal('');
  readonly restorationReadFailed=signal(false);
  reconciliation:AcademicAssignment|null=null;
  reconciliationReason='';
  reconciliationError='';
  reconciliationBusy=false;
  private readonly assignmentsRepository = inject(AssignmentsRepository);
  private readonly categoriesRepository = inject(MoodleCategoriesRepository);
  private readonly cyclesRepository = inject(CyclesRepository);
  private readonly nomenclaturesRepository = inject(NomenclaturesRepository);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly templateCatalogService = inject(R05TemplateCatalogService);
  private readonly userSessionService = inject(UserSessionService);

  readonly assignments = this.assignmentsRepository.assignments;
  readonly categories = this.categoriesRepository.categories;
  readonly nomenclatures = this.nomenclaturesRepository.nomenclatures;
  readonly templates = this.templateCatalogService.templates;
  readonly categoriesReadError = this.categoriesRepository.categoriesReadError;
  readonly templatesReadError = this.templateCatalogService.readError;
  readonly categoriesReady = this.categoriesRepository.ready;
  readonly templatesReady = this.templateCatalogService.ready;
  readonly categoriesReadState = this.categoriesRepository.readState;
  readonly templatesReadState = this.templateCatalogService.readState;
  readonly categoriesReadMessage = this.categoriesRepository.readMessage;
  readonly templatesReadMessage = this.templateCatalogService.readMessage;
  readonly assignmentsReady = this.assignmentsRepository.ready;
  readonly assignmentsReadMessage = this.assignmentsRepository.readMessage;
  retryCategories(): void { void this.categoriesRepository.refreshFromServer().catch(() => undefined); }
  retryTemplates(): void { void this.templateCatalogService.refreshFromServer().catch(() => undefined); }
  readonly canManageCategories = computed(() => this.categoriesReady() && hasAccess(this.session()?.appUser, 'moodle', true) && hasCapability(this.session()?.appUser, 'MANAGE_MOODLE_TEMPLATES'));
  readonly canManageTemplates = computed(() => this.templatesReady() && hasAccess(this.session()?.appUser, 'moodle', true) && hasCapability(this.session()?.appUser, 'MANAGE_MOODLE_TEMPLATES'));
  readonly canExportBatch = computed(() => hasAccess(this.session()?.appUser, 'moodle') && hasAccess(this.session()?.appUser, 'asignaciones') && this.assignmentsReady() && this.categoriesReady() && this.templatesReady());
  readonly canConfirmBatch = computed(() => this.canExportBatch() && hasAccess(this.session()?.appUser, 'asignaciones', true) && hasAccess(this.session()?.appUser, 'moodle', true) && hasCapability(this.session()?.appUser, 'CONFIRM_MOODLE_UPDATE'));
  readonly canReconcileRestoration = computed(() => this.assignmentsReady() && hasAccess(this.session()?.appUser,'moodle')
    && hasAccess(this.session()?.appUser,'asignaciones') && hasCapability(this.session()?.appUser,'RECONCILE_RESTORED_MOODLE_COURSE'));
  readonly activeCycle = this.cyclesRepository.activeCycle;
  readonly session = this.userSessionService.session;
  readonly canViewIdFollowUp = computed(() => canOpenSystemsInbox(this.session()?.appUser));
  readonly idFollowUpIsCurrent = computed(() => {
    const target = this.selectedIdFollowUp(), cycle = this.activeCycle();
    if (!target || !cycle || cycle.code !== target.cycle || !['Captura', 'Captura cerrada'].includes(cycle.status) || !this.assignmentsReady()) return false;
    const current = this.assignments().find(item => item.id === target.assignmentId)?.moodleIdFollowUp;
    return current?.requestId === target.requestId && current.version === target.version;
  });

  readonly selectedAssignments = signal<string[]>([]);
  private readonly tabParams = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });

  readonly activeTab = computed<MoodleTab>(() => this.tabParams().get('tab') === 'lotes' ? 'lotes' : 'catalogos');
  activeModal: MoodleModal = null;
  editingCategoryId: string | null = null;
  editingTemplateId: string | null = null;
  formMessage = '';
  formMessageType: 'success' | 'error' = 'success';
  csvMessage = '';
  csvMessageType: 'success' | 'error' = 'success';
  templateCsvPreview: TemplateCsvPreviewRow[] = [];
  preparedTemplateCatalog: PreparedTemplateCatalog | null = null;
  private preparedTemplateCatalogExpectedVersion: string | null = null;
  private pendingTemplateOperationId: string | null = null;
  templateCsvErrors: PreparedTemplateCatalog['rows'] = [];
  templateCsvBusy = false;
  private templateCsvGeneration = 0;
  readonly batchSearch = signal('');
  readonly batchStatus = signal<AssignmentStatus | 'TODOS'>('TODOS');
  readonly activeBatchMode = signal<MoodleBatchMode>('Escolarizado');
  readonly batchViewMode = signal<MoodleBatchView>('modalidad');
  readonly activeBatchTemplateType = signal('');
  readonly activeTemplateType = signal('');
  readonly templateSearch = signal('');
  categoryProgramSearch = '';
  categoryProgramPickerOpen = false;
  templateProgramSearch = '';
  templateProgramPickerOpen = false;
  categoryCurrentPage = signal(1);
  templateCurrentPage = signal(1);
  categoryPageSize = 5;
  templatePageSize = 5;
  readonly categoryPageSizeOptions = CATEGORY_PAGE_SIZE_OPTIONS;
  readonly templatePageSizeOptions = CATEGORY_PAGE_SIZE_OPTIONS;
  readonly batchModes = MOODLE_BATCH_MODES;
  readonly templateSelections: Record<string, string> = {};

  categoryForm: CategoryFormState = this.emptyCategoryForm();
  templateForm: TemplateFormState = this.emptyTemplateForm();

  readonly activeCycleCode = computed(() => this.activeCycle()?.code ?? 'Pendiente');
  readonly activeTemplatesCount = computed(() => this.activeTemplates().length);
  readonly pendingBatchCount = computed(() =>
    this.moodleAssignments().filter((assignment) => assignment.status === 'EN_CAPTURA').length,
  );

  activeCycleCloseLabel(): string {
    const closeAt = this.activeCycle()?.tentativeCaptureCloseAt;

    if (!closeAt) {
      return 'Pendiente';
    }

    const date = new Date(`${closeAt}T00:00:00`);
    return Number.isNaN(date.getTime())
      ? closeAt
      : new Intl.DateTimeFormat('es-MX', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
        }).format(date).replace('.', '');
  }

  selectMoodleTab(tab: MoodleTab): void {
    void this.router.navigate(['/moodle'], { queryParams: { tab } });
  }

  readonly canManageMoodle = computed(() => hasAccess(this.session()?.appUser, 'moodle', true) && (hasCapability(this.session()?.appUser, 'MANAGE_MOODLE_TEMPLATES') || hasCapability(this.session()?.appUser, 'CONFIRM_MOODLE_UPDATE')));

  readonly visibleCategories = computed(() =>
    [...this.categories()].sort((first, second) =>
      this.normalizeCategoryProgramAlias(first.programCode)
        .localeCompare(this.normalizeCategoryProgramAlias(second.programCode), 'es', { numeric: true }),
    ),
  );

  readonly paginatedCategories = computed(() => {
    const startIndex = (this.currentCategorySafePage() - 1) * this.categoryPageSize;

    return this.visibleCategories().slice(startIndex, startIndex + this.categoryPageSize);
  });

  readonly programOptions = computed<ProgramOption[]>(() => {
    const optionsByCode = new Map<string, ProgramOption>();

    this.nomenclatures()
      .filter((nomenclature) => nomenclature.status === 'ACTIVA')
      .forEach((nomenclature) => {
        const code = this.normalizeProgramCode(nomenclature.abbreviation || nomenclature.programCode);

        if (!code || optionsByCode.has(code)) {
          return;
        }

        const name = nomenclature.programName.trim();
        optionsByCode.set(code, {
          code,
          name,
          label: name ? `${code} - ${name}` : code,
        });
      });

    const sortedOptions = [...optionsByCode.values()].sort((first, second) =>
      first.code.localeCompare(second.code, 'es', { numeric: true }),
    );

    return [
      ...SPECIAL_MOODLE_PROGRAM_OPTIONS,
      ...sortedOptions.filter((option) =>
        !SPECIAL_MOODLE_PROGRAM_OPTIONS.some((specialOption) => specialOption.code === option.code),
      ),
    ];
  });

  readonly templateProgramOptions = computed<ProgramOption[]>(() =>
    this.programOptions().filter((option) =>
      !SPECIAL_MOODLE_PROGRAM_OPTIONS.some((specialOption) => specialOption.code === option.code),
    ),
  );

  filteredCategoryProgramOptions(): ProgramOption[] {
    const search = this.normalizeSearchText(this.categoryProgramSearch);
    const options = this.programOptions();

    if (!search) {
      return options.slice(0, 8);
    }

    return options
      .filter((option) => this.normalizeSearchText(option.label).includes(search))
      .slice(0, 8);
  }

  filteredTemplateProgramOptions(): ProgramOption[] {
    const search = this.normalizeSearchText(this.templateProgramSearch);
    const options = this.templateProgramOptions();

    if (!search) {
      return options.slice(0, 8);
    }

    return options
      .filter((option) => this.normalizeSearchText(option.label).includes(search))
      .slice(0, 8);
  }

  readonly sortedTemplates = computed(() =>
    [...this.templates()].sort((first, second) =>
      first.modality.localeCompare(second.modality, 'es', { numeric: true })
      || first.templateCourse.localeCompare(second.templateCourse, 'es', { numeric: true }),
    ),
  );

  readonly visibleTemplates = computed(() => {
    const activeType = this.resolvedTemplateType();
    const search = this.normalizeSearchText(this.templateSearch());
    const templatesByType = activeType
      ? this.sortedTemplates().filter((template) => this.templateTypeLabel(template.modality) === activeType)
      : this.sortedTemplates();

    if (!search) {
      return templatesByType;
    }

    return templatesByType.filter((template) => {
      const searchText = this.normalizeSearchText([
        template.templateCourse,
        template.name,
        this.templateTypeLabel(template.modality),
        template.programCode,
        template.programCode ? this.programOptionLabel(template.programCode, template.programCode) : '',
      ].join(' '));

      return searchText.includes(search);
    });
  });

  readonly paginatedTemplates = computed(() => {
    const startIndex = (this.currentTemplateSafePage() - 1) * this.templatePageSize;

    return this.visibleTemplates().slice(startIndex, startIndex + this.templatePageSize);
  });

  readonly activeTemplates = computed(() =>
    this.templates().filter((template) => template.status === 'Activo'),
  );

  readonly templateTypeTabs = computed(() => {
    const summary = new Map<string, number>();

    this.templates().forEach((template) => {
      const label = this.templateTypeLabel(template.modality);
      summary.set(label, (summary.get(label) ?? 0) + 1);
    });

    const typeTabs = [...summary.entries()]
      .map(([label, count]) => ({ label, count }))
      .sort((first, second) => first.label.localeCompare(second.label, 'es', { numeric: true }));

    return typeTabs;
  });

  readonly resolvedTemplateType = computed(() => {
    const activeType = this.activeTemplateType();
    const tabs = this.templateTypeTabs();

    if (tabs.some((tab) => tab.label === activeType)) {
      return activeType;
    }

    return tabs[0]?.label ?? '';
  });

  readonly moodleAssignments = computed(() => {
    const activeCycle = this.activeCycle();

    if (!activeCycle) {
      return [];
    }

    const search = this.normalizeSearchText(this.batchSearch());
    const selectedStatus = this.batchStatus();

    return this.assignments()
      .filter((assignment) => assignment.cycle === activeCycle.code)
      .filter((assignment) => !assignment.sourceAssignmentId)
      .filter((assignment) => this.assignmentMatchesActiveBatchView(assignment))
      .filter((assignment) => selectedStatus === 'TODOS' || this.assignmentMatchesStatusGroup(assignment, selectedStatus))
      .filter((assignment) => {
        if (!search) {
          return true;
        }

        return this.normalizeSearchText([
          assignment.moodleId,
          assignment.subjectName,
          assignment.teacherName,
          assignment.teacherMoodleUser,
          assignment.program,
          assignment.group,
          assignment.sharedGroups?.join(' '),
          assignment.studentEnrollments,
        ].join(' ')).includes(search);
      })
      .sort((first, second) =>
        first.program.localeCompare(second.program, 'es', { numeric: true })
        || first.group.localeCompare(second.group, 'es', { numeric: true })
        || first.subjectName.localeCompare(second.subjectName, 'es'),
      );
  });

  /** The exact rows that will be exported with the active batch filters. */
  readonly selectedMoodleAssignments = computed(() => {
    const selectedIds = new Set(this.selectedAssignments());

    return this.moodleAssignments().filter((assignment) => selectedIds.has(assignment.id)&&!assignment.moodleRetirement?.requiresReconciliation);
  });

  readonly selectedMoodleAssignmentCount = computed(() => this.selectedMoodleAssignments().length);

  readonly currentCycleMoodleAssignments = computed(() => {
    const activeCycle = this.activeCycle();

    if (!activeCycle) {
      return [];
    }

    return this.assignments()
      .filter((assignment) => assignment.cycle === activeCycle.code)
      .filter((assignment) => !assignment.sourceAssignmentId);
  });

  readonly loadedMoodleAssignments = computed(() =>
    this.currentCycleMoodleAssignments()
      .filter((assignment) => {
        const lifecycle = assignment as unknown as Record<string, unknown>;
        const status = String(
          lifecycle['status'] ??
            lifecycle['assignmentStatus'] ??
            lifecycle['lifecycleStatus'] ??
            '',
        )
          .trim()
          .toUpperCase();

        return (
          lifecycle['active'] !== false &&
          lifecycle['isActive'] !== false &&
          lifecycle['deleted'] !== true &&
          lifecycle['isDeleted'] !== true &&
          lifecycle['deletedAt'] == null &&
          lifecycle['removedAt'] == null &&
          lifecycle['archived'] !== true &&
          lifecycle['archivedAt'] == null &&
          !['ELIMINADA', 'ELIMINADO', 'BORRADA', 'BORRADO', 'INACTIVA', 'INACTIVO'].includes(status)
        );
      })
      .filter((assignment) => this.isLoadedInMoodle(assignment)),
  );

  readonly batchModeSummary = computed(() =>
    this.batchModes.map((mode) => ({
      mode,
      count: this.loadedMoodleAssignments().filter((assignment) => this.assignmentBatchMode(assignment) === mode).length,
    })),
  );

  readonly batchModeTabs = computed(() =>
    this.batchModes.map((mode) => ({
      mode,
      count: this.currentCycleMoodleAssignments().filter((assignment) => this.assignmentBatchMode(assignment) === mode).length,
    })),
  );

  readonly batchTemplateTypeTabs = computed(() => {
    const summary = new Map<string, number>();

    this.currentCycleMoodleAssignments().forEach((assignment) => {
      const label = this.assignmentTemplateType(assignment);
      summary.set(label, (summary.get(label) ?? 0) + 1);
    });

    return [...summary.entries()]
      .map(([label, count]) => ({ label, count }))
      .sort((first, second) => first.label.localeCompare(second.label, 'es', { numeric: true }));
  });

  readonly resolvedBatchTemplateType = computed(() => {
    const activeType = this.activeBatchTemplateType();
    const tabs = this.batchTemplateTypeTabs();

    if (tabs.some((tab) => tab.label === activeType)) {
      return activeType;
    }

    return tabs[0]?.label ?? '';
  });

  readonly batchTemplateTypeSummary = computed(() =>
    this.batchTemplateTypeTabs().map((tab) => ({
      label: tab.label,
      count: this.loadedMoodleAssignments().filter((assignment) => this.assignmentTemplateType(assignment) === tab.label).length,
    })),
  );

  selectBatchMode(mode: MoodleBatchMode): void {
    this.activeBatchMode.set(mode);
  }

  selectBatchTemplateType(type: string): void {
    this.activeBatchTemplateType.set(type);
  }

  selectTemplateType(type: string): void {
    this.activeTemplateType.set(type);
    this.templateCurrentPage.set(1);
  }

  selectTemplateTypeFromEvent(event: Event): void {
    this.selectTemplateType((event.target as HTMLSelectElement).value);
  }

  selectTemplateTypeFromPicker(type: string, picker: HTMLDetailsElement): void {
    this.selectTemplateType(type);
    picker.open = false;
  }

  updateTemplateSearch(value: string): void {
    this.templateSearch.set(value);
    this.templateCurrentPage.set(1);
  }

  clearTemplateSearch(): void {
    this.templateSearch.set('');
    this.templateCurrentPage.set(1);
  }

  toggleBatchViewMode(): void {
    this.batchViewMode.set(this.batchViewMode() === 'modalidad' ? 'plantilla' : 'modalidad');
    this.selectedAssignments.set([]);
  }

  batchViewToggleLabel(): string {
    return this.batchViewMode() === 'modalidad'
      ? 'Vista por plantilla'
      : 'Vista por modalidad';
  }

  batchEmptyLabel(): string {
    return this.batchViewMode() === 'modalidad'
      ? this.activeBatchMode()
      : (this.resolvedBatchTemplateType() || 'tipo de plantilla');
  }


  openCategoryModal(category?: MoodleCategory): void {
    if (!this.canManageCategories()) return;
    this.dismissMessages();
    this.activeModal = 'categoria';
    this.editingCategoryId = category?.id ?? null;
    this.categoryForm = category
      ? {
          categoryNumber: category.categoryNumber,
          programCode: category.programCode,
          programName: category.programName,
          status: category.status,
        }
      : this.emptyCategoryForm();
    this.categoryProgramSearch = category
      ? this.programOptionLabel(category.programCode, category.programName)
      : '';
    this.categoryProgramPickerOpen = false;
  }

  openTemplateModal(template?: MoodleCourseTemplate): void {
    if (!this.canManageTemplates()) return;
    this.dismissMessages();
    this.activeModal = 'plantilla';
    this.editingTemplateId = template?.id ?? null;
    this.templateForm = template
      ? {
          templateCourse: template.templateCourse,
          modality: template.modality,
          programCode: template.programCode,
          status: template.status,
        }
      : this.emptyTemplateForm();
    this.templateProgramSearch = template && this.isProgramTemplate(template.modality)
      ? this.programOptionLabel(template.programCode, template.programCode)
      : '';
    this.templateProgramPickerOpen = false;
  }

  closeModal(): void {
    this.activeModal = null;
    this.editingCategoryId = null;
    this.editingTemplateId = null;
    this.categoryProgramPickerOpen = false;
    this.templateProgramPickerOpen = false;
  }

  updateCategoryProgramSearch(value: string): void {
    this.categoryProgramSearch = value;
    const match = this.findProgramOption(value);

    this.categoryForm.programCode = match?.code ?? this.normalizeProgramCode(value.split('-')[0] ?? value);
    this.categoryForm.programName = match?.name ?? '';
    this.categoryProgramPickerOpen = true;
  }

  selectCategoryProgram(option: ProgramOption): void {
    this.categoryForm.programCode = option.code;
    this.categoryForm.programName = option.name;
    this.categoryProgramSearch = option.label;
    this.categoryProgramPickerOpen = false;
  }

  toggleCategoryProgramPicker(): void {
    this.categoryProgramPickerOpen = !this.categoryProgramPickerOpen;
  }

  updateTemplateType(value: string): void {
    this.templateForm.modality = value;

    if (!this.isProgramTemplate(value)) {
      this.templateForm.programCode = '';
      this.templateProgramSearch = '';
      this.templateProgramPickerOpen = false;
    }
  }

  updateTemplateProgramSearch(value: string): void {
    this.templateProgramSearch = value;
    const match = this.findTemplateProgramOption(value);

    this.templateForm.programCode = match?.code ?? this.normalizeProgramCode(value.split('-')[0] ?? value);
    this.templateProgramPickerOpen = true;
  }

  selectTemplateProgram(option: ProgramOption): void {
    this.templateForm.programCode = option.code;
    this.templateProgramSearch = option.label;
    this.templateProgramPickerOpen = false;
  }

  toggleTemplateProgramPicker(): void {
    this.templateProgramPickerOpen = !this.templateProgramPickerOpen;
  }

  selectCategoryPageSize(event: Event): void {
    this.categoryPageSize = Number((event.target as HTMLSelectElement).value) || 5;
    this.categoryCurrentPage.set(1);
  }

  goToPreviousCategoryPage(): void {
    this.categoryCurrentPage.set(Math.max(1, this.currentCategorySafePage() - 1));
  }

  goToNextCategoryPage(): void {
    this.categoryCurrentPage.set(Math.min(this.totalCategoryPages(), this.currentCategorySafePage() + 1));
  }

  selectTemplatePageSize(event: Event): void {
    this.templatePageSize = Number((event.target as HTMLSelectElement).value) || 5;
    this.templateCurrentPage.set(1);
  }

  goToPreviousTemplatePage(): void {
    this.templateCurrentPage.set(Math.max(1, this.currentTemplateSafePage() - 1));
  }

  goToNextTemplatePage(): void {
    this.templateCurrentPage.set(Math.min(this.totalTemplatePages(), this.currentTemplateSafePage() + 1));
  }

  totalCategoryPages(): number {
    return Math.max(1, Math.ceil(this.visibleCategories().length / this.categoryPageSize));
  }

  totalTemplatePages(): number {
    return Math.max(1, Math.ceil(this.visibleTemplates().length / this.templatePageSize));
  }

  currentCategorySafePage(): number {
    return Math.min(this.categoryCurrentPage(), this.totalCategoryPages());
  }

  currentTemplateSafePage(): number {
    return Math.min(this.templateCurrentPage(), this.totalTemplatePages());
  }

  categoryPaginationStart(): number {
    const total = this.visibleCategories().length;

    if (!total) {
      return 0;
    }

    return (this.currentCategorySafePage() - 1) * this.categoryPageSize + 1;
  }

  categoryPaginationEnd(): number {
    return Math.min(this.currentCategorySafePage() * this.categoryPageSize, this.visibleCategories().length);
  }

  templatePaginationStart(): number {
    const total = this.visibleTemplates().length;

    if (!total) {
      return 0;
    }

    return (this.currentTemplateSafePage() - 1) * this.templatePageSize + 1;
  }

  templatePaginationEnd(): number {
    return Math.min(this.currentTemplateSafePage() * this.templatePageSize, this.visibleTemplates().length);
  }

  closeCategoryProgramPickerSoon(): void {
    window.setTimeout(() => {
      this.categoryProgramPickerOpen = false;
    }, 120);
  }

  closeTemplateProgramPickerSoon(): void {
    window.setTimeout(() => {
      this.templateProgramPickerOpen = false;
    }, 120);
  }

  async saveCategory(): Promise<void> {
    if (!this.canManageCategories()) return;
    const actor = this.actorData();

    if (!actor || !this.canManageMoodle()) {
      this.showMessage('No tienes permisos para administrar categorias Moodle.', 'error');
      return;
    }

    const selectedProgram = this.findProgramOption(this.categoryForm.programCode || this.categoryProgramSearch);
    const programCode = selectedProgram?.code ?? this.normalizeProgramCode(this.categoryForm.programCode);
    const programName = selectedProgram?.name ?? (this.categoryForm.programName.trim() || programCode);
    const categoryNumber = this.categoryForm.categoryNumber.trim();

    if (!categoryNumber || !programCode) {
      this.showMessage('Captura numero de categoria y programa.', 'error');
      return;
    }

    try {
      const currentCategory = this.categories().find((category) => category.id === this.editingCategoryId);
      const addsProgramToSameCategory = !!currentCategory
        && currentCategory.categoryNumber.trim() === categoryNumber
        && this.normalizeProgramCode(currentCategory.programCode) !== programCode;
      const categoryIdToUpdate = addsProgramToSameCategory ? null : this.editingCategoryId;

      await this.categoriesRepository.upsertCategory({
        ...this.categoryForm,
        categoryNumber,
        programCode,
        programName,
        status: 'Activo',
        ...actor,
        createdBy: actor.uid,
        createdByName: actor.name,
        createdByRole: actor.role,
      }, categoryIdToUpdate);
      this.closeModal();
      this.showMessage(
        addsProgramToSameCategory
          ? 'Programa agregado a la categoria Moodle correctamente.'
          : 'Categoria Moodle guardada correctamente.',
        'success',
      );
    } catch (error) {
      this.showMessage(`No se pudo guardar la categoria. ${this.errorMessage(error)}`, 'error');
    }
  }

  async saveTemplate(): Promise<void> {
    if (!this.canManageTemplates()) return;
    const actor = this.actorData();

    if (!actor || !this.canManageMoodle()) {
      this.showMessage('No tienes permisos para administrar plantillas Moodle.', 'error');
      return;
    }
    if (this.templateCatalogService.versioned()) {
      this.showMessage('El catálogo activo se administra por versiones. Carga un CSV completo para preparar su reemplazo.', 'error');
      return;
    }

    if (!this.templateForm.templateCourse.trim() || !this.templateForm.modality.trim()) {
      this.showMessage('Captura nombre corto Moodle y tipo de plantilla.', 'error');
      return;
    }

    const templateMatches = this.filteredTemplateProgramOptions();
    const selectedProgram = this.isProgramTemplate(this.templateForm.modality)
      ? this.findTemplateProgramOption(this.templateForm.programCode || this.templateProgramSearch)
        ?? (templateMatches.length === 1 ? templateMatches[0] : null)
      : null;
    const programCode = selectedProgram?.code ?? '';

    if (this.isProgramTemplate(this.templateForm.modality) && !programCode) {
      this.showMessage('Selecciona el programa al que pertenece la plantilla.', 'error');
      return;
    }

    try {
      const current=this.editingTemplateId?this.templates().find(template=>template.id===this.editingTemplateId):undefined;
      if(this.editingTemplateId&&!current)throw Error('La plantilla ya no está disponible. Actualiza el catálogo.');
      await this.templateOperations.save({
        ...(current?{id:current.id,expectedUpdatedAt:current.updatedAt}:{}),
        templateCourse:this.templateForm.templateCourse,
        name: this.templateForm.templateCourse,
        modality: this.normalizeTemplateType(this.templateForm.modality),
        programCode: this.isProgramTemplate(this.templateForm.modality) ? programCode : '',
        status:this.templateForm.status,
      });
      this.closeModal();
      this.showMessage('Plantilla de curso guardada correctamente.', 'success');
    } catch (error) {
      this.showMessage(`No se pudo guardar la plantilla. ${this.errorMessage(error)}`, 'error');
    }
  }

  async deleteCategory(category: MoodleCategory): Promise<void> {
    if (!this.canManageCategories()) return;
    if (!this.canManageMoodle()) {
      this.showMessage('No tienes permisos para eliminar categorias Moodle.', 'error');
      return;
    }
    try {
      await this.categoriesRepository.deleteCategory(category);
      this.showMessage('Categoria Moodle eliminada correctamente.', 'success');
    } catch (error) {
      this.showMessage(`No se pudo eliminar la categoria. ${this.errorMessage(error)}`, 'error');
    }
  }

  async retryCategoryOperation(): Promise<void> {
    if (!this.categoryOperations.pending()) return;
    try {
      await this.categoryOperations.retry();
    } catch (error) { this.showMessage(`No se pudo aclarar la operación de categoría. ${this.errorMessage(error)}`, 'error'); return; }
    try { await this.categoriesRepository.refreshFromServer(); this.showMessage('Operación de categoría confirmada y catálogo actualizado.', 'success'); }
    catch { this.showMessage('Operación confirmada; no se pudo actualizar la consulta. Actualiza la vista y no repitas la operación.', 'error'); }
  }

  categoryBatchLabel(state:string):string{return ({VALIDANDO:'En validación',LISTO:'Validado',EJECUTANDO:'En proceso',COMPLETADO:'Completado',RECHAZADO:'Rechazado',DETENIDO:'Detenido'} as Record<string,string>)[state]||'Requiere revisión';}
  refreshCategoryBatches():void{void this.categoryBatch.refresh().catch(()=>undefined);}
  async resumeCategoryBatch(batchId:string):Promise<void>{
    if(this.categoryOperations.pending()||this.categoryOperations.journalError()){
      this.showCsvMessage('Aclara primero el intento individual de categoría.','error');return;
    }
    try{this.reportCategoryBatch(await this.categoryBatch.run(batchId));}
    catch(error){this.showCsvMessage(`No se pudo confirmar el avance. Consulta los lotes y reanuda el mismo folio. ${this.errorMessage(error)}`,'error');}
  }
  private reportCategoryBatch(batch:CategoryBatch):void{
    const confirmed=batch.results.map(item=>batch.rows[item.index]?.rowNumber).filter((value):value is number=>value!==undefined);
    if(batch.state==='COMPLETADO')this.showCsvMessage(`Se cargaron ${batch.total} categoria(s) Moodle. Filas confirmadas: ${confirmed.join(', ')}.`, 'success');
    else if(batch.state==='RECHAZADO'&&batch.failure)this.showCsvMessage(`Fila ${batch.rows[batch.failure.index].rowNumber}: ${batch.failure.message}. No se modificaron las categorías.`, 'error');
    else if(batch.state==='DETENIDO'&&batch.failure){
      const pending=batch.rows.slice(batch.next+1).map(row=>row.rowNumber);
      this.showCsvMessage(`Importación detenida. Filas confirmadas: ${confirmed.join(', ')||'ninguna'}. Fila ${batch.rows[batch.failure.index].rowNumber}: ${batch.failure.message}. Filas no intentadas: ${pending.join(', ')||'ninguna'}.`, 'error');
    }
  }

  async deleteTemplate(template: MoodleCourseTemplate): Promise<void> {
    if (!this.canManageTemplates()) return;
    if (!this.canManageMoodle()) {
      this.showMessage('No tienes permisos para eliminar plantillas Moodle.', 'error');
      return;
    }
    if (this.templateCatalogService.versioned()) {
      this.showMessage('El catálogo activo se conserva por versión. Prepara un catálogo nuevo sin esta plantilla.', 'error');
      return;
    }
    this.showMessage(`El retiro físico de ${template.templateCourse} no está habilitado en esta etapa. Usa la edición controlada cuando corresponda.`, 'error');
  }

  async retryTemplateOperation():Promise<void>{
    if(!this.templateOperations.pending())return;
    try{await this.templateOperations.retry();}
    catch(error){this.showMessage(`No se pudo aclarar el intento de plantilla. ${this.errorMessage(error)}`,'error');return;}
    try{await this.templateCatalogService.refreshFromServer();this.showMessage('Operación de plantilla confirmada y catálogo actualizado.','success');}
    catch{this.showMessage('Operación confirmada; no se pudo actualizar la consulta. Actualiza la vista y no repitas la operación.','error');}
  }

  importCategoriesCsv(event: Event): void {
    if (!this.canManageCategories()) return;
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];

    if (!file) {
      return;
    }

    void this.readCsvFile(file)
      .then((rows) => this.saveCategoryRows(rows))
      .catch((error) => {
        this.showCsvMessage(`No se pudo leer el CSV. ${this.errorMessage(error)}`, 'error');
      })
      .finally(() => {
        input.value = '';
      });
  }

  downloadCategoriesTemplate(): void {
    const rows = [
      ['categoria', 'programa', 'nombre_programa', 'estado'],
      ['72', 'EECI', 'Especialidad en Enfermeria en Cuidados Intensivos', 'Activo'],
    ];
    const csvContent = rows
      .map((row) => row.map((value) => this.escapeCsvValue(value)).join(','))
      .join('\n');

    this.downloadTextFile(`${csvContent}\n`, 'plantilla-categorias-moodle.csv', 'text/csv;charset=utf-8;');
  }

  downloadTemplatesTemplate(): void {
    const rows = [
      ['nombre_corto_moodle', 'tipo', 'programa'],
      ['CURSO_DEMO_ESCOLARIZADO', 'Demo', ''],
      ['AX0101_PERTENENCIA_INSTITUCIONAL_Y_VALORES_UNIVERSITARIOS', 'Axiologica-Generica', ''],
      ['DGD01', 'Por programa', 'DIGRAF'],
    ];
    const csvContent = rows
      .map((row) => row.map((value) => this.escapeCsvValue(value)).join(','))
      .join('\n');

    this.downloadTextFile(`\uFEFF${csvContent}\n`, 'plantilla-plantillas-curso-moodle.csv', 'text/csv;charset=utf-8;');
  }

  importTemplatesCsv(event: Event): void {
    if (!this.canManageTemplates()) return;
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];

    if (!file) {
      return;
    }

    const generation = ++this.templateCsvGeneration;
    this.templateCsvPreview = [];
    this.preparedTemplateCatalog = null;
    this.preparedTemplateCatalogExpectedVersion = null;
    this.pendingTemplateOperationId = null;
    this.templateCsvErrors = [];

    void this.readCsvFile(file)
      .then((rows) => { if (generation === this.templateCsvGeneration) this.prepareTemplateCsvPreview(rows); })
      .catch((error) => {
        if (generation !== this.templateCsvGeneration) return;
        this.templateCsvPreview = [];
        this.showCsvMessage(`No se pudo leer el CSV. ${this.errorMessage(error)}`, 'error');
      })
      .finally(() => {
        input.value = '';
      });
  }

  cancelTemplateCsvPreview(): void {
    this.templateCsvGeneration++;
    this.templateCsvPreview = [];
    this.preparedTemplateCatalog = null;
    this.preparedTemplateCatalogExpectedVersion = null;
    this.pendingTemplateOperationId = null;
    this.templateCsvErrors = [];
    this.csvMessage = '';
  }

  templateCsvPreviewSample(): TemplateCsvPreviewRow[] {
    return this.templateCsvPreview.slice(0, 8);
  }

  async confirmTemplateCsvImport(): Promise<void> {
    if (!this.canManageTemplates() || this.templateCsvBusy) return;
    if (!this.templateCsvPreview.length) {
      return;
    }

    const generation = this.templateCsvGeneration;
    const activating = this.preparedTemplateCatalog !== null;
    this.templateCsvBusy = true;
    try {
      if (!this.preparedTemplateCatalog) {
        const expectedVersion = this.templateCatalogService.activeVersionId();
        this.templateCsvErrors = [];
        this.pendingTemplateOperationId ??= randomId();
        const prepared = await this.templateCatalogService.prepare(this.templateCsvPreview.map(({ createdBy: _createdBy, createdByName: _createdByName, createdByRole: _createdByRole, ...payload }) => payload), this.pendingTemplateOperationId);
        if (generation !== this.templateCsvGeneration) return;
        if (prepared.state !== 'PREPARADO') {
          this.pendingTemplateOperationId = null;
          this.templateCsvErrors = prepared.rows.filter(row => row.errors.length);
          this.showCsvMessage(`El lote tiene ${prepared.errorCount} fila(s) con error. Corrige el CSV antes de reemplazar el catálogo.`, 'error');
          return;
        }
        await this.templateCatalogService.verify(prepared.lotId);
        if (generation !== this.templateCsvGeneration) return;
        this.preparedTemplateCatalog = prepared;
        this.preparedTemplateCatalogExpectedVersion = expectedVersion;
        this.showCsvMessage(`Lote verificado: ${prepared.rowCount} plantilla(s). Confirma el reemplazo del catálogo activo.`, 'success');
        return;
      }

      await this.templateCatalogService.activate(this.preparedTemplateCatalog.lotId, this.preparedTemplateCatalogExpectedVersion);
      if (generation !== this.templateCsvGeneration) return;
      const firstTemplateType = this.templateCsvPreview[0]?.modality;
      if (firstTemplateType) this.activeTemplateType.set(this.templateTypeLabel(firstTemplateType));
      this.templateCurrentPage.set(1);
      this.templateCsvPreview = [];
      this.preparedTemplateCatalog = null;
      this.preparedTemplateCatalogExpectedVersion = null;
      this.pendingTemplateOperationId = null;
      this.showCsvMessage('Catálogo de plantillas reemplazado de forma atómica.', 'success');
    } catch (error) {
      if (generation === this.templateCsvGeneration) {
        this.preparedTemplateCatalog = null;
        this.preparedTemplateCatalogExpectedVersion = null;
        if (activating) this.pendingTemplateOperationId = null;
        this.showCsvMessage(`No se pudo cargar el CSV. ${this.errorMessage(error)}`, 'error');
      }
    } finally {
      this.templateCsvBusy = false;
    }
  }

  updateBatchSearch(value: string): void {
    this.batchSearch.set(value);
  }

  updateBatchStatus(value: string): void {
    this.batchStatus.set(value as AssignmentStatus | 'TODOS');
  }

  updateTemplateSelection(assignmentId: string, templateId: string): void {
    this.templateSelections[assignmentId] = templateId;
  }

  isAssignmentSelected(assignmentId: string): boolean {
    return this.selectedAssignments().includes(assignmentId);
  }

  async toggleAssignment(assignmentId: string): Promise<void> {
    const current = this.selectedAssignments();

    if (current.includes(assignmentId)) {
      this.selectedAssignments.set(current.filter((id) => id !== assignmentId));
      return;
    }

    const assignment = this.moodleAssignments().find((item) => item.id === assignmentId);

    if (!assignment || assignment.moodleRetirement?.requiresReconciliation) {
      this.showMessage('No se encontro la asignacion seleccionada.', 'error');
      return;
    }

    const selectedIds = await this.sendAssignmentsToReview([assignment]);

    if (selectedIds.includes(assignmentId)) {
      this.selectedAssignments.set([...current, assignmentId]);
    }
  }

  async toggleVisibleAssignments(): Promise<void> {
    const visibleAssignments = this.moodleAssignments().filter(a=>!a.moodleRetirement?.requiresReconciliation);
    const visibleIds = visibleAssignments.map((assignment) => assignment.id);
    const current = this.selectedAssignments();
    const hasAllVisible = visibleIds.every((id) => current.includes(id));

    if (hasAllVisible) {
      this.selectedAssignments.set(current.filter((id) => !visibleIds.includes(id)));
      return;
    }

    const assignmentsToSelect = visibleAssignments.filter((assignment) => !current.includes(assignment.id));
    const selectedIds = await this.sendAssignmentsToReview(assignmentsToSelect);
    this.selectedAssignments.set(Array.from(new Set([...current, ...selectedIds])));
  }

  private exportContextStillCurrent(selected = false): () => boolean {
    const owner = this.session();
    const cycle = this.activeCycleCode();
    const templateVersion = this.templateCatalogService.activeVersionId();
    const templates = this.templates();
    const categories = this.categories();
    const ids = selected ? [...this.selectedAssignments()].sort().join('\u001f') : null;
    return () => {
      if (this.destroyRef.destroyed) return false;
      if (owner !== this.session() || cycle !== this.activeCycleCode() || !this.canExportBatch()
        || templateVersion !== this.templateCatalogService.activeVersionId() || templates !== this.templates() || categories !== this.categories()
        || (ids !== null && ids !== [...this.selectedAssignments()].sort().join('\u001f'))) {
        this.showMessage('No se generó el archivo: cambió la sesión, el ciclo o la selección. Revisa los datos y vuelve a solicitarlo.', 'error');
        return false;
      }
      return true;
    };
  }

  async exportSelectedCsv(): Promise<void> {
    if (!this.canExportBatch()) return;
    const current = this.exportContextStillCurrent(true);
    let selectedRows = this.selectedMoodleAssignments();
    try{const response=await httpsCallable<unknown,{rows:AcademicAssignment[]}>(this.r04Functions,'r04ExportCheck',{timeout:15000})({ids:selectedRows.map(x=>x.id),cycle:this.activeCycleCode()});selectedRows=response.data.rows;}
    catch(e){this.showMessage('No se generó el CSV: '+String((e as Error).message),'error');return;}
    if (!current()) return;

    if (!selectedRows.length) {
      this.showMessage('Selecciona al menos una asignacion para generar el CSV.', 'error');
      return;
    }

    const missingConfig = selectedRows.filter((assignment) => {
      return !this.categoryForAssignment(assignment) || !this.templateForAssignment(assignment);
    });

    if (missingConfig.length) {
      this.showMessage('Hay asignaciones seleccionadas sin categoria o plantilla Moodle.', 'error');
      return;
    }

    const csvRows = [
      ['shortname', 'fullname', 'category', 'templatecourse'],
      ...selectedRows.map((assignment) => {
        const template = this.templateForAssignment(assignment);

        return [
          this.moodleShortname(assignment),
          this.moodleFullname(assignment),
          this.categoryForAssignment(assignment)?.categoryNumber ?? '',
          template?.templateCourse ?? '',
        ];
      }),
    ];
    const csvContent = csvRows
      .map((row) => row.map((value) => this.escapeCsvValue(value)).join(','))
      .join('\n');

    // Keep the exact request for a possible lost response; never create a
    // second preparation merely because the first response was interrupted.
    const uid = this.session()?.authUid;
    if (!uid) { this.showMessage('No se pudo verificar la sesión para preparar el CSV.', 'error'); return; }
    const storageKey = `spai-r05-template-export-${uid}`;
    const selection = selectedRows.map(row => row.id).sort();
    const cycle = this.activeCycleCode();
    const version = this.templateCatalogService.activeVersionId();
    type ExportRequest = { operationId: string; cycle: string; activeVersionId: string | null;
      items: Array<{ assignmentId: string; revision: number; templateId: string; templateCourse: string; templateName: string }> };
    type PendingExport = { uid: string; selection: string[]; csv: string; request: ExportRequest };
    let pending: PendingExport;
    try {
      const saved = sessionStorage.getItem(storageKey);
      if (saved) {
        pending = JSON.parse(saved) as PendingExport;
        if (pending.uid !== uid || pending.request?.cycle !== cycle || pending.request.activeVersionId !== version
          || JSON.stringify(pending.selection) !== JSON.stringify(selection) || pending.csv !== csvContent) {
          try {
            const cancelled = await httpsCallable<{ action: string; operationId: string }, { state: string; operationId: string }>(
              this.r04Functions, 'r05TemplateExport', { timeout: 30000 })({ action: 'cancel', operationId: pending.request.operationId });
            if (!['CANCELADO', 'LISTO'].includes(cancelled.data.state) || cancelled.data.operationId !== pending.request.operationId) throw new Error('Sin confirmación.');
            sessionStorage.removeItem(storageKey);
            this.showMessage('Se aclaró la preparación anterior. Vuelve a solicitar el CSV con la selección actual.', 'error');
          } catch {
            this.showMessage('No se pudo aclarar la preparación anterior. Reintenta antes de iniciar otra exportación.', 'error');
          }
          return;
        }
      } else {
        const request: ExportRequest = { operationId: randomId(), cycle, activeVersionId: version,
          items: selectedRows.map(assignment => {
            const template = this.templateForAssignment(assignment)!;
            return { assignmentId: assignment.id, revision: assignment.revision ?? 0, templateId: template.id,
              templateCourse: template.templateCourse, templateName: template.name };
          }) };
        pending = { uid, selection, csv: csvContent, request };
        sessionStorage.setItem(storageKey, JSON.stringify(pending));
      }
    } catch {
      this.showMessage('No se pudo conservar el intento de exportación en esta pestaña. No se generó el CSV.', 'error');
      return;
    }
    try {
      const response = await httpsCallable<ExportRequest, { state: string; operationId: string; rowCount: number }>(
        this.r04Functions, 'r05TemplateExport', { timeout: 120000 })(pending.request);
      if (response.data.state !== 'LISTO' || response.data.operationId !== pending.request.operationId
        || response.data.rowCount !== selectedRows.length) throw new Error('La preparación no quedó confirmada.');
      sessionStorage.removeItem(storageKey);
    } catch (error) {
      const code = String((error as { code?: string }).code || '');
      if (code && !/unavailable|deadline|internal|network|unknown/.test(code)) {
        try {
          const cancelled = await httpsCallable<{ action: string; operationId: string }, { state: string; operationId: string }>(
            this.r04Functions, 'r05TemplateExport', { timeout: 30000 })({ action: 'cancel', operationId: pending.request.operationId });
          if (['CANCELADO', 'LISTO'].includes(cancelled.data.state) && cancelled.data.operationId === pending.request.operationId) {
            sessionStorage.removeItem(storageKey);
          }
        } catch { /* conserva el identificador hasta aclarar el intento */ }
      }
      this.showMessage('No se generó el CSV. La preparación puede requerir revisión; reintenta la misma selección si el resultado es incierto. '
        + this.errorMessage(error), 'error');
      return;
    }
    if (!current()) return;
    if (selectedRows.some((assignment, index) => {
      const template = this.templateForAssignment(assignment);
      return template?.id !== pending.request.items[index].templateId
        || template?.templateCourse !== pending.request.items[index].templateCourse
        || template?.name !== pending.request.items[index].templateName
        || this.categoryForAssignment(assignment)?.categoryNumber !== csvRows[index + 1][2];
    })) {
      this.showMessage('No se generó el CSV: cambió una plantilla o categoría durante la preparación. Revísalas y vuelve a solicitarlo.', 'error');
      return;
    }
    this.downloadTextFile(`\uFEFF${csvContent}\n`, `moodle-cursos-${this.activeCycleCode()}.csv`, 'text/csv;charset=utf-8;');
    this.showMessage('CSV Moodle generado correctamente.', 'success');
  }

  async exportGroupEnrollmentCsv(): Promise<void> {
    if (!this.canExportBatch()) return;
    const current = this.exportContextStillCurrent();
    let loadedRows: AcademicAssignment[];

    try {
      loadedRows = await this.assignmentsRepository.getActiveLoadedAssignmentsForMoodle(this.activeCycleCode());
    } catch (error) {
      this.showMessage(`No se pudo confirmar Firestore antes de generar la matriculacion por grupo. ${this.errorMessage(error)}`, 'error');
      return;
    }

    if (!current()) return;
    if (!loadedRows.length) {
      this.showMessage('No hay asignaciones cargadas en Moodle para generar matriculacion por grupo.', 'error');
      return;
    }

    const enrollmentRows = new Map<string, string[]>();

    try { loadedRows.forEach((assignment) => {
      const courseShortname = this.moodleShortname(assignment);

      this.moodleGroupEnrollmentTargets(assignment).forEach((target) => {
        const row = [courseShortname, 'cohort', target, 'student'];
        enrollmentRows.set(row.join('\u001f'), row);
      });
    }); } catch (error) { this.showMessage(`No se generó el CSV de grupos: ${this.errorMessage(error)}`, 'error'); return; }

    const csvRows = [
      ['shortname', 'enrolment_1', 'enrolment_1_cohortidnumber', 'enrolment_1_role'],
      ...enrollmentRows.values(),
    ];

    if (csvRows.length === 1) {
      this.showMessage('Las asignaciones cargadas no tienen grupos para matricular.', 'error');
      return;
    }

    const csvContent = csvRows
      .map((row) => row.map((value) => this.escapeCsvValue(value)).join(','))
      .join('\n');

    this.downloadTextFile(`\uFEFF${csvContent}\n`, `moodle-matriculacion-grupos-${this.activeCycleCode()}.csv`, 'text/csv;charset=utf-8;');
    this.showMessage('CSV de matriculacion por grupos generado correctamente.', 'success');
  }

  async exportSelectedGroupEnrollmentCsv(): Promise<void> {
    if (!this.canExportBatch()) return;
    const current = this.exportContextStillCurrent(true);
    const selectedIds = new Set(this.selectedAssignments());

    if (!selectedIds.size) {
      this.showMessage('Selecciona al menos una asignacion para generar la matriculacion por grupo.', 'error');
      return;
    }

    let loadedRows: AcademicAssignment[];

    try {
      loadedRows = await this.assignmentsRepository.getActiveLoadedAssignmentsForMoodle(this.activeCycleCode());
    } catch (error) {
      this.showMessage(`No se pudo confirmar Firestore antes de generar la matriculacion por grupo. ${this.errorMessage(error)}`, 'error');
      return;
    }

    if (!current()) return;
    const selectedRows = loadedRows.filter((assignment) => selectedIds.has(assignment.id));

    if (!selectedRows.length) {
      this.showMessage('Ninguna asignacion seleccionada esta vigente y Cargada en Moodle.', 'error');
      return;
    }

    const enrollmentRows = new Map<string, string[]>();

    try { selectedRows.forEach((assignment) => {
      const courseShortname = this.moodleShortname(assignment);

      this.moodleGroupEnrollmentTargets(assignment).forEach((target) => {
        const row = [courseShortname, 'cohort', target, 'student'];
        enrollmentRows.set(row.join('\u001f'), row);
      });
    }); } catch (error) { this.showMessage(`No se generó el CSV de grupos: ${this.errorMessage(error)}`, 'error'); return; }

    const csvRows = [
      ['shortname', 'enrolment_1', 'enrolment_1_cohortidnumber', 'enrolment_1_role'],
      ...enrollmentRows.values(),
    ];

    if (csvRows.length === 1) {
      this.showMessage('Las asignaciones seleccionadas no tienen grupos para matricular.', 'error');
      return;
    }

    const csvContent = csvRows
      .map((row) => row.map((value) => this.escapeCsvValue(value)).join(','))
      .join('\n');

    this.downloadTextFile(`\uFEFF${csvContent}\n`, `moodle-matriculacion-grupos-seleccion-${this.activeCycleCode()}.csv`, 'text/csv;charset=utf-8;');
    this.showMessage(`CSV de matriculacion por grupos generado para ${selectedRows.length} asignacion(es) seleccionada(s).`, 'success');
  }

  async exportStudentEnrollmentCsv(scope: 'all' | 'recent' = 'all'): Promise<void> {
    if (!this.canExportBatch()) return;
    const current = this.exportContextStillCurrent();
    let loadedRows: AcademicAssignment[];

    try {
      loadedRows = await this.assignmentsRepository.getActiveLoadedAssignmentsForMoodle(this.activeCycleCode());
    } catch (error) {
      this.showMessage(`No se pudo confirmar Firestore antes de generar la matriculacion individual. ${this.errorMessage(error)}`, 'error');
      return;
    }

    if (!loadedRows.length) {
      this.showMessage('No hay asignaciones cargadas en Moodle para generar matriculacion individual.', 'error');
      return;
    }

    if (!current()) return;
    const assignmentsToExport = scope === 'recent'
      ? loadedRows.filter((assignment) => this.wasUpdatedInLast24Hours(assignment))
      : loadedRows;

    if (!assignmentsToExport.length) {
      this.showMessage('No hay asignaciones cargadas en Moodle con cambios confirmados durante las ultimas 24 horas.', 'error');
      return;
    }

    const enrollmentRows = new Map<string, string[]>();

    assignmentsToExport.forEach((assignment) => {
      const courseShortname = this.moodleShortname(assignment);
      const teacherUsername = this.moodleTeacherEnrollmentTarget(assignment);

      this.moodleStudentEnrollmentTargets(assignment).forEach((studentUsername) => {
        const row = [studentUsername, courseShortname, 'student'];
        enrollmentRows.set(row.join('\u001f'), row);
      });

      if (teacherUsername) {
        const row = [teacherUsername, courseShortname, 'editingteacher'];
        enrollmentRows.set(row.join('\u001f'), row);
      }
    });

    const csvRows = [
      ['username', 'course1', 'role1'],
      ...enrollmentRows.values(),
    ];

    if (csvRows.length === 1) {
      this.showMessage('Las asignaciones cargadas no tienen matriculas ni docentes para matricular.', 'error');
      return;
    }

    const csvContent = csvRows
      .map((row) => row.map((value) => this.escapeCsvValue(value)).join(','))
      .join('\n');

    const fileSuffix = scope === 'recent' ? '-cambios-24h' : '';
    const message = scope === 'recent'
      ? `CSV de matriculacion individual generado para ${assignmentsToExport.length} asignacion(es) con cambios de las ultimas 24 horas.`
      : `CSV de matriculacion individual generado para ${assignmentsToExport.length} asignacion(es) vigentes cargadas en Moodle.`;

    this.downloadTextFile(`\uFEFF${csvContent}\n`, `moodle-matriculacion-individual${fileSuffix}-${this.activeCycleCode()}.csv`, 'text/csv;charset=utf-8;');
    this.showMessage(message, 'success');
  }

  constructor(){
    afterRenderEffect(()=>{
      if(this.loadDeclarationRows() && !this.loadDeclarationBusy
        && (this.loadDeclarationOwner!==this.session() || this.loadDeclarationCycle!==this.activeCycleCode())) this.closeLoadDeclaration();
      for(const ref of [this.restoredCourseDialog(),this.pendingChangesDialog(),this.moodleUpdateDialog()]){
        const dialog=ref?.nativeElement;
        if(dialog&&!dialog.open)dialog.showModal();
      }
    });
  }

  openPendingChanges(assignment:AcademicAssignment):void{
    const details:MoodlePendingDetail[]=[];
    const idFollowUp=assignment.moodleIdFollowUp;
    if(assignment.moodleRetirement?.requiresReconciliation){
      details.push({label:'Conciliación tras restaurar',note:'Debe registrarse antes de poder exportar esta asignación.'});
    }
    if(idFollowUp){
      details.push({label:idFollowUp.kind==='REVISION'?'ID Moodle en revisión':'ID Moodle por actualizar',
        note:'El cambio de ID se atiende en su propia solicitud.',
        followUp:{requestId:idFollowUp.requestId,assignmentId:assignment.id,version:idFollowUp.version,cycle:assignment.cycle}});
    }
    if(assignment.estadoConciliacionMoodle==='PENDIENTE_ACTUALIZACION_MOODLE'){
      const fields=assignment.camposPendientesMoodle??[];
      const labels=new Set<string>();
      let unclassified=Boolean(idFollowUp?.unclassifiedPending)||(!fields.length&&idFollowUp?.kind!=='ACTUALIZACION');
      for(const field of fields){
        if(field==='moodleId'&&idFollowUp)continue;
        const label=MOODLE_PENDING_FIELD_LABELS.get(field);
        if(label)labels.add(label);else unclassified=true;
      }
      for(const label of labels)details.push({label});
      if(unclassified)details.push({label:'Actualización pendiente',note:'SPAI no tiene un desglose completo de los campos.'});
    }
    if(details.length)this.pendingChanges={subjectName:assignment.subjectName,moodleId:assignment.moodleId,details};
  }
  closePendingChanges(event?:Event):void{
    event?.preventDefault();
    if (this.selectedIdFollowUp()) return;
    this.pendingChangesDialog()?.nativeElement.close();
    this.pendingChanges=null;
  }

  openIdFollowUp(target: MoodleIdFollowUpTarget): void {
    if (this.canViewIdFollowUp()) this.selectedIdFollowUp.set(target);
  }

  async finishIdFollowUp(outcome: MoodleIdFollowUpOutcome): Promise<void> {
    this.selectedIdFollowUp.set(null);
    if (outcome === 'dismissed') return;
    this.closePendingChanges();
    if (outcome === 'confirmed') {
      this.showMessage('Solicitud de ID atendida. No se confirmaron la matrícula ni otros cambios.', 'success');
      await this.refreshAssignmentsAfterStatusUpdate();
    } else {
      this.showMessage('El resultado de la solicitud de ID aún no está confirmado. Consulta el recibo de la operación.', 'error');
    }
  }

  openRestoredCourse(assignment:AcademicAssignment):void{
    if(!this.canReconcileRestoration()||this.restorationFlowBusy()||this.restoration.unknown()||!assignment.moodleRetirement?.requiresReconciliation)return;
    this.restoredCourse={...assignment};
    this.restoredCourseReference='';this.restoredCourseReason='';this.restoredCourseConfirmed=false;
    this.restoredCourseUpdateConfirmed=false;this.restoredCourseError='';
  }

  hasPendingMoodleUpdate(item: AcademicAssignment): boolean {
    const followUp = item.moodleIdFollowUp;
    return item.estadoConciliacionMoodle === 'PENDIENTE_ACTUALIZACION_MOODLE'
      && (followUp?.kind !== 'ACTUALIZACION' || !!followUp.unclassifiedPending
        || (item.camposPendientesMoodle ?? []).some(field => field !== 'moodleId'));
  }

  restorationUpdateLabels(item: AcademicAssignment): string[] {
    const cycle = this.activeCycle(), user = this.session()?.appUser;
    const followUp = item.moodleIdFollowUp, fields = item.camposPendientesMoodle ?? [];
    if (!this.canConfirmBatch() || !cycle || cycle.code !== item.cycle || !['Captura', 'Captura cerrada'].includes(cycle.status)
      || !['CARGADO_MOODLE', 'VALIDADO'].includes(item.status) || item.pendingDeletionRequestId
      || !this.hasPendingMoodleUpdate(item) || !Number.isSafeInteger(item.versionConciliacionMoodle)
      || followUp?.unclassifiedPending || fields.some(field => !MOODLE_PENDING_FIELD_LABELS.has(field))
      || (fields.includes('moodleId') && followUp?.kind !== 'ACTUALIZACION')) return [];
    if (user?.baseRole === 'ADMIN_OPERATIVO' && !user.scope?.fields.some(field => field === '*' || field === 'status')) return [];
    return [...new Set(fields.filter(field => field !== 'moodleId').map(field => MOODLE_PENDING_FIELD_LABELS.get(field)!))];
  }

  restoredCourseUpdateReasonLength(): number {
    return this.restoredCourseReason.normalize('NFKC').trim().replace(/\s+/g, ' ').length;
  }

  canSaveRestoredCourse(item: AcademicAssignment): boolean {
    return this.canReconcileRestoration() && !this.restorationFlowBusy() && !this.restoration.unknown()
      && this.restoredCourseConfirmed && !!this.restoredCourseReference.trim() && this.restoredCourseReason.trim().length >= 4
      && (!this.restoredCourseUpdateConfirmed || (this.canSendRestorationUpdate(item) && this.restoredCourseUpdateReasonLength() >= 4
        && this.restoredCourseUpdateReasonLength() <= 1000));
  }

  private canSendRestorationUpdate(item: AcademicAssignment): boolean {
    return this.restorationUpdateLabels(item).length > 0 && !this.operations.unknown() && !this.operations.submitting();
  }

  closeRestoredCourse(event?:Event):void{
    event?.preventDefault();
    if(!this.restorationFlowBusy())this.dismissRestoredCourse();
  }

  private dismissRestoredCourse(): void {
    this.restoredCourseDialog()?.nativeElement.close();
    this.restoredCourse=null;
  }

  async confirmRestoredCourse(): Promise<void> {
    const item = this.restoredCourse, uid = this.session()?.authUid;
    if (!item || !uid || !this.canSaveRestoredCourse(item)) return;
    const alsoUpdate = this.restoredCourseUpdateConfirmed, reason = this.restoredCourseReason;
    const expectedRevision = item.revision ?? 0;
    this.restoredCourseError = '';
    this.restorationReadFailed.set(false);
    this.restoredCourseStage.set('reconciling');
    try {
      const receipt = await this.restoration.confirm(item.id, expectedRevision, item.moodleId, this.restoredCourseReference, reason, true);
      if (this.destroyRef.destroyed || this.session()?.authUid !== uid) return;
      if (!receipt) {
        if (this.restoration.unknown()) {
          this.dismissRestoredCourse();
          this.restorationNotice.set(alsoUpdate ? 'No se envió la actualización. Primero aclara el resultado de la conciliación.' : '');
        }
        return;
      }
      const notice = alsoUpdate
        ? await this.confirmUpdateAfterRestoration(item, reason, receipt.entityId, receipt.revision)
        : 'Conciliación registrada en Bitácora → Moodle. Los demás cambios no se confirmaron.';
      if (this.destroyRef.destroyed || this.session()?.authUid !== uid) return;
      this.dismissRestoredCourse();
      this.restorationNotice.set(notice);
      await this.refreshRestorationResult();
    } catch (error) {
      this.restoredCourseError = this.errorMessage(error);
    } finally {
      this.restoredCourseStage.set('idle');
    }
  }

  private async confirmUpdateAfterRestoration(item: AcademicAssignment, reason: string,
    confirmedId?: string, confirmedRevision?: number): Promise<string> {
    // Rebase only on the first receipt's revision, never on a newer snapshot.
    // R03 must reject if anyone changes the row or its Moodle version after it.
    if (confirmedId !== item.id || confirmedRevision !== (item.revision ?? 0) + 1 || !this.canSendRestorationUpdate(item)) {
      return 'Conciliación registrada. No se envió la actualización; revisa los cambios y permisos vigentes.';
    }
    this.restoredCourseStage.set('updating');
    try {
      await this.assignmentsRepository.confirmMoodle({ ...item, revision: confirmedRevision }, reason);
      return item.moodleIdFollowUp
        ? 'Conciliación y actualización registradas en Bitácora → Moodle. La solicitud de ID sigue pendiente.'
        : 'Conciliación y actualización registradas en Bitácora → Moodle.';
    } catch (error) {
      if (this.operations.unknown()) return 'Conciliación registrada. Para saber si se aplicó la actualización, consulta el recibo en el aviso de operación.';
      return 'Conciliación registrada. No se confirmó la actualización: ' + this.errorMessage(error);
    }
  }

  async recoverRestoredCourse(retry: boolean): Promise<void> {
    if (this.restorationFlowBusy() || !(await this.restoration.recover(retry))) return;
    this.restorationNotice.set('Conciliación registrada en Bitácora → Moodle. Revisa si quedan cambios por confirmar.');
    await this.refreshRestorationResult();
  }

  async refreshRestorationResult():Promise<void>{
    this.restorationReadFailed.set(false);
    try{await this.assignmentsRepository.refreshFromServer();}
    catch{this.restorationReadFailed.set(true);}
  }
  openReconciliation(assignment:AcademicAssignment):void{
    if(!this.canConfirmBatch())return;
    this.reconciliation={...assignment};this.reconciliationReason='';this.reconciliationError='';
  }
  closeReconciliation(event?:Event):void{
    event?.preventDefault();
    if(!this.reconciliationBusy)this.dismissReconciliation();
  }
  private dismissReconciliation():void{
    this.moodleUpdateDialog()?.nativeElement.close();
    this.reconciliation=null;
  }
  async confirmReconciliation():Promise<void>{
    const item=this.reconciliation;if(!item||this.reconciliationBusy||this.operations.unknown())return;
    if(this.reconciliationReason.trim().length<4){this.reconciliationError='Escribe la observación de la actualización declarada.';return;}
    this.reconciliationBusy=true;this.reconciliationError='';
    try{
      await this.assignmentsRepository.confirmMoodle(item,this.reconciliationReason);
      this.dismissReconciliation();
      await this.refreshAssignmentsAfterStatusUpdate();
      this.showMessage(item.moodleIdFollowUp?.kind==='ACTUALIZACION'
        ? 'Otros cambios confirmados. Consulta Bitácora → Moodle. La solicitud de ID sigue pendiente.'
        : 'Declaración de actualización registrada en Bitácora → Moodle. SPAI no verificó Moodle automáticamente.','success');
    }catch(e){this.reconciliationError=this.errorMessage(e);}finally{this.reconciliationBusy=false;}
  }

  async updateAssignmentStatus(assignment: AcademicAssignment, status: AssignmentStatus): Promise<void> {
    if (!this.canConfirmBatch()) return;
    const actor = this.actorData();

    if (!actor || !this.canManageMoodle()) {
      this.showMessage('No tienes permisos para actualizar estados Moodle.', 'error');
      return;
    }

    if (status === 'CARGADO_MOODLE') {
      await this.openLoadDeclaration([assignment]);
      return;
    }

    try {
      await this.assignmentsRepository.updateAssignmentStatus(assignment.id, {
        status,
        expectedRevision:assignment.revision??0,
        updatedBy: actor.uid,
        updatedByName: actor.name,
        updatedByRole: actor.role,
      });
      await this.refreshAssignmentsAfterStatusUpdate();
      this.showMessage('Estado de asignacion actualizado correctamente.', 'success');
    } catch (error) {
      this.showMessage(`No se pudo actualizar el estado. ${this.errorMessage(error)}`, 'error');
    }
  }

  async markReviewedBatchAsLoaded(): Promise<void> {
    if (!this.canConfirmBatch()) return;
    const actor = this.actorData();

    if (!actor || !this.canManageMoodle()) {
      this.showMessage('No tienes permisos para actualizar estados Moodle.', 'error');
      return;
    }

    const reviewedAssignments = this.moodleAssignments()
      .filter((assignment) => assignment.status === 'EN_REVISION');

    if (!reviewedAssignments.length) {
      this.showMessage('No hay asignaciones En revision en esta vista para marcar como cargadas.', 'error');
      return;
    }

    await this.openLoadDeclaration(reviewedAssignments);
  }

  private async openLoadDeclaration(assignments: AcademicAssignment[]): Promise<void> {
    if (this.loadDeclarationBusy || this.loadDeclarationRows() || !this.canConfirmBatch()) return;
    const owner = this.session(), cycle = this.activeCycleCode(), generation = ++this.loadDeclarationGeneration;
    this.loadDeclarationBusy = true;
    try {
      const items = assignments.map(row => ({ id: row.id, revision: row.revision ?? 0 }));
      const response = await httpsCallable<{ cycle: string; items: typeof items },
        { rows: Array<{ id: string; revision: number; options: MoodleLoadOption[] }> }>(
        this.r04Functions, 'r05TemplateChoices', { timeout: 120000 })({ cycle, items });
      this.zone.run(() => {
        if (this.destroyRef.destroyed || generation !== this.loadDeclarationGeneration || owner !== this.session()
          || cycle !== this.activeCycleCode() || !this.canConfirmBatch()) return;
        const byId = new Map(response.data.rows.map(row => [row.id, row]));
        if (byId.size !== assignments.length || assignments.some(row => !byId.has(row.id)
          || byId.get(row.id)!.revision !== (row.revision ?? 0))) throw new Error('La consulta no devolvió todas las asignaciones.');
        this.loadDeclarationAssignments = assignments.map(row => ({ ...row }));
        this.loadDeclarationOwner = owner; this.loadDeclarationCycle = cycle;
        this.loadDeclarationRows.set(assignments.map(row => ({ id: row.id, revision: row.revision ?? 0,
          label: `${row.moodleId} · ${row.subjectName} · ${row.group}`, options: byId.get(row.id)!.options })));
      });
    } catch (error) {
      this.zone.run(() => { if (generation === this.loadDeclarationGeneration) this.showMessage(`No se pudieron verificar los CSV. ${this.errorMessage(error)}`, 'error'); });
    } finally { this.zone.run(() => {
      if (generation === this.loadDeclarationGeneration) this.loadDeclarationBusy = false;
      if (!this.destroyRef.destroyed) this.changeDetector.detectChanges();
    }); }
  }

  closeLoadDeclaration(): void {
    if (this.loadDeclarationBusy) return;
    ++this.loadDeclarationGeneration; this.loadDeclarationRows.set(null); this.loadDeclarationAssignments = [];
    this.loadDeclarationOwner = null; this.loadDeclarationCycle = '';
  }

  async confirmLoadDeclaration(choices: MoodleLoadChoice[]): Promise<void> {
    const reviewedAssignments = this.loadDeclarationAssignments, rows = this.loadDeclarationRows(), actor = this.actorData();
    if (!rows || !actor || this.loadDeclarationBusy || !this.canConfirmBatch()
      || this.loadDeclarationOwner !== this.session() || this.loadDeclarationCycle !== this.activeCycleCode()) return;
    const selected = new Map(choices.map(choice => [choice.id, choice]));
    if (selected.size !== rows.length || rows.some(row => !selected.has(row.id))) return;
    const owner = this.session();
    this.loadDeclarationBusy = true;
    const results = await this.updateBatchSequentially(reviewedAssignments, 'CARGADO_MOODLE', actor, selected);
    this.zone.run(() => { this.loadDeclarationBusy = false; this.closeLoadDeclaration(); if (!this.destroyRef.destroyed) this.changeDetector.detectChanges(); });
    if (this.destroyRef.destroyed || owner !== this.session()) return;

    const loadedIds = new Set<string>();
    let failedUpdates = 0;

    results.forEach((result, index) => {
      if (result.status === 'fulfilled') {
        loadedIds.add(reviewedAssignments[index].id);
      } else {
        failedUpdates += 1;
      }
    });

    if (loadedIds.size) {
      this.selectedAssignments.update((current) => current.filter((id) => !loadedIds.has(id)));
      await this.refreshAssignmentsAfterStatusUpdate();
    }

    if (failedUpdates) {
      this.showMessage(
        loadedIds.size
          ? `${loadedIds.size} asignacion(es) se marcaron como Cargado en Moodle; ${failedUpdates} sin confirmación; consulta el aviso de operación.`
          : 'El lote no quedó completo. Revisa el resultado individual de cada asignación.',
        'error',
      );
      return;
    }

    this.showMessage(
      reviewedAssignments.length === 1
        ? 'La asignacion se marco como Cargado en Moodle.'
        : `${reviewedAssignments.length} asignaciones se marcaron como Cargado en Moodle.`,
      'success',
    );
  }

  private async sendAssignmentsToReview(assignments: AcademicAssignment[]): Promise<string[]> {
    const actor = this.actorData();

    if (!actor || !this.canExportBatch()) {
      this.showMessage('No tienes permisos para enviar asignaciones a revision.', 'error');
      return [];
    }

    const assignmentsInCapture = assignments.filter((assignment) => assignment.status === 'EN_CAPTURA');

    if (!assignmentsInCapture.length) {
      return assignments.map((assignment) => assignment.id);
    }
    if (!this.canConfirmBatch()) {
      this.showMessage('Pasar a revisión requiere la capacidad de confirmar cambios Moodle.', 'error');
      return assignments.filter(assignment => assignment.status !== 'EN_CAPTURA').map(assignment => assignment.id);
    }

    const results = await this.updateBatchSequentially(assignmentsInCapture, 'EN_REVISION', actor);

    const confirmedIds = new Set(
      assignments.filter((assignment) => assignment.status !== 'EN_CAPTURA').map((assignment) => assignment.id),
    );
    let failedUpdates = 0;

    results.forEach((result, index) => {
      if (result.status === 'fulfilled') {
        confirmedIds.add(assignmentsInCapture[index].id);
      } else {
        failedUpdates += 1;
      }
    });

    const updatedCount = assignmentsInCapture.length - failedUpdates;

    if (updatedCount) {
      await this.refreshAssignmentsAfterStatusUpdate();
    }

    if (failedUpdates) {
      this.showMessage(
        updatedCount
          ? `${updatedCount} asignacion(es) pasaron a En revision; ${failedUpdates} sin confirmación; consulta el aviso de operación.`
          : 'El lote no quedó completo. Revisa el resultado individual de cada asignación.',
        'error',
      );
    } else if (updatedCount) {
      this.showMessage(
        updatedCount === 1
          ? 'La asignacion seleccionada paso a En revision.'
          : `${updatedCount} asignaciones seleccionadas pasaron a En revision.`,
        'success',
      );
    }

    return Array.from(confirmedIds);
  }

  private async updateBatchSequentially(assignments:AcademicAssignment[],status:AssignmentStatus,actor:ActorData,choices?:Map<string,MoodleLoadChoice>):Promise<PromiseSettledResult<void>[]> {
    try{
      const results=await this.batch.start(assignments.map(assignment=>({id:assignment.id,label:assignment.subjectName+' · '+assignment.group,state:'NOT_ATTEMPTED',detail:'No se ha enviado.',command:this.operations.prepare('moodle.status',{targetId:assignment.id,expectedRevision:assignment.revision??0,payload:{status,...(choices?.get(assignment.id)?{templateExportRef:choices.get(assignment.id)!.templateExportRef,...(choices.get(assignment.id)!.unknownReason?{unknownReason:choices.get(assignment.id)!.unknownReason}: {})}: {})}})})));
      return results.map(item=>item.state==='CONFIRMED'?{status:'fulfilled',value:undefined}:{status:'rejected',reason:Error(this.batch.label(item.state)+': '+item.detail)});
    }catch(error){this.showMessage(String((error as Error).message),'error');return assignments.map(()=>({status:'rejected',reason:error}));}
  }
  async continueUnattemptedBatch():Promise<void>{
    await this.batch.continue();await this.refreshAssignmentsAfterStatusUpdate();
    const rows=this.batch.items();this.showMessage(rows.every(x=>x.state==='CONFIRMED')?'Lote confirmado.':'Seguimiento actualizado. Revisa los resultados individuales.',rows.every(x=>x.state==='CONFIRMED')?'success':'error');
  }

  private async refreshAssignmentsAfterStatusUpdate():Promise<void>{
      await this.operations.refreshAfterConfirmation(()=>this.assignmentsRepository.refreshFromServer(),'asignaciones');
  }
  categoryForAssignment(assignment: AcademicAssignment): MoodleCategory | null {
    const candidatePrograms = this.categoryProgramCandidatesForAssignment(assignment);

    return candidatePrograms
      .map((programCode) => this.categories().find((category) =>
        category.status === 'Activo'
          && this.normalizeCategoryProgramAlias(category.programCode) === programCode,
      ) ?? null)
      .find((category): category is MoodleCategory => category !== null) ?? null;
  }

  categoryProgramDisplay(category: MoodleCategory): string {
    return this.normalizeCategoryProgramAlias(category.programCode);
  }

  templateForAssignment(assignment: AcademicAssignment): MoodleCourseTemplate | null {
    const selectedId = this.templateSelections[assignment.id];
    const selectedTemplate = selectedId
      ? this.templates().find((template) => template.id === selectedId)
      : null;
    const automaticTemplate = this.automaticTemplateForAssignment(assignment);

    return selectedTemplate
      ?? automaticTemplate
      ?? this.fallbackProgramTemplateForAssignment(assignment);
  }

  private requiresStrictCodeTemplate(assignment: AcademicAssignment): boolean {
    return this.isPlan2027Assignment(assignment);
  }

  private fallbackProgramTemplateForAssignment(assignment: AcademicAssignment): MoodleCourseTemplate | null {
    return this.requiresStrictCodeTemplate(assignment)
      ? null
      : this.activeTemplates().find((template) =>
        template.programCode === assignment.program
        && !this.templateUsesSubjectCode(template),
      ) ?? null;
  }

  automaticTemplateForDisplay(assignment: AcademicAssignment): MoodleCourseTemplate | null {
    return this.templateSelections[assignment.id]
      ? null
      : this.automaticTemplateForAssignment(assignment);
  }

  requiresPlan2027SubjectCode(assignment: AcademicAssignment): boolean {
    return this.isPlan2027Assignment(assignment) && !this.subjectStartsWithOperationalCode(assignment.subjectName);
  }

  isProgramTemplate(type: string): boolean {
    return this.normalizeSearchText(type) === 'por programa'
      || this.normalizeSearchText(type) === 'programa';
  }

  templateTypeLabel(type: string): string {
    const normalized = this.normalizeSearchText(type);
    const labels: Record<string, string> = {
      axiologica: 'Axiologica-Generica',
      'axiologica-generica': 'Axiologica-Generica',
      'axiologica generica': 'Axiologica-Generica',
      'axiologica-transversales': 'Axiologica-Transversales',
      'axiologica transversales': 'Axiologica-Transversales',
      demo: 'Demo',
      transversal: 'Transversal',
      generica: 'Generica',
      propedeutico: 'Propedeutico',
      'fusionadas de maestria': 'Fusionadas de Maestria',
      'fusionadas-de-maestria': 'Fusionadas de Maestria',
      'profesionalizantes compartidas': 'Profesionalizantes Compartidas',
      'profesionalizantes-compartidas': 'Profesionalizantes Compartidas',
      programa: 'Por programa',
      'por programa': 'Por programa',
    };

    return labels[normalized] ?? (type || 'General');
  }

  templateTypeClass(type: string): string {
    const normalized = this.normalizeSearchText(type);

    if (normalized.includes('axiologica') && normalized.includes('transversales')) {
      return 'type-axiologica-transversales';
    }

    if (normalized.includes('axiologica')) {
      return 'type-axiologica-generica';
    }

    if (normalized === 'demo') {
      return 'type-demo';
    }

    if (normalized === 'transversal') {
      return 'type-transversal';
    }

    if (normalized === 'propedeutico') {
      return 'type-propedeutico';
    }

    if (normalized === 'fusionadas de maestria' || normalized === 'fusionadas-de-maestria') {
      return 'type-fusionadas-maestria';
    }

    if (normalized === 'profesionalizantes compartidas' || normalized === 'profesionalizantes-compartidas') {
      return 'type-profesionalizantes-compartidas';
    }

    if (this.isProgramTemplate(type)) {
      return 'type-programa';
    }

    return 'type-generica';
  }

  assignmentTemplateType(assignment: AcademicAssignment): string {
    const template = this.templateForAssignment(assignment);

    return template ? this.templateTypeLabel(template.modality) : 'Sin plantilla';
  }

  displayGroup(assignment: AcademicAssignment): string {
    if (assignment.special && assignment.studentEnrollments) {
      return 'Sin grupo base';
    }

    return assignment.group || 'Sin grupo base';
  }

  statusLabel(status: AssignmentStatus): string {
    const labels: Record<AssignmentStatus, string> = {
      EN_CAPTURA: 'En captura',
      EN_REVISION: 'En revision',
      CARGADO_MOODLE: 'Cargado en Moodle',
      VALIDADO: 'Cargado en Moodle',
      CON_OBSERVACION: 'En revision',
    };

    return labels[status];
  }

  statusSelectClass(status: AssignmentStatus): string {
    if (status === 'CARGADO_MOODLE' || status === 'VALIDADO') {
      return 'status-loaded';
    }

    if (status === 'EN_REVISION' || status === 'CON_OBSERVACION') {
      return 'status-review';
    }

    return 'status-capture';
  }

  batchStatusSelectClass(): string {
    const status = this.batchStatus();
    return status === 'TODOS' ? 'status-all' : this.statusSelectClass(status);
  }

  private isLoadedInMoodle(assignment: AcademicAssignment): boolean {
    return !assignment.moodleRetirement?.requiresReconciliation && (assignment.status === 'CARGADO_MOODLE' || assignment.status === 'VALIDADO');
  }

  private assignmentMatchesStatusGroup(assignment: AcademicAssignment, status: AssignmentStatus): boolean {
    if (status === 'CARGADO_MOODLE') {
      return this.isLoadedInMoodle(assignment);
    }

    if (status === 'EN_REVISION') {
      return assignment.status === 'EN_REVISION' || assignment.status === 'CON_OBSERVACION';
    }

    return assignment.status === 'EN_CAPTURA';
  }

  private assignmentMatchesActiveBatchView(assignment: AcademicAssignment): boolean {
    if (this.batchViewMode() === 'plantilla') {
      const activeType = this.resolvedBatchTemplateType();
      return !activeType || this.assignmentTemplateType(assignment) === activeType;
    }

    return this.assignmentBatchMode(assignment) === this.activeBatchMode();
  }

  private automaticTemplateForAssignment(assignment: AcademicAssignment): MoodleCourseTemplate | null {
    if (this.requiresTemplateBySubjectCodeProgramRule(assignment)) {
      const templateBySubjectCode = this.findActiveTemplateByInitialSubjectCode(assignment.subjectName);

      if (templateBySubjectCode) {
        return templateBySubjectCode;
      }
    }

    if (this.isPsychologyHealthBaseGroup(assignment)) {
      const psychologyTemplate = this.findActiveTemplateByInitialSubjectCode(assignment.subjectName);

      if (psychologyTemplate) {
        return psychologyTemplate;
      }
    }

    if (this.isHospitalAdministrationHealthAssignment(assignment)) {
      const templateBySubjectCode = this.findActiveTemplateByInitialSubjectCode(assignment.subjectName);

      if (templateBySubjectCode) {
        return templateBySubjectCode;
      }

      const templateBySubjectName = this.findActiveTemplateBySubjectName(assignment.subjectName);

      if (templateBySubjectName) {
        return templateBySubjectName;
      }
    }

    const batchMode = this.assignmentBatchMode(assignment);

    if (batchMode === 'Posgrados' && this.isFirstTermPostgraduateGroup(assignment)) {
      const templateBySubjectCode = this.findActiveTemplateByInitialSubjectCode(assignment.subjectName);

      if (templateBySubjectCode) {
        return templateBySubjectCode;
      }
    }

    if (this.isHealthSection01Group(assignment)) {
      const healthTemplate = this.findActiveHealthSection01TemplateBySubjectName(assignment.subjectName);

      if (healthTemplate) {
        return healthTemplate;
      }
    }

    if (this.isPlan2027Assignment(assignment)) {
      return this.findActiveTemplateByInitialSubjectCode(assignment.subjectName);
    }

    const shouldMatchTemplateBySubjectName = batchMode === 'Ejecutivo'
      || batchMode === 'Virtual'
      || batchMode === 'Posgrados'
      || batchMode === 'Especiales'
      || this.isNursingHealthBaseGroup(assignment)
      || this.isNutritionHealthBaseGroup(assignment)
      || this.requiresTemplateBySubjectNameProgramRule(assignment);

    if (shouldMatchTemplateBySubjectName) {
      const templateBySubjectName = this.findActiveTemplateBySubjectName(assignment.subjectName);

      if (templateBySubjectName) {
        return templateBySubjectName;
      }
    }

    if (this.shouldUseSpecialArchitectureDemoTemplate(assignment, batchMode)) {
      return this.findActiveTemplateByCourse('CURSO_DEMO_ESCOLARIZADO');
    }

    const templateCourse = this.isNursingHealthBaseGroup(assignment)
      ? NURSING_HEALTH_TEMPLATE
      : this.isNutritionHealthBaseGroup(assignment)
        ? NUTRITION_HEALTH_TEMPLATE
      : DEFAULT_TEMPLATE_BY_MODE[batchMode];

    if (!templateCourse) {
      return null;
    }

    return this.findActiveTemplateByCourse(templateCourse);
  }

  private findActiveTemplateByInitialSubjectCode(
    subjectName: string,
    options: { allowPrefix?: boolean } = {},
  ): MoodleCourseTemplate | null {
    const subjectCode = this.extractInitialOperationalCode(subjectName);

    if (!subjectCode) {
      return null;
    }

    const templatesWithCode = this.activeTemplates().map((template) => ({
      template,
      code: this.extractInitialOperationalCode(template.templateCourse)
        || this.extractInitialOperationalCode(template.name),
    })).filter((entry) => entry.code);
    const exactMatch = templatesWithCode.find((entry) => entry.code === subjectCode);

    if (exactMatch) {
      return exactMatch.template;
    }

    const psychologyAbbreviatedCode = subjectCode.startsWith('PSIC')
      ? `PSIC${subjectCode.slice(4).slice(-2)}`
      : '';
    const psychologyMatch = psychologyAbbreviatedCode
      ? templatesWithCode.find((entry) => entry.code === psychologyAbbreviatedCode)
      : null;

    if (psychologyMatch || !options.allowPrefix) {
      return psychologyMatch?.template ?? null;
    }

    return templatesWithCode
      .filter((entry) => subjectCode.startsWith(entry.code) && entry.code.length < subjectCode.length)
      .sort((current, next) => next.code.length - current.code.length)[0]?.template ?? null;
  }

  private findActiveTemplateBySubjectName(subjectName: string): MoodleCourseTemplate | null {
    const subjectKey = this.normalizeCourseComparableKey(subjectName);

    if (!subjectKey) {
      return null;
    }

    return this.activeTemplates()
      .filter((template) => !this.templateUsesSubjectCode(template))
      .find((template) =>
        this.normalizeCourseComparableKey(template.templateCourse) === subjectKey
        || this.normalizeCourseComparableKey(template.name) === subjectKey,
      ) ?? null;
  }

  /**
   * Las secciones 01A, 01B y 01C de Enfermería y Nutrición conservan sus demos como
   * respaldo, excepto cuando existe una plantilla de curso padre equivalente
   * o una materia genérica compartida con Psicología.
   */
  private findActiveHealthSection01TemplateBySubjectName(subjectName: string): MoodleCourseTemplate | null {
    const subjectKey = this.normalizeHealthSection01TemplateKey(subjectName);

    if (!subjectKey) {
      return null;
    }

    const sharedHealthTemplate = HEALTH_SECTION_01_SHARED_TEMPLATE_BY_SUBJECT[subjectKey];

    if (sharedHealthTemplate) {
      return this.findActiveTemplateByCourse(sharedHealthTemplate);
    }

    return this.activeTemplates()
      .find((template) =>
        this.normalizeHealthSection01TemplateKey(template.templateCourse) === subjectKey
        || this.normalizeHealthSection01TemplateKey(template.name) === subjectKey,
      ) ?? null;
  }

  private templateUsesSubjectCode(template: MoodleCourseTemplate): boolean {
    return Boolean(
      this.extractInitialOperationalCode(template.templateCourse)
      || this.extractInitialOperationalCode(template.name),
    );
  }

  private findActiveTemplateByCourse(templateCourse: string): MoodleCourseTemplate | null {
    const targetKey = this.normalizeTemplateCourseKey(templateCourse);

    return this.activeTemplates().find((template) =>
      this.normalizeTemplateCourseKey(template.templateCourse) === targetKey
      || this.normalizeTemplateCourseKey(template.name) === targetKey,
    ) ?? null;
  }

  private assignmentBatchMode(assignment: AcademicAssignment): MoodleBatchMode {
    if (this.isEnglishAssignment(assignment)) {
      return 'Inglés';
    }

    if (assignment.special || assignment.assignmentType === 'ESPECIAL' || assignment.assignmentType === 'CURSO_ESPECIAL') {
      return 'Especiales';
    }

    const program = this.nomenclatureForProgram(assignment.program);
    const normalizedGroup = this.normalizeSearchText(assignment.group);
    const normalizedProgram = this.normalizeSearchText([
      assignment.program,
      assignment.subjectName,
      program?.programName,
      program?.planName,
      program?.notes,
    ].join(' '));

    if (!normalizedGroup || normalizedGroup.endsWith('c.a') || normalizedGroup.endsWith('c a')) {
      return 'Especiales';
    }

    if (this.isHealthProgramCode(assignment.program) || this.referencesHealthFaculty(normalizedProgram)) {
      return 'Salud';
    }

    if (POSTGRADUATE_TEXT_MARKERS.some((marker) => normalizedProgram.includes(marker))) {
      return this.referencesHealthFaculty(normalizedProgram) ? 'Salud' : 'Posgrados';
    }

    const groupCode = this.assignmentGroupCode(assignment.group);

    if (groupCode === '53') {
      return 'Virtual';
    }

    if (groupCode === '23' || groupCode === '24') {
      return 'Ejecutivo';
    }

    return 'Escolarizado';
  }

  private isEnglishAssignment(assignment: AcademicAssignment): boolean {
    const program = this.nomenclatureForProgram(assignment.program);
    const searchText = this.normalizeSearchText([
      assignment.program,
      assignment.subjectName,
      program?.programName,
      program?.notes,
    ].join(' '));

    return this.isEnglishProgramCode(assignment.program) || this.referencesEnglishProgram(searchText);
  }

  private isHealthProgramCode(programCode: string): boolean {
    return HEALTH_PROGRAM_CODES.has(programCode.trim().toUpperCase());
  }

  private isNursingHealthBaseGroup(assignment: AcademicAssignment): boolean {
    return /\bENF\s+(11|12)\b/i.test(assignment.group);
  }

  private isNutritionHealthBaseGroup(assignment: AcademicAssignment): boolean {
    return /\bNUT\s+(11|12)\b/i.test(assignment.group);
  }

  private isHealthSection01Group(assignment: AcademicAssignment): boolean {
    return /\b(?:ENF|NUT)\s+\d+\s+01\s*[ABC]\b/i.test(assignment.group);
  }

  private isFirstTermPostgraduateGroup(assignment: AcademicAssignment): boolean {
    return /(?:^|\s)01A(?:$|\s)/i.test(assignment.group.trim());
  }

  private isPsychologyHealthBaseGroup(assignment: AcademicAssignment): boolean {
    return assignment.program.trim().toUpperCase() === 'PSIC'
      || /\bPSIC\b/i.test(assignment.group);
  }

  private isHospitalAdministrationHealthAssignment(assignment: AcademicAssignment): boolean {
    return this.assignmentProgramCandidates(assignment).some((programCode) =>
      programCode?.trim().toUpperCase() === 'MADH',
    );
  }

  private requiresTemplateBySubjectNameProgramRule(assignment: AcademicAssignment): boolean {
    return this.assignmentProgramCandidates(assignment).some((programCode) =>
      TEMPLATE_BY_SUBJECT_NAME_PROGRAM_CODES.has((programCode ?? '').trim().toUpperCase()),
    );
  }

  private requiresTemplateBySubjectCodeProgramRule(assignment: AcademicAssignment): boolean {
    return this.assignmentProgramCandidates(assignment).some((programCode) =>
      TEMPLATE_BY_SUBJECT_CODE_PROGRAM_CODES.has((programCode ?? '').trim().toUpperCase()),
    );
  }

  private shouldUseSpecialArchitectureDemoTemplate(
    assignment: AcademicAssignment,
    batchMode: MoodleBatchMode,
  ): boolean {
    return batchMode === 'Especiales'
      && this.assignmentProgramCandidates(assignment).some((programCode) =>
        SPECIAL_ARCHITECTURE_DEMO_PROGRAM_CODES.has((programCode ?? '').trim().toUpperCase()),
      );
  }

  private assignmentProgramCandidates(assignment: AcademicAssignment): Array<string | undefined> {
    const nomenclature = this.nomenclatureForAssignment(assignment);

    return [
      assignment.program,
      this.assignmentGroupProgramCode(assignment.group),
      nomenclature?.abbreviation,
      nomenclature?.programCode,
    ];
  }

  private isPlan2027Assignment(assignment: AcademicAssignment): boolean {
    const nomenclature = this.nomenclatureForAssignment(assignment);
    const planText = this.normalizeSearchText([
      nomenclature?.planName,
      nomenclature?.planCode,
    ].join(' '));

    return /\b2027\b/.test(planText);
  }

  private subjectStartsWithOperationalCode(subjectName: string): boolean {
    const normalizedSubject = subjectName.trim().toUpperCase();

    return /^[A-ZÑ]{2,12}\d{2,4}(?=\s|[-_]|$)/.test(normalizedSubject);
  }

  private isEnglishProgramCode(programCode: string): boolean {
    return ENGLISH_PROGRAM_CODES.has(programCode.trim().toUpperCase());
  }

  private referencesHealthFaculty(value: string): boolean {
    const normalizedValue = this.normalizeSearchText(value);

    return HEALTH_TEXT_MARKERS.some((marker) => normalizedValue.includes(marker));
  }

  private referencesEnglishProgram(value: string): boolean {
    const normalizedValue = this.normalizeSearchText(value);

    return ENGLISH_TEXT_MARKERS.some((marker) => normalizedValue.includes(marker));
  }

  private nomenclatureForProgram(programCode: string) {
    const normalizedProgram = programCode.trim().toUpperCase();

    return this.nomenclatures().find((nomenclature) =>
      nomenclature.abbreviation.trim().toUpperCase() === normalizedProgram
      || nomenclature.programCode.trim().toUpperCase() === normalizedProgram,
    );
  }

  private nomenclatureForAssignment(assignment: AcademicAssignment) {
    return this.nomenclatureForProgram(assignment.program)
      ?? this.nomenclatureForProgram(this.assignmentGroupProgramCode(assignment.group));
  }

  private categoryProgramCandidatesForAssignment(assignment: AcademicAssignment): string[] {
    const programs = [
      this.assignmentGroupProgramCode(assignment.group),
      assignment.program,
    ];

    if (this.isEnglishAssignment(assignment)) {
      programs.push('ING');
    }

    return Array.from(new Set(
      programs
        .map((programCode) => this.normalizeCategoryProgramAlias(programCode))
        .filter(Boolean),
    ));
  }

  private assignmentGroupProgramCode(group: string): string {
    const normalizedGroup = group.trim().toUpperCase();
    const flexibleMatch = normalizedGroup.match(/^\S+\s+([A-Z-]+)\s+\S+/);

    if (flexibleMatch?.[1]) {
      return flexibleMatch[1];
    }

    const match = group.trim().toUpperCase().match(/^\S+\s+([A-ZÑ-]+)\s+\d{2}\b/);

    return match?.[1] ?? '';
  }

  private assignmentGroupCode(group: string): string {
    const match = group.trim().toUpperCase().match(/\s(11|12|23|24|53)\s/);

    return match?.[1] ?? '';
  }

  private async saveCategoryRows(rows: string[][]): Promise<void> {
    if (this.categoryImportBusy) return;
    this.categoryImportBusy = true;
    try { await this.saveCategoryRowsOnce(rows); } finally { this.categoryImportBusy = false; }
  }

  private async saveCategoryRowsOnce(rows: string[][]): Promise<void> {
    const actor = this.actorData();

    if (!actor || !this.canManageMoodle()) {
      this.showCsvMessage('No tienes permisos para cargar categorias Moodle.', 'error');
      return;
    }

    const headers = this.csvHeaderIndex(rows[0] ?? []);
    const hasColumn = (aliases: string[]) => aliases.some(alias => headers.has(this.normalizeCsvHeader(alias)));
    if (!hasColumn(['categoria', 'category', 'categoryNumber', 'numero_categoria'])
      || !hasColumn(['programa', 'programCode', 'abreviatura'])) {
      this.showCsvMessage('Faltan columnas obligatorias: categoría y programa. No se realizó ninguna escritura.', 'error');
      return;
    }
    const payloads: { rowNumber: number; payload: UpsertMoodleCategoryPayload }[] = [];
    const errors: string[] = [];
    const keys = new Map<string, number>();
    const programs = new Map<string, number>();
    rows.slice(1).forEach((row, index) => {
      if (!row.some(value => value.trim())) return;
      const rowNumber = index + 2;
      const categoryNumber = this.csvValue(row, headers, ['categoria', 'category', 'categoryNumber', 'numero_categoria']);
      const programCode = this.csvValue(row, headers, ['programa', 'programCode', 'abreviatura']);
      const programName = this.csvValue(row, headers, ['nombre_programa', 'programName', 'licenciatura', 'carrera']);
      const statusText = this.csvValue(row, headers, ['estado', 'status', 'activo']);
      const status = this.normalizeSearchText(statusText);
      if (!categoryNumber || !programCode) errors.push(`Fila ${rowNumber}: faltan categoría o programa.`);
      if (!['', 'si', 'activo', '1', 'no', 'inactivo', '0'].includes(status)) errors.push(`Fila ${rowNumber}: estado no reconocido.`);
      if (categoryNumber && programCode) {
        const key = this.categoriesRepository.normalizeCategoryId(categoryNumber, programCode.toUpperCase());
        const previous = keys.get(key);
        if (previous !== undefined) errors.push(`Fila ${rowNumber}: duplicada o colisiona con la fila ${previous}.`);
        else keys.set(key, rowNumber);
        const rawProgram = programCode.trim().toUpperCase();
        const normalizedProgram = rawProgram === 'PROPEDEUTICOS_SALUD' ? 'PROPEDEUTICOS_FCS' : rawProgram;
        const previousProgram = programs.get(normalizedProgram);
        if (previousProgram !== undefined && previous === undefined) errors.push(`Fila ${rowNumber}: programa duplicado o ambiguo con la fila ${previousProgram}.`);
        else programs.set(normalizedProgram, rowNumber);
      }
      payloads.push({ rowNumber, payload: {
        categoryNumber,
        programCode,
        programName: programName || programCode,
        status: this.parseStatus(statusText),
        createdBy: actor.uid,
        createdByName: actor.name,
        createdByRole: actor.role,
      } });
    });

    if (errors.length) {
      this.showCsvMessage(`No se realizó ninguna escritura. ${errors.join(' ')}`, 'error');
      return;
    }
    if (!payloads.length) {
      this.showCsvMessage('El CSV no contiene categorias validas.', 'error');
      return;
    }

    try {
      if(this.categoryOperations.pending()||this.categoryOperations.journalError())throw Error('Aclara primero el intento individual de categoría.');
      const batch=await this.categoryBatch.begin(payloads.map(item=>({rowNumber:item.rowNumber,command:this.categoriesRepository.categoryImportCommand(item.payload)})));
      this.reportCategoryBatch(await this.categoryBatch.run(batch.batchId));
    } catch(error) {
      this.showCsvMessage(`No se pudo confirmar el avance. Consulta los lotes y reanuda el mismo folio. ${this.errorMessage(error)}`, 'error');
    }
  }

  private prepareTemplateCsvPreview(rows: string[][]): void {
    const actor = this.actorData();

    if (!actor || !this.canManageMoodle()) {
      this.showCsvMessage('No tienes permisos para cargar plantillas Moodle.', 'error');
      return;
    }

    const headers = this.csvHeaderIndex(rows[0] ?? []);
    const hasColumn = (aliases: string[]) => aliases.some(alias => headers.has(this.normalizeCsvHeader(alias)));
    if (!hasColumn(['nombre_corto_moodle', 'nombre_corto', 'shortname', 'templatecourse', 'template_course', 'plantilla'])
      || !hasColumn(['tipo', 'modalidad', 'modality']) || !hasColumn(['programa', 'programCode', 'abreviatura'])) {
      this.showCsvMessage('Faltan columnas obligatorias: nombre corto Moodle, tipo y programa.', 'error');
      return;
    }
    const payloads = this.templatePayloadsFromRows(rows, actor);

    if (!payloads.length) {
      this.templateCsvPreview = [];
      this.showCsvMessage('El CSV no contiene plantillas validas. Revisa que tenga nombre_corto_moodle, tipo y programa.', 'error');
      return;
    }

    this.templateCsvPreview = payloads;
    this.showCsvMessage(`Vista previa lista: ${payloads.length} plantilla(s) detectada(s).`, 'success');
  }

  private templatePayloadsFromRows(rows: string[][], actor: ActorData): TemplateCsvPreviewRow[] {
    const headers = this.csvHeaderIndex(rows[0] ?? []);
    return rows.slice(1).flatMap((row, index): TemplateCsvPreviewRow[] => {
      const templateCourse = this.csvValue(row, headers, ['nombre_corto_moodle', 'nombre_corto', 'shortname', 'templatecourse', 'template_course', 'plantilla']);
      const name = this.csvValue(row, headers, ['nombre', 'name', 'nombre_plantilla']);
      const modality = this.csvValue(row, headers, ['tipo', 'modalidad', 'modality']);
      const programCode = this.csvValue(row, headers, ['programa', 'programCode', 'abreviatura']);
      const statusText = this.csvValue(row, headers, ['estado', 'status', 'activo']);

      if (!row.some(value => value.trim())) {
        return [];
      }

      return [{
        rowNumber: index + 2,
        templateCourse,
        name: name || templateCourse,
        modality: this.normalizeTemplateType(modality),
        programCode,
        status: this.parseTemplateCsvStatus(statusText),
        createdBy: actor.uid,
        createdByName: actor.name,
        createdByRole: actor.role,
      }];
    });
  }

  private readCsvFile(file: File): Promise<string[][]> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();

      reader.onload = () => {
        try { resolve(this.parseCsv(String(reader.result ?? ''))); }
        catch (error) { reject(error); }
      };
      reader.onerror = () => reject(new Error('No se pudo leer el archivo CSV.'));
      reader.readAsText(file, 'utf-8');
    });
  }

  private parseCsv(content: string): string[][] {
    const rows = parseCsvDocument(content); validateCsvStructure(rows, value => this.normalizeCsvHeader(value)); return rows;
  }

  private csvHeaderIndex(headers: string[]): Map<string, number> {
    return new Map(headers.map((header, index) => [this.normalizeCsvHeader(header), index]));
  }

  private csvValue(row: string[], headers: Map<string, number>, aliases: string[]): string {
    const foundAlias = aliases
      .map((alias) => this.normalizeCsvHeader(alias))
      .find((alias) => headers.has(alias));

    if (!foundAlias) {
      return '';
    }

    return row[headers.get(foundAlias) ?? -1]?.trim() ?? '';
  }

  private normalizeCsvHeader(value: string): string {
    const normalized = this.normalizeSearchText(value).replace(/\s+/g, '_');
    const aliases: Record<string, string> = {category:'categoria',categorynumber:'categoria',numero_categoria:'categoria',
      programcode:'programa',abreviatura:'programa',programname:'nombre_programa',licenciatura:'nombre_programa',carrera:'nombre_programa',
      status:'estado',activo:'estado',nombre_corto:'nombre_corto_moodle',shortname:'nombre_corto_moodle',templatecourse:'nombre_corto_moodle',
      template_course:'nombre_corto_moodle',plantilla:'nombre_corto_moodle',name:'nombre',nombre_plantilla:'nombre',modalidad:'tipo',modality:'tipo'};
    return aliases[normalized] ?? normalized;
  }

  private parseStatus(value: string): MoodleCatalogStatus {
    const normalized = this.normalizeSearchText(value);

    return normalized === 'no' || normalized === 'inactivo' || normalized === '0'
      ? 'Inactivo'
      : 'Activo';
  }

  private parseTemplateCsvStatus(value: string): MoodleCatalogStatus {
    const normalized = this.normalizeSearchText(value);
    if (['', 'si', 'activo', '1'].includes(normalized)) return 'Activo';
    if (['no', 'inactivo', '0'].includes(normalized)) return 'Inactivo';
    return value.trim() as MoodleCatalogStatus;
  }

  private normalizeTemplateType(value: string): string {
    const normalized = this.normalizeSearchText(value);

    if (normalized === 'axiologica' || normalized === 'axiologica-generica' || normalized === 'axiologica generica') {
      return 'Axiologica-Generica';
    }

    if (normalized === 'axiologica-transversales' || normalized === 'axiologica transversales') {
      return 'Axiologica-Transversales';
    }

    if (normalized === 'demo') {
      return 'Demo';
    }

    if (normalized === 'transversal') {
      return 'Transversal';
    }

    if (normalized === 'propedeutico') {
      return 'Propedeutico';
    }

    if (normalized === 'fusionadas de maestria' || normalized === 'fusionadas-de-maestria') {
      return 'Fusionadas de Maestria';
    }

    if (normalized === 'profesionalizantes compartidas' || normalized === 'profesionalizantes-compartidas') {
      return 'Profesionalizantes Compartidas';
    }

    if (normalized === 'programa' || normalized === 'por programa') {
      return 'Por programa';
    }

    return normalized === 'generica' ? 'Generica' : value.trim();
  }

  private actorData(): ActorData | null {
    const currentSession = this.session();
    const appUser = currentSession?.appUser;

    if (!currentSession || !appUser) {
      return null;
    }

    return {
      uid: currentSession.authUid,
      name: appUser.name,
      role: appUser.role,
    };
  }

  private moodleShortname(assignment: AcademicAssignment): string {
    return this.moodleFullname(assignment).replace(/\s+/g, '_');
  }

  private moodleFullname(assignment: AcademicAssignment): string {
    const subjectName = this.subjectNameWithoutInitialCode(assignment.subjectName);
    const courseName = `${assignment.moodleId ?? ''} ${subjectName} ${assignment.cycle ?? ''}`;

    return this.usesTitleCaseForMoodleCourse(assignment)
      ? this.toMoodleCourseTitle(courseName)
      : this.normalizeMoodleCourseText(courseName);
  }

  private subjectNameWithoutInitialCode(value: string): string {
    return this.normalizeMoodleCourseText(value)
      .replace(/^(?:AX|PSIC|[A-Z]{2,12})\d{2,4}\s*(?:[-–—:]\s*)?/, '')
      .trim();
  }

  private normalizeMoodleCourseText(value: unknown): string {
    return String(value ?? '')
      .trim()
      .toUpperCase()
      .replace(/\s+/g, ' ');
  }

  private toMoodleCourseTitle(value: string): string {
    return this.normalizeMoodleCourseText(value)
      .toLocaleLowerCase('es-MX')
      .replace(/(^|[^\p{L}\p{N}])(\p{L})/gu, (_match, prefix: string, letter: string) =>
        `${prefix}${letter.toLocaleUpperCase('es-MX')}`,
      );
  }

  private usesTitleCaseForMoodleCourse(assignment: AcademicAssignment): boolean {
    const mode = this.assignmentBatchMode(assignment);

    return mode === 'Ejecutivo'
      || mode === 'Virtual'
      || mode === 'Especiales'
      || mode === 'Posgrados';
  }

  private currentInstitutionalUsername(): string {
    const email = this.session()?.email ?? this.session()?.appUser?.email ?? '';
    const [username] = email.split('@');

    return username.trim().toLowerCase();
  }

  private moodleGroupEnrollmentTargets(assignment: AcademicAssignment): string[] {
    const shared:unknown = assignment.sharedGroups;
    const targets = [
      assignment.group,
      ...(Array.isArray(shared) ? shared : shared == null ? [] : [shared]),
    ];

    return Array.from(new Set(
      targets
        .map((target) => {
          if (target == null) return '';
          if (typeof target !== 'string' && typeof target !== 'number') throw Error('Hay un grupo compartido con formato no reconocido.');
          return String(target).trim().toUpperCase();
        })
        .filter(Boolean),
    ));
  }

  private wasUpdatedInLast24Hours(assignment: AcademicAssignment): boolean {
    const updatedAt = Date.parse(assignment.updatedAt ?? '');

    if (Number.isNaN(updatedAt)) {
      return false;
    }

    const elapsed = Date.now() - updatedAt;
    return elapsed >= 0 && elapsed <= 24 * 60 * 60 * 1000;
  }

  private moodleStudentEnrollmentTargets(assignment: AcademicAssignment): string[] {
    return Array.from(new Set(
      this.splitEnrollmentValues(assignment.studentEnrollments)
        .map((student) => this.normalizeStudentUsername(student))
        .filter(Boolean),
    ));
  }

  private moodleTeacherEnrollmentTarget(assignment: AcademicAssignment): string {
    const teacherUser = String(assignment.teacherMoodleUser ?? '').trim().toLowerCase();
    const teacherName = String(assignment.teacherName ?? '').trim().toUpperCase();

    if (!teacherUser || !/^[a-z0-9._-]+$/.test(teacherUser)
      || teacherUser.includes('temporalmente')
      || teacherName.includes('TEMPORALMENTE SIN DOCENTE')) {
      return '';
    }

    return teacherUser;
  }

  private normalizeStudentUsername(value: string): string {
    const normalized = value.trim().toLowerCase().replace(/\s+/g, '');

    if (!normalized) {
      return '';
    }

    return normalized.startsWith('tup') ? normalized : `tup${normalized}`;
  }

  private splitEnrollmentValues(value: unknown): string[] {
    return String(value ?? '')
      .split(/[\n,;]+/)
      .map((item) => item.trim())
      .filter(Boolean);
  }

  private normalizeForMoodle(value: string): string {
    return value
      .trim()
      .toUpperCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ');
  }

  private normalizeTemplateCourseKey(value: string): string {
    return this.normalizeForMoodle(value).replace(/[\s-]+/g, '_');
  }

  private normalizeCourseComparableKey(value: string): string {
    return this.normalizeForMoodle(value)
      .replace(/^\d+\s*[-_ ]+\s*/, '')
      .replace(/^(?:AX|PSIC|[A-Z]{2,12})\d{2,4}\s*[-_: ]+\s*/, '')
      .replace(/[^A-Z0-9]+/g, '');
  }

  private normalizeHealthSection01TemplateKey(value: string): string {
    const key = this.normalizeCourseComparableKey(value).replace(/CURSOPADRE$/, '');

    return key === 'ANATOMIAYFISIOLOGIAHUMANAI'
      ? 'ANATOMIAYFISIOLOGIAI'
      : key;
  }

  private extractInitialOperationalCode(value: string): string {
    return /^([A-Z]{2,12}\d{1,4})(?=$|[^A-Z0-9])/.exec(this.normalizeForMoodle(value))?.[1] ?? '';
  }

  private normalizeSearchText(value: string): string {
    return value
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ');
  }

  private normalizeProgramCode(value: string): string {
    return value.trim().toUpperCase();
  }

  private findProgramOption(value: string): ProgramOption | null {
    const normalizedValue = this.normalizeSearchText(value);
    const normalizedCode = this.normalizeProgramCode(value.split('-')[0] ?? value);

    return this.programOptions().find((option) =>
      option.code === normalizedCode
      || this.normalizeSearchText(option.label) === normalizedValue
      || this.normalizeSearchText(option.code) === normalizedValue,
    ) ?? null;
  }

  private findTemplateProgramOption(value: string): ProgramOption | null {
    const normalizedValue = this.normalizeSearchText(value);
    const normalizedCode = this.normalizeProgramCode(value.split('-')[0] ?? value);

    return this.templateProgramOptions().find((option) =>
      option.code === normalizedCode
      || this.normalizeSearchText(option.label) === normalizedValue
      || this.normalizeSearchText(option.code) === normalizedValue,
    ) ?? null;
  }

  private programOptionLabel(code: string, name: string): string {
    const normalizedCode = this.normalizeCategoryProgramAlias(code);
    const option = this.programOptions().find((currentOption) => currentOption.code === normalizedCode);

    if (option) {
      return option.label;
    }

    return name.trim() ? `${normalizedCode} - ${name.trim()}` : normalizedCode;
  }

  private normalizeCategoryProgramAlias(programCode: string): string {
    const normalizedCode = this.normalizeProgramCode(programCode);

    return CATEGORY_PROGRAM_ALIASES[normalizedCode] ?? normalizedCode;
  }

  private escapeCsvValue(value: unknown): string {
    const escaped = String(value ?? '').replace(/"/g, '""');

    return /[",\n\r]/.test(escaped) ? `"${escaped}"` : escaped;
  }

  private downloadTextFile(content: string, fileName: string, type: string): void {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');

    link.href = url;
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(url);
  }

  private emptyCategoryForm(): CategoryFormState {
    return {
      categoryNumber: '',
      programCode: '',
      programName: '',
      status: 'Activo',
    };
  }

  private emptyTemplateForm(): TemplateFormState {
    return {
      templateCourse: '',
      modality: 'Generica',
      programCode: '',
      status: 'Activo',
    };
  }

  private showMessage(message: string, type: 'success' | 'error'): void {
    this.formMessage = message;
    this.formMessageType = type;

    window.setTimeout(() => {
      if (this.formMessage === message) {
        this.formMessage = '';
      }
    }, 3500);
  }

  private showCsvMessage(message: string, type: 'success' | 'error'): void {
    this.csvMessage = message;
    this.csvMessageType = type;

    window.setTimeout(() => {
      if (this.csvMessage === message) {
        this.csvMessage = '';
      }
    }, 4500);
  }

  private dismissMessages(): void {
    this.formMessage = '';
    this.csvMessage = '';
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
