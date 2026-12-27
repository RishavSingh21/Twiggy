import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { openDb, type Db } from '../src/db.ts';
import { seed } from '../src/seed.ts';
import { createApp } from '../src/app.ts';

let db: Db, server: Server, base: string;
before(async () => {
  db = await openDb(); await seed(db);
  server = (await createApp(db)).listen(0);
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});
after(async () => { server.close(); await db.close(); });

const call = async (method: string, path: string, body?: unknown, token?: string) => {
  const r = await fetch(base + path, { method, body: body ? JSON.stringify(body) : undefined,
    headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) } });
  return { status: r.status, body: await r.json() as any };
};
const veg = { diet: 'veg', allergens: ['peanut'], city: 'Pune', budget: 500 };

test('dataset is seeded', async () => {
  const [n] = await db.query('SELECT (SELECT count(*)::int FROM restaurants) r, (SELECT count(*)::int FROM dishes) d');
  assert.deepEqual(n, { r: 120, d: 3000 });
});
test('eval token gives an isolated user with that profile', async () => {
  const a = (await call('POST', '/api/eval/token', veg)).body.token;
  const b = (await call('POST', '/api/eval/token', { ...veg, diet: 'jain' })).body.token;
  assert.equal((await call('GET', '/api/profile', undefined, a)).body.diet, 'veg');
  assert.equal((await call('GET', '/api/profile', undefined, b)).body.diet, 'jain');
});
test('rejects bad tokens and unknown allergens', async () => {
  assert.equal((await call('GET', '/api/profile', undefined, 'twg_nope')).status, 401);
  assert.equal((await call('POST', '/api/eval/token', { ...veg, allergens: ['peanuts'] })).status, 400);
});
test('signup, login, wrong password', async () => {
  const creds = { email: 'A@example.com', password: 'correct-horse' };
  assert.equal((await call('POST', '/api/auth/signup', { ...creds, profile: veg })).status, 201);
  assert.equal((await call('POST', '/api/auth/login', creds)).status, 200);
  assert.equal((await call('POST', '/api/auth/login', { ...creds, password: 'wrong-password' })).status, 401);
});
