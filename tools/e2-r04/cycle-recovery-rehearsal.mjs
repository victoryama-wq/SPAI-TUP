// Rehearsal only: not reachable from the app, and no delete or purge operation.
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {root} from '../local/config.mjs';

assert.equal(process.env.SPAI_R04_CYCLE_REHEARSAL,'true');
const projectId='demo-spai-tup', host='127.0.0.1:26080';
const hub=await fetch('http://127.0.0.1:26400/emulators',{signal:AbortSignal.timeout(7000)}).then(r=>r.json());
assert.equal(hub.firestore?.host,'127.0.0.1');assert.equal(hub.firestore?.port,26080);
assert.ok(!hub.functions&&!hub.auth&&!hub.storage,'Use a dedicated Firestore-only emulator.');
process.env.FIRESTORE_EMULATOR_HOST=host;
const require=createRequire(resolve(root,'functions/package.json'));
const admin=require('firebase-admin');
const {getFirestore,Timestamp,GeoPoint,FieldPath}=require('firebase-admin/firestore');
const app=admin.initializeApp({projectId},'cycle-recovery-rehearsal');
const run='r04-cycle-'+randomUUID().slice(0,12);
const database=suffix=>{
  const db=getFirestore(app,run+'-'+suffix);
  assert.equal(db.databaseId,run+'-'+suffix);return db;
};
const source=database('source'), destination=database('target'), occupied=database('occupied'), unexpected=database('unexpected');
const sha=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
const output=resolve(root,'.local/r04/cycle-rehearsals',run);
const schema='spai-cycle-rehearsal/v2',cycleId='hist-26-2',cycleCode='26-2';
const auxiliary=['solicitudes_compartidas','solicitudes_sistemas','solicitudes_baja_r04','ligas_meet','notificaciones','bitacora','eventos_r03'];
const retained=['operaciones_r03','intenciones_r03','claves_asignacion_r03','operaciones_r04','bajas_captura_r04','r04_control',
  'operaciones_ciclo','eventos_ciclo','ciclos_retirados','ciclo_control','usuarios','roles_personalizados','delegaciones','asignaciones_roles',
  'revisiones_roles','mapeos_permisos','eventos_seguridad','avisos_seguridad','bajas_usuarios','bajas_correo','bloqueos_identidad',
  'operaciones_baja','eventos_baja','intentos_baja','nomenclaturas_programas','moodle_categorias','moodle_plantillas','configuracion',
  'agenda_operativa_equipo','agenda_operativa_privada'];
