import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { map } from 'rxjs';
import { UserSessionService } from '../../../core/auth/user-session.service';
import { canOpenPrivateRecovery, hasAccess } from '../../users/data/module-permission.service';
import { AssignmentRecoveryPageComponent } from './assignment-recovery-page.component';
import { AuditLogPageComponent } from './audit-log-page.component';

@Component({
  selector: 'app-audit-workspace-page',
  imports: [AuditLogPageComponent, AssignmentRecoveryPageComponent],
  template: `
    @if (canAudit()) {
      <app-audit-log-page [showRecovery]="showRecovery()" />
    } @else if (showRecovery()) {
      <spai-assignment-recovery />
    }
  `,
})
export class AuditWorkspacePageComponent {
  private readonly session = inject(UserSessionService);
  private readonly recoveryRoute = toSignal(inject(ActivatedRoute).url.pipe(
    map(segments => segments[1]?.path === 'recuperacion'),
  ), { requireSync: true });

  readonly canAudit = computed(() => hasAccess(this.session.session()?.appUser, 'bitacora'));
  readonly showRecovery = computed(() => this.recoveryRoute() &&
    canOpenPrivateRecovery(this.session.session()?.appUser));
}
