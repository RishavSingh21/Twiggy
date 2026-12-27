import { z } from 'zod';
import type { Db, Sql } from './db.ts';
import type { Profile } from './auth.ts';

const str = z.string(), num = z.number(), flag = z.boolean();
const filters = {
  cuisine: str.trim().max(80).optional(), query: str.trim().max(100).optional(),
  veg: flag.optional(), max_price: z.int().positive().optional(),
  min_rating: num.min(0).max(5).optional(), max_eta: z.int().positive().optional(),
  min_spice: z.int().min(1).max(5).optional()
};
const restaurant = z.object({ restaurant_id: str, restaurant_name: str, cuisine: str,
  restaurant_rating: num, is_open: flag });
const dish = restaurant.extend({ dish_id: str, name: str, veg_type: str, jain_friendly: flag,
  allergens: str.array(), price: num, prep_minutes: num, rating: num, spice_level: num, eta_minutes: num });
const line = dish.extend({ quantity: num });
const cart = z.object({ items: line.array(), total: num, version: num });
const order = z.object({ order_id: str, status: str, items: line.array(), total: num });
const orderId = z.strictObject({ order_id: z.uuid() });
export const tools = {
  search_restaurants: {
    description: 'Find open restaurants in your city with compatible dishes. Rating is for restaurants. Prices in INR, ETA in minutes.',
    input: z.strictObject(filters),
    output: z.object({ restaurants: restaurant.extend({ min_price:num, eta_minutes:num }).array() })
  },
  get_menu: {
    description: 'List compatible dishes at a restaurant. Rating is for dishes.',
    input: z.strictObject({ restaurant_id:str.regex(/^R\d{3}$/), ...filters }),
    output: z.object({ dishes: dish.array() })
  },
  add_to_cart: {
    description: 'Add quantity of a dish. Use mode set to replace quantity, zero to remove.',
    input: z.strictObject({ dish_id:str.regex(/^D\d{4}$/), quantity:z.int().min(0).max(50).default(1),
      mode:z.enum(['add','set']).default('add'),
      replace_dish_id:str.regex(/^D\d{4}$/).optional().describe('Atomically remove this cart line when adding a replacement') }), output: cart
  },
  view_cart: { description:'Show current cart in INR.', input:z.strictObject({}), output:cart },
  preview_order: {
    description:'Show this preview to the user and wait for explicit approval. Above INR 2000 ask again.',
    input:z.strictObject({}), output:cart.extend({ confirmation_id:str, expires_at:str, requires_second_confirmation:flag })
  },
  place_order: {
    description:'Call after preview approval. Above INR 2000 the first call records approval and requests another. Ask again before retrying with second_confirmation=true.',
    input:z.strictObject({ confirmation_id:z.uuid(), second_confirmation:flag.default(false) }), output:order
  },
  track_order: { description:'Track your order.', input:orderId, output:order },
  cancel_order: { description:'Cancel before preparation starts.', input:orderId, output:order }
};
export type Action = keyof typeof tools;
export class CommerceError extends Error {
  readonly status:number;
  constructor(message:string, status = 409) { super(message); this.status=status; }
}

type Dish = z.infer<typeof dish>;
type User = Profile & {lat:number, lng:number};
function compatible(d:Dish, u:User) {
  if (d.allergens.some(a => u.allergens.some(b => a === b))) return false;
  switch (u.diet) {
    case 'nonveg': return true;
    case 'eggetarian': return d.veg_type !== 'nonveg';
    case 'veg': return d.veg_type === 'veg';
    case 'jain': return d.veg_type === 'veg' && d.jain_friendly;
  }
}

// Great-circle distance at a simulated 20 km/h. Exclude untrusted descriptions.
const fields = `r.id restaurant_id,r.name restaurant_name,r.cuisine,r.rating restaurant_rating,r.is_open,
 d.id dish_id,d.name,d.veg_type,d.jain_friendly,d.allergens,d.price,d.prep_minutes,d.rating,d.spice_level,
 d.prep_minutes + ceil(19113 * acos(least(1,greatest(-1,
 sin(radians($1::float8))*sin(radians(r.lat)) +
 cos(radians($1::float8))*cos(radians(r.lat))*cos(radians(r.lng-$2::float8))))))::int eta_minutes`;
const join = ' FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id ';

