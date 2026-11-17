import { CommonModule } from '@angular/common';
import { randomId } from '../../../core/utils/random-id';
import { Component, computed, effect, inject, signal, ElementRef, viewChild, OnDestroy } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { CycleScopePickerComponent } from './cycle-scope-picker.component';
import { UserSessionService } from '../../../core/auth/user-session.service';
import { demoDisplayName } from '../../../core/data/demo-display-name';
import { AppUser, EffectiveLevel, ModuleAccess } from '../data/users.repository';
import { SecurityService, SecurityDirectory, SecurityRecord, SECURITY_MODULES, MigrationPreview, InheritancePreview, UserDeletionPreview, UserDeletionResult } from '../data/security.service';

@Component({
  host: { '(window:focus)': 'refreshDirectory()' },
  selector: 'spai-security-console', imports: [CommonModule, FormsModule, CycleScopePickerComponent],
  templateUrl: './security-console.component.html', styleUrl: './security-console.component.css',
})
export class SecurityConsoleComponent implements OnDestroy {
  readonly editorSteps = [
    { id: 'access-data', number: 1, label: 'Datos de acceso' },
    { id: 'academic-scope', number: 2, label: 'Alcance académico' },
    { id: 'available-modules', number: 3, label: 'Módulos disponibles' },
    { id: 'special-faculties', number: 4, label: 'Facultades especiales' },
  ];
  activeEditorSection = 'access-data';
  navigateEditor(id: string): void {
    const section = this.editorDialog()?.nativeElement.querySelector<HTMLElement>('#' + id);
    const body = section?.closest<HTMLElement>('.editor-sections');
    if (!section || !body) return;
    if (section instanceof HTMLDetailsElement) section.open = true;
    this.activeEditorSection = id;
    section.focus({ preventScroll: true });
    body.scrollTo({ top: body.scrollTop + section.getBoundingClientRect().top - body.getBoundingClientRect().top - 18 });
  }
  trackEditorSection(event: Event): void {
    const body = event.target as HTMLElement;
    const top = body.getBoundingClientRect().top + 70;
    const sections = Array.from(body.querySelectorAll<HTMLElement>('.form-section'));
    const active = sections.filter(section => section.getBoundingClientRect().top <= top).at(-1) ?? sections[0];
    if (active) this.activeEditorSection = active.id;
  }
  initials(name?: string): string { return (typeof name === 'string' ? name : '').trim().split(/\s+/).slice(0, 2).map(part => part[0] ?? '').join('').toUpperCase(); }
  private hasText(value: unknown): value is string { return typeof value === 'string' && value.trim().length > 0; }
  missingProfileFields(user: AppUser): string[] {
    return [!this.hasText(user.name) && 'nombre', !this.hasText(user.email) && 'correo',
      !this.hasText(user.baseRole) && !this.hasText(user.role) && 'perfil',
      !['Activo', 'Inactivo'].includes(user.status) && 'estado de la cuenta'].filter((value): value is string => !!value);
  }
  personLabel(user: AppUser): string { return this.hasText(user.name) ? demoDisplayName(user.name, user.authUid, user.baseRole) : 'Registro de usuario incompleto'; }
  profileLabel(user: AppUser): string { return this.roleLabels[user.baseRole ?? ''] || (this.hasText(user.role) ? user.role : 'Perfil no informado'); }
  canViewPerson(user?: AppUser): boolean {
    const actor = this.session.session()?.appUser;
    if (this.directoryState() !== 'ready' || actor?.status !== 'Activo'
      || !(this.general() || actor.capabilities?.includes('MANAGE_CUSTOM_ROLES'))
      || !user || !this.hasText(user.id) || !this.hasText(user.email) || !this.profiles().includes(user)) return false;
    const email = user.email.trim().toLocaleLowerCase();
    return this.profiles().filter(item => item.id === user.id).length === 1
      && this.profiles().filter(item => typeof item.email === 'string' && item.email.trim().toLocaleLowerCase() === email).length === 1;
  }
  inheritanceTarget(): AppUser | undefined { return this.profiles().find(user => user.id === this.destinationId); }
  scopeText(scope: AppUser['scope']): string {
    return [['Programas',scope?.programs],['Ciclos',scope?.cycles],['Docentes',scope?.teachers],['Campos',scope?.fields]].map(([label, values]) => `${label}: ${this.displayScope(values as string[] | undefined)}`).join(' · ');
  }
  displayScope(values?: string[]): string { return values?.map(value => value === '*' ? 'Todos' : value).join(', ') || 'Sin ámbito'; }
  scopeInput(value: string): string { return value.split(',').map(part => part.trim() === '*' ? 'Todos' : part).join(','); }
  parseScopeInput(value: string): string { return value.split(',').map(part => part.trim().toLocaleLowerCase() === 'todos' ? '*' : part).join(','); }
  selectedCycles(): string[] { return this.values(this.cycles); }
  changeCycles(values: string[]): void { this.cycles = values.join(', '); this.selectionChanged(); }
  canEditScope(): boolean { return this.general() && this.editIntent !== 'assignment' && !(this.mode === 'user' && ['ADMIN_GENERAL','ADMIN_OPERATIVO'].includes(this.baseRole ?? '')); }
  canGrantGlobalCycles(): boolean { return this.canEditScope() && !(this.mode === 'user' && this.editorPerson() && this.isOwnIdentity(this.editorPerson()!)); }
  capabilityText(capabilities: string[]): string { return capabilities.map(capability => this.capabilityLabels[capability] || capability).join(', ') || 'Ninguna'; }
  roleSummary(role: SecurityRecord): string {
    const labels = Object.entries(role.permissions ?? {}).filter(([,level]) => level === 'VIEW' || level === 'EDIT').map(([module]) => this.moduleLabels[module]);
    return labels.length ? 'Módulos: ' + labels.join(', ') : 'Sin módulos concedidos';
  }
  definitionStatus(role: SecurityRecord): string {
    return role.status === 'ACTIVE' ? 'Activa' : role.status === 'RETIRED' ? 'Retirada' : 'Formato heredado: requiere revisión';
  }
  readonly legacyDefinitions = computed(() => this.directory()?.roles_personalizados.filter(r => !['ACTIVE', 'RETIRED'].includes(r.status ?? '')) ?? []);
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly service = inject(SecurityService);
  private readonly session = inject(UserSessionService);
  readonly directory = signal<SecurityDirectory | null>(null);
  readonly directoryState = signal<'loading' | 'ready' | 'error' | 'restricted'>('loading');
  private directoryActor: AppUser | null = null;
  readonly profiles = computed(() => this.directoryActor === this.session.session()?.appUser ? this.directory()?.usuarios.filter(user => !user.identityAliasOf && !user.deletedAt) ?? [] : []);
  readonly activeProfiles = computed(() => this.profiles().filter(user => user.status === 'Activo'));
  readonly legacyProfiles = computed(() => this.profiles().filter(user => user.permissionSchemaVersion !== 2));
  readonly activeAssignments = computed(() => this.directory()?.asignaciones_roles.filter(item => item.status === 'ACTIVE') ?? []);
  readonly pendingReviews = computed(() => this.directory()?.revisiones_roles.filter(item => item.status === 'REQUIERE_REVISION_ADMIN_GENERAL') ?? []);
  readonly liveDelegations = computed(() => this.directory()?.delegaciones.filter(grant => grant.status === 'ACTIVE' && this.activeProfiles().some(user => user.id === grant.userId && user.delegationId === grant.id)) ?? []);
  confirmation: { command: Record<string,unknown>; generation: number; title: string; recipient: string; impact: string } | null = null;
  private dialogOpener: HTMLElement | null = null;
  readonly general = computed(() => this.session.session()?.appUser?.baseRole === 'ADMIN_GENERAL');
  readonly modules = SECURITY_MODULES;
  readonly moduleLabels: Record<string,string> = {dashboard:'Dashboard',usuarios:'Usuarios',ciclos:'Ciclos académicos',nomenclaturas:'Nomenclaturas',grupos:'Grupos',docentes:'Docentes',asignaturas:'Asignaturas',asignaciones:'Asignaciones',solicitudes:'Solicitudes',ligasMeet:'Ligas Meet',moodle:'Moodle',bitacora:'Bitácora'};
  levelLabel(level?: string): string { return level === 'EDIT' ? 'Consultar y editar' : level === 'VIEW' ? 'Consultar' : 'Sin acceso'; }

