import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';

const root = new URL('../../', import.meta.url);
async function realMethods(file, className, names, globals = {}) {
  const source = await readFile(new URL(file, root), 'utf8');
  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const cls = parsed.statements.find(s => ts.isClassDeclaration(s) && s.name?.text === className);
  assert(cls, `Falta ${className}`);
  const methods = names.map(name => {
    const member = cls.members.find(m => ts.isMethodDeclaration(m) && m.name?.getText(parsed) === name);
    assert(member, `Falta ${name}`);
    return member.getText(parsed);
  });
  const output = ts.transpileModule(`class Probe { ${methods.join('\n')} }; globalThis.Probe=Probe;`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const context = { ...globals }; vm.runInNewContext(output, context);
  return context.Probe;
}

const Moodle = await realMethods('src/app/features/moodle/pages/moodle-page.component.ts', 'MoodlePageComponent', [
  'confirmTemplateCsvImport', 'cancelTemplateCsvPreview', 'importTemplatesCsv', 'normalizeSearchText', 'normalizeTemplateType', 'parseTemplateCsvStatus', 'exportContextStillCurrent',
  'templatePayloadsFromRows','csvHeaderIndex','csvValue','normalizeCsvHeader',
], { randomId: () => 'fixture-operation' });
const base = () => Object.assign(new Moodle(), {
  templateCsvGeneration: 1, templateCsvBusy: false, templateCsvPreview: [{ templateCourse: 'A', modality: 'Demo' }],
  templateCsvErrors: [], preparedTemplateCatalog: null, preparedTemplateCatalogExpectedVersion: null,
  canManageTemplates: () => true, showCsvMessage() {}, errorMessage: e => e.message,
  activeTemplateType: { set() {} }, templateCurrentPage: { set() {} }, templateTypeLabel: x => x,
});
const clean = { state: 'PREPARADO', lotId: 'lot', rowCount: 1, errorCount: 0, rows: [] };
{
  const page=base(),rows=[['nombre_corto_moodle','tipo','programa','estado'],['','', '', 'incorrecto']];
  const parsed=page.templatePayloadsFromRows(rows,{uid:'fixture',name:'Ficticio',role:'Sistemas'});
  assert.equal(parsed.length,1);assert.equal(parsed[0].status,'incorrecto');assert.equal(parsed[0].templateCourse,'');
  assert.equal(page.normalizeCsvHeader('programCode'),page.normalizeCsvHeader('programa'));
  assert.equal(page.normalizeCsvHeader('shortname'),page.normalizeCsvHeader('nombre_corto_moodle'));
}
{
  const page = base();
  page.templateCatalogService = { activeVersionId: () => null, prepare: async () => ({ state: 'RECHAZADO', lotId: 'bad', rowCount: 1, errorCount: 1, rows: [{ rowNumber: 2, errors: ['Error'] }] }), verify: async () => { throw Error('No debe verificar'); } };
  await page.confirmTemplateCsvImport();
  assert.equal(page.preparedTemplateCatalog, null);
  assert.equal(page.templateCsvErrors.length, 1);
}
{
  const page = base();
  page.templateCatalogService = { activeVersionId: () => null, prepare: async () => clean, verify: async () => { throw Error('falló verificación'); } };
  await page.confirmTemplateCsvImport();
  assert.equal(page.preparedTemplateCatalog, null);
  assert.equal(page.templateCsvBusy, false);
}
{
  const page = base(); const ids = []; let attempt = 0;
  page.templateCatalogService = { activeVersionId: () => null, prepare: async (_rows, id) => { ids.push(id); if (!attempt++) throw Error('interrumpido'); return clean; }, verify: async () => {} };
  await page.confirmTemplateCsvImport();
  assert.equal(page.preparedTemplateCatalog, null);
  await page.confirmTemplateCsvImport();
  assert.equal(page.preparedTemplateCatalog.lotId, clean.lotId);
  assert.equal(ids[0], ids[1]);
}
{
  const page = base(); let finish, entered;
  const verifying = new Promise(resolve => { entered = resolve; });
  page.templateCatalogService = { activeVersionId: () => 'v1', prepare: async () => clean, verify: () => new Promise(resolve => { finish = resolve; entered(); }) };
  const task = page.confirmTemplateCsvImport();
  await verifying;
  page.cancelTemplateCsvPreview();
  finish(); await task;
  assert.equal(page.preparedTemplateCatalog, null);
}
{
  const page = base(); page.preparedTemplateCatalog = clean;
  page.readCsvFile = async () => [];
  page.prepareTemplateCsvPreview = () => {};
  page.importTemplatesCsv({ target: { files: [{}], value: 'file' } });
  assert.equal(page.preparedTemplateCatalog, null);
  assert.equal(page.preparedTemplateCatalogExpectedVersion, null);
  assert.equal(page.normalizeTemplateType('desconocida'), 'desconocida');
  assert.equal(page.parseTemplateCsvStatus('incorrecto'), 'incorrecto');
}
{
  const page = base(); let version = 'v1'; const templates = [], categories = [];
  page.session = () => page; page.activeCycleCode = () => '27-1'; page.canExportBatch = () => true;
  page.templates = () => templates; page.categories = () => categories;
  page.destroyRef = { destroyed: false }; page.showMessage = () => {};
  page.templateCatalogService = { activeVersionId: () => version };
  const current = page.exportContextStillCurrent();
  assert.equal(current(), true);
  version = 'v2'; assert.equal(current(), false);
}
const html = await readFile(new URL('src/app/features/moodle/pages/moodle-page.component.html', root), 'utf8');
assert(html.includes("preparedTemplateCatalog ? 'Reemplazar catálogo de plantillas' : 'Verificar lote'"));

const utilSource = await readFile(new URL('src/app/core/utils/academic-level.ts', root), 'utf8');
const module = { exports: {} };
vm.runInNewContext(ts.transpileModule(utilSource, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText,
  { module, exports: module.exports });
const Meet = await realMethods('src/app/features/meet-links/pages/meet-links-page.component.ts', 'MeetLinksPageComponent',
  ['isPostgraduateGroup'], { isPostgraduateProgramType: module.exports.isPostgraduateProgramType });
const meet = new Meet();
meet.programs = () => [{ code: 'MAH', programType: 'Maestría', academicArea: 'Salud' }, { code: 'LIC', programType: 'Licenciatura', academicArea: 'Salud' }];
meet.nomenclatures = () => [{ abbreviation: 'SALUD-M', programCode: 'MAH' }];
assert.equal(meet.isPostgraduateGroup({ programAbbreviation: 'SALUD-M' }), true);
assert.equal(meet.isPostgraduateGroup({ programAbbreviation: 'LIC' }), false);
meet.nomenclatures = () => [{ abbreviation: 'AMB', programCode: 'MAH' }, { abbreviation: 'AMB', programCode: 'LIC' }];
assert.equal(meet.isPostgraduateGroup({ programAbbreviation: 'AMB' }), false);
console.log('frontend.spec: PASS (rechazo, fallo, cancelación, archivo nuevo, tipo, Meet)');
