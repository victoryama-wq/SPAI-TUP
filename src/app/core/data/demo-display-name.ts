import {consolidatedLocal} from './consolidated-local';

/** Display-only label for the explicitly converted fictional review account.
 * The stored identity and actor names in historical events remain intact. */
export function demoDisplayName(name: string, id?: string | null, role?: string): string {
  return consolidatedLocal() && id === 'demo-auxiliar' && role === 'ADMIN_GENERAL' && name.trim() === 'Auxiliar DEMO'
    ? 'Sistemas 2 DEMO'
    : name;
}
