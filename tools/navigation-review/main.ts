// Isolated navigation review entry; never imported by src/main.ts or production routes.
// All session, authentication and repository operations below stay in memory.
import { Component, signal, provideZoneChangeDetection } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
import { AppComponent } from '../../src/app/app.component';
import { AuthService } from '../../src/app/core/auth/auth.service';
import { InactivityLogoutService } from '../../src/app/core/auth/inactivity-logout.service';
import { UserSessionService, UserSession } from '../../src/app/core/auth/user-session.service';
import { CyclesRepository } from '../../src/app/features/cycles/data/cycles.repository';
import { SystemNotificationsRepository, SystemNotification } from '../../src/app/core/data/system-notifications.repository';
import { SystemRequestsRepository } from '../../src/app/features/system-requests/data/system-requests.repository';
import { AppUser, FULL_MODULE_ACCESS, ModuleAccess } from '../../src/app/features/users/data/users.repository';
import { MODULE_PATHS, moduleAccessGuard, canAccessModulePath } from '../../src/app/core/auth/module-route-access';

@Component({ selector: 'navigation-review-empty', template: '' })
class EmptyRoute {}

type Profile = 'systems' | 'few' | 'partial' | 'empty' | 'recovery' | 'coordinator';
const session = signal<UserSession | null>(null);
const authenticated = signal(true);
const notifications = signal<SystemNotification[]>([]);
const readIds: string[] = [];
let signOutCalls = 0;
function selectProfile(profile: Profile): void {
  const modules: (keyof ModuleAccess)[] = profile === 'few' ? ['dashboard', 'docentes']
    : profile === 'partial' ? ['dashboard', 'ciclos', 'docentes', 'asignaciones', 'solicitudes']
    : profile === 'coordinator' ? ['dashboard', 'nomenclaturas', 'grupos', 'docentes', 'asignaturas', 'asignaciones', 'solicitudes']
    : ['dashboard'];
  const role = profile === 'systems' ? 'Sistemas' : profile === 'few' ? 'Consulta de docentes'
    : profile === 'coordinator' ? 'Coordinación Académica' : 'Sistemas';
  const user: AppUser = {
    id: 'navigation-' + profile, authUid: 'navigation-' + profile, name: role + ' DEMO',
    email: 'navigation@example.invalid', role, assignedPrograms: [], status: 'Activo',
    access: { ...FULL_MODULE_ACCESS }, permissionSchemaVersion: 2,
    baseRole: profile === 'systems' ? 'ADMIN_GENERAL' : profile === 'few' ? 'CUSTOM'
      : profile === 'coordinator' ? 'COORDINACION_ACADEMICA' : 'ADMIN_OPERATIVO',
    permissions: Object.fromEntries(modules.map(key => [key, 'VIEW'])),
    capabilities: profile === 'recovery' ? ['VIEW_DELETED_ASSIGNMENTS'] : [],
    scope: { programs: ['*'], cycles: ['*'], teachers: ['*'], fields: ['*'] },
    createdAt: '2026-11-13T00:00:00Z', updatedAt: '2026-11-13T00:00:00Z',
  };
  authenticated.set(true);
  session.set({ authUid: user.id, email: user.email, displayName: user.name, appUser: user });
}
selectProfile('systems');

bootstrapApplication(AppComponent, {
  providers: [
    provideZoneChangeDetection(),
    provideRouter([
      ...[...MODULE_PATHS.map(([path]) => path), '/bitacora/recuperacion', '/acceso-restringido']
        .map(path => ({ path: path.slice(1), pathMatch: 'full' as const, component: EmptyRoute, canActivate: [moduleAccessGuard] })),
    ]),
    { provide: AuthService, useValue: {
      isAuthenticated: authenticated.asReadonly(), loading: signal(false), redirectError: signal(''),
      signOut: async () => { signOutCalls++; authenticated.set(false); session.set(null); },
    } },
    { provide: InactivityLogoutService, useValue: {} },
    { provide: UserSessionService, useValue: { session: session.asReadonly(), authorizationReady: signal(true) } },
    { provide: CyclesRepository, useValue: { activeCycle: signal(null) } },
    { provide: SystemRequestsRepository, useValue: { requests: signal([]) } },
    { provide: SystemNotificationsRepository, useValue: {
      notifications: notifications.asReadonly(),
      isReadByUser: (notification: SystemNotification) => readIds.includes(notification.id),
      markAsRead: async (id: string) => {
        readIds.push(id);
        notifications.update(items => items.filter(item => item.id !== id));
      },
    } },
  ],
}).then(app => {
  const router = app.injector.get(Router);
  Object.assign(window, { navigationReview: {
    selectProfile,
    navigate: (path: string) => router.navigateByUrl(path),
    state: () => ({
      profile: session()?.appUser?.baseRole, path: router.url, signOutCalls, readIds: [...readIds],
      expectedPaths: MODULE_PATHS.filter(([path]) => canAccessModulePath(path, session()?.appUser)).map(([path]) => path),
    }),
    notify: () => notifications.set([{
      id: 'nav-notice', title: 'Aviso de navegación', message: 'Notificación sintética en memoria.',
      target: 'SISTEMAS', type: 'DOCENTE_VALIDADO', entity: 'docentes', entityId: 'nav-teacher',
      actorId: 'nav-actor', actorName: 'Sistemas DEMO', actorRole: 'Sistemas', readBy: [],
      createdAt: '2026-11-13T00:00:00Z', r03EventId: 'nav-delivery', emailStatus: 'SIMULADO', emailAttempts: 1,
    }]),
  } });
}).catch(error => { console.error(error); throw error; });
