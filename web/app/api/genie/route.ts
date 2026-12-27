import {cookies} from 'next/headers';
import {createHash} from 'node:crypto';
import {google} from '@ai-sdk/google';
import {z} from 'zod';
import {connect,endpoint,Rejected} from '../../../lib/mcp.ts';
import {turn,present,type Session} from '../../../lib/agent.ts';

type State=Session & {busy:boolean,seen:number};
const sessions=new Map<string,State>();
const key=(token:string)=>createHash('sha256').update(token).digest('hex');
const fail=(message:string,status=400)=>Response.json({error:message},{status});
const auth=z.object({action:z.enum(['login','signup']),email:z.email(),password:z.string().min(8).max(128),
  profile:z.object({city:z.string(),diet:z.string(),allergens:z.array(z.string()),budget:z.int().positive().optional(),address:z.string()}).optional()});
const chat=z.object({action:z.literal('chat'),text:z.string().trim().min(1).max(1500),ref:z.uuid().optional()}).strict();

export async function POST(req:Request){
  const origin=req.headers.get('origin');
  if(!origin || new URL(origin).host!==req.headers.get('host') || !req.headers.get('content-type')?.startsWith('application/json'))
    return fail('Invalid origin',403);
  const body=await req.json().catch(()=>null);
  const jar=await cookies();
  const token=jar.get('twiggy')?.value;
  if(body?.action==='logout'){
    if(token) sessions.delete(key(token));
    jar.delete('twiggy');
    return Response.json({});
  }
  if(body?.action==='login'||body?.action==='signup'){
    const parsed=auth.safeParse(body);
    if(!parsed.success) return fail('Enter a valid email and a password of at least 8 characters.');
    const {action,...credentials}=parsed.data;
    const response=await fetch(endpoint()+'/api/auth/'+action,{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(credentials),redirect:'error'});
    if(!response.ok) return fail(action==='login'?'Sign-in failed. Check your credentials.':'Check your details or use another email.',response.status);
    const data=z.object({token:z.string()}).parse(await response.json());
    jar.set('twiggy',data.token,{httpOnly:true,sameSite:'strict',secure:process.env.NODE_ENV==='production',path:'/',maxAge:2592000});
    return Response.json({});
  }
  if(!token) return fail('Sign in to continue.',401);
  const profile=await fetch(endpoint()+'/api/profile',{headers:{Authorization:'Bearer '+token},cache:'no-store',redirect:'error'});
  if(!profile.ok) return fail('Please sign in again.',401);
  if(body?.action==='init'){
    const data=await profile.json();
    const orders=await fetch(endpoint()+'/api/orders',{headers:{Authorization:'Bearer '+token},cache:'no-store',redirect:'error'});
    if(!orders.ok)return fail('Could not load orders.',502);
    const mcp=await connect(token,()=>{});
    try{return Response.json({...data,orders:await orders.json(),cart:await mcp.call('view_cart')});}finally{await mcp.close();}
  }
  const input=z.union([chat,z.object({action:z.literal('profile'),profile:auth.shape.profile.unwrap()}),
    z.object({action:z.literal('quantity'),dish_id:z.string().regex(/^D\d{4}$/),quantity:z.int().min(0).max(50)}),
    z.object({action:z.literal('preview')}),z.object({action:z.literal('cancel'),order_id:z.uuid()})]).safeParse(body);
  if(!input.success) return fail('Check your input and try again.');
  const now=Date.now();
  for(const [id,s] of sessions) if(!s.busy && now-s.seen>1800000) sessions.delete(id);
  const id=key(token);
  const state:State=sessions.get(id) || {history:[],busy:false,seen:now};
  if(state.busy) return fail('Wait for the current reply.',409);
  state.busy=true;
  state.seen=now;
  sessions.set(id,state);
  const command=input.data;
  if(command.action!=='chat'){
    try{
      if(command.action==='profile'){
        const old=await profile.json();
        const coordinates=old.address===command.profile.address && old.city===command.profile.city?{lat:old.lat,lng:old.lng}:{};
        const saved=await fetch(endpoint()+'/api/profile',{method:'PUT',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
          body:JSON.stringify({...command.profile,...coordinates}),redirect:'error'});
        if(!saved.ok)return fail('Check your profile details.');
        delete state.pending;
        state.history=[];
        return Response.json(await saved.json());
      }
      const mcp=await connect(token,()=>{});
      try{
        if(command.action==='cancel')return Response.json(await mcp.call('cancel_order',{order_id:command.order_id}));
        delete state.pending;
        if(command.action==='preview')return Response.json(present(state,await mcp.call('preview_order')));
        return Response.json(await mcp.call('add_to_cart',{dish_id:command.dish_id,quantity:command.quantity,mode:'set'}));
      }finally{await mcp.close();}
    }catch(e){return fail(e instanceof Rejected?e.message:'Could not update. Try again.',409);}
    finally{state.busy=false;}
  }
  const stream=new ReadableStream({
    async start(controller){
      const send=(event:unknown)=>controller.enqueue(new TextEncoder().encode(JSON.stringify(event)+'\n'));
      try{
        const mcp=await connect(token,tool=>send({tool}));
        try{
          const reply=await turn(state,command,mcp,google(process.env.GEMINI_MODEL || 'gemini-3.5-flash'),delta=>send({delta}));
          send({reply});
        }finally{await mcp.close();}
      }catch{
        if(!req.signal.aborted) send({error:process.env.GOOGLE_GENERATIVE_AI_API_KEY?
          'Genie could not finish. Refresh to check your cart before retrying.':'Set GOOGLE_GENERATIVE_AI_API_KEY in web/.env.local.'});
      }finally{
        state.busy=false;
        if(!req.signal.aborted) controller.close();
      }
    }
  });
  return new Response(stream,{headers:{'Content-Type':'application/x-ndjson','Cache-Control':'no-store'}});
}
