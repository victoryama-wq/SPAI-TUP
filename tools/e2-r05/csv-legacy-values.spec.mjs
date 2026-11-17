import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';
const root=new URL('../../',import.meta.url);
async function probe(path,className,names){
 const source=await readFile(new URL(path,root),'utf8'),file=ts.createSourceFile(path,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
 const cls=file.statements.find(item=>ts.isClassDeclaration(item)&&item.name?.text===className);assert(cls);
 const methods=names.map(name=>{const method=cls.members.find(item=>ts.isMethodDeclaration(item)&&item.name?.getText(file)===name);assert(method,name);return method.getText(file);});
 const js=ts.transpileModule(`class Probe {${methods.join('\n')}};globalThis.Probe=Probe;`,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None}}).outputText;
 const context={};vm.runInNewContext(js,context);return new context.Probe();
}
for(const [path,name] of [
 ['src/app/features/moodle/pages/moodle-page.component.ts','MoodlePageComponent'],
 ['src/app/features/teachers/pages/teachers-page.component.ts','TeachersPageComponent'],
 ['src/app/features/groups/pages/groups-page.component.ts','GroupsPageComponent'],
 ['src/app/features/subjects/pages/subjects-page.component.ts','SubjectsPageComponent'],
 ['src/app/features/nomenclatures/pages/nomenclatures-page.component.ts','NomenclaturesPageComponent'],
]){
 const p=await probe(path,name,['escapeCsvValue']);
 for(const [value,expected] of [[null,''],[undefined,''],[0,'0'],[12345,'12345'],['a,b','"a,b"'],['a"b','"a""b"'],['a\nb','"a\nb"']])assert.equal(p.escapeCsvValue(value),expected,`${name}: ${value}`);
}
const p=await probe('src/app/features/moodle/pages/moodle-page.component.ts','MoodlePageComponent',[
 'moodleFullname','subjectNameWithoutInitialCode','normalizeMoodleCourseText','moodleGroupEnrollmentTargets',
 'moodleStudentEnrollmentTargets','splitEnrollmentValues','normalizeStudentUsername','moodleTeacherEnrollmentTarget',
 'exportGroupEnrollmentCsv','exportSelectedGroupEnrollmentCsv','escapeCsvValue',
]);
p.usesTitleCaseForMoodleCourse=()=>false;
assert.equal(p.moodleFullname({moodleId:123,subjectName:null,cycle:27}),'123 27');
assert.deepEqual(Array.from(p.moodleGroupEnrollmentTargets({group:null,sharedGroups:[' G-1 ',null,42]})),['G-1','42']);
assert.deepEqual(Array.from(p.moodleGroupEnrollmentTargets({group:'G-1',sharedGroups:'G-2'})),['G-1','G-2']);
assert.throws(()=>p.moodleGroupEnrollmentTargets({group:'G-1',sharedGroups:[{id:'G-2'}]}),/formato no reconocido/);
assert.deepEqual(Array.from(p.moodleStudentEnrollmentTargets({studentEnrollments:123})),['tup123']);
assert.deepEqual(Array.from(p.moodleStudentEnrollmentTargets({studentEnrollments:null})),[]);
assert.equal(p.moodleTeacherEnrollmentTarget({teacherMoodleUser:' TUP-D123 ',teacherName:'Docente'}),'tup-d123');
assert.equal(p.moodleTeacherEnrollmentTarget({teacherMoodleUser:'usuario inválido',teacherName:'Docente'}),'');
assert.equal(p.moodleTeacherEnrollmentTarget({teacherMoodleUser:null,teacherName:null}),'');
assert.equal(p.moodleTeacherEnrollmentTarget({teacherMoodleUser:'tup-d123',teacherName:'TEMPORALMENTE SIN DOCENTE'}),'');
const messages=[],downloads=[];let fixture=[{id:'a',group:'BASE',sharedGroups:['COMPARTIDO']},{id:'b',group:'OTRO',sharedGroups:[]}];
Object.assign(p,{canExportBatch:()=>true,exportContextStillCurrent:()=>()=>true,activeCycleCode:()=> '27-1',selectedAssignments:()=>new Set(['a']),
 assignmentsRepository:{getActiveLoadedAssignmentsForMoodle:async()=>fixture},moodleShortname:row=>row.id,
 showMessage:(message,type)=>messages.push({message,type}),errorMessage:error=>error.message,downloadTextFile:content=>downloads.push(content)});
await p.exportGroupEnrollmentCsv();assert.equal(downloads.length,1);assert.match(downloads[0],/a,cohort,BASE,student/);assert.match(downloads[0],/a,cohort,COMPARTIDO,student/);assert.match(downloads[0],/b,cohort,OTRO,student/);
await p.exportSelectedGroupEnrollmentCsv();assert.equal(downloads.length,2);assert.match(downloads[1],/a,cohort,COMPARTIDO,student/);assert.doesNotMatch(downloads[1],/b,cohort,OTRO,student/);
fixture=[{id:'a',group:'BASE',sharedGroups:[{id:'BAD'}]}];await p.exportGroupEnrollmentCsv();assert.equal(downloads.length,2);assert.match(messages.at(-1).message,/No se generó el CSV/);
await p.exportSelectedGroupEnrollmentCsv();assert.equal(downloads.length,2);assert.match(messages.at(-1).message,/No se generó el CSV/);
console.log('csv-legacy-values: PASS (nulos, números, comillas, grupos compartidos y usuario docente)');
