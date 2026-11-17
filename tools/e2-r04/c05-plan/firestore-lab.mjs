// Firestore-only lab. No Firebase SDK credentials, imported data or worker processes.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir,writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

export const root = fileURLToPath(new URL('../../../', import.meta.url));
const HOST = '127.0.0.1';
const PROJECT = 'demo-spai-r04-c05-plan';
const DB = /^c05-[a-z0-9-]{3,54}$/;
const MAX_PATHS = 15000;
const MAX_DEPTH = 20;
const PARALLEL_READS = 16;
const TIMEOUT = 15000;
const TIMESTAMP = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/;
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
export const planError = (code, message) => Object.assign(new Error(message), { code });
export const C05_FENCE = 'r04_control/c05-laboratory-fence';
// Explicit local consolidation only. This never accepts a production project,
// credential-based endpoint, or an arbitrary host supplied by the browser.
export function consolidatedSource(namespace) {
  return namespace === 'projects/demo-spai-tup/databases/(default)' &&
    process.env.SPAI_CONSOLIDATED_OPERATOR === 'true' &&
    process.env.FIRESTORE_EMULATOR_HOST === '127.0.0.1:60080' &&
    process.env.FIREBASE_AUTH_EMULATOR_HOST === '127.0.0.1:61099';
}
export function attachConsolidatedOperator() {
  ensure(consolidatedSource('projects/demo-spai-tup/databases/(default)'), 'Sólo la candidata local consolidada.');
  const alive = {exitCode:null, signalCode:null};
  return {
    source: endpoint({project:'demo-spai-tup',port:60080,role:'source',child:alive}, '(default)', {experimental:true}),
    destination: name => endpoint({project:PROJECT+'-target',port:26080,role:'target',child:alive}, name).destination,
  };
}
const ensure = (ok, message) => { if (!ok) throw planError('INVENTARIO_INCOMPLETO', message); };

export function docPath(path) {
  const parts = typeof path === 'string' ? path.split('/') : [];
  return parts.length > 0 && parts.length % 2 === 0 &&
    parts.every(x => x && !/^[.]{1,2}$/.test(x) && !/[\u0000-\u001f]/.test(x));
}

// Verify that ports are distinct before spawning; requests are made only after each
// owned child announces that it bound its own port.
async function privatePorts(count) {
  const listeners = Array.from({ length: count }, () => createServer());
  try {
    await Promise.all(listeners.map(s => new Promise((ok, no) => {
      s.once('error', no); s.listen(0, HOST, ok);
    })));
    return listeners.map(s => s.address().port);
  } finally {
    await Promise.all(listeners.filter(s => s.listening).map(s => new Promise(ok => s.close(ok))));
  }
}

function emulator({ port, websocket, java, jar, folder, role, realRules }) {
  const project = PROJECT + '-' + role;
  const child = spawn(java, ['-Djdk.net.unixdomain.tmpdir=' + folder, '-Duser.language=en', '-Duser.country=US',
    '-jar', jar, '--host', HOST, '--port', String(port),
    '--websocket_port', String(websocket), '--project_id', project,
    '--single_project_mode', 'true', '--single_project_mode_error', 'true',
    '--rules', resolve(root, typeof realRules==='string' ? realRules : realRules ? 'firestore.rules' : 'tools/e2-r04/c05-plan/deny-client.rules')],
  { cwd: folder, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: {
    ...Object.fromEntries(Object.entries(process.env).filter(([k]) =>
      !/^(GOOGLE_|FIREBASE_|GCLOUD_|CLOUDSDK_|JAVA_TOOL_OPTIONS$|JDK_JAVA_OPTIONS$|_JAVA_OPTIONS$)/i.test(k))),
    TEMP: folder, TMP: folder, TMPDIR: folder,
  } });
  let log = '', startupError;
  child.once('error', e => { startupError = e; });
  const exited = new Promise(ok => child.once('close', ok));
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8');
    stream.on('data', s => { log = (log + s).slice(-12000); });
  }
  return {
    role, project, port, child, log: () => log,
    async ready() {
      for (let i = 0; i < 200; i++) {
        if (startupError || child.exitCode !== null || child.signalCode !== null) break;
        if (log.includes('Dev App Server is now running') && log.includes('http://' + HOST + ':' + port)) return;
        await delay(100);
      }
      throw planError('EMULADOR_AISLADO_NO_DISPONIBLE', startupError?.message || log || 'El proceso no anunció disponibilidad.');
    },
    async stop() {
      if (child.exitCode === null && child.signalCode === null && child.pid) child.kill();
      await exited;
    },
  };
}

