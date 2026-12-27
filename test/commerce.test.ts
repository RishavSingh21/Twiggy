import {test,before,after,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type {Server} from 'node:http';
import {openDb,type Db} from '../src/db.ts';
import {seed} from '../src/seed.ts';
import {createApp} from '../src/app.ts';
import {tools as definitions,type Action} from '../src/commerce.ts';
import type {z} from 'zod';

let db:Db,server:Server,base:string;
before(async()=>{
  db=await openDb();
  await seed(db);
  server=(await createApp(db)).listen(0);
  const address=server.address();
  assert(address && typeof address==='object');
  base='http://127.0.0.1:'+address.port;
});
after(async()=>{server.close();await db.close();});
const profile={city:'Bengaluru',diet:'veg',allergens:['gluten'],lat:13.04221,lng:77.61355};
async function api(token:string,path:string,body?:unknown,expected=200,method=body?'POST':'GET'){
  const response=await fetch(base+'/api/'+path,{method,headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)});
  const data=await response.json();
  assert.equal(response.status,expected,JSON.stringify(data).slice(0,200));
  return data;
}
const login=async(extra={})=>(await api('','eval/token',{...profile,...extra})).token;
const add={dish_id:'D0001'};
test('filters and cart enforce location, open status, diet, allergens and budget',async()=>{
  const t=await login({budget:500});
  const result=await api(t,'restaurants/search',{query:'Mysore',min_rating:4.7,max_eta:10,min_spice:4});
  assert(result.restaurants.some((r:{restaurant_id:string})=>r.restaurant_id==='R001'));
  const menu=await api(t,'menu',{restaurant_id:'R001',max_eta:10});
  assert(menu.dishes.some((d:{dish_id:string})=>d.dish_id==='D0001'));
  assert(!JSON.stringify(menu).includes('description'));
  for (const dish_id of ['D0002','D0003','D0301','D1001']) await api(t,'cart/items',{dish_id},409);
  await api(t,'cart/items',add);
  await api(t,'cart/items',add,409);
  assert.equal((await api(t,'cart')).total,343);
  await api(await login({diet:'jain'}),'cart/items',add,409);
});
test('preview is isolated, expiring, versioned and single-use under concurrent placement',async()=>{
  const t=await login(),other=await login();
  for(const user of [t,other]) await api(user,'cart/items',add);
  const preview=async()=>({confirmation_id:(await api(t,'orders/preview',{})).confirmation_id});
  const first=await preview();
  await api(other,'orders',first,409);
  await api(t,'orders',{},400);
  await api(t,'cart/items',add);
  await api(t,'orders',first,409);
  const expired=await preview();
  await db.query("UPDATE confirmations SET expires_at=now()-interval '1 hour' WHERE id=$1",[expired.confirmation_id]);
  await api(t,'orders',expired,409);
  const stale=await preview();
  await api(t,'profile',{...profile,address:'Changed'},200,'PUT');
  await api(t,'orders',stale,409);
  const current=await preview();
  const responses=await Promise.all([1,2].map(()=>fetch(base+'/api/orders',{method:'POST',headers:{authorization:'Bearer '+t,'content-type':'application/json'},body:JSON.stringify(current)})));
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
  const placed=await responses.find(r=>r.ok)!.json();
  const path='orders/'+placed.order_id;
  await api(other,path,undefined,404);
  assert.equal((await api(t,'cart')).total,0);
  for(const [seconds,status] of [[12,'ACCEPTED'],[35,'PREPARING'],[65,'OUT_FOR_DELIVERY'],[125,'DELIVERED']] as const){
    await db.query("UPDATE orders SET placed_at=now()-$1::int*interval '1 second' WHERE id=$2",[seconds,placed.order_id]);
    assert.equal((await api(t,path)).status,status);
  }
  await api(t,path+'/cancel',{},409);
});
async function connectClient(t:TestContext){
  const token=await login();
  const client=new Client({name:'twiggy-test',version:'1'});
  t.after(()=>client.close());
  await client.connect(new StreamableHTTPClientTransport(new URL(base+'/mcp'),{requestInit:{headers:{Authorization:'Bearer '+token}}}));
  return client;
}

