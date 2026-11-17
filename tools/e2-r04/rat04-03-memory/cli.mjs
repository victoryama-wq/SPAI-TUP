// Report writer only. Fixed new evidence directory, exclusive creation; no content-storage adapter.
import { readFileSync, mkdirSync, writeFileSync, existsSync, lstatSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest } from '../rat04-03-evaluator/evaluator.mjs';
import { runCases, example } from './cases.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true }).trim();
const args = process.argv.slice(2);
if (!(args.length === 1 && ['--test', '--example'].includes(args[0]))
  && !(args.length === 3 && args[0] === '--test' && args[1] === '--record' && /^run-[a-z0-9-]+$/.test(args[2]))) {
  throw new Error('Uso: node tools/e2-r04/rat04-03-memory/cli.mjs --test [--record run-NOMBRE] | --example. Sin adaptadores ni modos reales.');
}
const sourcePaths = ['tools/e2-r04/rat04-03-memory/memory-lab.mjs', 'tools/e2-r04/rat04-03-memory/cases.mjs',
  'tools/e2-r04/rat04-03-memory/cli.mjs', 'tools/e2-r04/rat04-03-evaluator/evaluator.mjs', 'tools/e2-r04/rat04-03-evaluator/fixtures.mjs'];
const provenance = { evaluatedSha: git(['rev-parse', 'HEAD']), branch: git(['branch', '--show-current']), worktree: root,
  initialGitStatus: git(['status', '--porcelain']), node: process.version, git: git(['--version']), generatedAt: new Date().toISOString(),
  command: `node tools/e2-r04/rat04-03-memory/cli.mjs ${args.join(' ')}`,
  sourceDigests: Object.fromEntries(sourcePaths.map(p => [p, digest(readFileSync(path.join(root, p), 'utf8'))])),
  evaluatorDiffFromPrior: git(['diff', 'fa24088c1b64616ece11efe4badade4b861fb574', '--', 'tools/e2-r04/rat04-03-evaluator']),
  execution: 'OFFLINE_IN_MEMORY_ONLY', humanAcceptance: false };