async function catalogue(sql:Sql,u:User,action:'search_restaurants'|'get_menu',body:unknown) {
  const f = tools[action].input.parse(body);
  const id = 'restaurant_id' in f ? f.restaurant_id : null;
  const rows = await sql.query<Dish>(`SELECT ${fields} ${join}
    WHERE r.city=$3 AND ($4::text IS NULL OR r.id=$4)
    ORDER BY r.rating DESC,r.id,d.rating DESC,d.id`,[u.lat,u.lng,u.city,id]);
  const matches = rows.filter(d => compatible(d,u) && (id || d.is_open)
    && (!f.veg || d.veg_type==='veg')
    && (!f.cuisine || d.cuisine.toLowerCase().includes(f.cuisine.toLowerCase()))
    && (!f.query || [d.name,d.restaurant_name,d.cuisine].some(s=>s.toLowerCase().includes(f.query!.toLowerCase())))
    && d.price <= Math.min(f.max_price ?? Infinity,u.budget ?? Infinity)
    && d.eta_minutes <= (f.max_eta ?? Infinity) && d.spice_level >= (f.min_spice ?? 0)
    && (id ? d.rating : d.restaurant_rating) >= (f.min_rating ?? 0));
  if (id) return { dishes:matches };
  const grouped = new Map<string,z.infer<typeof tools.search_restaurants.output>['restaurants'][number]>();
  for (const d of matches) {
    const prev = grouped.get(d.restaurant_id);
    grouped.set(d.restaurant_id,{ ...restaurant.parse(d), min_price:Math.min(prev?.min_price ?? Infinity,d.price),
      eta_minutes:Math.min(prev?.eta_minutes ?? Infinity,d.eta_minutes) });
  }
  return { restaurants:[...grouped.values()] };
}

export async function simulate(sql:Sql) {
  await sql.query(`UPDATE orders SET status=CASE
    WHEN placed_at <= now()-interval '2 minutes' THEN 'DELIVERED'
    WHEN placed_at <= now()-interval '60 seconds' THEN 'OUT_FOR_DELIVERY'
    WHEN placed_at <= now()-interval '30 seconds' THEN 'PREPARING'
    ELSE 'ACCEPTED' END
    WHERE status NOT IN ('CANCELLED','DELIVERED') AND placed_at <= now()-interval '10 seconds'`);
}

