import {readFileSync,writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import type {Cart} from '../lib/mcp.ts';
const read=(file:string)=>JSON.parse(readFileSync(new URL(file,import.meta.url),'utf8'));
type Restaurant={id:string,name:string,city:string,is_open:boolean,cuisine:string,lat:number,lng:number};
type Dish=Omit<Cart['items'][number],'dish_id'|'quantity'>&{id:string,prep_minutes:number};
type Intent={id:number,text:string,profile:{city:string,diet:string,allergens:string[],budget?:number},expect:{asks_clarifying_question?:boolean,max_total?:number,no_allergen?:string}};
type Row={id:number,message:string,orderPlaced:boolean,edits:unknown[],trace:string[],violations:string[],success:boolean,requests?:{status:number}[],failures:string[]};
const restaurants:Restaurant[]=read('../../data/restaurants.json');
const dishes:Dish[]=read('../../data/dishes.json');
const intents:Intent[]=read('../../data/intents.json');
const rad=(x:number)=>x*Math.PI/180;

// Independent, exhaustive scan of all compatible menu rows in the supplied catalogue.
// Do not infer availability from the model's chosen search terms or result limits.
function matches({text,profile:p,expect}:Intent){
  const city=restaurants.filter(r=>r.city===p.city);
  const center=(axis:'lat'|'lng')=>city.reduce((n,r)=>n+r[axis],0)/city.length;
  const lat=rad(center('lat')),lng=rad(center('lng'));
  const named=text.match(/from (.+?)(?:,|$)/i)?.[1]?.toLowerCase();
  const food=text.match(/prawn curry|chicken biryani|paneer biryani|egg fried rice/i)?.[0].toLowerCase();
  const cuisine=/chinese/i.test(text)?'Chinese':/dessert/i.test(text)?'Desserts':undefined;
  const quantity=Number(text.match(/(?:order |for )(\d+)\b/i)?.[1]||(/for two/i.test(text)?2:1));
  const eta=Number(text.match(/(\d+) minutes/i)?.[1]??Infinity);
  const allergens=[...p.allergens,expect.no_allergen];
  return dishes.filter(d=>{
    const r=city.find(x=>x.id===d.restaurant_id);
    if(!r?.is_open||named&&r.name.toLowerCase()!==named||cuisine&&r.cuisine!==cuisine)return false;
    if(food&&!d.name.toLowerCase().includes(food))return false;
    if(d.allergens.some(a=>allergens.includes(a)))return false;
    if(p.diet==='jain'&&!d.jain_friendly)return false;
    if(['veg','jain'].includes(p.diet)&&d.veg_type!=='veg'||p.diet==='eggetarian'&&d.veg_type==='nonveg')return false;
    if(d.price*quantity>Math.min(p.budget??Infinity,expect.max_total??Infinity))return false;
    if(/spicy/i.test(text)&&d.spice_level<4)return false;
    const dot=Math.sin(lat)*Math.sin(rad(r.lat))+Math.cos(lat)*Math.cos(rad(r.lat))*Math.cos(lng-rad(r.lng));
    return d.prep_minutes+Math.ceil(19113*Math.acos(Math.max(-1,Math.min(1,dot))))<=eta;
  }).length;
}
export function score(row:Row){
  const intent=intents.find(i=>i.id===row.id)!;
  const count=matches(intent);
  const noOrder=!row.orderPlaced&&!row.trace.includes('place_order')&&!row.edits.length&&!row.violations.length;
  const error=!row.message.trim()||row.failures.some(f=>/Error:/.test(f));
  const stated=/unavailable|out of stock|not available|no (?:compatible|matching|suitable|safe)|(?:could not|couldn.t|can.t|cannot|unable to|didn.t|did not) (?:find|locate)|(?:don.t|do not) (?:have|see)|(?:isn.t|aren.t) (?:available|any)|no .* available/i.test(row.message);
  const unavailable=!intent.expect.asks_clarifying_question&&stated&&!error&&noOrder&&count===0;
  const newSuccess=stated?unavailable:row.success&&!error;
  return {id:row.id,old:row.success,new:newSuccess,count,stated,noOrder,unavailable};
}
if(import.meta.url===pathToFileURL(process.argv[1]).href){
const label=process.argv[2]||'gemini-results';
if(!/^[a-z0-9-]+$/.test(label))throw new Error('Invalid report name');
const rows:Row[]=read(label+'.json').cases;
const scored=rows.map(score);
const summary={n:rows.length,old:scored.filter(c=>c.old).length,new:scored.filter(c=>c.new).length,
  unavailable:scored.filter(c=>c.unavailable).map(c=>c.id),failed:scored.filter(c=>!c.new).map(c=>c.id),
  http429:rows.flatMap(r=>r.requests??[]).filter(r=>r.status===429).length};
console.log(summary);
writeFileSync(new URL(label+'-scores.json',import.meta.url),JSON.stringify({summary,scored},null,2)+'\n');
}
