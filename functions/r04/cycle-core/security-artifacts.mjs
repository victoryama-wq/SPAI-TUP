// Operational packaging of the existing inventory/codec; no R05 endpoints or fixture runner.
// R01 artifacts are administrative evidence, never academic ownership.
// Unknown envelopes remain blockers instead of being silently whitelisted.
const keys = (value, allowed) => value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(k => allowed.includes(k));
const identity = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,300}$/.test(value);
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const actions = ['saveUser','unifySystems','deleteUser','saveRole','deleteRole','grantDelegation','revokeDelegation','suspendDelegation','assignRole','removeRole','resolveReview','previewInheritance','applyInheritance','approveMapping','previewMigration','applyMigration'];
export const SECURITY_ARTIFACTS = new Set(['seguridad','operaciones_seguridad','previews_herencia']);
export function supportedSecurityArtifact(collection, key, data) {
  if (collection === 'seguridad') return key === 'control' && keys(data,['revision']) && Number.isSafeInteger(data.revision) && data.revision >= 0;
  if (collection === 'previews_herencia') return keys(data,['sourceId','targetId','sourceName','targetName','replace','previous','proposed','retire','preserve','sourceRevision','targetRevision','previewId','generatedAt','expiresAtMillis','operatorId','fingerprint','appliedAt','appliedBy']) && identity(data.sourceId) && identity(data.targetId) && identity(data.operatorId) && digest(data.fingerprint) && identity(data.previewId) &&
    keys(data.previous,['baseRole','permissions','scope','capabilities','status']) &&
    keys(data.proposed,['baseRole','permissions','capabilities','scope','roles','expiresAtMillis','denials']) &&
    keys(data.retire,['assignments','delegations']);
  if (collection !== 'operaciones_seguridad') return false;
  const r=data.result;
  return keys(data,['requestHash','result','createdAt']) && digest(data.requestHash) && typeof data.createdAt==='string' &&
    keys(r,['operationId','targetId','action','revokedDelegationIds','baseRole','inheritancePreview','reviewIds','delegationId','assignmentId','assignmentIds','preview']) &&
    identity(r.operationId) && identity(r.targetId) && actions.includes(r.action);
}
