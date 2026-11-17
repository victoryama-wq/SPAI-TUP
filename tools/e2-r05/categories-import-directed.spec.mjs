import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';

// Exercise the actual component methods, with only the repository substituted.
const source = await readFile(new URL('../../src/app/features/moodle/pages/moodle-page.component.ts', import.meta.url), 'utf8');
const file = ts.createSourceFile('moodle.ts', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const cls = file.statements.find(s => ts.isClassDeclaration(s) && s.name?.text === 'MoodlePageComponent');
const names = ['saveCategoryRows', 'saveCategoryRowsOnce', 'reportCategoryBatch', 'csvHeaderIndex', 'csvValue', 'normalizeCsvHeader', 'normalizeSearchText', 'parseStatus'];
const methods = names.map(name => {
  const method = cls.members.find(m => ts.isMethodDeclaration(m) && m.name?.getText(file) === name);
  assert(method, `Falta ${name}`);
  return method.getText(file);
});
const code = ts.transpileModule(`class Probe { ${methods.join('\n')} }; globalThis.Probe = Probe;`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText;
const context = {}; vm.runInNewContext(code, context);
function page(failAt = 0, validateFailAt = 0) {
  const writes = [], validations = [], messages = [];let commands=[];
  const instance = Object.assign(new context.Probe(), {
    actorData: () => ({ uid: 'fake', name: 'Prueba', role: 'Sistemas' }),
    canManageMoodle: () => true,
    showCsvMessage: (message, type) => messages.push({ message, type }),
    errorMessage: error => error.message,
    categoriesRepository: {
      normalizeCategoryId: (number, code) => `${number}-${code}`.trim().replace(/\s+/g, '-').toLowerCase(),
      categoryImportCommand: item => item,
    },
    categoryOperations:{pending:()=>null,journalError:()=>false},
    categoryBatch:{begin:async rows=>{commands=rows;return {batchId:'fake'};},run:async()=>{
      const result={total:commands.length,rows:commands.map(row=>({rowNumber:row.rowNumber})),results:[],next:0,state:'VALIDANDO',failure:null};
      for(const [index,item] of commands.entries()){validations.push(item.command);if(index+1===validateFailAt)return {...result,state:'RECHAZADO',failure:{index,message:'programa inválido'}};}
      for(const [index,item] of commands.entries()){if(index+1===failAt)return {...result,state:'DETENIDO',next:index,failure:{index,message:'respuesta interrumpida'}};
        writes.push(item.command);result.results.push({index,result:{id:'fake'}});}
      return {...result,state:'COMPLETADO',next:commands.length};}},
  });
  return { instance, writes, validations, messages };
}
const headers = ['categoria', 'programa', 'estado'];
{
  const p = page();
  await p.instance.saveCategoryRows([headers, ['1', 'MAH', 'Activo'], ['', 'LIC', 'Activo']]);
  assert.equal(p.writes.length, 0); assert.match(p.messages[0].message, /Fila 3/);
}
{
  const p = page();
  await p.instance.saveCategoryRows([headers, ['1', 'mah', 'Activo'], ['1', 'MAH', 'Inactivo']]);
  assert.equal(p.writes.length, 0); assert.match(p.messages[0].message, /duplicada/);
}
{
  const p = page();
  await p.instance.saveCategoryRows([headers, ['1', 'MAH', 'desconocido']]);
  assert.equal(p.writes.length, 0); assert.match(p.messages[0].message, /estado no reconocido/);
}
{
  const p = page();
  await p.instance.saveCategoryRows([['categoria'], ['1']]);
  assert.equal(p.writes.length, 0); assert.match(p.messages[0].message, /columnas obligatorias/);
}
{
  const p = page(2);
  await p.instance.saveCategoryRows([headers, ['1', 'MAH', 'si'], ['2', 'LIC', 'no'], ['3', 'DER', 'activo']]);
  assert.equal(p.validations.length, 3);
  assert.equal(p.writes.length, 1);
  assert.match(p.messages[0].message, /Filas confirmadas: 2/);
  assert.match(p.messages[0].message, /Fila 3: respuesta interrumpida/);
  assert.match(p.messages[0].message, /Filas no intentadas: 4/);
  assert.equal(p.messages[0].type, 'error');
}
{
  const p = page();
  await p.instance.saveCategoryRows([headers, ['1', 'MAH', 'si'], ['2', 'LIC', 'no']]);
  assert.equal(p.writes.length, 2); assert.equal(p.writes[1].status, 'Inactivo');
  assert.match(p.messages[0].message, /Filas confirmadas: 2, 3/); assert.equal(p.messages[0].type, 'success');
}
{
  const p = page(0, 2);
  await p.instance.saveCategoryRows([headers, ['1', 'MAH', 'si'], ['2', 'LIC', 'no']]);
  assert.equal(p.writes.length, 0); assert.equal(p.validations.length, 2);
  assert.match(p.messages[0].message, /Fila 3.*No se modificaron las categorías/);
}
{
  const p = page();
  await p.instance.saveCategoryRows([headers, ['1', 'MAH', 'si'], ['2', 'MAH', 'no']]);
  assert.equal(p.writes.length, 0); assert.match(p.messages[0].message, /programa duplicado/);
}
console.log('categories-import-directed: PASS (columnas, incompleta, duplicada, estado, interrupción, éxito)');
