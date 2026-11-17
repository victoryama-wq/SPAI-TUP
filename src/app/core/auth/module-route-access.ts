import { inject } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { CanActivateFn, Router } from '@angular/router';
import { filter, map, take } from 'rxjs';
import { canOpenSystemsInbox, canOpenPrivateRecovery, hasAccess } from '../../features/users/data/module-permission.service';
import type { AppUser, ModuleAccess } from '../../features/users/data/users.repository';
import { UserSessionService } from './user-session.service';

export const MODULE_PATHS: ReadonlyArray<readonly [string, keyof ModuleAccess]> = [
  ['/', 'dashboard'], ['/usuarios', 'usuarios'], ['/ciclos', 'ciclos'],
  ['/nomenclaturas', 'nomenclaturas'], ['/grupos', 'grupos'], ['/docentes', 'docentes'],
  ['/asignaturas', 'asignaturas'], ['/asignaciones', 'asignaciones'], ['/solicitudes', 'solicitudes'],
  ['/ligas-meet', 'ligasMeet'], ['/moodle', 'moodle'], ['/bitacora', 'bitacora'],
];
function canOpenModule(key: keyof ModuleAccess, user: AppUser | null | undefined): boolean {
  return key === 'solicitudes' ? canOpenSystemsInbox(user) : hasAccess(user, key);
}
export function firstAuthorizedPath(user: AppUser | null | undefined): string {
  return MODULE_PATHS.find(([, key]) => canOpenModule(key, user))?.[0] ?? (canOpenPrivateRecovery(user)?'/bitacora/recuperacion':'/acceso-restringido');
}
export function canAccessModulePath(url: string, user: AppUser | null | undefined): boolean {
  const path = url.split(/[?#]/)[0].replace(/\/+$/, '') || '/';
  const paged: Record<string, keyof ModuleAccess> = {'/grupos/consulta':'grupos','/asignaturas/consulta':'asignaturas','/docentes/consulta':'docentes',
    '/nomenclaturas/consulta':'nomenclaturas','/moodle/categorias/consulta':'moodle','/moodle/plantillas/consulta':'moodle'};
  if (Object.hasOwn(paged, path)) return canOpenModule(paged[path], user);
  // Compatibility bookmarks return to the original guarded section, never to a laboratory.
  if(path==='/ciclos/retiro-local')return hasAccess(user,'ciclos');
  if(path==='/bitacora/recuperacion/ensayo')return canOpenPrivateRecovery(user);
  if(path==='/bitacora/recuperacion')return canOpenPrivateRecovery(user);
  if (path === '/acceso-restringido') return firstAuthorizedPath(user) === path;
  const entry = MODULE_PATHS.find(([candidate]) => candidate === path);
  return Boolean(entry && canOpenModule(entry[1], user));
}
export const moduleAccessGuard: CanActivateFn = (_route, state) => {
  const session = inject(UserSessionService);
  const router = inject(Router);
  return toObservable(session.authorizationReady).pipe(filter(Boolean), take(1), map(() => {
    const user = session.session()?.appUser;
    if (!user) return false; // The application shell presents login/pending access.
    return canAccessModulePath(state.url, user) || router.parseUrl(firstAuthorizedPath(user));
  }));
};
