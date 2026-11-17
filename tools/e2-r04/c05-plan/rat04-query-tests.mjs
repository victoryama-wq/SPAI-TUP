import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {mkdir,mkdtemp,copyFile,appendFile,readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {withFirestoreLab,root} from './firestore-lab.mjs';
import {buildArchiveFixture,custody,fixtureBase} from './rat04-fixture.mjs';
import {principal,profile} from './fixtures.mjs';

const require=createRequire(resolve(root,'functions/package.json'));
const {initializeApp,deleteApp}=require('firebase-admin/app');
const {getFirestore}=require('firebase-admin/firestore');
const {createRetiredCycleQuery,CAPABILITY}=require('./r04/retired-cycle-query');
const {loadRetiredArchive}=require('./r04/retired-cycle-artifact');
const sha=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
await mkdir(fixtureBase,{recursive:true});
const folder=await mkdtemp(join(fixtureBase,'tests-'));
const cases=[];let fatal=null;
async function run(id,fn) {
  try{cases.push({id,result:'PASS',observation:await fn()});}
  catch(e){cases.push({id,result:'FAIL',error:e.message,stack:e.stack});}
  console.log(JSON.stringify(cases.at(-1)));
}
try{
  const fixture=await buildArchiveFixture(),day=86400000;
  const originalAt=Date.parse(fixture.job.finishedAt);
  await withFirestoreLab(folder,async lab=>{
    process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:'+lab.ports.origin;
    const app=initializeApp({projectId:'demo-spai-r04-c05-plan-source'},'rat04-query-tests');
    const db=getFirestore(app),set=(p,d)=>db.doc(p).set(d),get=async p=>(await db.doc(p).get()).data();
    const id=fixture.cycle.id,code=fixture.cycle.code;
    const win='consultas_ciclos_retirados/'+id,audit='bitacora/rat04_01_'+fixture.job.jobId;
    const aux={uid:'rat-aux'}, other={uid:'rat-edit'}, coord={uid:'rat-coord'};
    const grant={id:'rat-aux',userId:aux.uid,status:'ACTIVE',permissions:{bitacora:'VIEW'},
      scope:{programs:['ADM','DER'],cycles:[code]},capabilities:[CAPABILITY]};
    let clock=originalAt+2*day;
    const service=(extra={})=>createRetiredCycleQuery(db,{custodyRoot:custody,nowMillis:()=>clock,...extra});
    const query=(who,action,extra={})=>service()(who,{action,cycleId:id,...extra});
    async function recreate(){await Promise.all([db.doc(win).delete(),db.doc(audit).delete()]);}
    try{
      await Promise.all([
        ...fixture.metadata.map(x=>set(x.path,x.data)),
        set('usuarios/'+principal.uid,profile),
        set('usuarios/'+aux.uid,{...profile,authUid:aux.uid,baseRole:'ADMIN_OPERATIVO',delegationId:aux.uid}),
        set('usuarios/'+other.uid,{...profile,authUid:other.uid,baseRole:'ADMIN_OPERATIVO',delegationId:other.uid}),
        set('usuarios/'+coord.uid,{...profile,authUid:coord.uid,baseRole:'COORDINACION_ACADEMICA',capabilities:[CAPABILITY]}),
        set('delegaciones/'+aux.uid,grant),
        set('delegaciones/'+other.uid,{...grant,id:other.uid,userId:other.uid,permissions:{bitacora:'EDIT'},
          capabilities:['VIEW_DELETED_ASSIGNMENTS','RECOVER_DELETED_RECORDS']}),
        set('ciclos/vigente',{code:'27-1',status:'Captura'}),
        set('ciclos/ultimo',{code:'26-2',status:'Cerrado'}),
      ]);
      await run('RAT-01-01 · autorización y apertura de cinco días',async()=>{
        assert.deepEqual(await query(aux,'list'),{cycles:[{id,code}]});
        await assert.rejects(query(aux,'page'),/CONSULTA_NO_ABIERTA/);
        const before=clock;
        const [a,b]=await Promise.all([query(aux,'open'),query(principal,'open')]);
        assert.equal(a.openedAt,b.openedAt);assert.equal(a.expiresAt,b.expiresAt);
        assert.equal(Date.parse(a.openedAt),before);assert.equal(Date.parse(a.expiresAt),before+5*day);
        const event=await get(audit);assert.ok([aux.uid,principal.uid].includes(event.actorId));
        assert.equal(event.metadata.copySha,fixture.job.copySha);assert.equal(event.metadata.cycle,code);
        assert.equal(event.metadata.expiresAt,a.expiresAt);assert.equal(event.metadata.retiredAt,fixture.job.finishedAt);
        assert.equal((await db.collection('bitacora').get()).size,1);
        return 'Aperturas simultáneas comparten un único plazo y registro, con archivo, ciclo, actor y fechas.';
      });
      await run('RAT-01-02 · proyección, paginación y sin mutaciones',async()=>{
        const old=await get(win),first=await query(aux,'page'),next=await query(aux,'page',{offset:first.next});
        assert.equal(first.rows.length,20);assert.equal(first.next,20);assert.ok(next.rows.length>0);
        assert.ok(first.rows.every(a=>next.rows.every(b=>a.id!==b.id)));
        const data=await query(aux,'page',{section:'assignments'});
        assert.ok(data.rows.some(r=>r.moodleId==='CURSO-01'&&r.sharedGroups.length&&r.previousStatus==='CARGADO_MOODLE'));
        assert.ok(!JSON.stringify(data).includes('typedFixture')&&!JSON.stringify(data).includes('copia.json'));
        for(const action of ['delete','restore','update','download','export','retire','reactivate','moodle']){
          await assert.rejects(query(principal,action),{code:'invalid-argument'});
        }
        assert.deepEqual(await get(win),old);
        assert.equal((await db.collection('ciclos').get()).size,2);
        assert.ok(!(await db.doc('ciclos/'+id).get()).exists);
        assert.ok((await db.collection('asignaciones').get()).empty&&(await db.collection('grupos').get()).empty);
        return {groups:first.total,assignments:data.total,archivedRecordsRecreated:0,liveCycles:2};
      });
      await run('RAT-01-03 · reintentos, frontera exacta y no reinicio',async()=>{
        const old=await get(win);clock+=day;
        assert.equal((await query(principal,'open')).expiresAt,old.expiresAt);
        clock=Date.parse(old.expiresAt)-1;await query(principal,'page',{offset:20});
        clock++;
        for(const action of ['check','page','open'])await assert.rejects(query(principal,action),/PLAZO_VENCIDO/);
        assert.deepEqual(await get(win),old);assert.ok((await readFile(join(fixture.location,'copia.json'))).length);
        return 'Visible un milisegundo antes, denegado exactamente al vencer; reabrir no reinicia y la copia permanece.';
      });
      await run('RAT-01-04 · dos días restantes dentro de los 60',async()=>{
        await recreate();clock=originalAt+58*day;
        const opened=await query(aux,'open');assert.equal(Date.parse(opened.expiresAt),originalAt+60*day);
        clock=originalAt+60*day-1;await query(aux,'check');clock++;
        await assert.rejects(query(aux,'page',{offset:20}),/PLAZO_VENCIDO/);
        return 'El límite de 60 días se impuso al de cinco y la página posterior falló en la frontera.';
      });
      await run('RAT-01-05 · revocación, delegación vencida, ámbito y perfil',async()=>{
        await recreate();clock=originalAt+day;await query(aux,'open');
        await set('delegaciones/'+aux.uid,{...grant,status:'REVOKED'});
        for(const action of ['open','check','page'])await assert.rejects(query(aux,action,{offset:20}),{code:'permission-denied'});
        await set('delegaciones/'+aux.uid,{...grant,expiresAtMillis:clock});
        await assert.rejects(query(aux,'page'),{code:'permission-denied'});
        await set('delegaciones/'+aux.uid,{...grant,scope:{cycles:[code],programs:['ADM']}});
        await assert.rejects(query(aux,'page'),{code:'permission-denied'});
        await set('delegaciones/'+aux.uid,{...grant,scope:{cycles:['27-1'],programs:['*']}});
        assert.deepEqual(await query(aux,'list'),{cycles:[]});
        await assert.rejects(query(aux,'open'),{code:'permission-denied'});
        await set('delegaciones/'+aux.uid,grant);
        for(const who of [coord,other])await assert.rejects(query(who,'list'),{code:'permission-denied'});
        await assert.rejects(query(null,'list'),{code:'unauthenticated'});
        return 'Bitácora EDIT, recuperar asignaciones y Coordinación no conceden consulta; se prueban ámbito y vigencia.';
      });
      await run('RAT-01-06 · revocación y expiración durante lectura de archivo',async()=>{
        await recreate();clock=originalAt+day;
        try{
          const command=service({load:async(...args)=>{
            const data=await loadRetiredArchive(...args);
            await set('delegaciones/'+aux.uid,{...grant,status:'REVOKED'});
            return data;
          }});
          await assert.rejects(command(aux,{action:'open',cycleId:id}),{code:'permission-denied'});
          assert.equal(await get(win),undefined);assert.equal(await get(audit),undefined);
        }finally{await set('delegaciones/'+aux.uid,grant);}
        const active=await query(aux,'open');
        const command=service({load:async(...args)=>{const data=await loadRetiredArchive(...args);clock=Date.parse(active.expiresAt);return data;}});
        await assert.rejects(command(aux,{action:'page',cycleId:id,offset:20}),/PLAZO_VENCIDO/);
        return 'La segunda validación cierra ambas carreras y no abre una consulta revocada.';
      });
      await run('RAT-01-07 · copia ausente, alterada e incompleta',async()=>{
        await recreate();clock=originalAt+day;
        const isolated=await mkdtemp(join(folder,'corrupt-')),path=join(isolated,fixture.job.planSha);
        const command=service({custodyRoot:isolated}),open={action:'open',cycleId:id};
        await assert.rejects(command(principal,open),/COPIA_INACCESIBLE/);await mkdir(path);
        await copyFile(join(fixture.location,'manifiesto.json'),join(path,'manifiesto.json'));
        await assert.rejects(command(principal,open),/COPIA_INACCESIBLE/);
        const file=join(path,'copia.json');
        await copyFile(join(fixture.location,'copia.json'),file);await appendFile(file,' ');
        await assert.rejects(command(principal,open),/COPIA_INVALIDA/);
        await writeFile(file,JSON.stringify({records:[]}));
        await assert.rejects(command(principal,open),/COPIA_INVALIDA/);
        assert.equal(await get(win),undefined);assert.equal(await get(audit),undefined);
        return 'Ningún archivo ausente, alterado ni truncado se trató como vacío o abrió un plazo.';
      });
      await run('RAT-01-08 · fecha ausente, contradictoria y retiro no completado',async()=>{
        const alias='ciclos_retirados/code_'+code,marker='ciclos_retirados/id_'+id,job='r04_control/c05-laboratory-job-'+fixture.job.jobId;
        const originals=await Promise.all([marker,alias,job].map(get));
        try{
          const {retiredAt,...without}=originals[0];await set(marker,without);
          await assert.rejects(query(principal,'open'),/FECHA_RETIRO_INVALIDA/);
          await set(marker,{...originals[0],retiredAt:new Date(originalAt+1).toISOString()});
          await assert.rejects(query(principal,'open'),/FECHA_RETIRO_INVALIDA/);
          await set(marker,originals[0]);await set(job,{...originals[2],status:'EN_RETIRO'});
          await assert.rejects(query(principal,'open'),/RETIRO_NO_VERIFICADO/);
          assert.equal(await get(win),undefined);
        }finally{await Promise.all([marker,alias,job].map((p,i)=>set(p,originals[i])));}
        return 'No se dedujo la fecha desde el archivo o el acceso; tampoco se aceptó un retiro parcial.';
      });
    }finally{await db.terminate();await deleteApp(app);}
  });
}catch(e){fatal=e.stack;console.error(fatal);}
const report=join(folder,'rat04-query-results.json');
await writeFile(report,JSON.stringify({sha,fatal,cases},null,2)+'\n',{flag:'wx'});
console.log(report);if(fatal||cases.some(c=>c.result!=='PASS'))process.exitCode=1;