const kinds=['ciclos','grupos','asignaciones','recuperacion_asignaciones','retiros_moodle_r04','asignaturas','docentes','programas',...auxiliary];
const known=[...kinds,...retained];
const catalog=['asignaturas','docentes','programas'];
const closedAt=new Timestamp(1788307200,123456000);
const gAdm='26-2 ADM 11 01',gDer='26-2 DER 11 01',gLeg='26-2 DER 12 01';
const base={cycle:cycleCode,program:'ADM',group:gAdm,subjectId:'DEMO101',teacherMoodleUser:'docente-fixture',revision:4};
const seed={
  ['ciclos/'+cycleId]:{code:cycleCode,status:'Cerrado',revision:7,closedAt},
  'ciclos/latest-27-1':{code:'27-1',status:'Cerrado',revision:2},
  'grupos/h-adm':{fullGroup:gAdm,cycleCode:cycleCode,programAbbreviation:'ADM',point:new GeoPoint(20.6,-87.1)},
  'grupos/h-der':{fullGroup:gDer,cycleCode:cycleCode,programAbbreviation:'DER'},
  'grupos/h-legacy':{fullGroup:gLeg,cycleCode:cycleCode,programAbbreviation:'DER'},
  'grupos/latest':{fullGroup:'27-1 ADM 11 01',cycleCode:'27-1',programAbbreviation:'ADM'},
  'asignaciones/h-base':{...base,moodleId:'H-101',status:'CARGADO_MOODLE',shared:true,sharedGroups:[gDer],sharedPrograms:['DER'],moodleLoadedAt:closedAt,observations:'',legacyMarker:Buffer.from([0,1,128,255])},
  'asignaciones/h-legacy':{...base,moodleId:'H-101-L',status:'VALIDADO',sourceAssignmentId:'h-base',group:gLeg,program:'DER',shared:true},
  'asignaciones/h-ordinary':{...base,moodleId:'H-102',subjectId:'DEMO102',status:'EN_REVISION'},
  'asignaciones/latest':{...base,cycle:'27-1',group:'27-1 ADM 11 01',moodleId:'LATEST-101',status:'CARGADO_MOODLE'},
  'recuperacion_asignaciones/arch-h':{kind:'BAJA_CARGADA',assignmentId:'h-deleted',originalPath:'asignaciones/h-deleted',generation:'arch-h',
    state:'RECOVERABLE',revision:1,moodleRetirementId:'arch-h',snapshot:{...base,moodleId:'H-103',subjectId:'DEMO102',status:'CARGADO_MOODLE'}},
  'retiros_moodle_r04/arch-h':{assignmentId:'h-deleted',cycle:cycleCode,moodleId:'H-103',generation:'arch-h',status:'CONFIRMED',declaration:{at:closedAt,simulated:true,externalVerification:false}},
  'recuperacion_asignaciones/arch-rev':{assignmentId:'h-revision-deleted',originalPath:'asignaciones/h-revision-deleted',generation:'req-baja',requestId:'req-baja',
    state:'RECOVERABLE',revision:1,snapshot:{...base,moodleId:'H-104',subjectId:'DEMO102',status:'EN_REVISION'}},
  'solicitudes_baja_r04/req-baja':{type:'BAJA_ASIGNACION_EN_REVISION',cycle:cycleCode,assignmentId:'h-revision-deleted',status:'APROBADA',verification:{simulated:true}},
  'solicitudes_compartidas/req-shared':{requestType:'COMPARTIR_CLASE',cycle:cycleCode,targetCycle:cycleCode,sourceAssignmentId:'h-base',
    destinationAssignmentId:'h-legacy',sourceGroup:gAdm,destinationGroup:gLeg,status:'ACEPTADA'},
  'solicitudes_sistemas/req-id':{type:'CAMBIO_ID_MOODLE',cycle:cycleCode,status:'ATENDIDA',idCorrection:{assignmentId:'h-base'}},
  'ligas_meet/h-base':{cycle:cycleCode,assignmentId:'h-base',meetUrl:'https://example.invalid/reunion-ficticia',status:'GENERADA',schedule:'09:00'},
  'notificaciones/h-notice':{entity:'solicitudes_sistemas',entityId:'req-id',r03EventId:'h-delivered',readBy:['actor-ficticio'],createdAt:closedAt},
  'bitacora/h-audit':{module:'Asignaciones',entity:'asignaciones',entityId:'h-base',metadata:{cycle:cycleCode},
    actorId:'actor-ficticio',createdAt:closedAt,changes:[{collection:'asignaciones',id:'h-base',after:{cycle:cycleCode}}]},
  // Terminal event is copied in the worker-free rehearsal; no replay.
  'eventos_r03/h-delivered':{cycle:cycleCode,entity:'solicitudes_sistemas',entityId:'req-id',state:'SIMULADO_LOCAL'},
  'operaciones_r03/receipt':{guard:{cycle:cycleCode},result:{entityId:'h-base'}},
  'operaciones_r04/receipt':{guard:{cycle:cycleCode},result:{entityId:'req-baja'}},
  'ciclo_control/operativo':{state:'NONE'},
  'usuarios/actor-ficticio':{name:'No restaurar identidad'},
  'configuracion/test-global':{enabled:false,point:new GeoPoint(20.6,-87.1)},
  'asignaturas/DEMO101':{subjectId:'DEMO101',name:'Materia ficticia 1'},
  'asignaturas/DEMO102':{subjectId:'DEMO102',name:'Materia ficticia 2'},
  'asignaturas/UNRELATED':{subjectId:'UNRELATED',name:'No es referencia del histórico'},
  'docentes/docente-fixture':{moodleUser:'docente-fixture',fullName:'Docente ficticio'},
  'programas/ADM':{id:'ADM'},
  'programas/DER':{id:'DER'},
};
const sha256=payload=>createHash('sha256').update(payload).digest('hex');
const encoded=x=>{
  if(x===null)return ['null'];
  if(x instanceof Timestamp)return ['timestamp',x.seconds,x.nanoseconds];
  if(x instanceof GeoPoint)return ['geopoint',x.latitude,x.longitude];
  if(Buffer.isBuffer(x))return ['bytes',x.toString('base64')];
  if(typeof x==='number')return ['number',Object.is(x,-0)?'-0':String(x)];
  if(typeof x==='string'||typeof x==='boolean')return [typeof x,x];
  if(Array.isArray(x))return ['array',x.map(encoded)];
  if(x&&Object.getPrototypeOf(x)===Object.prototype)return ['map',Object.keys(x).sort().map(k=>[k,encoded(x[k])])];
  throw Error('Tipo de Firestore fuera del alcance de este ensayo.');
};
const decoded=([type,value,nanos])=>{
  switch(type){
    case 'null':return null;
    case 'string':case 'boolean':return value;
    case 'number':return Number(value);
    case 'timestamp':return new Timestamp(value,nanos);
    case 'geopoint':return new GeoPoint(value,nanos);
    case 'bytes':return Buffer.from(value,'base64');
    case 'array':return value.map(decoded);
    case 'map':return Object.fromEntries(value.map(([k,v])=>[k,decoded(v)]));
    default:throw Error('Tipo de copia no reconocido.');
  }
};
const sorted=rows=>[...rows].sort((a,b)=>a.path.localeCompare(b.path));
const contents=rows=>JSON.stringify(sorted(rows).map(({path,data})=>({path,payload:encoded(data)})));
const count=rows=>Object.fromEntries(kinds.map(k=>[k,rows.filter(x=>x.path.startsWith(k+'/')).length]));
async function read(db){
  const collections=await db.listCollections();
  assert.ok(collections.every(c=>known.includes(c.id)),'Colección no clasificada: este ensayo no debe omitirla.');
  for(const col of collections){
    // listDocuments also finds parents with no document but with descendants.
    for(const ref of await col.listDocuments())assert.equal((await ref.listCollections()).length,0,'Subcolección sin regla: '+ref.path);
  }
  return db.runTransaction(async tx=>{
    const rows=[];
    for(const k of collections.map(c=>c.id).sort()){
      let last;
      for(;;){
        let query=db.collection(k).orderBy(FieldPath.documentId()).limit(5);
        if(last)query=query.startAfter(last);
        const s=await tx.get(query);
        rows.push(...s.docs.map(d=>({path:d.ref.path,data:d.data()})));
        if(s.size<5)break;
        last=s.docs.at(-1);
      }
    }
    return sorted(rows);
  },{readOnly:true});
}
function checkGraph(rows){
  const byPath=new Map(rows.map(row=>[row.path,row.data]));
  assert.equal(byPath.size,rows.length,'Rutas duplicadas.');
  assert.equal(byPath.get('ciclos/'+cycleId)?.status,'Cerrado');
  assert.equal(byPath.get('ciclos/'+cycleId)?.code,cycleCode);
  assert.equal(count(rows).ciclos,1);
  const groups=new Map();
  for(const row of rows.filter(x=>x.path.startsWith('grupos/'))){
    const g=row.data;assert.equal(g.cycleCode,cycleCode);
    assert.ok(!groups.has(g.fullGroup),'Grupo ambiguo.');groups.set(g.fullGroup,g);
    assert.ok(byPath.has('programas/'+g.programAbbreviation),'Falta programa de referencia.');
  }
  function links(a,path){
    assert.equal(a.cycle,cycleCode,'Asignación de otro ciclo: '+path);
    assert.equal(groups.get(a.group)?.programAbbreviation,a.program,'Falta grupo base o no coincide: '+path);
    assert.ok(byPath.has('asignaturas/'+a.subjectId)&&byPath.has('docentes/'+a.teacherMoodleUser),'Falta materia o docente de referencia: '+path);
    const related=(a.sharedGroups||[]).map(n=>{
      const g=groups.get(n);assert.ok(g,'Falta grupo compartido: '+n);return g.programAbbreviation;
    });
    assert.deepEqual([...new Set(related)].sort(),[...(a.sharedPrograms||[])].sort());
    if(a.sourceAssignmentId){
      const parent=byPath.get('asignaciones/'+a.sourceAssignmentId);
      assert.ok(parent&&parent.cycle===cycleCode&&!parent.sourceAssignmentId,'Vínculo legado sin base.');
      assert.notEqual(path,'asignaciones/'+a.sourceAssignmentId);
    }
  }
  for(const {path,data} of rows){
    if(path.startsWith('asignaciones/'))links(data,path);
    if(path.startsWith('recuperacion_asignaciones/')){
      links(data.snapshot,path);
      assert.equal(data.originalPath,'asignaciones/'+data.assignmentId);
      if(data.moodleRetirementId){
        const t=byPath.get('retiros_moodle_r04/'+data.moodleRetirementId);
        assert.ok(t&&t.assignmentId===data.assignmentId&&t.generation===data.generation&&t.moodleId===data.snapshot.moodleId&&t.cycle===cycleCode,'Seguimiento de retiro incompleto.');
      }
      if(data.requestId){
        const q=byPath.get('solicitudes_baja_r04/'+data.requestId);
        assert.ok(q&&q.assignmentId===data.assignmentId&&q.cycle===cycleCode&&q.status==='APROBADA','Solicitud de baja archivada incompleta.');
      }
    }
    if(path.startsWith('retiros_moodle_r04/'))assert.ok(rows.some(x=>x.path.startsWith('recuperacion_asignaciones/')&&'retiros_moodle_r04/'+x.data.moodleRetirementId===path),'Retiro externo huérfano.');
  }
}
function classifyEdges(all){
  const byPath=new Map(all.map(x=>[x.path,x.data])),byGroup=new Map(),archived=new Map(),included=new Set();
  for(const {path,data:d} of all){
    if(path.startsWith('grupos/')){
      assert.ok(!byGroup.has(d.fullGroup),'Grupo ambiguo: '+d.fullGroup);byGroup.set(d.fullGroup,d.cycleCode);
    }
    if(path.startsWith('recuperacion_asignaciones/')&&d.assignmentId){
      const cycles=archived.get(d.assignmentId)||new Set();
      cycles.add(d.snapshot?.cycle);archived.set(d.assignmentId,cycles);
    }
  }
  function assignment(id){
    const cs=new Set([byPath.get('asignaciones/'+id)?.cycle,...(archived.get(id)||[])].filter(Boolean));
    assert.ok(cs.size<=1,'Asignación con archivo de ciclo discordante: '+id);
    return [...cs][0];
  }
  function entity(name,id){
    if(!name||!id)return null;
    if(name==='asignaciones')return assignment(id);
    const d=byPath.get(name+'/'+id);
    if(name==='ciclos')return d?.code;
    if(name==='grupos')return d?.cycleCode;
    if(name==='recuperacion_asignaciones')return d?.snapshot?.cycle;
    return d?.cycle;
  }
  function include(p,explicit,references){
    const facts=new Set([...explicit,...references].filter(Boolean));
    if(!facts.has(cycleCode))return false;
    assert.equal(facts.size,1,'Vínculo cruzado o mixto: '+p);
    assert.ok(references.every(Boolean),'Referencia incompleta: '+p);
    included.add(p);return true;
  }
  for(const {path:p,data:d} of all){
    const k=p.split('/')[0];
    if(k==='asignaciones'||k==='recuperacion_asignaciones'){
      const a=k==='asignaciones'?d:d.snapshot||{};
      const refs=[a.group,...(a.sharedGroups||[])].filter(Boolean).map(n=>byGroup.get(n));
      if(a.sourceAssignmentId)refs.push(assignment(a.sourceAssignmentId));
      // checkGraph validates completeness for in-scope assignments.
      if(refs.includes(cycleCode))assert.equal(a.cycle,cycleCode,'Referencia inversa a otro ciclo: '+p);
      continue;
    }
    if(k==='solicitudes_compartidas'||k==='solicitudes_sistemas'||k==='solicitudes_baja_r04'){
      const refs=[d.sourceAssignmentId,d.destinationAssignmentId,d.idCorrection?.assignmentId,d.assignmentId].filter(Boolean).map(assignment);
      refs.push(...[d.sourceGroup,d.destinationGroup].filter(Boolean).map(n=>byGroup.get(n)));
      if(d.createdEntityId)refs.push(d.requestType==='ALTA_GRUPO'?entity('grupos',d.createdEntityId):assignment(d.createdEntityId));
      if(d.legacyManagement?.assignmentId)refs.push(assignment(d.legacyManagement.assignmentId));
      if(include(p,[d.cycle,d.targetCycle],refs)){
        assert.ok(!['PENDIENTE','EN_PROCESO'].includes(d.status),'Solicitud pendiente sin destino: '+p);
        assert.ok(d.cycle||d.targetCycle||refs.length,'Solicitud sin pertenencia verificable: '+p);
      }
      continue;
    }
    if(k==='ligas_meet'){
      if(include(p,[d.cycle],[assignment(d.assignmentId)]))assert.equal(p,'ligas_meet/'+d.assignmentId,'ID Meet discordante');
      continue;
    }
    if(k==='notificaciones'){
      const refs=[];
      if(d.entityId)refs.push(entity(d.entity,d.entityId));
      if(d.r03EventId){
        const e=byPath.get('eventos_r03/'+d.r03EventId);refs.push(e?.cycle||entity(e?.entity,e?.entityId));
      }
      include(p,[d.cycle],refs);continue;
    }
    if(k==='bitacora'||k==='eventos_r03'){
      const refs=[];
      if(d.entityId)refs.push(entity(d.entity,d.entityId));
      const changes=(d.changes||[]).flatMap(x=>[x.before?.cycle,x.after?.cycle,entity(x.collection,x.id)]);
      if(include(p,[d.cycle,d.metadata?.cycle,...changes],refs)&&k==='eventos_r03'){
        assert.ok(['SIMULADO_LOCAL','DELIVERY_NOT_CONFIGURED'].includes(d.state),'Evento no terminal: '+p);
      }
      continue;
    }
    if(k.startsWith('agenda_operativa_'))assert.notEqual(d.cycle,cycleCode,'Agenda sin regla de pertenencia: '+p);
  }
  return included;
}
function inventory(all){
  const linked=classifyEdges(all);
  const included=all.filter(({path,data})=>path==='ciclos/'+cycleId||
    path.startsWith('grupos/')&&data.cycleCode===cycleCode||
    (path.startsWith('asignaciones/')||path.startsWith('retiros_moodle_r04/'))&&data.cycle===cycleCode||
    path.startsWith('recuperacion_asignaciones/')&&data.snapshot?.cycle===cycleCode||linked.has(path));
  const referenced=new Set();
  for(const {path,data} of included){
    if(path.startsWith('grupos/'))referenced.add('programas/'+data.programAbbreviation);
    const a=path.startsWith('asignaciones/')?data:path.startsWith('recuperacion_asignaciones/')?data.snapshot:null;
    if(a){referenced.add('asignaturas/'+a.subjectId);referenced.add('docentes/'+a.teacherMoodleUser);}
  }
  const rows=sorted([...included,...all.filter(x=>referenced.has(x.path))]);checkGraph(rows);
  return rows;
}
function verify(manifest,payload){
  assert.equal(manifest.schema,schema,'Esquema incompatible.');
  assert.equal(sha256(payload),manifest.payloadSha256,'La huella de la copia no coincide.');
  const rows=JSON.parse(payload).map(({path,payload})=>({path,data:decoded(payload)}));
  assert.deepEqual(count(rows),manifest.counts,'Conteos de la copia incompletos.');
  assert.deepEqual(rows.map(r=>r.path),manifest.paths,'Rutas de la copia incompletas.');
  checkGraph(rows);
  const linked=classifyEdges(rows);
  assert.ok(rows.every(x=>!auxiliary.includes(x.path.split('/')[0])||linked.has(x.path)),'Dependencia sin pertenencia al ciclo.');
  return rows;
}
async function restore(db,manifest,payload){
  const rows=verify(manifest,payload);
  assert.equal((await db.listCollections()).length,0,'Destino no vacío: no se sobrescribe.');
  await db.runTransaction(async tx=>{
    const current=await Promise.all(kinds.map(k=>tx.get(db.collection(k).limit(1))));
    assert.ok(current.every(x=>x.empty),'Destino no vacío: no se sobrescribe.');
    for(const {path,data} of rows)tx.create(db.doc(path),data);
  });
}
const results=[],pass=(id,observation)=>{results.push({id,status:'PASS',observation});console.log(JSON.stringify(results.at(-1)));};
try{
  for(const db of [source,destination,occupied])assert.equal((await db.listCollections()).length,0);
  await source.runTransaction(async tx=>{for(const [path,data] of Object.entries(seed))tx.create(source.doc(path),data);});
  const all=await read(source),sourceDigest=sha256(contents(all)),rows=inventory(all);
  const excluded=all.filter(x=>!rows.some(y=>y.path===x.path)).map(x=>x.path);
  assert.deepEqual(excluded.sort(),['asignaciones/latest','asignaturas/UNRELATED','ciclo_control/operativo','ciclos/latest-27-1','configuracion/test-global',
    'grupos/latest','operaciones_r03/receipt','operaciones_r04/receipt','usuarios/actor-ficticio']);
  assert.equal(rows.length,22);
  assert.throws(()=>inventory([...all,{path:'asignaciones/reverse',data:{...seed['asignaciones/latest'],sourceAssignmentId:'h-base'}}]),/Referencia inversa/);
  assert.throws(()=>inventory([...all,{path:'solicitudes_compartidas/mixed',data:{cycle:'27-1',targetCycle:cycleCode}}]),/Vínculo cruzado o mixto/);
  assert.throws(()=>inventory([...all,{path:'solicitudes_sistemas/pending',data:{cycle:cycleCode,status:'PENDIENTE'}}]),/Solicitud pendiente sin destino/);
  assert.throws(()=>inventory([...all,{path:'ligas_meet/orphan',data:{cycle:cycleCode,assignmentId:'absent'}}]),/Referencia incompleta/);
  assert.throws(()=>inventory(all.filter(x=>x.path!=='eventos_r03/h-delivered')),/Referencia incompleta/);
  await unexpected.doc('ciclos/no-parent/unclassified/fixture').create({cycle:cycleCode});
  await assert.rejects(()=>read(unexpected),/Subcolección sin regla/);
  pass('C05-AMPLIADO-GRAFO','Detectó referencia inversa, solicitud mixta y pendiente, Meet huérfano, evento faltante y subcolección no clasificada.');
  const payload=contents(rows);
  const manifest={schema,state:'PREPARANDO',sha,cycleId,cycleCode,sourceDb:source.databaseId,sourceDigest,counts:count(rows),
    paths:rows.map(r=>r.path),referenceOnly:rows.filter(r=>catalog.includes(r.path.split('/')[0])).map(r=>r.path),payloadSha256:sha256(payload)};
  mkdirSync(output,{recursive:true});
  writeFileSync(resolve(output,'ciclo.json'),payload,{flag:'wx'});
  writeFileSync(resolve(output,'manifest-preparando.json'),JSON.stringify(manifest,null,2),{flag:'wx'});
  const saved=readFileSync(resolve(output,'ciclo.json'),'utf8');
  const prepared=JSON.parse(readFileSync(resolve(output,'manifest-preparando.json'),'utf8'));
  pass('C05-ENSAYO-01','Copia ampliada a solicitudes, Meet, avisos, bitácora y evento terminal; histórico reciente, recibos, usuarios y controles excluidos.');
  await assert.rejects(()=>restore(destination,prepared,saved+' '),/huella/);
  assert.equal((await destination.listCollections()).length,0);
  const incomplete=contents(rows.filter(x=>x.path!=='grupos/h-der'));
  await assert.rejects(()=>restore(destination,{...prepared,payloadSha256:sha256(incomplete)},incomplete),/Conteos/);
  const rehashed={...prepared,payloadSha256:sha256(incomplete),counts:count(rows.filter(x=>x.path!=='grupos/h-der')),paths:prepared.paths.filter(p=>p!=='grupos/h-der')};
  await assert.rejects(()=>restore(destination,rehashed,incomplete),/Falta grupo compartido/);
  await assert.rejects(()=>restore(destination,{...prepared,schema:'otro'},saved),/incompatible/);
  assert.equal((await destination.listCollections()).length,0);
  pass('C05-ENSAYO-02','Copia alterada, incompleta, con vínculo faltante y con esquema distinto: rechazadas sin escribir en destino.');
  await occupied.doc('ciclos/sentinel').create({name:'no sobrescribir'});
  await assert.rejects(()=>restore(occupied,prepared,saved),/Destino no vacío/);
  assert.deepEqual((await occupied.doc('ciclos/sentinel').get()).data(),{name:'no sobrescribir'});
  assert.equal((await occupied.collection('ciclos').get()).size,1);
  pass('C05-ENSAYO-03','Destino ocupado rechazado; su documento de control quedó intacto.');
  await restore(destination,prepared,saved);
  const restored=await read(destination);checkGraph(restored);
  assert.equal(contents(restored),saved);assert.deepEqual(count(restored),prepared.counts);
  assert.equal((await destination.doc('ciclos/latest-27-1').get()).exists,false);
  assert.equal((await destination.doc('asignaciones/h-deleted').get()).exists,false,'No reactivar una asignación archivada.');
  assert.equal((await destination.doc('asignaciones/h-revision-deleted').get()).exists,false);
  assert.equal((await destination.doc('ciclos/'+cycleId).get()).data().status,'Cerrado');
  const loaded=(await destination.doc('asignaciones/h-base').get()).data();
  assert.ok(loaded.moodleLoadedAt instanceof Timestamp);assert.ok(Buffer.isBuffer(loaded.legacyMarker));assert.equal(loaded.status,'CARGADO_MOODLE');
  assert.ok((await destination.doc('grupos/h-adm').get()).data().point instanceof GeoPoint);
  assert.deepEqual((await destination.doc('notificaciones/h-notice').get()).data().readBy,['actor-ficticio']);
  assert.equal((await destination.doc('eventos_r03/h-delivered').get()).data().state,'SIMULADO_LOCAL');
  assert.equal(sha256(contents(await read(source))),sourceDigest,'Origen modificado durante el ensayo.');
  const verified={...prepared,state:'VERIFICADO_ENSAYO_LOCAL',restoredDb:destination.databaseId,
    restoredSha256:sha256(contents(restored)),exclusions:excluded,results,workerFree:true,
    limitations:['Only fixture shapes supported','Pending requests and unexpected subcollections block',
      'Reference-valued fields, Storage, cross-cycle operational flows and institutional custody not implemented']};
  pass('C05-ENSAYO-04','Restauración idéntica por ruta, tipo, contenido, conteos y relaciones; ciclo sigue Cerrado y el archivo privado no se reactiva.');
  pass('C05-ENSAYO-05','Huella íntegra del origen antes/después; copia y restauración coinciden, sin borrar registros.');
  writeFileSync(resolve(output,'manifest-verificado.json'),JSON.stringify(verified,null,2),{flag:'wx'});
  console.log(JSON.stringify({run,sha,passed:results.length,counts:prepared.counts,digest:prepared.payloadSha256,verified:verified.state,output}));
}finally{await app.delete();}
