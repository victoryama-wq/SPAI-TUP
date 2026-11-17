import { CommonModule } from '@angular/common';
import { afterRenderEffect, Component, computed, ElementRef, inject, input, signal, viewChild } from '@angular/core';
import { auditReopenReason, auditCycleTransition } from '../../../core/data/audit-display';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { canOpenPrivateRecovery } from '../../users/data/module-permission.service';
import {
  AuditLogEntry,
  AuditLogRepository,
} from '../../../core/data/audit-log.repository';
import { UserSessionService } from '../../../core/auth/user-session.service';
import { AssignmentChangeNotificationsRepository } from '../../../core/data/assignment-change-notifications.repository';
import { CyclesRepository } from '../../cycles/data/cycles.repository';
import { AssignmentRecoveryPageComponent } from './assignment-recovery-page.component';
import { EffectAuditDetailComponent } from './effect-audit-detail.component';
import { environment } from '../../../../environments/environment';
import { consolidatedLocal } from '../../../core/data/consolidated-local';

type PeriodFilter = 'Todos' | 'Hoy' | '7 dias' | '30 dias';

interface SummaryRow {
  label: string;
  value: number;
}

@Component({
  selector: 'app-audit-log-page',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, AssignmentRecoveryPageComponent, EffectAuditDetailComponent],
  providers: [AuditLogRepository],
  templateUrl: './audit-log-page.component.html',
  styleUrl: './audit-log-page.component.css',
})
export class AuditLogPageComponent {
  readonly showRecovery = input(false);
  readonly reasonDialog = viewChild<ElementRef<HTMLDialogElement>>('reasonDialog');
  private readonly reasonEntryId = signal<string | null>(null);
  private reasonOpener: HTMLElement | null = null;
  readonly reasonEntry = computed(() => this.entries().find(entry => entry.id === this.reasonEntryId()) ?? null);
  constructor() {
    afterRenderEffect(() => {
      const dialog = this.reasonDialog()?.nativeElement;
      if (!dialog) return;
      if (this.reasonEntry()) {
        if (!dialog.open) { dialog.showModal(); dialog.querySelector<HTMLElement>('[data-initial-focus]')?.focus(); }
      } else if (dialog.open) {
        dialog.close();
        if (this.reasonOpener?.isConnected) this.reasonOpener.focus();
        this.reasonOpener = null;
      }
    });
  }
  reopenReason(entry: AuditLogEntry): string | null { return auditReopenReason(entry as unknown as Record<string, unknown>); }
  entryReason(entry: AuditLogEntry): string | null {
    return this.reopenReason(entry) ?? (typeof entry.reason === 'string' && entry.reason.trim() ? entry.reason.trim() : null);
  }
  reasonTitle(entry: AuditLogEntry): string { return this.reopenReason(entry) ? 'Motivo de reapertura' : 'Motivo registrado'; }
  cycleTransition(entry: AuditLogEntry): string { return auditCycleTransition(entry as unknown as Record<string, unknown>); }
  reasonSummary(reason: string): string { return reason.length > 160 ? reason.slice(0, 160) + '…' : reason; }
  showReason(entry: AuditLogEntry, event: Event): void {
    if (!this.entries().some(current => current.id === entry.id) || !this.entryReason(entry)) return;
    this.reasonOpener = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    this.reasonEntryId.set(entry.id);
  }
  closeReason(event?: Event): void { event?.preventDefault(); this.reasonEntryId.set(null); }
  private readonly auditLogRepository = inject(AuditLogRepository);
  private readonly cyclesRepository = inject(CyclesRepository);
  private readonly userSessionService = inject(UserSessionService);
  readonly canOpenRecovery=computed(()=>canOpenPrivateRecovery(this.userSessionService.session()?.appUser));
  readonly canOpenEffectAudit=computed(()=>((environment as {protectedOperations?:boolean}).protectedOperations===true || environment.mode==='local'&&(window.location.port==='4222'||consolidatedLocal()))
    && this.userSessionService.session()?.appUser?.baseRole==='ADMIN_GENERAL'
    && this.userSessionService.session()?.appUser?.status==='Activo');
  private readonly assignmentChangeNotificationsRepository = inject(AssignmentChangeNotificationsRepository);
  private readonly metadataKeysToHide = new Set([
    'action',
    'createdAt',
    'description',
    'entity',
    'entityId',
    'module',
    'user',
    'userRole',
  ]);

