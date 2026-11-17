'use strict';
const {scanTransaction}=require('../shared/transaction-scan');
const P = require('../security/policy');
const { loadRetiredArchive, hex, selectionBinding } = require('./retired-cycle-artifact');
const Copies = require('./copy-coordination');
const CAPABILITY = 'VIEW_RETIRED_CYCLES';
const DAY = 86400000;
const LIMIT = 20;
const key = s => typeof s === 'string' && /^[\w-]{1,128}$/.test(s);
const cycleCode = s => typeof s === 'string' && /^\d{2}-\d$/.test(s);
const iso = ms => new Date(ms).toISOString();
function date(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/.test(value)) return NaN;
  const ms = Date.parse(value);
  return Number.isSafeInteger(ms) && iso(ms).slice(0,19) === value.slice(0,19) ? ms : NaN;
}
const prerequisite = (ok, message) => P.assert(ok, message, 'failed-precondition');
const sameMarker = (a,b) => ['id','code','jobId','planSha','copySha','retiredAt'].every(k => a?.[k] === b?.[k]);
const inCycle = (a,c) => P.subset([c.code],a.scope.cycles) || P.subset([c.id],a.scope.cycles);

function createRetiredCycleQuery(db, { custodyRoot, nowMillis = Date.now, load = loadRetiredArchive }) {
  async function actor(tx, auth) {
    P.assert(key(auth?.uid), 'Inicia sesión.', 'unauthenticated');
    const p = (await tx.get(db.doc('usuarios/'+auth.uid))).data();
    const grant = p?.baseRole === 'ADMIN_OPERATIVO' && key(p.delegationId)
      ? (await tx.get(db.doc('delegaciones/'+p.delegationId))).data() : null;
    const a = P.effective(p,grant,{ nowMillis:nowMillis() });
    P.assert(p?.authUid === auth.uid && a.active && ['ADMIN_GENERAL','ADMIN_OPERATIVO'].includes(a.baseRole) &&
      typeof p.name === 'string' && p.name.trim(), 'Autorización no vigente.');
    P.requireCapability(a,CAPABILITY);
    return { ...a, uid:auth.uid, name:p.name.trim() };
  }
  async function metadata(tx,id,a) {
    const c = (await tx.get(db.doc('ciclos_retirados/id_'+id))).data();
    P.assert(c?.id === id && cycleCode(c.code) && inCycle(a,c), 'Ciclo retirado no disponible para tu ámbito.');
    prerequisite(key(c.jobId) && hex(c.planSha) && hex(c.copySha),
      'RETIRO_NO_VERIFICADO: faltan los identificadores del retiro completado.');
    const [alias,job,live,sameCode] = await Promise.all([
      tx.get(db.doc('ciclos_retirados/code_'+c.code)),tx.get(db.doc('r04_control/'+(c.custody==='FIREBASE_STORAGE'?'c05-job-':'c05-laboratory-job-')+c.jobId)),tx.get(db.doc('ciclos/'+id)),
      tx.get(db.collection('ciclos').where('code','==',c.code).limit(1)),
    ]);
    const j = job.data(), retiredAt = date(c.retiredAt);
    prerequisite(Number.isFinite(retiredAt) && retiredAt <= nowMillis() && sameMarker(c,alias.data()) && c.retiredAt === j?.finishedAt,
      'FECHA_RETIRO_INVALIDA: falta una fecha contractual de retiro inequívoca.');
    prerequisite(j?.status === 'COMPLETADO' && j.jobId === c.jobId && j.cycle?.id === c.id && j.cycle?.code === c.code &&
      j.planSha === c.planSha && j.copySha === c.copySha && key(j.planId) &&
      Number.isSafeInteger(j.total) && j.cursor === j.total+1 && !live.exists && sameCode.empty,
    'RETIRO_NO_VERIFICADO: el trabajo no acredita un retiro completado.');
    return { c,j,retiredAt,retentionEnds:retiredAt+60*DAY };
  }
  const timeGuard = (now,end) => prerequisite(now < end,'PLAZO_VENCIDO: terminó el plazo de consulta privada.');
  function windowFor(raw,m,now) {
    if (!raw) return null;
    const start=date(raw.openedAt), end=date(raw.expiresAt);
    prerequisite(raw.cycleId === m.c.id && raw.jobId === m.c.jobId && raw.planSha === m.c.planSha &&
      raw.copySha === m.c.copySha && raw.retiredAt === m.c.retiredAt && start >= m.retiredAt && start <= now &&
      end === Math.min(start+5*DAY,m.retentionEnds), 'VIGENCIA_INVALIDA: el registro de apertura no coincide con el retiro.');
    return { openedAt:raw.openedAt, expiresAt:raw.expiresAt, end };
  }
  async function state(tx,auth,id) {
    const a=await actor(tx,auth), m=await metadata(tx,id,a);
    const ref=db.doc('consultas_ciclos_retirados/'+id);
    const raw=(await tx.get(ref)).data(), now=nowMillis();
    timeGuard(now,m.retentionEnds);
    const window=windowFor(raw,m,now);
    if (window) timeGuard(now,window.end);
    return {a,m,ref,window,now};
  }
  return async function execute(auth,input) {
    const { action,cycleId,section='groups',offset=0 }=input||{};
    P.assert(['list','open','check','page'].includes(action),'La consulta privada es de sólo lectura.','invalid-argument');
    if (action==='list') return db.runTransaction(async tx=>{
      const a=await actor(tx,auth);
      const rows=await scanTransaction(tx,db.collection('ciclos_retirados').orderBy('__name__').startAt('id_').endAt('id_\uf8ff'),{ordered:true});
      // Only the cycle code is returned here. The complete program scope of its
      // contents must be proved from the verified archive before opening it.
      return { cycles:rows.docs.map(d=>d.data()).filter(c=>key(c.id)&&cycleCode(c.code)&&inCycle(a,c))
        .map(c=>({id:c.id,code:c.code,selectionBinding:selectionBinding(c)})) };
    });
    P.assert(key(cycleId)&&['groups','assignments'].includes(section)&&Number.isSafeInteger(offset)&&offset>=0&&offset<=15000,
      'Consulta o página inválida.','invalid-argument');
    const initial=await db.runTransaction(async tx=>{
      const initial=await state(tx,auth,cycleId);
      if(action!=='open') prerequisite(initial.window,'CONSULTA_NO_ABIERTA: abre primero la consulta autorizada.');
      initial.ticket=await Copies.beginRead(tx,db,Copies.copyIdForCycle(initial.m.c),auth.uid);
      return initial;
    });
    try {
    const archive=await load(custodyRoot,initial.m.c,initial.m.j);
    const response=await db.runTransaction(async tx=>{
      const { a,m,ref,window,now }=await state(tx,auth,cycleId);
      prerequisite(sameMarker(m.c,initial.m.c) && m.j.planId===initial.m.j.planId,
        'COPIA_INVALIDA: el retiro cambió durante la lectura.');
      P.assert(a.baseRole==='ADMIN_GENERAL' || a.scope.programs.includes('*') ||
        (archive.programs.length>0 && P.subset(archive.programs,a.scope.programs)),
      'El archivo contiene programas fuera de tu ámbito vigente.');
      const finishRead=await Copies.finishRead(tx,db,initial.ticket);
      let current=window;
      if (!current) {
        prerequisite(action==='open','CONSULTA_NO_ABIERTA: abre primero la consulta autorizada.');
        const end=Math.min(now+5*DAY,m.retentionEnds);
        const row={cycleId,cycleCode:m.c.code,jobId:m.c.jobId,planSha:m.c.planSha,copySha:m.c.copySha,retiredAt:m.c.retiredAt,
          openedAt:iso(now),expiresAt:iso(end),openedBy:a.uid};
        tx.create(ref,row);
        tx.create(db.doc('bitacora/rat04_01_'+m.c.jobId),{
          module:'Bitácora',action:'CONSULTA_PRIVADA_CICLO_RETIRADO',source:'SERVIDOR',
          entity:'ciclos_retirados',entityId:cycleId,actorId:a.uid,user:a.name,userRole:a.baseRole,
          actor:{id:a.uid,name:a.name,role:a.baseRole},createdAt:iso(now),
          description:'Apertura de consulta privada · '+m.c.code,
          metadata:{cycle:m.c.code,planId:m.j.planId,copySha:m.c.copySha,retiredAt:row.retiredAt,
            openedAt:row.openedAt,expiresAt:row.expiresAt,retentionEndsAt:iso(m.retentionEnds),custody:m.c.custody==='FIREBASE_STORAGE'?'FIREBASE_STORAGE':'SIMULADA_LOCAL'},
        });
        current={openedAt:row.openedAt,expiresAt:row.expiresAt,end};
      }
      const data=archive[section];
      finishRead();
      return { cycle:{id:cycleId,code:m.c.code},openedAt:current.openedAt,expiresAt:current.expiresAt,
        ...(action==='check'?{}:{section,rows:data.slice(offset,offset+LIMIT),offset,
          next:offset+LIMIT<data.length?offset+LIMIT:null,total:data.length}) };
    });
    const now=nowMillis();
    timeGuard(now,date(response.expiresAt));
    return { ...response,serverAt:iso(now) };
    } finally { await Copies.releaseRead(db,initial.ticket); }
  };
}
module.exports={createRetiredCycleQuery,CAPABILITY};