export async function withFirestoreLab(runFolder, use, { realRules = false, ports } = {}) {
  const java = process.env.SPAI_C05_JAVA || resolve(root, '../SPAI-TUP-CONTINUIDAD/tools/runtime/jdk-21.0.13+9/bin/java.exe');
  const jar = process.env.SPAI_C05_FIRESTORE_JAR || join(process.env.USERPROFILE || '', '.cache/firebase/emulators/cloud-firestore-emulator-v1.22.0.jar');
  if (!existsSync(java) || !existsSync(jar)) {
    throw planError('FALTAN_DEPENDENCIAS_LOCALES', 'Configura SPAI_C05_JAVA y SPAI_C05_FIRESTORE_JAR con los binarios locales. No se descargan.');
  }
  if(ports){
    ensure(ports.length===4&&new Set(ports).size===4&&ports.every(p=>Number.isInteger(p)&&p>=20000&&p<65535),'Puertos de laboratorio inválidos.');
    for(const port of ports){const s=createServer();await new Promise((ok,no)=>{s.once('error',no);s.listen(port,HOST,ok)});await new Promise(ok=>s.close(ok));}
  }
  const [originPort, originWs, targetPort, targetWs] = ports || await privatePorts(4);
  const folderSource = resolve(runFolder, 'firestore-origen'), folderTarget = resolve(runFolder, 'firestore-destino');
  await Promise.all([mkdir(folderSource), mkdir(folderTarget)]);
  const origin = emulator({ port: originPort, websocket: originWs, java, jar, folder: folderSource, role: 'source', realRules });
  const target = emulator({ port: targetPort, websocket: targetWs, java, jar, folder: folderTarget, role: 'target' });
  try {
    await Promise.all([origin.ready(), target.ready()]);
    const claimed = new Set();
    return await use({
      ports: { origin: originPort, target: targetPort },
      source: (name, options) => endpoint(origin, name, options),
      retirementSource: (name, options) => {
        ensure(!claimed.has(name), 'La base experimental ya tiene un escritor coordinado.');
        ensure(name !== '(default)' || realRules, 'La base por defecto se reserva a la prueba de reglas reales.');
        const result = endpoint(origin, name, { ...options, experimental: true });
        claimed.add(name);
        return result;
      },
      target: (name, options) => endpoint(target, name, options),
    });
  } finally {
    await Promise.all([origin.stop(), target.stop()]);
    if(realRules) await writeFile(resolve(runFolder,'firestore-origin.log'),origin.log());
  }
}