  readonly entries = this.auditLogRepository.entries;
  readonly readError = this.auditLogRepository.entriesReadError;
  readonly ready = this.auditLogRepository.ready;
  readonly readState = this.auditLogRepository.readState;
  readonly readMessage = computed(() => this.readState() === 'restricted'
    ? 'Sin ámbito institucional de Bitácora concedido. Solicita revisión a Administración General.'
    : this.auditLogRepository.readMessage());
  retry(): void { void this.auditLogRepository.refreshFromServer().catch(() => undefined); }
  readonly activeCycle = this.cyclesRepository.activeCycle;
  readonly searchTerm = signal('');
  readonly selectedModule = signal('Todos');
  readonly selectedAction = signal('Todas');
  readonly selectedPeriod = signal<PeriodFilter>('Todos');
  readonly pageSize = signal(10);
  readonly currentPage = signal(1);
  readonly isUpdatingAssignmentChangeNotifications = signal(false);
  readonly assignmentChangeNotificationsMessage = signal('');
  readonly assignmentChangeNotificationsEnabled = this.assignmentChangeNotificationsRepository.enabled;
  readonly assignmentChangeNotificationsReadError = this.assignmentChangeNotificationsRepository.readError;
  readonly canManageAssignmentChangeNotifications = computed(() => {
    const appUser = this.userSessionService.session()?.appUser;

    return appUser?.status === 'Activo' && appUser.baseRole === 'ADMIN_GENERAL';
  });

  readonly sortedEntries = computed(() =>
    [...this.entries()].sort((left, right) => this.timeValue(right.createdAt) - this.timeValue(left.createdAt)),
  );

  readonly moduleOptions = computed(() => this.uniqueValues(this.sortedEntries().map((entry) => entry.module)));
  readonly actionOptions = computed(() => this.uniqueValues(this.sortedEntries().map((entry) => entry.action)));

  readonly filteredEntries = computed(() => {
    const query = this.normalize(this.searchTerm());
    const module = this.selectedModule();
    const action = this.selectedAction();
    const period = this.selectedPeriod();

    return this.sortedEntries().filter((entry) => {
      const matchesModule = module === 'Todos' || entry.module === module;
      const matchesAction = action === 'Todas' || entry.action === action;
      const matchesPeriod = this.matchesPeriod(entry.createdAt, period);
      const matchesQuery = !query || this.entrySearchText(entry).includes(query);

      return matchesModule && matchesAction && matchesPeriod && matchesQuery;
    });
  });

  readonly totalPages = computed(() => Math.max(1, Math.ceil(this.filteredEntries().length / this.pageSize())));

  readonly visibleEntries = computed(() => {
    const page = this.safeCurrentPage();
    const start = (page - 1) * this.pageSize();
    return this.filteredEntries().slice(start, start + this.pageSize());
  });

  readonly pageStart = computed(() =>
    this.filteredEntries().length ? (this.safeCurrentPage() - 1) * this.pageSize() + 1 : 0,
  );

  readonly pageEnd = computed(() =>
    Math.min(this.safeCurrentPage() * this.pageSize(), this.filteredEntries().length),
  );

  readonly todayCount = computed(() =>
    this.sortedEntries().filter((entry) => this.matchesPeriod(entry.createdAt, 'Hoy')).length,
  );

  readonly activeUsersCount = computed(() =>
    new Set(this.sortedEntries().map((entry) => entry.user).filter(Boolean)).size,
  );

  readonly moduleSummary = computed(() => this.buildSummary(this.filteredEntries().map((entry) => entry.module), 6));
  readonly actionSummary = computed(() => this.buildSummary(this.filteredEntries().map((entry) => entry.action), 6));
  readonly lastEntry = computed(() => this.sortedEntries()[0] ?? null);

  setSearchTerm(value: string): void {
    this.searchTerm.set(value);
    this.resetPage();
  }

  setModule(value: string): void {
    this.selectedModule.set(value);
    this.resetPage();
  }

  setAction(value: string): void {
    this.selectedAction.set(value);
    this.resetPage();
  }

  setPeriod(value: PeriodFilter): void {
    this.selectedPeriod.set(value);
    this.resetPage();
  }

  setPageSize(value: string): void {
    this.pageSize.set(Number(value));
    this.resetPage();
  }