  readonly baseRoles = ['COORDINACION_ACADEMICA', 'ALTA_DOCENTES', 'ADMIN_GENERAL', 'CUSTOM'] as const;
  readonly roleLabels: Record<string, string> = { COORDINACION_ACADEMICA: 'Coordinación Académica', ALTA_DOCENTES: 'Alta de Docentes', ADMIN_OPERATIVO: 'Unificación pendiente', ADMIN_GENERAL: 'Sistemas', CUSTOM: 'Acceso personalizado', PENDING: 'Sin configurar' };
  readonly capabilities = ['MANAGE_CUSTOM_ROLES', 'VALIDATE_TEACHERS', 'MANAGE_CYCLES', 'CONFIRM_MOODLE_UPDATE', 'MANAGE_MOODLE_TEMPLATES', 'VIEW_DELETED_ASSIGNMENTS', 'RECOVER_DELETED_RECORDS', 'PURGE_CYCLE', 'OPERATE_EXCEPTIONAL_CHANGE', 'REQUEST_TEACHER_MOODLE_IDENTITY', 'RESOLVE_ASSIGNMENT_DELETION', 'DELETE_LOADED_ASSIGNMENTS', 'CONFIRM_MOODLE_RETIREMENT', 'RECONCILE_RESTORED_MOODLE_COURSE'];
  readonly capabilityLabels: Record<string, string> = { VIEW_DELETED_ASSIGNMENTS:'Consultar asignaciones eliminadas (archivo privado)', RESOLVE_ASSIGNMENT_DELETION:'Verificar y resolver bajas de asignaciones En revisión', MANAGE_USERS:'Administrar perfiles institucionales', MANAGE_CUSTOM_ROLE_DEFINITIONS:'Administrar definiciones de roles', MANAGE_SYSTEM_DELEGATIONS:'Administrar delegaciones', RESOLVE_AUX_ROLE_REVIEWS:'Resolver revisiones de roles', CORRECT_TEACHER_MOODLE_IDENTITY:'Corregir identidad docente', MANAGE_CUSTOM_ROLES: 'Asignar roles preaprobados', VALIDATE_TEACHERS: 'Validar docentes', MANAGE_CYCLES: 'Administrar ciclos', CONFIRM_MOODLE_UPDATE: 'Confirmar actualización Moodle', MANAGE_MOODLE_TEMPLATES: 'Administrar plantillas Moodle', RECOVER_DELETED_RECORDS: 'Restaurar asignaciones eliminadas (requiere consulta privada)', PURGE_CYCLE: 'Depurar ciclos (flujo posterior)', OPERATE_EXCEPTIONAL_CHANGE: 'Corrección extraordinaria', REQUEST_TEACHER_MOODLE_IDENTITY: 'Solicitar corrección de identidad docente (flujo posterior)' };
  readonly retirementCapabilityLabels = Object.assign(this.capabilityLabels,{
    DELETE_LOADED_ASSIGNMENTS:'Dar de baja asignaciones cargadas en Moodle',
    CONFIRM_MOODLE_RETIREMENT:'Declarar retiro en Moodle (requiere consulta privada)',
    RECONCILE_RESTORED_MOODLE_COURSE:'Confirmar conciliación de cursos tras restaurar',
  });
  busy = false; error = ''; message = ''; reason = '';
  mode: 'user' | 'role' | 'delegation' | 'operation' | 'preview' | 'person' | 'reviews' | 'regularize' | 'inherit' | 'delete-user' | null = null;
  section: 'summary' | 'assignments' | 'delegations' | 'reviews' = 'summary';
  operation: { request: Record<string, unknown>; title: string; recipient: string; replace?: boolean } | null = null;
  readonly actionLabels: Record<string,string> = {assignRole:'Asignar rol',removeRole:'Retirar rol asignado',deleteRole:'Retirar definición',suspendDelegation:'Suspender delegación',revokeDelegation:'Revocar delegación',resolveReview:'Resolver revisión',approveMapping:'Registrar correspondencia',previewMigration:'Consultar vista previa',applyMigration:'Aplicar migración'};
  statusLabel(value?: string): string { return ({ACTIVE:'Activo',REVOKED:'Revocado',SUSPENDED:'Suspendido',RETIRED:'Retirado',REMOVED:'Retirado',NOT_REQUIRED:'Sin revisión requerida',REQUIERE_REVISION_ADMIN_GENERAL:'Pendiente de Administración General',RESOLVED:'Resuelta',KEEP:'Conservado',REMOVE:'Retirado',REPLACE:'Sustituido',Activo:'Activo',Inactivo:'Inactivo'} as Record<string,string>)[value ?? ''] ?? 'Sin estado informado'; }
  roleInUse(id: string): boolean { return Boolean(this.directory()?.asignaciones_roles.some(a => a.roleId === id && a.status === 'ACTIVE')); }
  changeSection(section: typeof this.section): void { this.section = section; this.reason = ''; this.selectedRoleId = ''; this.selectedUserId = ''; this.preview = null; this.pendingRequest = null; this.error = ''; this.message = ''; }
  selectionChanged(): void { this.reason = ''; this.preview = null; this.pendingRequest = null; }
  legacyPersonChanged(): void { this.selectionChanged(); this.mappingRole = ''; }
  targetId = ''; expectedRevision = 0; name = ''; email = ''; baseRole: AppUser['baseRole'] = 'COORDINACION_ACADEMICA'; status = 'Activo';
  programs = ''; cycles = ''; teachers = ''; fields = '';
  permissions: Partial<Record<keyof ModuleAccess, EffectiveLevel>> = {};
  selectedCapabilities: string[] = [];
  selectedUserId = ''; selectedRoleId = ''; mappingRole = '';
  editIntent: 'profile' | 'assignment' = 'profile';
  readonly scopeBlocks = [
    { key: 'programs', label: 'Programas' }, { key: 'cycles', label: 'Ciclos' },
    { key: 'teachers', label: 'Docentes' }, { key: 'fields', label: 'Campos extraordinarios' },
  ] as const;
  canAssignPerson(user?: AppUser): boolean {
    const actor = this.session.session()?.appUser;
    return this.directoryState() === 'ready' && !!user && actor?.status === 'Activo'
      && (this.general() || actor?.capabilities?.includes('MANAGE_CUSTOM_ROLES') === true)
      && !this.isOwnIdentity(user) && !user.identityAliasOf && user.permissionSchemaVersion === 2
      && !!user.baseRole && !['ADMIN_GENERAL', 'ADMIN_OPERATIVO'].includes(user.baseRole);
  }
  canEditPerson(user?: AppUser): boolean { return !!user && this.canViewPerson(user) && !this.missingProfileFields(user).length && (this.general() || this.canAssignPerson(user)); }
  editorPerson(): AppUser | undefined { return this.profiles().find(user => user.id === this.targetId); }
  assignmentRoles(): SecurityRecord[] {
    // The directory is filtered by the server against the operator's live delegation.
    return this.availableRoles().filter(role => typeof role.approvedBy === 'string' && !this.directory()?.asignaciones_roles.some(
      assignment => assignment.userId === this.targetId && assignment.roleId === role.id && assignment.status === 'ACTIVE'));
  }
  selectedAssignmentRole(): SecurityRecord | undefined { return this.assignmentRoles().find(role => role.id === this.selectedRoleId); }
  assignmentChanged(): void {
    this.selectionChanged();
    const role = this.selectedAssignmentRole();
    this.permissions = { ...role?.permissions }; this.selectedCapabilities = [...(role?.capabilities ?? [])];
    this.programs = role?.scope?.programs?.join(', ') ?? ''; this.cycles = role?.scope?.cycles?.join(', ') ?? '';
    this.teachers = role?.scope?.teachers?.join(', ') ?? ''; this.fields = role?.scope?.fields?.join(', ') ?? '';
  }
  editIntentChanged(): void {
    const intent = this.editIntent, person = this.editorPerson();
    if (!person) return;
    this.open('user', person); this.editIntent = intent;
    if (intent === 'assignment') this.assignmentChanged();
  }
  configuredAccess(user: AppUser): Pick<AppUser, 'permissions' | 'capabilities' | 'scope'> {
    if (user.baseRole === 'ADMIN_GENERAL' && user.effectiveAccess?.active) return user.effectiveAccess;
    if (user.baseRole === 'ADMIN_OPERATIVO') return this.directory()?.delegaciones.find(g => g.id === user.delegationId) ?? user;
    return user;
  }
  personModules(user: AppUser): (keyof ModuleAccess)[] {
    const configured = this.configuredAccess(user);
    return this.modules.filter(module => ['VIEW', 'EDIT'].includes(configured.permissions?.[module] ?? '')
      || ['VIEW', 'EDIT'].includes(user.effectiveAccess?.permissions[module] ?? ''));
  }
  effectiveState(user: AppUser): string {
    if (!['Activo', 'Inactivo'].includes(user.status)) return 'Estado de la cuenta no informado; no se presenta el acceso como habilitado.';
    if (user.status !== 'Activo') return 'Cuenta inactiva: la configuración conservada no habilita acceso.';
    if (!user.effectiveAccess) return 'Acceso efectivo no disponible; vuelve a consultar el directorio.';
    if (!user.effectiveAccess.active) return user.baseRole === 'ADMIN_OPERATIVO'
      ? 'Sin acceso efectivo: la delegación no está vigente.'
      : 'Sin acceso efectivo: requiere regularización del perfil.';
    return 'Autorización vigente; cada operación sigue sujeta a sus permisos y alcances.';
  }
  scopeLabels(access: Pick<AppUser, 'scope' | 'capabilities'>, key: 'programs' | 'cycles' | 'teachers' | 'fields'): string[] {
    const values = access.scope?.[key];
    if (!values?.length) return [key === 'fields' && Array.isArray(values) && !access.capabilities?.includes('OPERATE_EXCEPTIONAL_CHANGE')
      ? 'No aplica: sin facultad extraordinaria' : 'Sin ámbito'];
    const labels: Record<string, string> = {
      teacherId: 'Docente', teacherName: 'Nombre del docente', teacherMoodleUser: 'Identidad docente en Moodle',
      group: 'Grupo', groupIds: 'Grupos', sharedGroups: 'Grupos compartidos', program: 'Programa',
      sharedPrograms: 'Programas compartidos', shared: 'Asignación compartida', studentEnrollments: 'Matrículas', status: 'Estado',
    };
    return values.map(value => value === '*' ? 'Todos' : key === 'fields' ? labels[value] ?? value : value);
  }
  personReviews(): SecurityRecord[] { return this.directory()?.revisiones_roles.filter(review => review.userId === this.selectedUserId) ?? []; }
  personPendingReviews(): number {
    return new Set([
      ...this.personReviews().filter(review => review.status === 'REQUIERE_REVISION_ADMIN_GENERAL').map(review => review.assignmentId ?? review.id),
      ...this.personAssignments().filter(assignment => assignment.reviewStatus === 'REQUIERE_REVISION_ADMIN_GENERAL').map(assignment => assignment.id),
    ]).size;
  }
  preview: MigrationPreview | null = null;
  private pendingRequest: Record<string, unknown> | null = null;
  area = '';
  greetingGender: AppUser['greetingGender'] = 'Femenino';
  roleDirectory = false;
  readonly editorDialog = viewChild<ElementRef<HTMLDialogElement>>('editorDialog');
  private rememberOpener(): void {
    const active = this.element.nativeElement.ownerDocument.activeElement;
    if (active instanceof HTMLElement && !this.editorDialog()?.nativeElement.contains(active)) this.dialogOpener = active;
  }
  showDialog(): void {
    setTimeout(() => {
      const dialog = this.editorDialog()?.nativeElement;
      if (!(this.mode || this.roleDirectory) || !dialog) return;
      if (!dialog.open) dialog.showModal();
      const target = dialog.querySelector<HTMLElement>('input:not([disabled]),textarea:not([disabled]),select:not([disabled])') ?? dialog.querySelector<HTMLElement>('#security-editor-title');
      target?.focus();
    });
  }
  get editorCloseBlocked(): boolean { return this.busy && !(this.mode === 'delete-user' && !this.deletionSubmitted); }
  cancelEditor(event: Event): void { event.preventDefault(); if (!this.editorCloseBlocked) this.closeEditor(); }
  closeEditor(): void {
    this.deletionPreparation++;
    this.cancelDeletionWait?.(); this.cancelDeletionWait = null;
    if (this.mode === 'delete-user' && !this.deletionSubmitted) this.busy = false;
    this.editorDialog()?.nativeElement.close();
    this.selectedUserId = ''; this.selectedRoleId = ''; this.mappingRole = ''; this.preview = null;
    this.inheritancePreview = null; this.sourceId = ''; this.destinationId = ''; this.replaceAccess = false;
    this.deletionPreview = null; this.deletionRequest = null; this.deletionTarget = null;
    this.mode = null; this.editIntent = 'profile'; this.roleDirectory = false; this.operation = null; this.confirmation = null; this.reason = ''; this.pendingRequest = null;
    // Wait for Angular to re-enable the opener after cancelling preparation.
    setTimeout(() => {
      if (!this.mode && !this.roleDirectory) {
        if (this.dialogOpener?.isConnected && !this.dialogOpener.hasAttribute('disabled')) this.dialogOpener.focus();
        else this.element.nativeElement.querySelector<HTMLButtonElement>('.panel-actions button, .section-navigation button')?.focus();
      }
    });
  }
  openRoles(): void { if (!this.general()) return; this.rememberOpener(); this.closeEditor(); this.roleDirectory = true; this.showDialog(); }
  private sessionGeneration = 0;
  private directoryRequest = 0;
  constructor() {
    effect(() => {
      const user = this.session.session()?.appUser;
      this.sessionGeneration++;
      this.pendingDeletions = null; this.deletionTrackingError = '';
      this.selectedUserId = ''; this.selectedRoleId = ''; this.reason = ''; this.error = ''; this.message = ''; this.busy = false;
      this.directory.set(null); this.directoryState.set('restricted'); this.section = 'summary'; this.preview = null; this.closeEditor();
      if (user?.status === 'Activo' && (user.baseRole === 'ADMIN_GENERAL' || user.capabilities?.includes('MANAGE_CUSTOM_ROLES'))) void this.reload();
    });
  }
  refreshDirectory(): void { if (!this.mode && !this.roleDirectory && !this.busy && this.directoryState() !== 'loading' && this.directoryState() !== 'restricted') void this.reload(); }
  async reload(): Promise<void> {
    if (this.mode === 'person') this.closeEditor();
    const actor = this.session.session()?.appUser;
    this.directoryActor = actor ?? null;
    this.directory.set(null); this.directoryState.set('loading'); this.error = '';
    const generation = this.sessionGeneration;
    const request = ++this.directoryRequest;
    try { const data = await this.service.directory(); if (generation === this.sessionGeneration && request === this.directoryRequest && actor === this.session.session()?.appUser) { this.directory.set(data); this.directoryState.set('ready'); } }
    catch (e) { if (generation === this.sessionGeneration && request === this.directoryRequest && actor === this.session.session()?.appUser) { this.directory.set(null); this.directoryState.set('error'); this.error = this.errorText(e); } }
  }
  userName(id?: string): string { const user = this.directory()?.usuarios.find(u => u.id === id); return user ? `${this.personLabel(user)} (${user.email || 'Correo no informado'})` : 'Perfil fuera de esta vista'; }
  roleName(id?: string): string { return this.directory()?.roles_personalizados.find(r => r.id === id)?.name ?? 'Rol conservado en historial'; }
  open(mode: 'user' | 'role' | 'delegation', record?: AppUser | SecurityRecord): void {
    if (['delegation'].includes(mode)) return;
    if (mode === 'user' && record && !this.canEditPerson(record as AppUser)) return;
    if (!this.general() && (mode !== 'user' || !this.canAssignPerson(record as AppUser))) return;
    if (mode === 'user' && (record as AppUser)?.baseRole === 'ADMIN_OPERATIVO') {
      this.beginOperation({action:'unifySystems', targetId:record!.id, expectedRevision:record!.revision ?? 0, confirm:true}, this.personLabel(record as AppUser));
      this.operation!.title = 'Unificar cuenta en Sistemas';
      return;
    }
    this.editIntent = this.general() ? 'profile' : 'assignment';
    this.selectedRoleId = ''; this.selectedUserId = mode === 'user' ? record?.id ?? '' : '';
    this.activeEditorSection = 'access-data';
    this.rememberOpener(); this.inheritancePreview = null; this.operation = null; this.confirmation = null; this.preview = null; this.roleDirectory = false; this.mode = mode; this.showDialog(); this.targetId = record?.id ?? randomId(); this.expectedRevision = record?.revision ?? 0;
    this.name = record?.name ?? ''; this.email = (record as AppUser)?.email ?? '';
    this.area = (record as AppUser)?.area ?? '';
    this.greetingGender = (record as AppUser)?.greetingGender ?? 'Femenino';
    this.baseRole = (record as AppUser)?.baseRole ?? 'CUSTOM'; this.status = record?.status ?? 'Activo';
    const access = mode === 'user' && ['ADMIN_OPERATIVO','ADMIN_GENERAL'].includes(this.baseRole ?? '') ? (record as AppUser)?.effectiveAccess ?? record : record;
    this.permissions = { ...(access?.permissions ?? {}) }; this.selectedCapabilities = [...(access?.capabilities ?? [])];
    this.programs = access?.scope?.programs.join(', ') ?? (record as AppUser)?.assignedPrograms?.join(', ') ?? '';
    this.cycles = access?.scope?.cycles.join(', ') ?? ''; this.teachers = access?.scope?.teachers.join(', ') ?? ''; this.fields = access?.scope?.fields.join(', ') ?? '';
    if (mode === 'delegation') { this.permissions = {}; this.selectedCapabilities = []; this.programs = ''; this.cycles = ''; this.teachers = ''; this.fields = ''; }
    this.reason = ''; this.error = ''; this.pendingRequest = null;
    if (this.editIntent === 'assignment') this.assignmentChanged();
  }
  setPermission(key: keyof ModuleAccess, edit: boolean, checked: boolean): void {
    const previous = this.permissions[key] ?? 'NONE';
    this.permissions = { ...this.permissions, [key]: edit ? (checked ? 'EDIT' : previous === 'EDIT' ? 'VIEW' : previous) : checked ? previous === 'EDIT' ? 'EDIT' : 'VIEW' : 'NONE' };
  }
  quickPermissions(all: boolean): void { this.permissions = Object.fromEntries(this.modules.map(k => [k, all && !['usuarios', 'ciclos', 'moodle', 'bitacora'].includes(k) ? 'VIEW' : 'NONE'])); }
  toggleCapability(cap: string, checked: boolean): void { this.selectedCapabilities = checked ? [...new Set([...this.selectedCapabilities, cap])] : this.selectedCapabilities.filter(c => c !== cap); }
  baseRoleChanged(): void {
    if (this.baseRole === 'ADMIN_GENERAL') { this.permissions=Object.fromEntries(this.modules.map(k=>[k,'EDIT'])); this.selectedCapabilities=[...this.capabilities]; }
    else if (this.baseRole === 'ADMIN_OPERATIVO') { this.permissions={}; this.selectedCapabilities=[]; }
    this.reason=''; this.pendingRequest=null;
  }
  private values(value: string): string[] { return [...new Set(value.split(',').map(v => v.trim()).filter(Boolean))]; }
  async save(): Promise<void> {
    if (this.mode === 'user' && this.editIntent === 'assignment') {
      if (this.canAssignPerson(this.editorPerson())) await this.assign();
      return;
    }
    if (!this.general() || !['user','role','delegation'].includes(this.mode ?? '')) return;
    const scope = { programs: this.values(this.programs), cycles: this.values(this.cycles), teachers: this.values(this.teachers), fields: this.values(this.fields) };
    await this.run({ action: this.mode === 'user' ? 'saveUser' : this.mode === 'role' ? 'saveRole' : 'grantDelegation', targetId: this.targetId, expectedRevision: this.expectedRevision, value: { greetingGender: this.greetingGender, area: this.area.trim(), name: this.name, email: this.email.trim().toLowerCase(), role: this.roleLabels[this.baseRole ?? 'CUSTOM'], baseRole: this.baseRole, status: this.status, permissions: this.permissions, capabilities: this.selectedCapabilities, scope, assignedPrograms: scope.programs } });
  }
  async assign(): Promise<void> {
    const user = this.directory()?.usuarios.find(u => u.id === this.selectedUserId); const role = this.directory()?.roles_personalizados.find(r => r.id === this.selectedRoleId);
    if (!user || !role || !this.canAssignPerson(user) || !this.assignmentRoles().some(item => item.id === role.id)) { this.error = 'Selecciona una persona y un rol autorizado vigente.'; return; }
    this.beginOperation({ action: 'assignRole', targetId: user.id, expectedRevision: user.revision ?? 0, roleId: role.id, roleRevision: role.revision }, `${user.name} — ${role.name}`);
  }
  async action(action: string, item: SecurityRecord, decision?: string): Promise<void> {
    if (action === 'deleteRole' && (!this.general() || this.roleInUse(item.id))) { this.error = 'No se puede retirar una definición con asignaciones vigentes.'; return; }
    this.beginOperation({ action, targetId: item.id, expectedRevision: item.revision, ...(decision ? { decision } : {}) }, action === 'deleteRole' ? item.name ?? item.id : `${this.userName(item.userId)} · ${item.id}`);
  }
  async replaceReview(item: SecurityRecord): Promise<void> {
    this.beginOperation({action:'resolveReview',targetId:item.id,expectedRevision:item.revision,decision:'REPLACE'}, this.userName(item.userId), true);
  }
  async migration(action: string): Promise<void> {
    const user = this.directory()?.usuarios.find(u => u.id === (action === 'applyMigration' ? this.preview?.userId : this.selectedUserId));
    if (!this.general()) return;
    if (!user) { this.error = 'Selecciona un perfil.'; return; }
    if (action === 'approveMapping' && !this.mappingRole) { this.error = 'Selecciona la correspondencia verificada para esta persona.'; return; }
    this.beginOperation({ action, targetId: user.id, expectedRevision: user.revision ?? 0, baseRole: this.mappingRole, ...(action === 'applyMigration' ? { previewId: this.preview?.previewId } : {}) }, user.name);
  }
  private beginOperation(request: Record<string,unknown>, recipient: string, replace = false): void {
    this.rememberOpener(); this.closeEditor(); this.error = ''; this.message = ''; if (replace) this.selectedRoleId = '';
    const decision = request['decision'] ? ` — ${this.statusLabel(String(request['decision']))}` : '';
    this.operation = {request,recipient,title:(this.actionLabels[String(request['action'])] ?? 'Cambio de acceso') + decision,replace}; this.mode = 'operation'; this.showDialog();
  }
  async confirmOperation(): Promise<void> {
    if (!this.operation) return;
    const request = {...this.operation.request};
    if (this.operation.replace) {
      const role = this.directory()?.roles_personalizados.find(r => r.id === this.selectedRoleId && r.status === 'ACTIVE');
      if (!role) { this.error = 'Selecciona el rol de sustitución para esta revisión.'; return; }
      request['roleId'] = role.id; request['roleRevision'] = role.revision;
    }
    await this.run(request);
  }
  async run(request: Record<string, unknown>): Promise<void> {
    if (this.busy) return;

    const impacts: Record<string,string> = {
      unifySystems: 'Esta persona tendrá todas las facultades de Sistemas, con su misma cuenta. Se retirarán sus delegaciones vigentes y se conservarán su estado personal, historial y las asignaciones realizadas a terceros. No se reactiva una cuenta inactiva. Requiere autorización expresa de Sistemas.',
      applyInheritance: 'Copia exactamente la configuración revisada. No cambia identidad ni estado personal. Retira la configuración anterior si se autorizó reemplazo y conserva su historial. La vista previa vence en cinco minutos o al terminar la vigencia del origen; el servidor rechaza cambios posteriores.',
      deleteRole: 'La definición dejará de estar disponible para nuevas asignaciones; se conserva su historial. El servidor rechaza el retiro si tiene asignaciones vigentes.',
      approveMapping: 'Registra una correspondencia verificada. Para un perfil heredado inicia la transición temporal vigente de siete días; no sustituye la migración explícita.',
      previewMigration: 'Genera una vista previa auditable; todavía no modifica los permisos del perfil.',
      applyMigration: 'Aplica únicamente la vista previa identificada. Cambios de perfil, mapeo, delegación o vigencia pueden invalidarla.',
      grantDelegation: 'Otorga una delegación nueva a la persona indicada, con los módulos, capacidades y ámbitos revisados.',
      revokeDelegation: 'Retira las facultades de esta delegación. Los roles ya asignados se conservan y requieren revisión administrativa.',
      suspendDelegation: 'Suspende las facultades de esta delegación; no elimina su historial.',
      removeRole: 'Retira esta asignación de rol a la persona indicada; conserva su historial.',
      assignRole: 'Asigna el rol preaprobado indicado, sujeto al ámbito y facultades vigentes.',
      resolveReview: 'Registra la decisión indicada sobre el rol asignado; no reactiva delegaciones revocadas.',
    };
    this.confirmation = { command: {...request,reason:this.reason.trim()}, generation:this.sessionGeneration, title:this.operation?.title ?? (this.mode === 'role' ? 'Guardar definición de rol' : this.mode === 'delegation' ? 'Otorgar delegación' : 'Guardar perfil institucional'), recipient:this.operation?.recipient ?? this.name, impact:impacts[String(request['action'])] ?? 'Guarda la configuración revisada para este destinatario y registra el cambio en bitácora.' };
    this.showDialog();
  }
  backToEditor(): void { this.confirmation = null; this.showDialog(); }
  async confirmChange(): Promise<void> {
    const draft = this.confirmation;
    if (!draft || this.busy || draft.generation !== this.sessionGeneration) return;
    if (this.reason.trim().length < 4) { this.error = 'Indica un motivo de al menos cuatro caracteres.'; return; }
    const generation = draft.generation, command = {...draft.command,reason:this.reason.trim()}, serialized = JSON.stringify(command);
    if (!this.pendingRequest || this.pendingRequest['draft'] !== serialized) this.pendingRequest = {draft:serialized,operationId:randomId()};
    this.busy = true; this.error = ''; this.message = '';
    try {
      const result = await this.service.command({...command,operationId:this.pendingRequest['operationId']});
      if (generation !== this.sessionGeneration) return;
      this.pendingRequest = null;
      if (result.preview) {
        this.preview = result.preview; this.operation = null; this.confirmation = null; this.reason = ''; this.mode = 'preview'; this.showDialog();
      } else {
        this.closeEditor(); await this.reload();
        if (generation === this.sessionGeneration) this.message = 'Operación confirmada y auditada.';
      }
    } catch (e) {
      if (generation === this.sessionGeneration) { this.error = this.errorText(e); this.confirmation = null; this.showDialog(); }
    } finally { if (generation === this.sessionGeneration) this.busy = false; }
  }
  readonly coordinators = computed(() => this.profiles().filter(u => u.baseRole === 'COORDINACION_ACADEMICA'));
  readonly availableRoles = computed(() => this.directory()?.roles_personalizados.filter(r => r.status === 'ACTIVE') ?? []);
  selectedPerson(): AppUser | undefined { return this.profiles().find(u => u.id === this.selectedUserId && this.canViewPerson(u)); }
  personAssignments(): SecurityRecord[] { return this.directory()?.asignaciones_roles.filter(a => a.userId === this.selectedUserId) ?? []; }
  activePersonAssignments(): number { return this.personAssignments().filter(a => a.status === 'ACTIVE').length; }
  personDelegations(): SecurityRecord[] { return this.directory()?.delegaciones.filter(a => a.userId === this.selectedUserId) ?? []; }
  accessSummary(user: AppUser, compact = true): string {
    if (!user) return '';
    if (!['Activo', 'Inactivo'].includes(user.status)) return 'Acceso sin confirmar: estado no informado';
    if (user.status !== 'Activo') return 'Cuenta inactiva';
    if (user.permissionSchemaVersion !== 2) return 'Requiere regularización';
    if (user.effectiveAccess && !user.effectiveAccess.active) return 'Sin autorización vigente';
    if (user.baseRole === 'ADMIN_GENERAL') return 'Módulos institucionales';
    const grant=this.directory()?.delegaciones.find(g => g.id === user.delegationId && g.status === 'ACTIVE');
    const permissions=user.effectiveAccess?.permissions ?? (user.baseRole === 'ADMIN_OPERATIVO' ? grant?.permissions : user.permissions);
    const entries=Object.entries(permissions ?? {}).filter(([,v]) => v==='VIEW' || v==='EDIT');
    return entries.length ? (compact ? entries.slice(0,3).map(([k])=>this.moduleLabels[k]).join(', ') + (entries.length>3 ? ' y '+(entries.length-3)+' más; ver ficha' : '') : entries.map(([k,v])=>this.moduleLabels[k]+' ('+this.levelLabel(v)+')').join(', ')) : 'Sin módulos vigentes';
  }
  openPerson(user: AppUser): void { this.rememberOpener(); this.closeEditor(); if (!this.canViewPerson(user)) { this.error='No se puede abrir la ficha: la identidad no está confirmada en el directorio autorizado vigente.'; return; } this.error=''; this.selectedUserId=user.id; this.mode='person'; this.showDialog(); }
  deletionPreview: UserDeletionPreview | null = null;
  deletionTarget: AppUser | null = null;
  private deletionRequest: Record<string, unknown> | null = null;
  private deletionPreparation = 0;
  private cancelDeletionWait: (() => void) | null = null;
  ngOnDestroy(): void { this.sessionGeneration++; this.deletionPreparation++; this.cancelDeletionWait?.(); }
  get deletionSubmitted(): boolean { return this.deletionRequest !== null; }
  pendingDeletions: UserDeletionResult[] | null = null;
  deletionTrackingError = '';
  canDeletePerson(user: AppUser): boolean { return this.general() && this.canViewPerson(user) && typeof user.name === 'string' && !!user.name.trim() && !user.deletedAt; }
  async openDeletion(user: AppUser): Promise<void> {
    if (!this.canDeletePerson(user) || this.busy) return;
    this.rememberOpener(); this.closeEditor(); this.deletionTarget=user; this.mode='delete-user'; this.error=''; this.reason=''; this.showDialog();
    await this.prepareDeletion();
  }
  async prepareDeletion(): Promise<void> {
    const user = this.deletionTarget;
    if (this.busy || this.mode !== 'delete-user' || !user || this.deletionSubmitted || !this.canDeletePerson(user)) return;
    const generation=this.sessionGeneration, request=++this.deletionPreparation;
    const current=()=>generation===this.sessionGeneration && request===this.deletionPreparation && this.mode==='delete-user' && this.deletionTarget===user;
    this.busy=true; this.error=''; this.reason=''; this.deletionPreview=null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const deadline = new Promise<never>((_resolve,reject)=>{
        timer=setTimeout(()=>reject(new Error('La verificación tardó demasiado. No se ha eliminado la cuenta. Reintenta la verificación.')),15000);
        this.cancelDeletionWait=()=>reject(new Error('Verificación cancelada.'));
      });
      const response=await Promise.race([this.service.deletion({action:'prepare',targetId:user.id}),deadline]);
      if(!current()) return;
      const preview=response.preview;
      if(!preview || preview.targetId!==user.id || !preview.token || preview.expiresAt<=Date.now()) throw new Error('No se pudo confirmar la identidad y autorización vigentes. Reintenta la verificación.');
      this.deletionPreview=preview;
    } catch(e) { if(current()) {
      this.deletionPreview=null;
      const code=(e as {code?: string})?.code;
      this.error=code && ['functions/internal','functions/unavailable','functions/deadline-exceeded'].includes(code)
        ? 'No se pudo verificar la identidad y autorización. No se ha eliminado la cuenta. Reintenta la verificación.' : this.errorText(e);
    } }
    finally { clearTimeout(timer); if(current()) {this.busy=false;this.cancelDeletionWait=null;} }
  }
  async confirmDeletion(): Promise<void> {
    if(this.busy || !this.general() || !this.deletionPreview || this.reason.trim().length<4) return;
    const generation=this.sessionGeneration; this.busy=true; this.error='';
    this.deletionRequest??={action:'confirm',operationId:randomId(),token:this.deletionPreview.token,reason:this.reason.trim()};
    try {
      const response=await this.service.deletion(this.deletionRequest);
      if(generation!==this.sessionGeneration) return;
      this.closeEditor(); await this.reload();
      if(generation===this.sessionGeneration) {this.message=response.result?.message??'Consulta el seguimiento de la baja.';await this.loadPendingDeletions();}
    } catch(e) { if(generation===this.sessionGeneration) this.error=this.errorText(e); }
    finally { if(generation===this.sessionGeneration) this.busy=false; }
  }
  async loadPendingDeletions(): Promise<void> {
    if(!this.general()) return;
    const generation=this.sessionGeneration;this.pendingDeletions=null;this.deletionTrackingError='';
    try {const response=await this.service.deletion({action:'pending'});if(generation===this.sessionGeneration)this.pendingDeletions=response.pending??[];}
    catch(e){if(generation===this.sessionGeneration)this.deletionTrackingError=this.errorText(e);}
  }
  async retryDeletion(job: UserDeletionResult): Promise<void> {
    if(!this.general() || this.busy) return;
    const generation=this.sessionGeneration;this.busy=true;this.deletionTrackingError='';
    try {const response=await this.service.deletion({action:'retry',operationId:job.operationId});if(generation===this.sessionGeneration){this.message=response.result?.message??'Consulta el seguimiento de la baja.';await this.loadPendingDeletions();}}
    catch(e){if(generation===this.sessionGeneration)this.deletionTrackingError=this.errorText(e);}
    finally{if(generation===this.sessionGeneration)this.busy=false;}
  }
  openReviews(): void { if (!this.general()) return; this.rememberOpener(); this.closeEditor(); this.mode='reviews'; this.showDialog(); }
  regularize(): void { if (!this.general()) return; this.mappingRole=''; this.reason=''; this.mode='regularize'; this.showDialog(); }
  sourceId = ''; destinationId = ''; replaceAccess = false;
  inheritancePreview: InheritancePreview | null = null;
  inheritanceSource(): AppUser | undefined { return this.profiles().find(u => u.id === this.sourceId); }
  inheritanceGrant(): SecurityRecord | undefined { return this.directory()?.delegaciones.find(g => g.id === this.inheritanceSource()?.delegationId); }
  inheritanceRoles(): SecurityRecord[] { return this.directory()?.asignaciones_roles.filter(a => a.userId === this.sourceId && a.status === 'ACTIVE') ?? []; }
  isOwnIdentity(user: AppUser): boolean { return user.id === this.session.session()?.authUid; }
  inheritanceChanged(): void { this.inheritancePreview=null; this.reason=''; this.pendingRequest=null; this.error=''; }
  async prepareInheritance(): Promise<void> {
    if (!this.general() || this.busy || !this.sourceId || !this.destinationId) return;
    this.busy=true; this.error=''; const generation=this.sessionGeneration;
    const request={action:'previewInheritance',sourceId:this.sourceId,targetId:this.destinationId,replace:this.replaceAccess};
    const draft=JSON.stringify(request);
    if (!this.pendingRequest || this.pendingRequest['draft']!==draft) this.pendingRequest={draft,operationId:randomId()};
    try {
      const result=await this.service.command({...request,operationId:this.pendingRequest['operationId']});
      if (generation!==this.sessionGeneration) return;
      this.inheritancePreview=result.inheritancePreview??null; this.pendingRequest=null; this.showDialog();
    } catch(e) { if (generation===this.sessionGeneration) this.error=this.errorText(e); }
    finally { if (generation===this.sessionGeneration) this.busy=false; }
  }
  reviewInheritance(): void {
    const p=this.inheritancePreview; if (!p) return;
    this.operation={request:{},title:p.replace?'Reemplazar acceso existente':'Heredar acceso institucional',recipient:p.sourceName+' → '+p.targetName};
    void this.run({action:'applyInheritance',targetId:p.targetId,previewId:p.previewId});
    this.operation=null;
  }
  openInheritance(): void { if (!this.general()) return; this.rememberOpener(); this.closeEditor(); this.mode='inherit'; this.showDialog(); }
  private errorText(e: unknown): string { return e instanceof Error ? e.message : 'No se confirmó la operación. Conserva los datos y vuelve a consultar.'; }
}
