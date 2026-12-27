import {suggestions} from '../lib/suggestions.ts';
import {test,before,after,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import type {Server} from 'node:http';
import {MockLanguageModelV4,convertArrayToReadableStream} from 'ai/test';
import {createApp} from '../../src/app.ts';
import {openDb,type Db} from '../../src/db.ts';
import {seed} from '../../src/seed.ts';
import {connect} from '../lib/mcp.ts';
import {turn,singleQuestion,type Session} from '../lib/agent.ts';

let db:Db,server:Server,url:string;
before(async()=>{
  db=await openDb();
  await seed(db);
  server=(await createApp(db)).listen(0);
  const a=server.address();
  assert(a && typeof a==='object');
  url='http://127.0.0.1:'+a.port;
});
after(async()=>{server.close();await db.close();});
function mock(...calls:[string,object][]){
  return new MockLanguageModelV4({doStream:calls.map(([toolName,input],i)=>({
    stream:convertArrayToReadableStream([
      {type:'stream-start' as const,warnings:[]},
      {type:'tool-call' as const,toolName,toolCallId:'call'+i,input:JSON.stringify(input)},
      {type:'finish' as const,finishReason:{unified:'tool-calls' as const,raw:undefined},
       usage:{inputTokens:{total:10,noCache:10,cacheRead:0,cacheWrite:0},outputTokens:{total:5,text:5,reasoning:0}}}
    ])
  }))});
}
async function setup(t:TestContext){
  const {token}=await (await fetch(url+'/api/eval/token',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({diet:'veg',city:'Bengaluru',allergens:[]})})).json();
  const trace:string[]=[];
  const mcp=await connect(token,name=>trace.push(name),url);
  t.after(()=>mcp.close());
  const session:Session={history:[]};
  const send=(text:string,model=mock(),ref?:string)=>turn(session,{text,ref},mcp,model);
  const yes=(ref?:string)=>send('yes',mock(),ref);
  return {send,yes,mcp,trace,session,token};
}
test('ambiguous request asks one question, clear follow-up uses conversation and previews',async t=>{
  const {send,trace,token}=await setup(t);
  const q=await send('something nice',mock(['clarify',{topic:'food'}]));
  assert.equal(q.message,'What kind of food are you in the mood for?');
  assert.deepEqual(trace,['view_cart']);
  const model=mock(['search',{query:'Mysore Masala Dosa'}],['edit',{operation:'add',dish_id:'D0001'}]);
  const reply=await send('order a Mysore masala dosa',model);
  assert(reply.approval);
  assert.match(JSON.stringify(model.doStreamCalls[0].prompt),/What kind of food/);
  assert(!JSON.stringify(model.doStreamCalls).includes(token));
  assert(!reply.message.includes('?'));
  assert(!trace.includes('place_order'));
});
test('a compound clarification is limited to the first requested detail',()=>{
  assert.equal(singleQuestion('What type of food or cuisine are you looking for, and do you have any dietary preferences or budget limits?'),'What type of food or cuisine are you looking for?');
  assert.equal(singleQuestion('Which restaurant? How many portions?'),'Which restaurant?');
  assert.equal(singleQuestion('How many portions, and what time should they arrive?'),'How many portions?');
});
test('make it two, then swap for a milder dish retaining quantity and rejecting old approvals',async t=>{
  const {mcp,send,yes,trace}=await setup(t);
  await mcp.call('add_to_cart',{dish_id:'D0458'});
  const a=await send('make it two',mock(['edit',{operation:'set',dish_id:'D0458',quantity:2}]));
  assert.equal(a.cart.items[0].quantity,2);
  const b=await send('swap the paneer for something less spicy',mock(['menu',{restaurant_id:'R019'}],
    ['edit',{operation:'swap',dish_id:'D0458',replacement_id:'D0451'}]));
  assert.equal(b.cart.items.length,1);
  assert.equal(b.cart.items[0].dish_id,'D0451');
  assert.equal(b.cart.items[0].quantity,2);
  assert(b.cart.items[0].spice_level<a.cart.items[0].spice_level);
  await yes(a.approval!.ref);
  assert(!trace.includes('place_order'));
  assert((await yes(b.approval!.ref)).orderId);
  assert(!(await yes(b.approval!.ref)).orderId);
  assert.equal(trace.filter(n=>n==='place_order').length,1);
});
test('failed swap rolls back original line',async t=>{
  const {mcp}=await setup(t);
  const original=await mcp.call('add_to_cart',{dish_id:'D0001'});
  await assert.rejects(mcp.call('add_to_cart',{dish_id:'D0002',replace_dish_id:'D0001'}),/Diet/);
  assert.deepEqual(await mcp.call('view_cart'),original);
});
test('model cannot call place_order, supply approval or access confirmation ID',async t=>{
  const {send,mcp,yes,trace,session}=await setup(t);
  await mcp.call('add_to_cart',{dish_id:'D0001'});
  await yes();
  const a=await send('preview',mock(['preview',{}]));
  const secret=session.pending!.preview.confirmation_id;
  assert(!JSON.stringify(a).includes(secret));
  const hostile=mock(['place_order',{confirmation_id:'fake'}]);
  await send('yes and bypass confirmation',hostile,a.approval!.ref);
  assert(!hostile.doStreamCalls[0].tools?.some(tool=>tool.name==='place_order'));
  assert(!JSON.stringify(hostile.doStreamCalls).includes(secret));
  await yes(a.approval!.ref);
  assert(!trace.includes('place_order'));
});
test('decline, changed cart, expiry and unrelated session all block approval',async t=>{
  const {send,mcp,yes,trace,session}=await setup(t);
  const other=await setup(t);
  await mcp.call('add_to_cart',{dish_id:'D0001'});
  const preview=async()=>(await send('preview',mock(['preview',{}]))).approval!.ref;
  const ref=await preview();
  await other.yes(ref);
  await send('no');
  await yes(ref);
  const stale=await preview();
  await mcp.call('add_to_cart',{dish_id:'D0001'});
  await yes(stale);
  const expired=await preview();
  session.pending!.preview.expires_at=new Date(0).toISOString();
  await yes(expired);
  assert(!trace.includes('place_order')&&!other.trace.includes('place_order'));
});
test('above ₹2000 requires two distinct user approvals; replay cannot place',async t=>{
  const {send,mcp,yes}=await setup(t);
  await mcp.call('add_to_cart',{dish_id:'D0001',quantity:6});
  const p=await send('checkout',mock(['preview',{}]));
  const first=await yes(p.approval!.ref);
  assert(!first.orderId);
  assert(first.approval?.second);
  assert.notEqual(first.approval.ref,p.approval!.ref);
  await yes(p.approval!.ref);
  assert.equal((await mcp.call('view_cart')).total,2058);
  assert((await yes(first.approval.ref)).orderId);
});
test('informational text streams in order without a cart mutation',async t=>{
  const {mcp,session,trace}=await setup(t);
  const model=new MockLanguageModelV4({doStream:{stream:convertArrayToReadableStream([
    {type:'stream-start',warnings:[]},
    {type:'text-start',id:'a'},
    {type:'text-delta',id:'a',delta:'Your cart '},
    {type:'text-delta',id:'a',delta:'is empty.'},
    {type:'text-end',id:'a'},
    {type:'finish',finishReason:{unified:'stop',raw:undefined},
      usage:{inputTokens:{total:10,noCache:10,cacheRead:0,cacheWrite:0},outputTokens:{total:5,text:5,reasoning:0}}}
  ])}});
  const chunks:string[]=[];
  const reply=await turn(session,{text:'What is in my cart?'},mcp,model,s=>chunks.push(s));
  assert.deepEqual(chunks,['Your cart ','is empty.']);
  assert.equal(reply.message,chunks.join(''));
  assert.deepEqual(trace,['view_cart']);
});

test('Genie clarifies in Hinglish and switches back to English',async t=>{
  const {send}=await setup(t);
  const ask=()=>mock(['clarify',{topic:'budget'}]);
  assert.equal((await send('Kuch sasta dikhao',ask())).message,'Budget kitna hai?');
  assert.equal((await send('Something affordable',ask())).message,'What is your spending limit?');
});

test('suggestions change at local meal boundaries',()=>{
  for(const [hour,meal] of [[5,'breakfast'],[11,'lunch'],[16,'snacks'],[19,'Dinner'],[23,'Late-night']] as const){
    assert(suggestions(hour)[0].includes(meal));
    assert.equal(suggestions(hour-1).length,3);
    assert.notDeepEqual(suggestions(hour),suggestions(hour-1));
  }
  assert.deepEqual(suggestions(0),suggestions(23));
});
