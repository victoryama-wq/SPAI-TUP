// Test fixture for the existing Bitácora -> Recuperación privada surface.
// Only injected data/transport are fictitious. No institutional endpoints or login.
import {readFile} from 'node:fs/promises';
import {resolve,dirname,join} from 'node:path';
import {build} from 'esbuild';
export const root=resolve(import.meta.dirname,'../../..');
export async function compileFixture(){
 const entry=`
import '@angular/compiler';
import {signal,provideZonelessChangeDetection} from '@angular/core';
import {bootstrapApplication} from '@angular/platform-browser';
import {provideRouter,withDisabledInitialNavigation} from '@angular/router';
import './src/app/features/assignments/pages/assignments-page.component';
import {AuditLogPageComponent} from './src/app/features/audit/pages/audit-log-page.component';
import {AuditLogRepository} from './src/app/core/data/audit-log.repository';
import {CyclesRepository} from './src/app/features/cycles/data/cycles.repository';
import {AssignmentChangeNotificationsRepository} from './src/app/core/data/assignment-change-notifications.repository';
import {UserSessionService} from './src/app/core/auth/user-session.service';
import {R04RecoveryService} from './src/app/core/data/r04-recovery.service';
import {CopyControlService} from './src/app/core/data/copy-control.service';
import {FIREBASE_FUNCTIONS} from './src/app/core/firebase/firebase.tokens';
import {auditPresentation} from './src/app/core/data/audit-display';
const session=signal({authUid:'bfcache-fixture-systems',appUser:{id:'bfcache-fixture-systems',name:'Sistemas ficticio',baseRole:'ADMIN_GENERAL',role:'Sistemas',status:'Activo',permissionSchemaVersion:2,scope:{programs:['*'],cycles:['*']}}});
const noWrite=async()=>{throw Error('No write is authorized in this fixture');};
const rows=[{id:'fixture-short',module:'usuarios',action:'saveUser',entityId:'fixture-user',actor:{name:'Autora ficticia',role:'ADMIN_GENERAL'},createdAt:'2026-11-17T17:13:16Z',reason:'Cambio de programa autorizado',integrity:'VERIFICADO_SERVIDOR',source:'SERVER'},
{id:'fixture-long',module:'usuarios',action:'saveUser',entityId:'fixture-user',actor:{name:'Autora ficticia',role:'ADMIN_GENERAL'},createdAt:'2026-11-17T17:12:16Z',reason:'Motivo largo ficticio: '+('se conserva la explicación original; '.repeat(7))+'<script>no ejecutar</script>',integrity:'VERIFICADO_SERVIDOR'},
{id:'fixture-none',module:'usuarios',action:'saveUser',entityId:'fixture-user',createdAt:'2026-11-17T17:11:16Z',integrity:'VERIFICADO_SERVIDOR'},
{id:'fixture-reopen',module:'Ciclos',action:'reopen',entityId:'fixture-cycle',cycle:'29-2',reason:'Rectificación ficticia de reapertura',createdAt:'2026-11-17T17:10:16Z'}];
const entries=signal(rows.map(row=>auditPresentation(row,rows)));
const repo={entries,entriesReadError:signal(''),ready:signal(true),readState:signal('ready'),readMessage:signal(''),refreshFromServer:noWrite};
const flow={records:signal([]),error:signal(''),notice:signal(''),loading:signal(false),ready:signal(true),busy:signal(false),unknown:signal(null),refresh:async()=>{},detail:noWrite,checkDetail:noWrite,restore:noWrite,destroyLocal:noWrite,confirmRetirement:noWrite,query:noWrite,retry:noWrite};
bootstrapApplication(AuditLogPageComponent,{providers:[provideZonelessChangeDetection(),provideRouter([],withDisabledInitialNavigation()),
{provide:AuditLogRepository,useValue:repo},{provide:CyclesRepository,useValue:{activeCycle:signal({code:'29-2',status:'Captura'})}},
{provide:AssignmentChangeNotificationsRepository,useValue:{enabled:signal(false),readError:signal(''),setEnabled:noWrite}},
{provide:UserSessionService,useValue:{session,authorizationReady:signal(true)}},{provide:R04RecoveryService,useValue:flow},
{provide:CopyControlService,useValue:{request:noWrite}},{provide:FIREBASE_FUNCTIONS,useValue:{}}]
}).then(app=>globalThis.fixture={app,entries,rows,session});
`;
 const compiled=await build({stdin:{contents:entry,resolveDir:root,sourcefile:'audit-fixture.ts',loader:'ts'},bundle:true,write:false,platform:'browser',format:'iife',target:'chrome120',tsconfigRaw:{compilerOptions:{experimentalDecorators:true,useDefineForClassFields:false}},plugins:[{name:'actual-surface-fictitious-services',setup(b){
  b.onLoad({filter:/[\\/]environments[\\/]environment\.ts$/},()=>({contents:'export const environment='+JSON.stringify({production:true,mode:'production',r04FirebasePrepared:true,protectedOperations:true,demoAccounts:[],firebase:{projectId:'spai-6ef68'}}),loader:'ts'}));
  b.onLoad({filter:/\.component\.ts$/},async args=>{
   let source=await readFile(args.path,'utf8');
   if(args.path.endsWith('audit-log-page.component.ts')){
    source=source.replace('providers: [AuditLogRepository]','providers: []');
    source=source.replace('readonly showRecovery = input(false);',"readonly showRecovery = signal(location.pathname.includes('/recuperacion'));");
    source="import {ViewChild} from '@angular/core';\n"+source.replace("readonly reasonDialog = viewChild<ElementRef<HTMLDialogElement>>('reasonDialog');","readonly reasonDialog=signal<ElementRef<HTMLDialogElement>|undefined>(undefined); @ViewChild('reasonDialog') set fixtureDialog(value:ElementRef<HTMLDialogElement>|undefined){this.reasonDialog.set(value);}");
   }
   if(args.path.endsWith('assignment-recovery-page.component.ts')){
    source="import {ViewChild,Input} from '@angular/core';\n"+source.replace('readonly embedded=input(false);',"readonly embedded=signal(false); @Input('embedded') set fixtureEmbedded(value:boolean){this.embedded.set(value);}");
    source=source.replace("readonly dialog=viewChild<ElementRef<HTMLDialogElement>>('recoveryDialog');","readonly dialog=signal<ElementRef<HTMLDialogElement>|undefined>(undefined); @ViewChild('recoveryDialog') set fixtureDialog(value:ElementRef<HTMLDialogElement>|undefined){this.dialog.set(value);}");
   }
   if(args.path.endsWith('retired-cycle-query.component.ts'))source=source.replace("import { httpsCallable } from 'firebase/functions';",`const httpsCallable=()=>async(data)=>{const response=await fetch('/fixture/read',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});const result=await response.json();if(!response.ok)throw result;return {data:result};};`);
   for(const m of [...source.matchAll(/templateUrl:\s*'([^']+)'/g)])source=source.replace(m[0],'template: '+JSON.stringify(await readFile(resolve(dirname(args.path),m[1]),'utf8')));
   for(const m of [...source.matchAll(/styleUrl:\s*'([^']+)'/g)])source=source.replace(m[0],'styles: ['+JSON.stringify(await readFile(resolve(dirname(args.path),m[1]),'utf8'))+']');
   return {contents:source,loader:'ts',resolveDir:dirname(args.path)};
  });
 }}]});
 return {js:compiled.outputFiles[0].text,css:(await readFile(join(root,'src/styles.css'),'utf8')).replace(/@import[^;]+;/g,'')};
}
