import { afterRenderEffect, Component, computed, effect, ElementRef, inject, input, output, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { UserSessionService } from '../../../core/auth/user-session.service';
import { R03OperationsService } from '../../../core/data/r03-operations.service';
import { canOpenSystemsInbox } from '../../users/data/module-permission.service';
import { canAttendMoodleIdFollowUp, isActiveMoodleIdFollowUp, MoodleIdFollowUpRequest, MoodleIdFollowUpService, MoodleIdFollowUpTarget } from '../data/moodle-id-follow-up.service';

type ReadState =
  | { status: 'loading' }
  | { status: 'unavailable' }
  | { status: 'ready'; request: MoodleIdFollowUpRequest; owner: string };
export type MoodleIdFollowUpOutcome = 'dismissed' | 'confirmed' | 'unknown';

@Component({
  selector: 'spai-moodle-id-follow-up-dialog',
  imports: [FormsModule],
  templateUrl: './moodle-id-follow-up-dialog.component.html',
  styleUrl: './moodle-id-follow-up-dialog.component.css',
})
export class MoodleIdFollowUpDialogComponent {
  private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('dialog');
  private readonly followUp = inject(MoodleIdFollowUpService);
  private readonly session = inject(UserSessionService).session;
  private readonly operations = inject(R03OperationsService);
  readonly target = input.required<MoodleIdFollowUpTarget>();
  readonly assignmentLabel = input('');
  readonly stillCurrent = input(true);
  readonly finished = output<MoodleIdFollowUpOutcome>();

  private readonly readState = signal<ReadState>({ status: 'loading' });
  private readonly readAttempt = signal(0);
  readonly readStatus = computed(() => this.readState().status);
  readonly request = computed(() => {
    const state = this.readState(), session = this.session();
    return state.status === 'ready' && state.owner === session?.authUid && canOpenSystemsInbox(session.appUser)
      ? state.request : null;
  });
  readonly reason = signal('');
  readonly checked = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly needsRefresh = signal(false);
  readonly editable = computed(() => {
    const request = this.request();
    return !!request && isActiveMoodleIdFollowUp(request)
      && this.stillCurrent() && canAttendMoodleIdFollowUp(this.session()?.appUser);
  });
  readonly canSave = computed(() => {
    const reason = this.reason().normalize('NFKC').trim().replace(/\s+/g, ' ');
    return this.editable() && this.checked() && reason.length >= 4 && reason.length <= 1000
      && !this.busy() && !this.needsRefresh() && !this.operations.submitting() && !this.operations.unknown();
  });
  readonly statusLabels = {
    PENDIENTE: 'Pendiente', EN_PROCESO: 'En proceso', ATENDIDA: 'Atendida',
    RECHAZADA: 'Rechazada', CANCELADA: 'Cancelada',
  };

  constructor() {
    effect(onCleanup => {
      const target = this.target(), session = this.session();
      this.readAttempt();
      this.reason.set('');
      this.checked.set(false);
      this.needsRefresh.set(false);
      this.error.set('');
      if (!session || !canOpenSystemsInbox(session.appUser)) {
        this.readState.set({ status: 'unavailable' });
        return;
      }
      this.readState.set({ status: 'loading' });
      let current = true;
      onCleanup(() => { current = false; });
      void this.followUp.getFromServer(target).then(
        request => { if (current) this.readState.set({ status: 'ready', request, owner: session.authUid }); },
        () => { if (current) this.readState.set({ status: 'unavailable' }); },
      );
    });
    afterRenderEffect(() => {
      const dialog = this.dialog()?.nativeElement;
      if (dialog && !dialog.open) dialog.showModal();
    });
  }

  retryRead(): void {
    this.readAttempt.update(attempt => attempt + 1);
  }

  close(event?: Event): void {
    event?.preventDefault();
    if (!this.busy()) this.finish('dismissed');
  }

  async save(): Promise<void> {
    const request = this.request();
    if (!request || !this.canSave()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      await this.followUp.attend(request, this.reason());
      this.finish('confirmed');
    } catch (error) {
      const code = (error as { code?: string })?.code;
      if (this.operations.unknown()) {
        this.finish('unknown');
      } else if (code === 'functions/aborted' || code === 'functions/failed-precondition') {
        this.error.set('No se atendió la solicitud. Actualiza la consulta antes de volver a confirmar.');
        this.needsRefresh.set(true);
      } else {
        this.error.set(error instanceof Error ? error.message : 'No se pudo atender la solicitud.');
      }
    } finally {
      this.busy.set(false);
    }
  }

  private finish(outcome: MoodleIdFollowUpOutcome): void {
    const dialog = this.dialog()?.nativeElement;
    if (!dialog?.open) return;
    dialog.close();
    this.finished.emit(outcome);
  }
}
