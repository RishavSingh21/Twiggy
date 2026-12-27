import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { openDb, type Db } from './db.ts';

export async function seed(db: Db) {
  for (const table of ['restaurants', 'dishes']) {
    const json = await readFile(new URL(`../data/${table}.json`, import.meta.url), 'utf8');
    await db.query(
      `INSERT INTO ${table} SELECT * FROM json_populate_recordset(NULL::${table}, $1::json) ON CONFLICT (id) DO NOTHING`,
      [json]);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const db = await openDb(process.env.DATABASE_URL, '.pgdata');
  await seed(db);
  console.log('Seeded', await db.query('SELECT (SELECT count(*) FROM restaurants) restaurants, (SELECT count(*) FROM dishes) dishes'));
  await db.close();
}