  previousPage(): void {
    this.currentPage.update((page) => Math.max(1, page - 1));
  }

  nextPage(): void {
    this.currentPage.update((page) => Math.min(this.totalPages(), page + 1));
  }

  resetFilters(): void {
    this.searchTerm.set('');
    this.selectedModule.set('Todos');
    this.selectedAction.set('Todas');
    this.selectedPeriod.set('Todos');
    this.resetPage();
  }

  async toggleAssignmentChangeNotifications(): Promise<void> {
    const session = this.userSessionService.session();
    const appUser = session?.appUser;

    if (!session || !appUser || !this.canManageAssignmentChangeNotifications() || this.isUpdatingAssignmentChangeNotifications()) {
      return;
    }

    const enabled = !this.assignmentChangeNotificationsEnabled();

    this.isUpdatingAssignmentChangeNotifications.set(true);
    this.assignmentChangeNotificationsMessage.set('');

    try {
      await this.assignmentChangeNotificationsRepository.setEnabled({
        enabled,
        updatedBy: session.authUid,
        updatedByName: appUser.name || session.displayName,
      });

      this.assignmentChangeNotificationsMessage.set(
        enabled
          ? 'Alertas activadas para cambios de asignaciones.'
          : 'Alertas pausadas. No se avisara a Sistemas hasta volver a activarlas.',
      );
    } catch (error) {
      console.error('No se pudo actualizar el control de alertas de asignaciones.', error);
      this.assignmentChangeNotificationsMessage.set('No se pudo actualizar la configuracion. Revisa tus permisos.');
    } finally {
      this.isUpdatingAssignmentChangeNotifications.set(false);
    }
  }

