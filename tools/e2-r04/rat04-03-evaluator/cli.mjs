// The only filesystem operations here create NEW report files. No deletion adapter exists.
import { mkdirSync, writeFileSync, existsSync, lstatSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { evaluateSimulation, digest } from './evaluator.mjs';
import { exampleFixture } from './fixtures.mjs';
import { runCases, coverage } from './cases.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true }).trim();
const args = process.argv.slice(2);
if (!(args.length === 1 && ['--example', '--test'].includes(args[0]))
    && !(args.length === 3 && args[0] === '--test' && args[1] === '--record' && /^run-[a-z0-9-]+$/.test(args[2]))) {
  throw new Error('Uso: node tools/e2-r04/rat04-03-evaluator/cli.mjs --example | --test [--record run-NOMBRE]. No acepta adaptador, entorno real ni ruta de origen.');
}
const provenance = { evaluatedSha: git(['rev-parse', 'HEAD']), branch: git(['branch', '--show-current']),
  worktree: root, initialGitStatus: git(['status', '--porcelain']), node: process.version,
  git: git(['--version']), generatedAt: new Date().toISOString(),
  command: `node tools/e2-r04/rat04-03-evaluator/cli.mjs ${args.join(' ')}`, execution: 'LOCAL_OFFLINE_FIXTURES_ONLY' };
const manifest = { provenance, simulation: evaluateSimulation(exampleFixture()) };
if (args[0] === '--example') console.log(JSON.stringify(manifest, null, 2));
else {
  const results = runCases();
  const report = { schemaVersion: 1, provenance, inputContractBase: '284a7dd4932bc84b8d7f1663f13b536e7d977a7d',
    notice: 'Resultados de predicados locales sobre fixtures; NO prueba de destrucción, servidor, Rules, UI, custodia real ni cierre de R04.',
    totals: { plannedIds: 50, evaluatorPass: results.filter(r => r.result === 'PASS').length,
      evaluatorFail: results.filter(r => r.result === 'FAIL').length, notExecuted: 50 - results.length,
      partialOriginalCases: results.filter(r => r.remaining).length },
    effects: { deletionCapability: false, serviceConnections: false, fileOutputs: args.length === 3 ? 'Únicamente nuevos informes de esta ejecución.' : 'Ninguno.',
      adapterDispatches: 'NO_APLICA: no existe adaptador, no se simulan llamadas destructivas.',
      fixtureMutation: results.every(r => r.evidence.every(e => e.beforeDigest === e.afterDigest)) ? 'NINGUNA' : 'DETECTADA' },
    coverage: coverage(results), results };
  for (const result of results) console.log(`${result.result} ${result.id} — ${result.scope}${result.error ? `\n${result.error}` : ''}`);
  console.log(JSON.stringify({ sha: provenance.evaluatedSha, dirty: Boolean(provenance.initialGitStatus), ...report.totals }, null, 2));
  if (args.length === 3) {
    let target = root;
    for (const part of ['docs', 'evidence', 'rat04-03-evaluator']) {
      target = path.join(target, part);
      if (!existsSync(target)) mkdirSync(target);
      if (!lstatSync(target).isDirectory() || lstatSync(target).isSymbolicLink()) throw new Error('Directorio de informes no admitido.');
    }
    target = path.join(target, args[2]);
    mkdirSync(target); // Exclusive directory creation: a previous run can NEVER be overwritten.
    const output = (name, data) => writeFileSync(path.join(target, name), data, { encoding: 'utf8', flag: 'wx' });
    output('results.json', JSON.stringify(report, null, 2) + '\n');
    output('manifest.json', JSON.stringify(manifest, null, 2) + '\n');
    output('manifest.md', readableManifest(manifest));
    output('results.md', readableReport(report));
    output('integrity.json', JSON.stringify({ resultsDigest: digest(report), manifestEnvelopeDigest: digest(manifest), evaluatedSha: provenance.evaluatedSha }, null, 2) + '\n');
    console.log(`Informes nuevos: ${target}`);
  }
  if (report.totals.evaluatorFail) process.exitCode = 1;
}

function readableManifest({ provenance: p, simulation: m }) {
  return `# Manifiesto de simulación RAT04-03\n\n${m.notice}\n\nSHA evaluado: \`${p.evaluatedSha}\`. Reloj ficticio: ${m.evaluatedAt}.\n\n` +
    `Simulación: \`${m.simulationId}\` · Huella: \`${m.manifestDigest}\`.\n\n` +
    '| Copia | Generación contenido / física | Resultado | Causa / preservación |\n| --- | --- | --- | --- |\n' +
    m.copies.map(c => `| ${c.copyId} | ${c.contentGeneration} / ${c.storageGeneration} | ${c.status} | ${c.causes.map(r => `${r.code}: ${r.message}`).join('; ') || c.preservation.map(p => `${p.subjectId}: preservar ${p.copyId ?? 'autorización individual expresa'} hasta ${p.recoverableUntil ?? 'selección aprobada en fixture'}`).join('; ') || 'Selección expresa hipotéticamente válida.'} |`).join('\n') +
    `\n\nCopias no seleccionadas conservadas: ${m.retainedCopyIds.join(', ')}. Ninguna copia fue borrada, retirada ni reservada.\n\n` +
    '## Interpretación\n\nEl paquete P tiene su plazo de 60 días vencido. La individual A mantiene 29 días: P resulta elegible sólo por la autorización ficticia expresa y la preservación de I, compatible y verificada en el fixture. A-uncertain sigue bloqueada por resultado incierto. A-unknown-custody necesita información. No se declara destrucción global ni ausencia de otras copias reales.\n\n' +
    '## Revalidaciones antes de cualquier ejecución futura\n\n' + m.copies[0].futureRevalidation.map(s => `- ${s}`).join('\n') +
    '\n\n## Custodia institucional pendiente\n\n' + m.institutionalPending.map(s => `- ${s}`).join('\n') +
    '\n\n## Infraestructura pendiente\n\n' + m.infrastructurePending.map(s => `- ${s}`).join('\n') + '\n';
}
function readableReport(r) {
  return `# Resultados dirigidos RAT04-03\n\n${r.notice}\n\nSHA: \`${r.provenance.evaluatedSha}\` · Rama: \`${r.provenance.branch}\`.\n\n` +
    `Node: ${r.provenance.node} · Árbol inicial: ${r.provenance.initialGitStatus ? 'con cambios; consultar JSON' : 'limpio'}.\n\n` +
    '```powershell\n' + r.provenance.command + '\n```\n\n' +
    `Evaluador: **${r.totals.evaluatorPass} PASS, ${r.totals.evaluatorFail} FAIL**. De los 50 IDs planeados, ${r.totals.notExecuted} no ejecutados; ${r.totals.partialOriginalCases} de los ejecutados sólo cubren un subconjunto del caso original. No son requisitos R04 cerrados.\n\n` +
    '| ID original | Resultado evaluador | Cobertura original | Observado / pendiente |\n| --- | --- | --- | --- |\n' +
    r.coverage.map(c => `| ${c.id} | ${c.evaluatorResult} | ${c.originalCaseCoverage} | ${c.executedScope} ${c.remaining} |`).join('\n') +
    '\n\nLa evidencia JSON conserva fixtures, reloj, autoridad simulada, huellas antes/después y manifest por variante. No hay trabajadores, adaptador destructivo, notificaciones, conexión Firebase/Moodle ni una UI nueva. No se atribuye aceptación humana.\n';
}
