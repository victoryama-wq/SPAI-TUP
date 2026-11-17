import assert from 'node:assert/strict';
import module from '../../../functions/r04/copy-coordination.js';
const {archiveDescriptor,hash}=module;
const archive={assignmentId:'fixture-1',generation:'fixture-gen-1',originalPath:'asignaciones/fixture-1',
  state:'RECOVERABLE',snapshot:{cycle:'27-1',program:'ADM'},deletedAt:'2026-11-01T00:00:00.000Z'};
const before=structuredClone(archive),legacy=archiveDescriptor('fixture-archive',archive);
assert.deepEqual(archive,before);assert.equal(legacy.sourceRevision,0);assert.equal(legacy.sourceHash,hash(archive));
assert.equal(archiveDescriptor('fixture-archive',{...archive,revision:1}).sourceRevision,1);
assert.equal(archiveDescriptor('fixture-archive',{...archive,schemaVersion:1,revision:1}).sourceRevision,1);
for(const bad of [{schemaVersion:2},{revision:-1},{revision:'0'},{generation:''},{deletedAt:undefined}])
  assert.throws(()=>archiveDescriptor('fixture-archive',{...archive,...bad}));
assert.notEqual(legacy.sourceHash,archiveDescriptor('fixture-archive',{...archive,snapshot:{...archive.snapshot,program:'DER'}}).sourceHash);
console.log(JSON.stringify({test:'LEGACY_ARCHIVE_READ_ONLY',status:'PASS',cases:9,mode:'fixture-only'}));