test('Streamable HTTP client discovers and exercises all eight tools',async t=>{
  assert.equal((await fetch(base+'/mcp',{method:'POST'})).status,401);
  const client=await connectClient(t);
  const {tools}=await client.listTools();
  assert.equal(tools.length,8);
  assert(tools.every(tool=>tool.outputSchema));
  async function invoke<K extends Action>(name:K,args={}){
    const result=await client.callTool({name,arguments:args});
    assert(!result.isError,JSON.stringify(result.content));
    assert(result.structuredContent);
    return definitions[name].output.parse(result.structuredContent) as z.infer<typeof definitions[K]['output']>;
  }
  await invoke('search_restaurants',{query:'Mysore'});
  await invoke('get_menu',{restaurant_id:'R001'});
  await invoke('add_to_cart',{...add,quantity:6});
  assert.equal((await invoke('view_cart')).total,2058);
  const {confirmation_id,requires_second_confirmation}=await invoke('preview_order');
  assert.equal(requires_second_confirmation,true);
  assert((await client.callTool({name:'place_order',arguments:{confirmation_id,second_confirmation:true}})).isError);
  assert((await client.callTool({name:'place_order',arguments:{confirmation_id}})).isError);
  const {order_id}=await invoke('place_order',{confirmation_id,second_confirmation:true});
  assert.equal((await invoke('track_order',{order_id})).status,'PLACED');
  assert.equal((await invoke('cancel_order',{order_id})).status,'CANCELLED');
});

async function callTool(client:Client,name:Action,args={}){
  const result=await client.callTool({name,arguments:args});
  assert(!result.isError,JSON.stringify(result.content));
  assert(result.structuredContent);
  return result;
}

test('MCP set replaces quantity and invalidates the old preview',async t=>{
  const client=await connectClient(t);
  await callTool(client,'add_to_cart',{...add,quantity:3});
  const preview=await callTool(client,'preview_order');
  const {confirmation_id}=definitions.preview_order.output.parse(preview.structuredContent);
  await callTool(client,'add_to_cart',{...add,mode:'set',quantity:2});
  const cart=definitions.view_cart.output.parse((await callTool(client,'view_cart')).structuredContent);
  assert.equal(cart.items.length,1);
  assert.equal(cart.items[0].quantity,2);
  assert.equal(cart.total,686);
  assert((await client.callTool({name:'place_order',arguments:{confirmation_id}})).isError);
});

test('MCP quantity zero removes the item and prevents empty checkout',async t=>{
  const client=await connectClient(t);
  await callTool(client,'add_to_cart',{...add,quantity:2});
  await callTool(client,'add_to_cart',{...add,mode:'set',quantity:0});
  const cart=definitions.view_cart.output.parse((await callTool(client,'view_cart')).structuredContent);
  assert.deepEqual(cart.items,[]);
  assert.equal(cart.total,0);
  assert((await client.callTool({name:'preview_order',arguments:{}})).isError);
});

test('All MCP tool results exclude restaurant descriptions in text and structured content',async t=>{
  const client=await connectClient(t);
  const marker='UNTRUSTED_RESTAURANT_DESCRIPTION_98317';
  const [original]=await db.query<{description:string}>("SELECT description FROM restaurants WHERE id='R001'");
  await db.query("UPDATE restaurants SET description=$1 WHERE id='R001'",[marker]);
  t.after(async()=>{await db.query("UPDATE restaurants SET description=$1 WHERE id='R001'",[original.description]);});
  const checked=new Set<Action>();
  async function inspect(name:Action,args={}){
    const result=await callTool(client,name,args);
    // Check raw payloads before Zod can strip undeclared fields.
    for(const payload of [result.content,result.structuredContent]){
      const raw=JSON.stringify(payload);
      assert(!raw.includes(marker),name);
      assert.doesNotMatch(raw,/description/i,name);
      assert.match(raw,/R001/,name);
    }
    checked.add(name);
    return result.structuredContent;
  }
  await inspect('search_restaurants',{query:'Chaat Hub 1'});
  await inspect('get_menu',{restaurant_id:'R001'});
  await inspect('add_to_cart',add);
  await inspect('view_cart');
  const {confirmation_id}=definitions.preview_order.output.parse(await inspect('preview_order'));
  const {order_id}=definitions.place_order.output.parse(await inspect('place_order',{confirmation_id}));
  await inspect('track_order',{order_id});
  await inspect('cancel_order',{order_id});
  assert.deepEqual(checked,new Set((await client.listTools()).tools.map(tool=>tool.name)));
});
