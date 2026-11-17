'use strict';
const { open, realpath } = require('node:fs/promises');
const { join, dirname } = require('node:path');
const { createHash } = require('node:crypto');
const P = require('../security/policy');
const { archiveDescriptor } = require('./copy-coordination');

const SCHEMA = 'spai-r04-c05-retirement-plan/v1';
const CUSTODY = 'SIMULADA_LOCAL';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value !== null && typeof value === 'object') return '{' + Object.keys(value).sort()
    .map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  return Object.is(value, -0) ? '-0' : JSON.stringify(value);
}
const fingerprint = value => digest(canonical(value));
const hex = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
// Selection identity is not authorization. Bind the UI to the exact verified
// retirement generation and revalidate it on the server before any reservation.
function selectionBinding(marker) {
  const keys=['id','code','jobId','planSha','copySha','retiredAt'];
  if(!marker||!keys.every(k=>typeof marker[k]==='string'&&marker[k])||!hex(marker.planSha)||!hex(marker.copySha))return null;
  return fingerprint(Object.fromEntries(keys.map(k=>[k,marker[k]])));
}
const valid = (ok, message) => P.assert(ok, 'COPIA_INVALIDA: ' + message, 'failed-precondition');
const field = (row, key) => row.fields?.[key]?.stringValue;
function texts(row,key) {
  const value=row.fields?.[key];
  if(value===undefined)return [];
  const entries=value.arrayValue?.values;
  valid(value.arrayValue && (entries===undefined||Array.isArray(entries)), 'Lista de vínculos inválida.');
  return (entries??[]).map(item=>item?.stringValue);
}
const identified = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 240;

async function readPrivateJson(folder, file, limit) {
  const location = join(folder, file);
  let handle, bytes;
  try {
    if (await realpath(location) !== location) throw new Error('Ruta no canónica');
    handle = await open(location, 'r');
    const stats = await handle.stat();
    valid(stats.isFile() && stats.size > 0 && stats.size <= limit, 'Tamaño o tipo fuera del ensayo admitido.');
    bytes = Buffer.alloc(stats.size);
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
    valid(bytesRead === bytes.length && (await handle.stat()).size === bytes.length, 'Lectura incompleta.');
  } catch (e) {
    if (e.code === 'failed-precondition') throw e;
    P.fail('COPIA_INACCESIBLE: no se pudo leer la copia privada.', 'failed-precondition');
  } finally { await handle?.close(); }
  let json;
  try { json = JSON.parse(bytes.toString('utf8')); }
  catch { valid(false, 'El contenido no es legible.'); }
  return { json, bytes };
}

