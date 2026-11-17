import { CAPABILITY, digest, selectionStamp } from './evaluator.mjs';

export const DAY = 86400000;
export const atDay = days => new Date(Date.parse('2026-01-01T00:00:00.000Z') + days * DAY).toISOString();
export const allCopies = fixture => fixture.inventory.pages.flatMap(p => p.copies ?? []);
export const member = subject => ({ subjectId: subject.id, generation: subject.generation, version: subject.version,
  contentDigest: subject.contentDigest, relationshipsDigest: subject.relationshipsDigest });
export function copyFor(subject, id, extra = {}) {
  const hash = digest(`fictitious-bytes:${id}`);
  return { copyId: id, schemaVersion: 1, kind: subject.kind === 'CYCLE' ? 'CYCLE_PACKAGE' : 'INDIVIDUAL', namespace: 'fixture:rat04-03',
    locationId: `fixture-location-${id}`, custodyId: 'local-simulation', contentGeneration: 1, storageGeneration: 1,
    registryRevision: 1, contentDigest: hash, digestAlgorithm: 'sha256', bytes: JSON.stringify(`fictitious-bytes:${id}`).length,
    contentSchema: 'fixture-content-v1', verification: { status: 'VERIFIED_SIMULATED', observedDigest: hash, verifiedAt: atDay(1), referenceId: `fixture:verification-${id}` },
    policyRef: { policyId: subject.policyId, version: 1, startAt: subject.startAt, basis: subject.startBasis },
    accessible: true, readerBarrier: 'COORDINATED_SIMULATED', pendingOutcome: 'NONE', reservedByOther: false,
    primarySubjectId: subject.id, members: [member(subject)], accessPolicy: 'fixture-private-systems',
    recoveryRoute: 'COMPATIBLE_SIMULATED', followups: [], consultations: [], ...extra };
}
export function authorize(fixture, ids = ['P'], principalId = 'AG') {
  fixture.sessionPrincipalId = principalId;
  fixture.selection = { copyIds: ids, inventoryRevision: fixture.inventory.revision, authorizationId: 'auth-fixture' };
  fixture.authorizations = { 'auth-fixture': { principalId, delegationId: 'delegate-destruction', status: 'ACTIVE',
    validFrom: atDay(-1), validUntil: atDay(365), reason: 'Motivo ficticio para evaluar la selección expresa.', confirmed: true,
    inventoryRevision: fixture.inventory.revision, selection: selectionStamp(allCopies(fixture).filter(c => ids.includes(c.copyId))), earlyMembers: [] } };
  return fixture;
}
export function addCopy(fixture, copy) {
  fixture.inventory.pages.at(-1).copies.push(copy);
  fixture.inventory.expectedCount++;
  return copy;
}
export function baseFixture({ independent = false, actor = 'AG', day = 61 } = {}) {
  const assignment = { id: 'A', kind: 'ASSIGNMENT', generation: 1, version: 4, state: 'REMOVED', scopes: ['ADM'],
    startAt: atDay(0), startBasis: 'deletedAt', policyId: 'assignment-90-v1', priorAcademicState: 'EN_REVISION',
    contentDigest: digest('fixture-assignment-A'), relationshipsDigest: digest('fixture-relations-A') };
  const cycle = { id: 'C', kind: 'CYCLE', generation: 1, version: 8, state: 'RETIRED', scopes: ['ADM'],
    startAt: atDay(1), startBasis: 'retiredAt', policyId: 'cycle-60-v1', retirementComplete: true,
    operational: false, protectedLast: false, contentDigest: digest('fixture-cycle-C'), relationshipsDigest: digest('fixture-relations-C') };
  const fixture = { schemaVersion: 1, mode: 'SIMULATION_ONLY', environment: 'FICTIONAL', namespace: 'fixture:rat04-03', now: atDay(day),
    policies: { 'assignment-90-v1': { kind: 'ASSIGNMENT', version: 1, days: 90 }, 'cycle-60-v1': { kind: 'CYCLE', version: 1, days: 60 } },
    subjects: { A: assignment, C: cycle },
    principals: { AG: { role: 'ADMIN_GENERAL', active: true, scopes: ['ADM', 'DER'] }, AD: { role: 'ADMIN_OPERATIVO', active: true, scopes: ['ADM'] } },
    delegations: { 'delegate-destruction': { principalId: 'AD', capability: CAPABILITY, scopes: ['ADM'], status: 'ACTIVE', validFrom: atDay(-1), validUntil: atDay(365) } },
    custodians: { 'local-simulation': { state: 'SIMULATED', coverage: 'KNOWN_SIMULATED' } },
    inventory: { revision: 1, expectedCount: independent ? 2 : 1,
      coverage: Object.fromEntries(['versions', 'replicas', 'backups', 'temporary', 'inverseReferences', 'subcollections'].map(k => [k, 'COMPLETE_SIMULATED'])),
      pages: [{ cursor: 'START', next: null, status: 'OK', copies: [copyFor(cycle, 'P', { members: [member(cycle), member(assignment)] })] }] } };
  if (independent) fixture.inventory.pages[0].copies.push(copyFor(assignment, 'I'));
  return authorize(fixture, ['P'], actor);
}

export function exampleFixture() {
  const fixture = baseFixture({ independent: true });
  const blocked = copyFor(fixture.subjects.A, 'A-uncertain', { pendingOutcome: 'UNKNOWN', derivedFrom: 'I' });
  const unknown = copyFor(fixture.subjects.A, 'A-unknown-custody', { custodyId: 'unknown', replicaOf: 'I' });
  addCopy(fixture, blocked); addCopy(fixture, unknown);
  return authorize(fixture, ['P', blocked.copyId, unknown.copyId]);
}
