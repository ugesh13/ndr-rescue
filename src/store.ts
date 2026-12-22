// Storage: SQLite (built into Node). Each conversation is one row holding JSON.
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import type { Conversation } from './types.ts';

export const phoneHash = (phone: string) => createHash('sha256').update(phone.replace(/\D/g, '').slice(-10)).digest('hex');

export class Store {
  private db: DatabaseSync;

  constructor(path = ':memory:') {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS conversations (id TEXT PRIMARY KEY, api_key TEXT NOT NULL, awb TEXT NOT NULL, data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS conv_awb ON conversations (api_key, awb);
      CREATE TABLE IF NOT EXISTS opt_outs (phone_hash TEXT NOT NULL, api_key TEXT NOT NULL, PRIMARY KEY (phone_hash, api_key));
    `);
  }

  save(c: Conversation): void {
    this.db.prepare(`INSERT INTO conversations (id, api_key, awb, data) VALUES (?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET data = excluded.data`).run(c.id, c.apiKey, c.ndr.awb, JSON.stringify(c));
  }

  get(id: string): Conversation | undefined {
    const row = this.db.prepare('SELECT data FROM conversations WHERE id = ?').get(id) as { data: string } | undefined;
    return row && JSON.parse(row.data);
  }

  findByAwb(apiKey: string, awb: string): Conversation | undefined {
    const row = this.db.prepare('SELECT data FROM conversations WHERE api_key = ? AND awb = ? ORDER BY rowid DESC LIMIT 1')
      .get(apiKey, awb) as { data: string } | undefined;
    return row && JSON.parse(row.data);
  }

  all(): Conversation[] {
    const rows = this.db.prepare('SELECT data FROM conversations ORDER BY rowid DESC').all() as { data: string }[];
    return rows.map((r) => JSON.parse(r.data));
  }

  optOut(apiKey: string, phone: string): void {
    this.db.prepare('INSERT OR IGNORE INTO opt_outs (phone_hash, api_key) VALUES (?, ?)').run(phoneHash(phone), apiKey);
  }

  isOptedOut(apiKey: string, phone: string): boolean {
    return Boolean(this.db.prepare('SELECT 1 FROM opt_outs WHERE phone_hash = ? AND api_key = ?').get(phoneHash(phone), apiKey));
  }
}
