import { Routes, UrlMatcher } from '@angular/router';
import { moduleAccessGuard } from './core/auth/module-route-access';

// Both views reuse the same workspace and keep its audit summary mounted.
const auditWorkspaceMatcher: UrlMatcher = (segments) =>
  segments[0]?.path === 'bitacora'
    && (segments.length === 1 || (segments.length === 2 && segments[1].path === 'recuperacion'))
    ? { consumed: segments }
    : null;

const moduleRoutes: Routes = [
  // Old laboratory bookmarks return to the original, guarded product views.
  // Their test harnesses/services remain in the repository, not in navigation.
  {path:'ciclos/retiro-local',redirectTo:'/ciclos',pathMatch:'full'},
  {path:'grupos/consulta',redirectTo:'/grupos',pathMatch:'full'},
  {path:'asignaturas/consulta',redirectTo:'/asignaturas',pathMatch:'full'},
  {path:'docentes/consulta',redirectTo:'/docentes',pathMatch:'full'},
  {path:'nomenclaturas/consulta',redirectTo:'/nomenclaturas',pathMatch:'full'},
  {path:'moodle/categorias/consulta',redirectTo:'/moodle',pathMatch:'full'},
  {path:'moodle/plantillas/consulta',redirectTo:'/moodle',pathMatch:'full'},
  {
    path: '',
    loadComponent: () => import('./features/dashboard/pages/dashboard-page.component')
      .then((module) => module.DashboardPageComponent),
    title: 'Dashboard | SPAI TUP',
  },
  {
    path: 'ciclos',
    loadComponent: () => import('./features/cycles/pages/cycles-page.component')
      .then((module) => module.CyclesPageComponent),
    title: 'Ciclos | SPAI TUP',
  },
  {
    path: 'usuarios',
    loadComponent: () => import('./features/users/components/security-console.component')
      .then((module) => module.SecurityConsoleComponent),
    title: 'Usuarios y roles | SPAI TUP',
  },
  {
    path: 'nomenclaturas',
    loadComponent: () => import('./features/nomenclatures/pages/nomenclatures-page.component')
      .then((module) => module.NomenclaturesPageComponent),
    title: 'Nomenclaturas | SPAI TUP',
  },
  {
    path: 'grupos',
    loadComponent: () => import('./features/groups/pages/groups-page.component')
      .then((module) => module.GroupsPageComponent),
    title: 'Grupos | SPAI TUP',
  },
  {
    path: 'docentes',
    loadComponent: () => import('./features/teachers/pages/teachers-page.component')
      .then((module) => module.TeachersPageComponent),
    title: 'Docentes | SPAI TUP',
  },
  {
    path: 'asignaturas',
    loadComponent: () => import('./features/subjects/pages/subjects-page.component')
      .then((module) => module.SubjectsPageComponent),
    title: 'Asignaturas | SPAI TUP',
  },
  {
    path: 'asignaciones',
    loadComponent: () => import('./features/assignments/pages/assignments-page.component')
      .then((module) => module.AssignmentsPageComponent),
    title: 'Asignaciones | SPAI TUP',
  },
  {
    path: 'solicitudes',
    loadComponent: () => import('./features/requests/pages/requests-page.component')
      .then((module) => module.RequestsPageComponent),
    title: 'Solicitudes | SPAI TUP',
  },
  {
    path: 'ligas-meet',
    loadComponent: () => import('./features/meet-links/pages/meet-links-page.component')
      .then((module) => module.MeetLinksPageComponent),
    title: 'Ligas Meet | SPAI TUP',
  },
  {
    path: 'moodle',
    loadComponent: () => import('./features/moodle/pages/moodle-page.component')
      .then((module) => module.MoodlePageComponent),
    title: 'Moodle | SPAI TUP',
  },
  {
    path: 'bitacora/recuperacion/ensayo',
    redirectTo: '/bitacora/recuperacion',
    pathMatch: 'full',
  },
  {
    matcher: auditWorkspaceMatcher,
    runGuardsAndResolvers: 'always',
    loadComponent: () => import('./features/audit/pages/audit-workspace-page.component')
      .then((module) => module.AuditWorkspacePageComponent),
    title: 'Bitácora | SPAI TUP',
  },
];
export const routes: Routes = [
  { path: 'acceso-restringido', loadComponent: () => import('./core/auth/access-restricted.component').then(m => m.AccessRestrictedComponent), title: 'Acceso restringido | SPAI TUP' },
  // Redirects are resolved before guards; the destination retains its guard.
  ...moduleRoutes.map(route => route.redirectTo !== undefined ? route : ({ ...route, canActivate: [moduleAccessGuard] })),
  { path: 'dashboard', redirectTo: '', pathMatch: 'full' },
  { path: '**', redirectTo: '' },
];
