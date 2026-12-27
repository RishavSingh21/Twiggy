import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer,type Server} from 'node:http';
import next from 'next';
import {createApp} from '../../src/app.ts';
import {openDb} from '../../src/db.ts';
import {seed} from '../../src/seed.ts';

async function listen(server:Server){
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const address=server.address();
  assert(address && typeof address==='object');
  return 'http://127.0.0.1:'+address.port;
}
test('production Next handler keeps bearer private and authenticates MCP requests',async t=>{
  const db=await openDb();
  t.after(()=>db.close());
  await seed(db);
  const api=createServer(await createApp(db));
  process.env.TWIGGY_URL=await listen(api);
  t.after(()=>{api.close();});
  const app=next({dev:false,dir:process.cwd()});
  await app.prepare();
  const web=createServer(app.getRequestHandler());
  const origin=await listen(web);
  t.after(async()=>{web.close();await app.close();});
  const post=(body:object,cookie='',source=origin)=>fetch(origin+'/api/genie',{
    method:'POST',headers:{'Content-Type':'application/json',Origin:source,Cookie:cookie},body:JSON.stringify(body)});
  assert.equal((await post({action:'init'})).status,401);
  const credentials={email:'smoke@example.org',password:'test-password'};
  const register=await post({action:'signup',...credentials,profile:{city:'Pune',diet:'veg',address:'Home',allergens:[]}});
  assert.equal(register.status,200);
  const login=await post({action:'login',...credentials});
  assert.deepEqual(await login.json(),{});
  const header=login.headers.get('set-cookie') || '';
  assert.match(header,/HttpOnly/i);
  assert.match(header,/SameSite=Strict/i);
  const cookie=header.split(';')[0];
  const state=await (await post({action:'init'},cookie)).json();
  assert.equal(state.city,'Pune');
  assert.equal(state.cart.total,0);
  assert.equal((await post({action:'chat',text:'yes'},cookie,'https://invalid.example')).status,403);
  const stream=await (await post({action:'chat',text:'yes'},cookie)).text();
  assert.match(stream,/view_cart/);
  assert.doesNotMatch(stream,/twg_|place_order/);
  assert.equal((await post({action:'chat',text:'yes',confirmation_id:'forged'},cookie)).status,400);
  if(process.env.CHROME_PATH){
    const {checkoutTests}=await import('./checkout.ts');
    await checkoutTests(t,origin,process.env.TWIGGY_URL,process.env.CHROME_PATH,db);
    const {checkUI}=await import('./ui.smoke.ts');
    await checkUI(origin,process.env.CHROME_PATH,db);
  }
});
