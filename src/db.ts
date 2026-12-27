import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { PGlite } from '@electric-sql/pglite';

export interface Sql {
  query<T = any>(sql: string, params?: unknown[]): Promise<T[]>;
}
export interface Db extends Sql {
  transaction<T>(work: (sql: Sql) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** Postgres when a URL is given, otherwise embedded PGlite (in memory if dir is undefined). */
export async function openDb(url?: string, dir?: string): Promise<Db> {
  const schema = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
  if (url) {
    const pool = new pg.Pool({ connectionString: url });
    await pool.query(schema);
    return {
      query: async (s, p) => (await pool.query(s, p)).rows,
      async transaction(work) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const result = await work({ query: async (s,p) => (await client.query(s,p)).rows });
          await client.query('COMMIT');
          return result;
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        } finally { client.release(); }
      },
      close: () => pool.end()
    };
  }
  const lite = new PGlite(dir);
  await lite.exec(schema);
  return {
    query: async <T>(s:string,p?:unknown[]) => (await lite.query<T>(s,p)).rows,
    transaction: work => lite.transaction(tx => work({
      query: async <T>(s:string,p?:unknown[]) => (await tx.query<T>(s,p)).rows
    })),
    close: () => lite.close()
  };
}
