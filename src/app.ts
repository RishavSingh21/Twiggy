import express, { type ErrorRequestHandler } from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import type { Db } from './db.ts';
import { registerCommerce } from './routes.ts';
import { CommerceError } from './commerce.ts';
import { Credentials, Profile, createUser, hashPassword, issueToken, requireUser, userFromToken, verifyPassword } from './auth.ts';

export async function createApp(db: Db) {
  const app = express();
  app.use(helmet(), express.json({ limit: '16kb' }));
  const limit = (max: number) => rateLimit({ windowMs: 60_000, limit: max, standardHeaders: 'draft-8', legacyHeaders: false });
  const dummyHash = await hashPassword('not-a-real-password'); // keeps login timing even

  app.post('/api/auth/signup', limit(10), async (req, res) => {
    const { email, password, profile } = z.strictObject({ ...Credentials.shape, profile: Profile }).parse(req.body);
    const [taken] = await db.query('SELECT 1 FROM users WHERE email = $1', [email]);
    if (taken) return void res.status(409).json({ error: 'Email already registered' });
    const id = await createUser(db, profile, { email, passwordHash: await hashPassword(password) });
    res.status(201).json({ token: await issueToken(db, id) });
  });

  app.post('/api/auth/login', limit(10), async (req, res) => {
    const { email, password } = Credentials.parse(req.body);
    const [user] = await db.query('SELECT id, password_hash FROM users WHERE email = $1', [email]);
    const ok = await verifyPassword(password, user?.password_hash ?? dummyHash);
    if (!user || !ok) return void res.status(401).json({ error: 'Invalid credentials' });
    res.json({ token: await issueToken(db, user.id) });
  });

  // Required by the contest contract: a fresh throwaway user per call.
  app.post('/api/eval/token', limit(120), async (req, res) => {
    const id = await createUser(db, Profile.parse(req.body));
    res.json({ token: await issueToken(db, id) });
  });

  const me = (id: string) => db.query('SELECT email,diet,allergens,city,address,lat,lng,budget FROM users WHERE id = $1', [id]);
  app.get('/api/profile', requireUser(db), async (_req, res) => void res.json((await me(res.locals.userId))[0]));
  app.put('/api/profile', requireUser(db), async (req, res) => {
    const p = Profile.parse(req.body); // full replacement
    const [c] = p.lat === undefined
      ? await db.query('SELECT avg(lat) lat, avg(lng) lng FROM restaurants WHERE city = $1', [p.city])
      : [p];
    await db.transaction(async sql => {
      await sql.query('UPDATE users SET diet=$2,allergens=$3,city=$4,address=$5,lat=$6,lng=$7,budget=$8 WHERE id=$1',
      [res.locals.userId, p.diet, p.allergens, p.city, p.address ?? '', c.lat, c.lng, p.budget ?? null]);
      await sql.query('UPDATE carts SET version=version+1 WHERE user_id=$1',[res.locals.userId]);
    });
    res.json((await me(res.locals.userId))[0]);
  });

  app.get('/api/orders',requireUser(db),async (_req,res)=>{
    res.json(await db.query(`SELECT id FROM orders WHERE user_id=$1
      AND status NOT IN ('CANCELLED','DELIVERED') ORDER BY placed_at DESC`,[res.locals.userId]));
  });
  registerCommerce(app,db);
  const onError: ErrorRequestHandler = (err, _req, res, _next) => {
    if (err instanceof CommerceError) return void res.status(err.status).type('application/problem+json').json({status:err.status,title:err.message});
    if (err instanceof z.ZodError) return void res.status(400).json({ error: 'Invalid input', fields: err.issues.map(i => i.path.join('.')) });
    if (err.status < 500) return void res.status(err.status).json({ error: 'Bad request' });
    console.error(err);
    res.status(500).json({ error: 'Internal error' });
  };
  app.use(onError);
  return app;
}
