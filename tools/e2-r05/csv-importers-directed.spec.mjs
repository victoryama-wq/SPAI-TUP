import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';
const root=new URL('../../',import.meta.url);
const csv=await readFile(new URL('src/app/core/utils/csv.ts',root),'utf8'),module={exports:{}};
vm.runInNewContext(ts.transpileModule(csv,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,{module,exports:module.exports});
let pending;
class FakeFileReader {result='header\nvalue';onload;readAsText(){pending=this.onload();}}
async function methods(path,name,names){
 const source=await readFile(new URL(path,root),'utf8'),file=ts.createSourceFile(path,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
 const cls=file.statements.find(s=>ts.isClassDeclaration(s)&&s.name?.text===name);assert(cls,name);
 const body=names.map(key=>{const method=cls.members.find(m=>ts.isMethodDeclaration(m)&&m.name?.getText(file)===key);assert(method,key);return method.getText(file);});
 const js=ts.transpileModule(`class Probe { ${body.join('\n')} }; globalThis.Probe=Probe;`,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None}}).outputText;
 const context={parseCsvDocument:module.exports.parseCsvDocument,validateCsvStructure:module.exports.validateCsvStructure,FileReader:FakeFileReader,DEFAULT_PLAN_NAME:'Plan ficticio'};vm.runInNewContext(js,context);return context.Probe;
}
const configs=[
 ['src/app/features/groups/pages/groups-page.component.ts','GroupsPageComponent','groupBatches','showGroupBatchResult'],
 ['src/app/features/subjects/pages/subjects-page.component.ts','SubjectsPageComponent','subjectBatches','showSubjectBatchResult'],
 ['src/app/features/teachers/pages/teachers-page.component.ts','TeachersPageComponent','teacherBatches','showTeacherBatchResult'],
];
for(const [path,name,service,report] of configs){
 const Probe=await methods(path,name,['parseCsvRows','normalizeCsvHeader','savePreview','savePreviewOnce',report]);let starts=0,commands=[];
 const page=Object.assign(new Probe(),{
  previewRows:[],csvImportErrors:[],csvImportMessage:'',canManageGroups:()=>true,clearCsvImportMessageTimeout(){},
  showTemporaryCsvImportMessage(message){this.csvImportMessage=message;},readFirebaseMessage:e=>e.message,errorMessage:e=>e.message,
  changeDetector:{markForCheck(){},detectChanges(){}},zone:{run:fn=>fn()},destroyRef:{destroyed:false},
  [service]:{begin:async rows=>{starts++;commands=rows;return {batchId:'fixture'};},run:async()=>({batchId:'fixture',state:'DETENIDO',next:1,
   rows:commands.map(row=>({rowNumber:row.rowNumber})),failure:{message:'dato modificado'}})},
 });
 assert.deepEqual(JSON.parse(JSON.stringify(page.parseCsvRows('a,b\n"linea 1\nlinea 2",x'))),[['a','b'],['linea 1\nlinea 2','x']]);
 assert.throws(()=>page.parseCsvRows('a,b\n"sin cierre,x'),/falta cerrar/);
 assert.throws(()=>page.parseCsvRows('Nombre,nombre\nx,y'),/duplicados/);
 assert.throws(()=>page.parseCsvRows('a,b\n1,2,3'),/más columnas/);
 if(name==='TeachersPageComponent')assert.throws(()=>page.parseCsvRows('tipo_pago,pago\n1,2'),/duplicados/);
 page.previewRows=[{rowNumber:2,payload:{},observations:[],operation:'CREAR'},{rowNumber:3,payload:null,observations:['dato inválido']}];
 await page.savePreview();assert.equal(starts,0);assert.match(page.csvImportErrors[0],/No se realizó ninguna escritura/);
 page.previewRows=[2,3,4].map(rowNumber=>({rowNumber,payload:{subjectId:'F'+rowNumber,name:'Ficticia',status:'Activo',moodleUser:'f'+rowNumber},expectedUpdatedAt:null,observations:[],operation:'CREAR'}));
 await page.savePreview();assert.equal(starts,1);assert.match(page.csvImportErrors[0],/Filas confirmadas: 2/);
 assert.match(page.csvImportErrors[0],/Filas pendientes: 3, 4/);
 let release;const held=new Promise(resolve=>{release=resolve;});starts=0;
 page[service].begin=async rows=>{starts++;commands=rows;await held;return {batchId:'fixture'};};
 page.previewRows=[{rowNumber:2,payload:{subjectId:'F2',name:'Ficticia',status:'Activo',moodleUser:'f2'},expectedUpdatedAt:null,observations:[],operation:'CREAR'}];
 const first=page.savePreview();await page.savePreview();assert.equal(starts,1);release();await first;assert.equal(page.csvSaving,false);
}
{
 const TeacherPreview=await methods('src/app/features/teachers/pages/teachers-page.component.ts','TeachersPageComponent',['validatePreviewRow']);
 const page=Object.assign(new TeacherPreview(),{teachersRepository:{normalizeMoodleUser:v=>v.toLowerCase(),isValidMoodleUser:()=>true},
  parseStatus:()=> 'VALIDADO',parsePaymentType:()=>'',parseTeacherCategory:()=>'',normalizePhoneInput:()=>'',validateTeacherPhone:()=>'',
  parseTeacherLocation:()=>'',resolveCsvCoordinatorAssignments:()=>[]});
 const previous={fullName:'DOCENTE FICTICIO',teacherCode:'DOC-1',email:'docente@fixture.invalid',updatedAt:'v1',assignedCoordinatorIds:['coord'],assignedCoordinatorNames:['Coordinación ficticia']};
 const context={rowNumber:2,teacherCode:'',fullName:'',moodleUser:'demo',statusText:'ACTIVO',email:'',paymentTypeText:'',categoryText:'',phone:'',locationText:'',
  coordinators:[],notes:'',fileMoodleUsers:new Set(),existingTeachersByMoodleUser:new Map([['demo',previous]]),actor:{createdByPrograms:[]},importId:'fixture'};
 const retained=page.validatePreviewRow({...context,coordinatorProvided:false});assert.deepEqual([...retained.payload.assignedCoordinatorIds],['coord']);
 const explicit=page.validatePreviewRow({...context,fileMoodleUsers:new Set(),coordinatorProvided:true});assert.deepEqual([...explicit.payload.assignedCoordinatorIds],[]);
}
const Nom=await methods('src/app/features/nomenclatures/pages/nomenclatures-page.component.ts','NomenclaturesPageComponent',
 ['importCsv','programCommand','reportNomenclatureBatch','parseCsvRows','parseCsvNomenclatures','normalizeCsvHeader','getCsvValue','normalizeSearchValue','parseProgramStatus','parseNomenclatureStatus']);