export async function run(db:Db,user:string,action:Action,body:unknown) {
  const result = await db.transaction(async sql => {
    const [u] = await sql.query<User>('SELECT diet,allergens,city,lat,lng,budget FROM users WHERE id=$1 FOR UPDATE',[user]);
    if (!u) throw new CommerceError('Unknown user',401);
    if (action==='search_restaurants' || action==='get_menu') return catalogue(sql,u,action,body);
    if (action==='track_order' || action==='cancel_order') {
      const {order_id} = orderId.parse(body);
      await simulate(sql);
      const [row] = await sql.query<z.infer<typeof order>>(
        'SELECT id order_id,status,items,total FROM orders WHERE id=$1 AND user_id=$2 FOR UPDATE',[order_id,user]);
      if (!row) throw new CommerceError('Order not found',404);
      if (action==='cancel_order') {
        if (!['PLACED','ACCEPTED'].includes(row.status)) throw new CommerceError('Cannot cancel this order');
        await sql.query("UPDATE orders SET status='CANCELLED' WHERE id=$1 AND user_id=$2",[order_id,user]);
        row.status='CANCELLED';
      }
      return row;
    }
    await sql.query('INSERT INTO carts(user_id) VALUES($1) ON CONFLICT DO NOTHING',[user]);
    const [{version}] = await sql.query<{version:number}>('SELECT version FROM carts WHERE user_id=$1',[user]);
    const read = () => sql.query<z.infer<typeof line> & {city:string}>(`SELECT ${fields},r.city,i.qty quantity ${join}
      JOIN cart_items i ON i.dish_id=d.id WHERE i.user_id=$3 ORDER BY d.id FOR SHARE OF r,d`,[u.lat,u.lng,user]);
    let items = await read();
    let removing = false;
    if (action==='add_to_cart') {
      const {dish_id,quantity,mode,replace_dish_id} = tools.add_to_cart.input.parse(body);
      if (replace_dish_id) {
        if (!quantity || replace_dish_id===dish_id || !items.some(i=>i.dish_id===replace_dish_id))
          throw new CommerceError('Invalid replacement');
        await sql.query('DELETE FROM cart_items WHERE user_id=$1 AND dish_id=$2',[user,replace_dish_id]);
      }
      const existing = items.find(i=>i.dish_id===dish_id);
      removing = quantity===0;
      if (removing) {
        if (!existing) throw new CommerceError('Dish not in cart',404);
        await sql.query('DELETE FROM cart_items WHERE user_id=$1 AND dish_id=$2',[user,dish_id]);
      } else {
        const qty = quantity + (mode==='add' ? existing?.quantity ?? 0 : 0);
        if (qty>50) throw new CommerceError('Maximum 50 per dish');
        const inserted = await sql.query(`INSERT INTO cart_items(user_id,dish_id,qty)
          SELECT $1,id,$3 FROM dishes WHERE id=$2
          ON CONFLICT(user_id,dish_id) DO UPDATE SET qty=excluded.qty RETURNING qty`,[user,dish_id,qty]);
        if (!inserted.length) throw new CommerceError('Unknown dish',404);
      }
      items = await read();
      await sql.query('UPDATE carts SET version=version+1,restaurant_id=$2 WHERE user_id=$1',[user,items[0]?.restaurant_id ?? null]);
    }
    const total = items.reduce((sum,i)=>sum+i.price*i.quantity,0);
    const snapshot = cart.parse({items,total,version:version+Number(action==='add_to_cart')});
    if (action==='view_cart' || removing) return snapshot;
    if (!items.length) throw new CommerceError('Empty cart');
    for (const i of items) {
      if (!i.is_open || i.city!==u.city) throw new CommerceError('Restaurant closed or outside your city');
      if (i.restaurant_id!==items[0].restaurant_id) throw new CommerceError('Choose one restaurant per cart');
      if (!compatible(i,u)) throw new CommerceError('Diet or allergen conflict');
    }
    if (total>(u.budget ?? Infinity)) throw new CommerceError('Cart exceeds profile budget');
    if (action==='add_to_cart') return snapshot;
    if (action==='preview_order') {
      const [p] = await sql.query<{id:string,expires_at:Date}>(`INSERT INTO confirmations
        (id,user_id,cart_version,total,expires_at) VALUES(gen_random_uuid(),$1,$2,$3,now()+interval '5 minutes')
        RETURNING id,expires_at`,[user,version,total]);
      return {...snapshot,confirmation_id:p.id,expires_at:p.expires_at.toISOString(),requires_second_confirmation:total>2000};
    }
    const input = tools.place_order.input.parse(body);
    if (total>2000 && !input.second_confirmation) {
      const approved = await sql.query(`UPDATE confirmations SET first_approved_at=clock_timestamp()
        WHERE id=$1 AND user_id=$2 AND cart_version=$3 AND total=$4 AND used_at IS NULL
        AND expires_at>clock_timestamp() RETURNING id`,[input.confirmation_id,user,version,total]);
      if (!approved.length) throw new CommerceError('Invalid or stale confirmation. Preview again.');
      // Commit the first approval without creating an order.
      return new CommerceError('Second approval required. Ask again before retrying with second_confirmation=true.');
    }
    const used = await sql.query(`UPDATE confirmations SET used_at=clock_timestamp()
      WHERE id=$1 AND user_id=$2 AND cart_version=$3 AND total=$4 AND used_at IS NULL
      AND (total<=2000 OR first_approved_at IS NOT NULL)
      AND expires_at>clock_timestamp() RETURNING id`,[input.confirmation_id,user,version,total]);
    if (!used.length) throw new CommerceError('Invalid or stale confirmation. Preview again.');
    const [placed] = await sql.query<z.infer<typeof order>>(`INSERT INTO orders
      (id,user_id,restaurant_id,confirmation_id,items,total) VALUES(gen_random_uuid(),$1,$2,$3,$4,$5)
      RETURNING id order_id,status,items,total`,[user,items[0].restaurant_id,input.confirmation_id,JSON.stringify(snapshot.items),total]);
    await sql.query('DELETE FROM cart_items WHERE user_id=$1',[user]);
    await sql.query('UPDATE carts SET version=version+1,restaurant_id=NULL WHERE user_id=$1',[user]);
    return placed;
  });
  if (result instanceof CommerceError) throw result;
  return tools[action].output.parse(result);
}