function endpoint(emulator, database, { pageSize = 64, experimental = false } = {}) {
  ensure((DB.test(database) || experimental && database === '(default)') && Number.isInteger(pageSize) && pageSize >= 1 && pageSize <= 250, 'Nombre o tamaño de página no permitido en el laboratorio.');
  ensure(experimental === (database.startsWith('c05-retire-') || database === '(default)') || emulator.role === 'target', 'Espacio de nombres reservado a la cerca del laboratorio.');
  const namespace = 'projects/' + emulator.project + '/databases/' + database;
  const prefix = namespace + '/documents/';
  const base = 'http://' + HOST + ':' + emulator.port + '/v1/' + namespace + '/documents';
  const encoded = path => path.split('/').map(encodeURIComponent).join('/');

  async function request(path, method = 'GET', body) {
    if (emulator.child.exitCode !== null || emulator.child.signalCode !== null) {
      throw planError('EMULADOR_DETENIDO', 'El emulador dedicado se detuvo.');
    }
    const r = await fetch(base + path, { method, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT),
      headers: { authorization: 'Bearer owner', 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const json = await r.json();
    if (!r.ok || json.error) throw planError('FIRESTORE_' + (json.error?.status || r.status),
      method + ' ' + path.split('?')[0] + ': ' + (json.error?.message || r.statusText));
    return json;
  }

  async function pages(read, field, onPage = () => {}) {
    const seen = new Set(), rows = [];
    let pageToken;
    do {
      const page = await read(pageToken);
      ensure(page && !Array.isArray(page) && typeof page === 'object' &&
        Object.keys(page).every(k => k === field || k === 'nextPageToken') &&
        (!Object.hasOwn(page, field) || Array.isArray(page[field])), 'Respuesta de paginación inválida: ' + field);
      ensure(!page.nextPageToken || typeof page.nextPageToken === 'string' && !seen.has(page.nextPageToken), 'Cursor repetido.');
      ensure(!page.nextPageToken || page[field]?.length, 'Página vacía con cursor.');
      rows.push(...(page[field] || []));
      onPage();
      ensure(rows.length <= MAX_PATHS, 'Límite de inventario local; no se produjo un inventario parcial.');
      pageToken = page.nextPageToken;
      if (pageToken) seen.add(pageToken);
    } while (pageToken);
    return rows;
  }

  const record = d => {
    ensure(typeof d.name === 'string' && d.name.startsWith(prefix) && docPath(d.name.slice(prefix.length)), 'Ruta de documento fuera del origen.');
    const path = d.name.slice(prefix.length);
    if (!d.updateTime) {
      ensure(!d.fields && !d.createTime, 'Documento sin versión: ' + path);
      return { path, exists: false };
    }
    ensure(TIMESTAMP.test(d.updateTime) && TIMESTAMP.test(d.createTime), 'Versión de documento inválida: ' + path);
    ensure(!d.fields || typeof d.fields === 'object' && !Array.isArray(d.fields), 'Campos inválidos: ' + path);
    return { path, exists: true, fields: d.fields || {}, createTime: d.createTime, updateTime: d.updateTime };
  };

  async function snapshotTime() {
    const time = await request(':runQuery', 'POST', { structuredQuery: { from: [{ collectionId: 'ciclos' }], limit: 1 } });
    ensure(Array.isArray(time) && time.length > 0 && TIMESTAMP.test(time.at(-1).readTime), 'Firestore no entregó la fecha de corte.');
    return time.at(-1).readTime;
  }

  async function scan(readTime = undefined) {
    readTime ??= await snapshotTime();
    ensure(TIMESTAMP.test(readTime), 'Fecha de corte inválida.');
    // Emulator v1.22.0 accepts the expanded Timestamp query parameters on
    // ListDocuments. Passing the RFC3339 string as one query parameter fails.
    const seconds = String(Math.floor(Date.parse(readTime) / 1000));
    const nanos = (readTime.match(/\.(\d+)Z$/)?.[1] || '').padEnd(9, '0');
    const rows = new Map(), counts = new Map();
    let parents = [''];
    for (let depth = 0; parents.length; depth++) {
      ensure(depth <= MAX_DEPTH, 'Profundidad sin cobertura; se bloquea sin omitir subcolecciones.');
      const next = [];
      for (let i = 0; i < parents.length; i += PARALLEL_READS) {
        await Promise.all(parents.slice(i, i + PARALLEL_READS).map(async parent => {
          const parentPath = parent ? '/' + encoded(parent) : '';
          const ids = await pages(token => request(parentPath + ':listCollectionIds', 'POST', {
            readTime, pageSize, ...(token ? { pageToken: token } : {}),
          }), 'collectionIds');
          ensure(ids.length === new Set(ids).size, 'Se repitió una colección en el inventario.');
          for (const id of ids) {
            ensure(typeof id === 'string' && id.length && !id.includes('/'), 'Identificador de colección inválido.');
            const collection = parent ? parent + '/' + id : id;
            let count = 0;
            const docs = await pages(token => request(parentPath + '/' + encodeURIComponent(id) + '?' +
              new URLSearchParams({ 'readTime.seconds': seconds, 'readTime.nanos': nanos,
                pageSize: String(pageSize), showMissing: 'true', ...(token ? { pageToken: token } : {}) })),
            'documents', () => count++);
            ensure(docs.length > 0, 'Colección sin documentos ni subcolecciones en el corte: ' + collection);
            counts.set(collection, count);
            for (const doc of docs) {
              const row = record(doc);
              ensure(row.path.slice(0, row.path.lastIndexOf('/')) === collection && !rows.has(row.path),
                'Ruta duplicada o respuesta de otra colección: ' + row.path);
              rows.set(row.path, row);
              ensure(rows.size <= MAX_PATHS, 'Inventario supera el límite local; no se verificará una copia parcial.');
              next.push(row.path);
            }
          }
        }));
      }
      parents = next.sort(compare);
    }
    return { namespace, readTime, rows: [...rows.values()].sort((a, b) => compare(a.path, b.path)),
      pages: Object.fromEntries([...counts].sort(([a], [b]) => compare(a, b))) };
  }

  async function get(path) {
    ensure(docPath(path), 'Ruta inválida.');
    try { return record(await request('/' + encoded(path))); }
    catch (e) { if (e.code !== 'FIRESTORE_NOT_FOUND') throw e; return undefined; }
  }

  // The plan receives only read/scan on origin, and only create-only writes on the
  // newly launched, worker-free target. Fixture controls below are not passed to it.
  const read = Object.freeze({ namespace, scan, get, snapshotTime });
  async function commit(rows, create) {
    if (!rows.length) return;
    const writes = [];
    let bytes = 0;
    async function flush() {
      if (writes.length) await request(':commit', 'POST', { writes: writes.splice(0) });
      bytes = 0;
    }
    for (const { path, fields } of rows) {
      ensure(docPath(path), 'Ruta inválida para copia.');
      const write = { update: { name: prefix + path, fields }, ...(create ? { currentDocument: { exists: false } } : {}) };
      const size = Buffer.byteLength(JSON.stringify(write));
      if (writes.length >= 100 || bytes + size > 7000000) await flush();
      writes.push(write);
      bytes += size;
    }
    await flush();
  }
  if (experimental) {
    const advance = async (fence, state, writes) => request(':commit', 'POST', { writes: [{
      // Preserve the trusted, append-only security-reduction journal and any
      // other barrier metadata. CAS still covers the complete fence version.
      update: { name: prefix + C05_FENCE, fields: { ...fence?.fields, state: { stringValue: state }, token: { stringValue: crypto.randomUUID() } } },
      currentDocument: fence ? { updateTime: fence.updateTime } : { exists: false },
    }, ...writes] });
    const write = (path, fields, precondition) => ({ update: { name: prefix + path, fields }, currentDocument: precondition });
    const fixtureWrite = async (rows, actorOnly = false) => {
      const fence = await get(C05_FENCE);
      const state = fence?.fields.state.stringValue || 'OPEN';
      ensure(rows.length > 0 && rows.length <= 100 && rows.every(r => docPath(r.path) &&
        !r.path.startsWith('r04_control/c05-laboratory-') && !r.path.startsWith('ciclos_retirados/')), 'Escritura ficticia inválida.');
      if (actorOnly) {
        ensure(rows.every(r => /^usuarios\/[^/]+$/.test(r.path)), 'Sólo se pueden modificar perfiles ficticios.');
      } else if (state !== 'OPEN') {
        throw planError('ORIGEN_CERCADO', 'El escritor ficticio no puede alterar el origen cercado.');
      }
      const cycles = (await scan()).rows.filter(r => r.exists && /^ciclos\/[^/]+$/.test(r.path));
      ensure(new Set([...cycles.map(r => r.path), ...rows.filter(r => /^ciclos\/[^/]+$/.test(r.path)).map(r => r.path)]).size <= 2,
        'El laboratorio conserva el máximo de dos ciclos.');
      const writes = await Promise.all(rows.map(async ({ path, fields }) => {
        const existing = await get(path);
        if (actorOnly) ensure(existing?.exists, 'No se crean cuentas en el laboratorio cercado.');
        return write(path, fields, existing ? { updateTime: existing.updateTime } : { exists: false });
      }));
      await advance(fence, state, writes);
    };
    return Object.freeze({ read, fixtures: Object.freeze({ write: rows => fixtureWrite(rows), profiles: rows => fixtureWrite(rows, true) }),
      retirement: Object.freeze({ read, async commit(fence, state, creates, removals, updates = [], authorizations = []) {
        ensure(fence?.path === C05_FENCE && ['LOCKED', 'FINISHED'].includes(state) &&
          creates.every(r => /^(r04_control\/c05-laboratory-(job|receipt)-|ciclos_retirados\/(code_|id_))[^/]+$/.test(r.path)) &&
          updates.every(r => /^r04_control\/c05-laboratory-job-[^/]+$/.test(r.path)) &&
          removals.every(r => docPath(r.path) && r.updateTime && !r.path.startsWith('r04_control/')) &&
          authorizations.every(r=>/^usuarios\/[^/]+$/.test(r.path)&&r.exists&&r.updateTime), 'Lote de laboratorio inválido.');
        return advance(fence, state, [
          ...authorizations.map(r=>({verify:prefix+r.path,currentDocument:{updateTime:r.updateTime}})),
          ...creates.map(r => write(r.path, r.fields, { exists: false })),
          ...updates.map(r => write(r.path, r.fields, { updateTime: r.updateTime })),
          ...removals.map(r => ({ delete: prefix + r.path, currentDocument: { updateTime: r.updateTime } })),
        ]);
      } }) });
  }
  return Object.freeze({
    read,
    ...(emulator.role === 'target' ? { destination: Object.freeze({ ...read, create: rows => commit(rows, true) }) } : {}),
    fixtures: Object.freeze({ create: rows => commit(rows, true), replace: rows => commit(rows, false) }),
  });
}
