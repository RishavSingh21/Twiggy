import { openDb } from './db.ts';
import { seed } from './seed.ts';
import { createApp } from './app.ts';
import { simulate } from './commerce.ts';

const db = await openDb(process.env.DATABASE_URL, '.pgdata');
await seed(db);
setInterval(() => { void simulate(db).catch(console.error); }, 2000).unref();
const port = Number(process.env.PORT ?? 3001);
(await createApp(db)).listen(port, () => console.log(`Twiggy API on :${port}`));
