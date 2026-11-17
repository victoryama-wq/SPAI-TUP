import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { chromium, expect } from '@playwright/test';

const root = resolve(import.meta.dirname, '../..');
const component = resolve(root, 'src/app/features/meet-links/pages/meet-links-page.component.ts');
const template = await readFile(component.replace('.ts', '.html'), 'utf8');
const entry = `
import '@angular/compiler';
import 'zone.js';
import {signal} from '@angular/core';
import {bootstrapApplication} from '@angular/platform-browser';
import {MeetLinksPageComponent} from './src/app/features/meet-links/pages/meet-links-page.component';
import {AssignmentsRepository} from './src/app/features/assignments/data/assignments.repository';
import {CyclesRepository} from './src/app/features/cycles/data/cycles.repository';
import {GroupsRepository} from './src/app/features/groups/data/groups.repository';
import {ProgramsRepository} from './src/app/features/nomenclatures/data/programs.repository';
import {NomenclaturesRepository} from './src/app/features/nomenclatures/data/nomenclatures.repository';
import {MeetLinksRepository} from './src/app/features/meet-links/data/meet-links.repository';
import {UserSessionService} from './src/app/core/auth/user-session.service';
const yes=()=>true, empty=()=>'', ready=signal(true);
const programs=signal([{code:'MAH',programType:'Maestría',academicArea:'Salud'},{code:'LIC',programType:'Licenciatura',academicArea:'Salud'}]);
const nomenclatures=signal([{abbreviation:'SMH',programCode:'MAH'},{abbreviation:'LIC',programCode:'LIC'}]);
const session=signal({appUser:{status:'Activo',permissionSchemaVersion:2,baseRole:'ADMIN_GENERAL'}});
const assignments=signal([
 {id:'a',cycle:'27-1',group:'SMH 01',moodleId:'HEALTH-MASTER',subjectId:'S1',subjectName:'Maestría Salud',teacherName:'Prueba',teacherMoodleUser:'p',status:'EN_CAPTURA',observations:''},
 {id:'b',cycle:'27-1',group:'LIC 01',moodleId:'HEALTH-DEGREE',subjectId:'S2',subjectName:'Licenciatura Salud',teacherName:'Prueba',teacherMoodleUser:'p',status:'EN_CAPTURA',observations:''}
]);
const groups=signal([{fullGroup:'SMH 01',programAbbreviation:'SMH',modality:'Presencial'},{fullGroup:'LIC 01',programAbbreviation:'LIC',modality:'Virtual'}]);
globalThis.fixture={ready,nomenclatures,session};
bootstrapApplication(MeetLinksPageComponent,{providers:[
 {provide:AssignmentsRepository,useValue:{assignments,ready:yes,readError:empty,readMessage:empty}},
 {provide:CyclesRepository,useValue:{activeCycle:()=>({code:'27-1'})}},
 {provide:GroupsRepository,useValue:{groups}},
 {provide:ProgramsRepository,useValue:{programs,ready,readError:empty,readMessage:()=> 'Cargando programas'}},
 {provide:NomenclaturesRepository,useValue:{nomenclatures,ready,readError:empty,readMessage:empty}},
 {provide:MeetLinksRepository,useValue:{meetLinks:()=>[],readError:empty}},
 {provide:UserSessionService,useValue:{session}}
]});`;
const output = await build({ stdin:{contents:entry,resolveDir:root,sourcefile:'meet-fixture.ts',loader:'ts'}, bundle:true, write:false,
  platform:'browser', format:'iife', target:'chrome120', tsconfigRaw:{compilerOptions:{experimentalDecorators:true,useDefineForClassFields:false}},
  plugins:[{name:'inline-real-template',setup(b){b.onLoad({filter:/meet-links-page\.component\.ts$/},async args=>{
    let text=await readFile(args.path,'utf8');
    text=text.replace("templateUrl: './meet-links-page.component.html'", 'template: '+JSON.stringify(template))
      .replace("styleUrl: './meet-links-page.component.css',", '');
    return {contents:text,loader:'ts',resolveDir:resolve(root,'src/app/features/meet-links/pages')};
  });}}]});
let browser;
try {
  browser=await chromium.launch({channel:'msedge',headless:true});
  const context=await browser.newContext();
  await context.route('**/*', route=>route.abort());
  const page=await context.newPage();
  const failures=[];page.on('pageerror',error=>failures.push(error.message));
  await page.setContent('<spai-meet-links-page></spai-meet-links-page>');
  await page.addScriptTag({content:output.outputFiles[0].text});
  await expect(page.getByRole('button',{name:'Sesiones de Posgrado'})).toBeVisible();
  await expect(page.getByText('HEALTH-DEGREE')).toBeVisible();
  await page.getByRole('button',{name:'Sesiones de Posgrado'}).click();
  await expect(page.getByText('HEALTH-MASTER')).toBeVisible();
  await expect(page.getByText('HEALTH-DEGREE')).toHaveCount(0);
  await page.evaluate(()=>globalThis.fixture.ready.set(false));
  await expect(page.getByText('HEALTH-MASTER')).toHaveCount(0);
  await expect(page.getByText('Cargando programas')).toBeVisible();
  await page.evaluate(()=>globalThis.fixture.ready.set(true));
  await expect(page.getByText('HEALTH-MASTER')).toBeVisible();
  await page.evaluate(()=>globalThis.fixture.nomenclatures.set([{abbreviation:'SMH',programCode:'MAH'},{abbreviation:'SMH',programCode:'LIC'}]));
  await expect(page.getByText('HEALTH-MASTER')).toHaveCount(0);
  await page.evaluate(()=>globalThis.fixture.session.set({appUser:{status:'Inactivo',permissionSchemaVersion:2,baseRole:'ADMIN_GENERAL'}}));
  await expect(page.getByText('Modulo restringido')).toBeVisible();
  assert.deepEqual(failures,[]);
  console.log('meet-browser-directed: PASS (Angular real, posgrado Salud, licenciatura, carga, ambigüedad y revocación; repositorios ficticios)');
} finally { if(browser) await browser.close(); }