async function loadRetiredArchive(root, marker, job) {
  valid(hex(marker.planSha) && hex(marker.copySha), 'Faltan las huellas del retiro.');
  const folder = join(root, marker.planSha);
  // The digest comes from the trusted marker, not a filename supplied by the caller.
  valid(dirname(folder) === root, 'Ruta de custodia no admitida.');
  const { json: m } = await readPrivateJson(folder, 'manifiesto.json', 8 * 1024 * 1024);
  valid(m && fingerprint(m) === marker.planSha && m.schema === SCHEMA && m.custody === CUSTODY &&
    m.state === 'VERIFICADO_ENSAYO_LOCAL' && m.planId === job.planId && m.scanComplete === true &&
    Array.isArray(m.blockers) && m.blockers.length === 0 && hex(m.verification?.sourceSha256) &&
    m.verification.sourceSha256 === m.verification.restoredSha256 &&
    m.verification.destination?.startsWith('projects/demo-spai-r04-c05-plan-target/databases/') &&
    m.cycle?.id === marker.id && m.cycle?.code === marker.code &&
    m.artifact?.file === 'copia.json' && m.artifact.sha256 === marker.copySha &&
    Array.isArray(m.entries) && fingerprint(m.entries) === m.inventorySha256,
  'El manifiesto original o la restauración verificada no coincide con este retiro.');
  const { json: copy, bytes } = await readPrivateJson(folder, 'copia.json', 16 * 1024 * 1024);
  valid(bytes.length === m.artifact.bytes && digest(bytes) === marker.copySha &&
    copy?.schema === SCHEMA && copy.custody === CUSTODY && copy.planId === m.planId &&
    copy.source === m.source?.namespace && copy.cut === m.source?.readTime &&
    copy.inventorySha256 === m.inventorySha256 && fingerprint(copy.cycle) === fingerprint(m.cycle) &&
    Array.isArray(copy.records), 'La copia no corresponde al ciclo y al corte sellados.');
  const expected = m.entries.filter(entry => entry.copy);
  valid(copy.records.length === expected.length && expected.length === m.counts?.documentosEnCopia &&
    expected.length === m.verification.documents && new Set(expected.map(e => e.path)).size === expected.length,
  'La copia está incompleta o contiene rutas repetidas.');
  for (const [i, record] of copy.records.entries()) {
    valid(record?.path === expected[i].path && record.fields && fingerprint(record.fields) === expected[i].fieldsSha256,
      'Ruta o contenido distinto del inventario verificado.');
  }
  return projectArchive(copy,marker);
}
function projectArchive(copy,marker) {
  const cycle = copy.records.find(r => r.path === 'ciclos/' + marker.id);
  valid(cycle && field(cycle, 'code') === marker.code && ['Cerrado','CERRADO'].includes(field(cycle, 'status')),
    'No está presente el ciclo cerrado solicitado.');
  const groups = [], assignments = [], programs = new Set();
  for (const r of copy.records) {
    const [collection, id, ...rest] = r.path.split('/');
    if (rest.length || !['grupos','asignaciones'].includes(collection)) continue;
    if (collection === 'grupos') {
      const name = field(r, 'fullGroup'), program = field(r, 'programAbbreviation');
      valid(field(r, 'cycleCode') === marker.code && identified(name) && identified(program), 'Grupo sin ciclo o programa inequívoco.');
      programs.add(program);
      groups.push({ id, name, program });
    } else {
      const group = field(r, 'group'), program = field(r, 'program');
      const subject = field(r, 'subjectName') || field(r, 'subjectId');
      const sharedGroups = texts(r, 'sharedGroups'), sharedPrograms = texts(r, 'sharedPrograms');
      valid(field(r, 'cycle') === marker.code && identified(group) && identified(program) && identified(subject) &&
        sharedGroups.every(identified) && sharedPrograms.every(identified), 'Asignación sin ámbito inequívoco.');
      for (const p of [program,...sharedPrograms]) programs.add(p);
      assignments.push({ id, group, program, subject, sharedGroups, moodleId: field(r, 'moodleId') || '',
        previousStatus: field(r, 'status') || '' });
    }
  }
  const byName=new Map(groups.map(g=>[g.name,g.program]));
  valid(byName.size===groups.length,'La copia contiene grupos con identidad ambigua.');
  for (const row of assignments) {
    valid(byName.get(row.group)===row.program &&
      row.sharedGroups.every(name => byName.has(name)), 'Una asignación no conserva sus grupos en la copia.');
  }
  // This metadata stays on the server. The private query returns only its existing
  // groups/assignments projection, never the package or recovery snapshots.
  function decode(v){
    if(v&&'stringValue' in v)return v.stringValue;
    if(v&&'booleanValue' in v)return v.booleanValue;
    if(v&&'integerValue' in v){const n=Number(v.integerValue);valid(Number.isSafeInteger(n),'Entero fuera de rango.');return n;}
    if(v&&'doubleValue' in v)return v.doubleValue;
    if(v&&'nullValue' in v)return null;
    if(v&&'arrayValue' in v)return (v.arrayValue.values||[]).map(decode);
    if(v&&'mapValue' in v)return Object.fromEntries(Object.entries(v.mapValue.fields||{}).map(([k,x])=>[k,decode(x)]));
    valid(false,'Tipo de archivo recuperable no soportado por el inventario de copias.');
  }
  const members=[],blockers=[];
  for(const r of copy.records.filter(r=>/^recuperacion_asignaciones\/[^/]+$/.test(r.path))){
    try{const a=decode({mapValue:{fields:r.fields}}),d=archiveDescriptor(r.path.split('/')[1],a);
      members.push({subjectId:d.subjectId,generation:d.generation,contentHash:d.contentHash,state:d.state,
        retainUntil:d.retainUntil,independentCopyId:d.copyId});
    }catch(e){blockers.push({path:r.path,reason:e.message});}
  }
  return { groups, assignments, programs: [...programs],copyInventory:{members,blockers} };
}

function validateFirebaseArchive(bytes,m,marker) {
  valid(m?.schema===SCHEMA&&m.custody==='FIREBASE_STORAGE'&&m.state==='VERIFICADO_FIREBASE'&&
    m.planId&&m.scanComplete===true&&m.blockers?.length===0&&m.verification?.cleanupVerified===true&&
    m.verification.sourceSha256===m.verification.restoredSha256&&hex(m.verification.sourceSha256)&&
    m.verification.destination?.startsWith('projects/demo-spai-r04-c05-plan-target/databases/')&&
    m.cycle?.id===marker.id&&m.cycle?.code===marker.code&&fingerprint(m)===marker.planSha&&
    m.artifact?.sha256===marker.copySha&&m.artifact.generation===m.verification.archiveGeneration&&
    m.artifact.sha256===m.verification.archiveSha256&&m.entries&&fingerprint(m.entries)===m.inventorySha256,
    'El manifiesto Firebase no acredita la restauración y limpieza del mismo paquete.');
  valid(bytes.length===m.artifact.bytes&&digest(bytes)===marker.copySha,'Cambió el archivo de Storage.');
  const copy=JSON.parse(bytes.toString('utf8')),expected=m.entries.filter(e=>e.copy);
  valid(copy.schema===SCHEMA&&copy.custody==='FIREBASE_STORAGE'&&copy.planId===m.planId&&
    copy.source===m.source.namespace&&copy.cut===m.source.readTime&&copy.inventorySha256===m.inventorySha256&&
    fingerprint(copy.cycle)===fingerprint(m.cycle)&&copy.records?.length===expected.length&&
    expected.length===m.counts.documentosEnCopia&&expected.length===m.verification.documents&&
    new Set(expected.map(e=>e.path)).size===expected.length,'Contenido Firebase incompleto.');
  for(const [i,r] of copy.records.entries())valid(r.path===expected[i].path&&fingerprint(r.fields)===expected[i].fieldsSha256,'El registro difiere del inventario.');
  return projectArchive(copy,marker);
}
module.exports = { loadRetiredArchive, validateFirebaseArchive, hex, selectionBinding };
