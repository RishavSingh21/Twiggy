import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { RequestHandler } from 'express';
import { z } from 'zod';
import type { Db } from './db.ts';

const derive = promisify(scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export const ALLERGENS = ['dairy', 'gluten', 'soy', 'peanut', 'tree_nut', 'egg', 'shellfish'] as const;
export const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'] as const;

// Unknown allergens are rejected, never silently dropped.
export const Profile = z.strictObject({
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']),
  allergens: z.array(z.enum(ALLERGENS)),
  city: z.enum(CITIES),
  budget: z.int().positive().optional(),
  address: z.string().max(300).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
}).refine(p => (p.lat === undefined) === (p.lng === undefined), 'lat and lng go together');
export type Profile = z.infer<typeof Profile>;

export const Credentials = z.strictObject({ email: z.email().max(254).toLowerCase(), password: z.string().min(8).max(128) });

export async function hashPassword(pw: string) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await derive(pw, salt, 64)).toString('hex')}`;
}
export async function verifyPassword(pw: string, stored: string) {
  const [salt, hash] = stored.split(':');
  return timingSafeEqual(await derive(pw, Buffer.from(salt, 'hex'), 64), Buffer.from(hash, 'hex'));
}

export async function createUser(db: Db, p: Profile, login?: { email: string; passwordHash: string }) {
  let { lat, lng } = p;
  if (lat === undefined) { // no address given: use the centre of the city's restaurants
    [{ lat, lng }] = await db.query('SELECT avg(lat) lat, avg(lng) lng FROM restaurants WHERE city = $1', [p.city]);
  }
  const id = randomUUID();
  await db.query(
    `INSERT INTO users (id,email,password_hash,diet,allergens,city,address,lat,lng,budget) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [id, login?.email ?? null, login?.passwordHash ?? null, p.diet, p.allergens, p.city, p.address ?? '', lat, lng, p.budget ?? null]);
  return id;
}

/** Opaque bearer token; only its hash is stored. */
export async function issueToken(db: Db, userId: string) {
  const token = `twg_${randomBytes(32).toString('base64url')}`;
  await db.query(`INSERT INTO tokens VALUES ($1, $2, now() + interval '30 days')`, [sha256(token), userId]);
  return token;
}

export async function userFromToken(db: Db, header?: string): Promise<string | null> {
  const token = /^Bearer (\S+)$/i.exec(header ?? '')?.[1];
  if (!token) return null;
  const [row] = await db.query('SELECT user_id FROM tokens WHERE token_hash = $1 AND expires_at > now()', [sha256(token)]);
  return row?.user_id ?? null;
}

export const requireUser = (db: Db): RequestHandler => async (req, res, next) => {
  const userId = await userFromToken(db, req.headers.authorization);
  if (!userId) return void res.status(401).json({ error: 'Invalid or missing token' });
  res.locals.userId = userId;
  next();
};