const baseRow={abbreviation:'SMH',programName:'Salud',programType:'',programStatus:'Activo',planName:'Plan',status:'ACTIVA',coordinator:'',notes:''};
function nomenclaturePage({programs=[{code:'MAH',programType:'Maestría',academicArea:'Salud',modality:'Virtual',status:'Inactivo',coordinator:'Responsable anterior',updatedAt:'v1'}],aliases=[{id:'smh',abbreviation:'SMH',programCode:'MAH',planCode:'PLAN-ORIGINAL',planName:'Plan original',status:'INACTIVA',notes:'Nota anterior',updatedAt:'v1'}],rows=[baseRow],validationFailure=0,writeFailure=0}={}){
 const writes=[],validations=[];let commands=[];const page=Object.assign(new Nom(),{csvImportErrors:[],canManageNomenclatures:()=>true,
  programs:()=>programs,nomenclatures:()=>aliases,users:()=>[],isActiveCoordinator:()=>false,
  parseCsvNomenclatures:()=>rows,readFirebaseMessage:e=>e.message,
  programsRepository:{ready:()=>true},nomenclaturesRepository:{ready:()=>true},
  programOperations:{pending:()=>null,journalError:()=>false},
  nomenclatureBatch:{begin:async rows=>{commands=rows;return {batchId:'fake'};},run:async()=>{
   const result={total:commands.length,rows:commands.map((item,index)=>({index,abbreviation:item.nomenclature.abbreviation})),results:[],next:0,failure:null,state:'VALIDANDO'};
   for(const [index,value] of commands.entries()){validations.push(value);if(index+1===validationFailure)return {...result,state:'RECHAZADO',failure:{index,message:'dato inválido'}};}
   for(const [index,value] of commands.entries()){if(index+1===writeFailure)return {...result,state:'DETENIDO',next:index,failure:{index,message:'respuesta interrumpida'}};
    writes.push({kind:'programa',value:value.program},{kind:'nomenclatura',value:value.nomenclature});result.results.push({index,result:{created:false}});}
   return {...result,state:'COMPLETADO',next:commands.length};}},
 });return {page,writes,validations};
}
{
 const {page,writes}=nomenclaturePage();page.importCsv({target:{files:[{}],value:'file'}});await pending;
 assert.equal(writes.length,2);assert.equal(writes[0].value.code,'MAH');assert.equal(writes[0].value.programType,'Maestría');
 assert.equal(writes[0].value.academicArea,'Salud');assert.equal(writes[1].value.programCode,'MAH');
 assert.equal(writes[0].value.status,'Inactivo');assert.equal(writes[0].value.coordinator,'Responsable anterior');
 assert.equal(writes[1].value.planCode,'PLAN-ORIGINAL');assert.equal(writes[1].value.planName,'Plan original');
 assert.equal(writes[1].value.status,'INACTIVA');assert.equal(writes[1].value.notes,'Nota anterior');
}
{
 const {page,writes}=nomenclaturePage({programs:[],aliases:[],rows:[{...baseRow,abbreviation:'NEW'}]});
 page.importCsv({target:{files:[{}],value:'file'}});await pending;
 assert.equal(writes.length,0);assert.match(page.csvImportErrors.join(' '),/tipo_programa/);
}
{
 const {page,writes}=nomenclaturePage({programs:[],aliases:[],rows:[{...baseRow,abbreviation:'NEW',programType:'Maestría'}]});
 page.importCsv({target:{files:[{}],value:'file'}});await pending;
 assert.equal(writes.length,2);assert.equal(writes[0].value.code,'NEW');assert.equal(writes[0].value.programType,'Maestría');
}
{
 const {page,writes}=nomenclaturePage({rows:[{...baseRow,programType:'Licenciatura'}]});
 page.importCsv({target:{files:[{}],value:'file'}});await pending;
 assert.equal(writes.length,0);assert.match(page.csvImportErrors.join(' '),/nivel institucional/);
}
{
 const {page,writes}=nomenclaturePage({aliases:[{abbreviation:'SMH',programCode:'MAH'},{abbreviation:'SMH',programCode:'LIC'}]});
 page.importCsv({target:{files:[{}],value:'file'}});await pending;
 assert.equal(writes.length,0);assert.match(page.csvImportErrors.join(' '),/ambigua/);
}
{
 const {page,writes,validations}=nomenclaturePage({rows:[baseRow,{...baseRow,abbreviation:'NEW',programType:'Maestría'}],validationFailure:2});
 page.importCsv({target:{files:[{}],value:'file'}});await pending;
 assert.equal(validations.length,2);assert.equal(writes.length,0);assert.match(page.csvImportErrors[0],/Fila 3.*No se modificaron los catálogos/);
}
{
 const rows=['A','B','C'].map(abbreviation=>({...baseRow,abbreviation,programType:'Licenciatura'}));
 const {page,writes}=nomenclaturePage({programs:[],aliases:[],rows,writeFailure:2});
 page.importCsv({target:{files:[{}],value:'file'}});await pending;
 assert.equal(writes.length,2);assert.match(page.csvImportErrors[0],/Filas confirmadas: 2 \(A\)/);
 assert.match(page.csvImportErrors[0],/Fila 3 \(B\): respuesta interrumpida/);assert.match(page.csvImportErrors[0],/Filas no intentadas: 4 \(C\)/);
}
{
 const parser=new Nom();parser.users=()=>[];parser.isActiveCoordinator=()=>false;parser.csvImportErrors=[];
 const result=parser.parseCsvNomenclatures([['abreviatura','nombre_programa','estado_programa'],['X','Nombre','desconocido']]);
 assert.equal(result.length,0);assert.match(parser.csvImportErrors[0],/estado/);
 assert.throws(()=>parser.parseCsvRows('a,b\n"sin cierre,x'),/falta cerrar/);
}
console.log('csv-importers-directed: PASS (cuatro parsers, filas inválidas, fallos parciales, nivel Salud y referencias ambiguas)');
