// Tiruan kecil API D1 di atas SQLite bawaan Node, untuk uji dan server lokal.
import { DatabaseSync } from 'node:sqlite';

class Pernyataan {
  constructor(db, sql) {
    this.db = db;
    this.sql = sql;
    this.args = [];
  }
  bind(...args) {
    this.args = args.map((v) => (v === undefined ? null : v));
    return this;
  }
  async first() {
    const row = this.db.prepare(this.sql).get(...this.args);
    return row === undefined ? null : row;
  }
  async all() {
    const results = this.db.prepare(this.sql).all(...this.args);
    return { success: true, results };
  }
  async run() {
    const info = this.db.prepare(this.sql).run(...this.args);
    return { success: true, meta: { changes: Number(info.changes) } };
  }
}

export class D1Lokal {
  constructor(skema) {
    this.db = new DatabaseSync(':memory:');
    this.db.exec(skema);
  }
  prepare(sql) {
    return new Pernyataan(this.db, sql);
  }
  tutup() {
    this.db.close();
  }
}