if (provenance.evaluatorDiffFromPrior) throw new Error('El evaluador debe permanecer inalterado.');
const memorySource = readFileSync(path.join(root, sourcePaths[0]), 'utf8');
const imports = [...memorySource.matchAll(/^import .* from ['"]([^'"]+)['"]/gm)].map(m => m[1]);
if (JSON.stringify(imports) !== JSON.stringify(['../rat04-03-evaluator/evaluator.mjs']) || /\b(?:fetch|WebSocket|XMLHttpRequest|eval)\s*\(|\bimport\s*\(/.test(memorySource)) {
  throw new Error('Dependencias no admitidas en el modelo fijo en memoria.');
}
const priorPath = 'docs/evidence/rat04-03-evaluator/run-20261110-local/results.json';
const prior = JSON.parse(readFileSync(path.join(root, priorPath), 'utf8'));
const previous = { source: priorPath, evaluatedSha: prior.provenance.evaluatedSha, reportDigest: digest(prior),
  reusedWithoutRerun: true, totals: prior.totals };
const artifact = { provenance, ...example() };
if (args[0] === '--example') console.log(JSON.stringify(artifact, null, 2));
else {
  const results = await runCases(), byId = Object.fromEntries(results.map(r => [r.id, r]));
  const coverage = prior.coverage.map(old => {
    const current = byId[old.id];
    return { id: old.id, evaluatorPrior: old.evaluatorResult, evaluatorScope: old.executedScope,
      previousOriginalCoverage: old.originalCaseCoverage, memoryResult: current?.result ?? 'NO_EJECUTADO_EN_ESTA_SUITE',
      memoryScope: current?.scope ?? 'Se reutiliza la evidencia previa cuando existe; no se repite el evaluador.',
      modelCoverage: current ? (current.residual ? 'MODELO_PROBADO_CON_LIMITES_EXPLICITOS' : 'CRITERIO_CUBIERTO_EN_MODELO') : old.originalCaseCoverage,
      remaining: current?.residual || (current ? 'Integración real/servidor, autoridad y persistencia no acreditadas por RAM.' : old.remaining),
      infrastructure: 'NO_VALIDADA', humanAcceptance: 'NO_ATRIBUIDA' };
  });
  const report = { label: 'SIMULADA', provenance, previous,
    notice: 'Ejecutor y verificador fijos en memoria. Ningún contenido real destruido, ninguna prueba de infraestructura aprobada. R04 abierto.',
    totals: { originalPlanned: 50, memoryPass: results.filter(r => r.result === 'PASS_SIMULADO').length,
      memoryFail: results.filter(r => r.result === 'FAIL').length,
      scenarios: results.reduce((n, r) => n + r.evidence.filter(e => e.before).length, 0),
      previousPartialExtended: coverage.filter(c => c.previousOriginalCoverage === 'PARCIAL' && byId[c.id]).length,
      previousPartialCoveredInModel: coverage.filter(c => c.previousOriginalCoverage === 'PARCIAL' && byId[c.id] && !byId[c.id].residual).map(c => c.id),
      previousUnexecutedNowSimulated: coverage.filter(c => c.evaluatorPrior === 'NO_EJECUTADO' && byId[c.id]).length,
      previousUnexecutedCoveredInModel: coverage.filter(c => c.evaluatorPrior === 'NO_EJECUTADO' && byId[c.id] && !byId[c.id].residual).map(c => c.id),
      stillUnexecutedIds: coverage.filter(c => c.evaluatorPrior === 'NO_EJECUTADO' && !byId[c.id]).map(c => c.id),
      infrastructurePass: 0 },
    boundaries: { realDeletion: false, portsOpened: false, adapters: false, serviceConnections: false,
      checkpoint: 'RAM solamente; no se serializa el checkpoint con payload en los informes.',
      concurrency: 'Dos trabajadores en intercalados controlados; sección atómica síncrona compartida. No transacciones distribuidas.',
      reportFiles: args.length === 3 ? 'Sólo archivos nuevos de evidencia, creación exclusiva.' : 'Ninguno.' },
    coverage, results };
  for (const r of results) console.log(`${r.result} ${r.id} — ${r.scope}${r.error ? `\n${r.error}` : ''}`);
  console.log(JSON.stringify({ sha: provenance.evaluatedSha, dirty: Boolean(provenance.initialGitStatus), ...report.totals }, null, 2));
  if (args.length === 3) {
    if (provenance.initialGitStatus) throw new Error('Registrar sólo desde SHA de código limpio. El modo --test permite diagnóstico previo.');
    let dest = root;
    for (const part of ['docs', 'evidence', 'rat04-03-memory']) {
      dest = path.join(dest, part);
      if (!existsSync(dest)) mkdirSync(dest);
      if (!lstatSync(dest).isDirectory() || lstatSync(dest).isSymbolicLink()) throw new Error('Directorio de informe no admitido.');
    }
    dest = path.join(dest, args[2]); mkdirSync(dest); // cannot overwrite any existing run
    const output = (name, value) => writeFileSync(path.join(dest, name), value, { encoding: 'utf8', flag: 'wx' });
    output('results.json', JSON.stringify(report, null, 2) + '\n');
    output('example.json', JSON.stringify(artifact, null, 2) + '\n');
    output('results.md', readable(report));
    output('example.md', readableExample(artifact));
    output('integrity.json', JSON.stringify({ evaluatedSha: provenance.evaluatedSha, resultsDigest: digest(report), exampleDigest: digest(artifact), previous }, null, 2) + '\n');
    console.log(`Nueva evidencia: ${dest}`);
  }
  if (report.totals.memoryFail) process.exitCode = 1;
}
function readable(r) {
  return `# RAT04-03 — Resultados del ejecutor y verificador SIMULADOS\n\n${r.notice}\n\n` +
    `SHA evaluado: \`${r.provenance.evaluatedSha}\`. Rama: \`${r.provenance.branch}\`. Node: ${r.provenance.node}. Árbol inicial limpio.\n\n` +
    '```powershell\n' + r.provenance.command + '\n```\n\n' +
    `**${r.totals.memoryPass} PASS_SIMULADO, ${r.totals.memoryFail} FAIL**, ${r.totals.scenarios} variantes dirigidas. ` +
    `Se amplían ${r.totals.previousPartialExtended}/21 parciales y ${r.totals.previousUnexecutedNowSimulated}/22 antes no ejecutados. ` +
    `Sin ejecutar aún: ${r.totals.stillUnexecutedIds.join(', ')}. No se suman suites como requisitos cerrados.\n\n` +
    `De los 21 parciales, el criterio queda cubierto en el **modelo** para: ${r.totals.previousPartialCoveredInModel.join(', ')}. ` +
    `De los 22 pendientes, queda cubierto en el **modelo** para: ${r.totals.previousUnexecutedCoveredInModel.join(', ')}. ` +
    'Los demás ejecutados conservan límites específicos de UI, proveedor o persistencia. Ninguna de estas etiquetas certifica infraestructura ni cierra el requisito completo de R04.\n\n' +
    `Evaluador reutilizado sin repetición: SHA \`${r.previous.evaluatedSha}\`, ${r.previous.totals.evaluatorPass} PASS de predicados.\n\n` +
    '| Caso | Evaluador previo | Ejecutor/verificador RAM | Alcance / límite restante | Infraestructura |\n| --- | --- | --- | --- | --- |\n' +
    r.coverage.map(c => `| ${c.id} | ${c.evaluatorPrior} | ${c.memoryResult} | ${c.memoryScope} ${c.remaining} | ${c.infrastructure} |`).join('\n') +
    '\n\n## Límites\n\nNo hay interfaz nueva, autenticación real, Rules nuevas, persistencia durable, proveedores, custodia real ni borrado de disco. ' +
    'Los dos trabajadores son intercalados del modelo. El reinicio reconstruye un estado en RAM, no reinicia un servicio real. ' +
    'Cambiar de operador tras revocación requerirá nueva autorización sobre el mismo plan; este modelo suspende y no concede esa continuación por inferencia. ' +
    'La consulta a resultados exige permiso vigente; las constancias conservan el actor original. No se atribuye aceptación humana.\n';
}
function readableExample(a) {
  return '# Manifiesto y constancia SIMULADOS\n\n' +
    `SHA: \`${a.provenance.evaluatedSha}\`. Trabajo \`${a.receipt.jobId}\`, operación \`${a.receipt.operationId}\`.\n\n` +
    `Manifiesto inmutable: \`${a.manifestHash}\`. Autor del fixture: ${a.receipt.actor.id}.\n\n` +
    '| Copia | Generación de contenido / física | Resultado |\n| --- | --- | --- |\n' +
    a.plan.targets.map(c => `| ${c.copyId} | ${c.contentGeneration} / ${c.storageGeneration} | ${a.receipt.selectedResults.find(s => s.copyId === c.copyId).result} |`).join('\n') +
    `\n\nSe seleccionan P y V; se conserva I, con su plazo original de 90 días. P pierde la respuesta después del efecto ficticio: el trabajo queda pendiente y no vuelve a despacharlo. ` +
    'La verificación identifica el mismo objeto y paso; sólo después de verificar también V se emite la constancia.\n\n' +
    `**${a.receipt.notice}**\n\nNo se afirma destrucción global: I sigue presente. Ni el manifiesto ni la constancia contienen el payload ficticio. El ejemplo JSON conserva trazas y hashes, no el checkpoint con contenidos.\n`;
}
