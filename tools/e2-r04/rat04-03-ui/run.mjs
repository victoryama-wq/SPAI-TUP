// Same entry point, now backed by persistence. No RAM fallback or accepted demo restart.
// Historical DCOPY/UI runs remain reproducible at their original pinned SHA.
console.log('Candidata persistente: rat04-03-integration/run.mjs; no se inicia 4224.');
await import('../rat04-03-integration/run.mjs');