  formatCycleDate(value: string | null | undefined): string {
    if (!value) {
      return 'PENDIENTE';
    }

    const date = new Date(`${value.slice(0, 10)}T12:00:00`);

    return Number.isNaN(date.getTime())
      ? 'PENDIENTE'
      : new Intl.DateTimeFormat('es-MX', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
        }).format(date).replace('.', '').toUpperCase();
  }

  safeCurrentPage(): number {
    return Math.min(this.currentPage(), this.totalPages());
  }

  formatDate(value: string): string {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      return 'Sin fecha';
    }

    return new Intl.DateTimeFormat('es-MX', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  }

  formatShortDate(value: string): string {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      return 'Sin fecha';
    }

    return new Intl.DateTimeFormat('es-MX', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  }

  moduleLabel(value: string): string {
    if (typeof value !== 'string' || !value.trim()) return 'Módulo no registrado';
    const labels: Record<string, string> = {
      asignaciones: 'Asignaciones',
      assignments: 'Asignaciones',
      docentes: 'Docentes',
      teachers: 'Docentes',
      asignaturas: 'Asignaturas',
      subjects: 'Asignaturas',
      solicitudes: 'Solicitudes',
      requests: 'Solicitudes',
      usuarios: 'Usuarios',
      users: 'Usuarios',
      ciclos: 'Ciclos',
      groups: 'Grupos',
      grupos: 'Grupos',
      moodle: 'Moodle',
      meet: 'Ligas Meet',
      ligas_meet: 'Ligas Meet',
      nomenclaturas: 'Nomenclaturas',
    };

    return labels[this.normalizeKey(value)] ?? this.toReadableLabel(value);
  }

  actionLabel(value: string): string {
    if (typeof value !== 'string' || !value.trim()) return 'Acción no registrada';
    const labels: Record<string, string> = {
      saveuser: 'Perfil guardado',
      'r04.delete.request': 'Solicitud de baja',
      'r04.delete.resolve': 'Seguimiento de baja',
      'r04.delete.loaded': 'Baja recuperable en SPAI',
      'r04.delete.capture': 'Baja sin recuperación en SPAI',
      'moodle.confirm': 'Confirmación de actualización Moodle',
      'r04.moodleretirement.confirm': 'Declaración de retiro en Moodle',
      'r04.moodlerestoration.reconcile': 'Conciliación Moodle tras restaurar',
      'r04.assignment.restore': 'Restauración de asignación',
      create: 'Alta',
      created: 'Alta',
      update: 'Edicion',
      updated: 'Edicion',
      delete: 'Eliminacion',
      deleted: 'Eliminacion',
      import: 'Importacion',
      imported: 'Importacion',
      share: 'Clase compartida',
      shared: 'Clase compartida',
      status: 'Cambio de estado',
      validate: 'Validacion',
      validated: 'Validacion',
      start: 'Iniciar captura',
      closecapture: 'Cerrar captura',
      reopen: 'Reabrir captura',
      close: 'Cerrar ciclo',
      specials: 'Cambio de Especiales',
      purge: 'Eliminar ciclo histórico',
    };

    return labels[this.normalizeKey(value)] ?? this.toReadableLabel(value);
  }

  entryTone(entry: AuditLogEntry): string {
    const action = this.normalizeKey(entry.action);
    const module = this.normalizeKey(entry.module);

    if (action.includes('delete') || action.includes('elimin')) {
      return 'danger';
    }

    if (action.includes('share') || action.includes('compart')) {
      return 'info';
    }

    if (action.includes('update') || action.includes('edit')) {
      return 'warning';
    }

    if (action.includes('import') || module.includes('moodle')) {
      return 'purple';
    }

    return 'success';
  }

  metadataPairs(entry: AuditLogEntry): Array<{ key: string; value: string }> {
    return Object.entries(entry.metadata ?? {})
      .filter(([key, value]) => !this.metadataKeysToHide.has(key) && value !== null && value !== undefined)
      .map(([key, value]) => ({
        key: this.toReadableLabel(key),
        value: this.formatMetadataValue(value),
      }))
      .filter((pair) => pair.value.length > 0)
      .slice(0, 8);
  }

  trackByEntryId(_index: number, entry: AuditLogEntry): string {
    return entry.id;
  }

  private resetPage(): void {
    this.currentPage.set(1);
  }

  private matchesPeriod(createdAt: string, period: PeriodFilter): boolean {
    if (period === 'Todos') {
      return true;
    }

    const createdAtDate = new Date(createdAt);
    if (Number.isNaN(createdAtDate.getTime())) {
      return false;
    }

    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

    if (period === 'Hoy') {
      return createdAtDate.getTime() >= startOfToday;
    }

    const days = period === '7 dias' ? 7 : 30;
    return createdAtDate.getTime() >= now.getTime() - days * 24 * 60 * 60 * 1000;
  }

  private entrySearchText(entry: AuditLogEntry): string {
    return this.normalize(
      [
        entry.module,
        this.moduleLabel(entry.module),
        entry.action,
        this.actionLabel(entry.action),
        entry.description,
        entry.reason ?? '',
        entry.user,
        entry.userRole,
        entry.entity,
        entry.entityId,
        ...Object.values(entry.metadata ?? {}).map((value) => this.formatMetadataValue(value)),
      ].join(' '),
    );
  }

  private buildSummary(values: string[], limit: number): SummaryRow[] {
    const counts = values.reduce<Record<string, number>>((summary, value) => {
      // Historical/incomplete records must not stop the rest of the audit view.
      // Missing labels stay missing; never infer them from the current viewer.
      const label = typeof value === 'string' ? value.trim() : '';
      if (!label) {
        return summary;
      }

      summary[label] = (summary[label] ?? 0) + 1;
      return summary;
    }, {});

    return Object.entries(counts)
      .sort((left, right) => right[1] - left[1])
      .slice(0, limit)
      .map(([label, value]) => ({
        label,
        value,
      }));
  }

  private uniqueValues(values: string[]): string[] {
    return [...new Set(values.filter(Boolean))].sort((left, right) =>
      this.toReadableLabel(left).localeCompare(this.toReadableLabel(right), 'es'),
    );
  }

  private formatMetadataValue(value: unknown): string {
    if (Array.isArray(value)) {
      return value.map((item) => this.formatMetadataValue(item)).join(', ');
    }

    if (typeof value === 'object' && value !== null) {
      return JSON.stringify(value);
    }

    return String(value ?? '').trim();
  }

  private normalize(value: string): string {
    return (typeof value === 'string' ? value : '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  }

  private normalizeKey(value: string): string {
    return this.normalize(value).replace(/\s+/g, '_').replace(/-+/g, '_');
  }

  private toReadableLabel(value: string): string {
    return (typeof value === 'string' ? value : '')
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/\b\w/g, (letter) => letter.toUpperCase());
  }

  private timeValue(value: string): number {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? 0 : date.getTime();
  }
}
