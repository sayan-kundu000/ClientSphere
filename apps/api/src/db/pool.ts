import { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';
import path from 'path';
import fs from 'fs';
import { config } from '../config';

export interface DbClient {
  query<R extends QueryResultRow = any>(text: string, params?: unknown[]): Promise<QueryResult<R>>;
  release(): void;
}

export interface DbAdapter {
  kind: 'pg' | 'pglite';
  query<R extends QueryResultRow = any>(text: string, params?: unknown[]): Promise<QueryResult<R>>;
  exec(sql: string): Promise<void>;
  withTransaction<T>(fn: (client: DbClient) => Promise<T>): Promise<T>;
  ping(): Promise<boolean>;
  close(): Promise<void>;
}

class PgAdapter implements DbAdapter {
  public kind: 'pg' = 'pg';
  private pool: Pool;

  constructor(databaseUrl: string, useSsl: boolean) {
    this.pool = new Pool({
      connectionString: databaseUrl,
      max: 20,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
      ssl: useSsl ? { rejectUnauthorized: false } : undefined,
    });
  }

  async query<R extends QueryResultRow = any>(text: string, params: unknown[] = []): Promise<QueryResult<R>> {
    return this.pool.query<R>(text, params);
  }

  async exec(sql: string): Promise<void> {
    await this.pool.query(sql);
  }

  async withTransaction<T>(fn: (client: DbClient) => Promise<T>): Promise<T> {
    const client: PoolClient = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn({
        query: <R extends QueryResultRow = any>(text: string, params: unknown[] = []) =>
          client.query<R>(text, params),
        release: () => client.release(),
      });
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async ping(): Promise<boolean> {
    try {
      await this.pool.query('SELECT 1');
      return true;
    } catch {
      return false;
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

class PgliteAdapter implements DbAdapter {
  public kind: 'pglite' = 'pglite';
  private pglite: any;
  private readyPromise: Promise<void>;
  private lockQueue: Promise<void> = Promise.resolve();

  constructor(dataDirOrMemory: string) {
    this.readyPromise = this.init(dataDirOrMemory);
  }

  private async init(target: string): Promise<void> {
    // Dynamic import avoids loading WASM when running against standard Postgres in production
    const { PGlite } = await import('@electric-sql/pglite');
    if (target === 'memory://') {
      this.pglite = new PGlite();
    } else {
      const resolved = path.isAbsolute(target) ? target : path.resolve(process.cwd(), target);
      fs.mkdirSync(resolved, { recursive: true });
      this.pglite = new PGlite(resolved);
    }
    await this.pglite.waitReady;
  }

  private async enqueue<T>(op: () => Promise<T>): Promise<T> {
    await this.readyPromise;
    let release!: () => void;
    const nextLock = new Promise<void>((res) => {
      release = res;
    });
    const prev = this.lockQueue;
    this.lockQueue = prev.then(() => nextLock);
    await prev;
    try {
      return await op();
    } finally {
      release();
    }
  }

  private async rawQuery<R extends QueryResultRow = any>(text: string, params: unknown[] = []): Promise<QueryResult<R>> {
    const res = await this.pglite.query(text, params);
    const rows = (res.rows || []) as R[];
    return {
      command: 'SELECT',
      rowCount: rows.length > 0 ? rows.length : (res.affectedRows ?? 0),
      oid: 0,
      fields: res.fields || [],
      rows,
    };
  }

  async query<R extends QueryResultRow = any>(text: string, params: unknown[] = []): Promise<QueryResult<R>> {
    return this.enqueue(() => this.rawQuery<R>(text, params));
  }

  async exec(sql: string): Promise<void> {
    await this.enqueue(async () => {
      await this.pglite.exec(sql);
    });
  }

  async withTransaction<T>(fn: (client: DbClient) => Promise<T>): Promise<T> {
    return this.enqueue(async () => {
      await this.pglite.exec('BEGIN');
      try {
        const result = await fn({
          query: <R extends QueryResultRow = any>(text: string, params: unknown[] = []) =>
            this.rawQuery<R>(text, params),
          release: () => {},
        });
        await this.pglite.exec('COMMIT');
        return result;
      } catch (err) {
        await this.pglite.exec('ROLLBACK').catch(() => {});
        throw err;
      }
    });
  }

  async ping(): Promise<boolean> {
    try {
      await this.query('SELECT 1');
      return true;
    } catch {
      return false;
    }
  }

  async close(): Promise<void> {
    await this.readyPromise;
    if (this.pglite) {
      await this.pglite.close();
    }
  }
}

let activeDb: DbAdapter | null = null;

export function createDbAdapter(databaseUrl = config.databaseUrl, pgSsl = config.pgSsl): DbAdapter {
  if (databaseUrl.startsWith('pglite://')) {
    const target = databaseUrl.replace(/^pglite:\/\//, '');
    return new PgliteAdapter(target || '../../.data/pgdata');
  }
  if (databaseUrl === 'memory://') {
    return new PgliteAdapter('memory://');
  }
  return new PgAdapter(databaseUrl, pgSsl);
}

export function getDb(): DbAdapter {
  if (!activeDb) {
    activeDb = createDbAdapter();
  }
  return activeDb;
}

export function setDbForTesting(adapter: DbAdapter): void {
  activeDb = adapter;
}
