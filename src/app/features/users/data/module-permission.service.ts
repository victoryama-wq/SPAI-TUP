import { Injectable } from '@angular/core';
import { AppUser, ModuleAccess } from './users.repository';
import { PermissionLevel } from './custom-roles.repository';
import { environment } from '../../../../environments/environment';
import { consolidatedLocal } from '../../../core/data/consolidated-local';
import { r04FirebasePrepared } from '../../../core/data/retirement-operator-local';
export type ModuleKey = keyof ModuleAccess;
export function hasAccess(user: AppUser | null | undefined, module: ModuleKey, edit = false): boolean {
  if (user?.deletedAt || user?.status !== 'Activo' || user.permissionSchemaVersion !== 2 || user.identityAliasOf || user.delegationActive === false) return false;
  if (user.baseRole === 'ADMIN_GENERAL') return true;
  if (module === 'usuarios') return user.baseRole === 'ADMIN_OPERATIVO' && Boolean(user.capabilities?.includes('MANAGE_CUSTOM_ROLES'));
  const value = user.permissions?.[module] ?? 'NONE';
  return edit ? value === 'EDIT' : value === 'VIEW' || value === 'EDIT';
}
@Injectable({ providedIn: 'root' })
export class ModulePermissionService {
  hasModuleAccess = hasAccess;
  canEditModule(user: AppUser | null | undefined, module: ModuleKey): boolean { return hasAccess(user, module, true); }
  customPermissionFor(user: AppUser | null | undefined, module: ModuleKey): PermissionLevel | null {
    return user?.baseRole === 'CUSTOM' ? (user.permissions?.[module]?.toLowerCase() ?? 'none') as PermissionLevel : null;
  }
  isCustomConsultationRole(user: AppUser | null | undefined): boolean {
    return user?.baseRole === 'CUSTOM' && !Object.values(user.permissions ?? {}).includes('EDIT');
  }
}

export function isSystems(user: AppUser | null | undefined): boolean { return !user?.deletedAt && user?.status === 'Activo' && !user.identityAliasOf && user.delegationActive !== false && user.permissionSchemaVersion === 2 && (user.baseRole === 'ADMIN_GENERAL' || user.baseRole === 'ADMIN_OPERATIVO'); }
// Reading one's own requests is not permission to enter the institutional inbox.
export function canOpenSystemsInbox(user: AppUser | null | undefined): boolean {
  return isSystems(user) && hasAccess(user,'solicitudes') &&
    (user?.baseRole==='ADMIN_GENERAL' || user?.scope?.programs.includes('*')===true);
}
export function hasCapability(user: AppUser | null | undefined, capability: string): boolean { return isSystems(user) && (user?.baseRole === 'ADMIN_GENERAL' || Boolean(user?.capabilities?.includes(capability))); }
export function canOpenAssignmentRecovery(user: AppUser | null | undefined): boolean { return hasCapability(user,'VIEW_DELETED_ASSIGNMENTS'); }
export function canQueryRetiredCycles(user: AppUser | null | undefined): boolean {
  return (r04FirebasePrepared() || (environment.mode==='local' && (window.location.port==='4223'||consolidatedLocal()))) && hasCapability(user,'VIEW_RETIRED_CYCLES');
}
export function canOpenPrivateRecovery(user: AppUser | null | undefined): boolean {
  return canOpenAssignmentRecovery(user)||canQueryRetiredCycles(user);
}
