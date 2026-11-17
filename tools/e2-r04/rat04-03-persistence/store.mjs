// Fixed LOCAL FICTIONAL control store. No target paths, delete APIs, network or adapter injection.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, existsSync, lstatSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const repository = fileURLToPath(new URL('../../../', import.meta.url));
export class LocalStore {
  constructor(run, scenario, create = false) {
    for (const id of [run, scenario]) if (!/^fixture-[a-zA-Z0-9_-]{1,96}$/.test(id)) throw Error('NAMESPACE_FICTICIO_REQUERIDO');
    const parts = ['.local', 'rat04-03-persistence', run, scenario];
    let current = repository;
    for (const part of parts) {
      current = path.join(current, part);
      if (existsSync(current) && lstatSync(current).isSymbolicLink()) throw Error('ENLACE_NO_ADMITIDO');
      if (create && !existsSync(current)) mkdirSync(current);
    }
    this.file = path.join(current, 'control-simulado.sqlite');
    if (existsSync(this.file) && lstatSync(this.file).isSymbolicLink()) throw Error('ENLACE_NO_ADMITIDO');
    if (create === existsSync(this.file)) throw Error(create ? 'FIXTURE_EXISTENTE_NO_SOBRESCRIBIR' : 'CONTROL_INEXISTENTE');
    this.db = new DatabaseSync(this.file);
    this.db.exec('PRAGMA busy_timeout=10000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;');
    if (create) this.db.exec(`
      CREATE TABLE control(id INTEGER PRIMARY KEY CHECK(id=1), state TEXT NOT NULL);
      CREATE TABLE objects(object_key TEXT PRIMARY KEY, generation INTEGER NOT NULL, digest TEXT NOT NULL,
        present INTEGER NOT NULL CHECK(present IN (0,1)), effects INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE provider_receipts(attempt_id TEXT PRIMARY KEY, receipt TEXT NOT NULL);
    `);
    else if (this.read().mode !== 'SIMULATION_ONLY_PERSISTENT_LOCAL') throw Error('CONTROL_NO_SIMULADO');
  }
  read() {
    const row = this.db.prepare('SELECT state FROM control WHERE id=1').get();
    if (!row) throw Error('CONTROL_NO_INICIALIZADO');
    return JSON.parse(row.state);
  }
  write(state) { this.db.prepare('UPDATE control SET state=? WHERE id=1').run(JSON.stringify(state)); }
  object(key) { return this.db.prepare('SELECT * FROM objects WHERE object_key=?').get(key); }
  proof(attempt) {
    const r = this.db.prepare('SELECT receipt FROM provider_receipts WHERE attempt_id=?').get(attempt);
    return r ? JSON.parse(r.receipt) : null;
  }
  // Transactions serialize independent processes; the supplied closure is internal code, not an adapter.
  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const state = this.read();
      const result = fn(state);
      this.write(state);
      if (this.failNextCommit === true) { this.failNextCommit = false; throw Error('FALLO_COMMIT_FICTICIO'); }
      this.db.exec('COMMIT'); return result;
    } catch (error) {
      this.db.exec('ROLLBACK'); throw error;
    }
  }
  close() { this.db.close(); }
}
