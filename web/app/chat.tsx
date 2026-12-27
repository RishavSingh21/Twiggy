'use client';
import {useEffect,useRef,useState} from 'react';
import {ArrowUp,ShoppingBag,Minus,Plus,X,Trash2,Flame,Timer,Utensils,Check,ReceiptText,Bike,MapPin} from 'lucide-react';
import {post,Busy,type Profile} from './ui';
import {useVoice,VoiceButtons} from './voice';
import {suggestions} from '../lib/suggestions';
import DishArt from './dish-art';
import Bowl from './bowl';
import type {Cart} from '../lib/mcp';
import type {Reply} from '../lib/agent';

const money=(v:number)=>'₹'+v.toLocaleString('en-IN');
const tools:Record<string,string>={view_cart:'Check cart',get_menu:'Read menu',search_restaurants:'Find restaurants',add_to_cart:'Update cart',preview_order:'Prepare preview',place_order:'Submit approval'};
const stages=['PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED'];
const labels=['Order placed','Restaurant accepted','In the kitchen','Out for delivery','Delivered'];
function Order({id}:{id:string}){
  const [status,set]=useState(''),[lost,offline]=useState(false),[busy,wait]=useState(false),[error,fail]=useState('');
  const done=status==='DELIVERED'||status==='CANCELLED';
  useEffect(()=>{
    if(done)return;
    const source=new EventSource('/api/orders/'+id);
    source.onmessage=e=>{offline(false);set(JSON.parse(e.data).status);};
    source.onerror=()=>offline(true);
    return ()=>source.close();
  },[id,done]);
  const index=stages.indexOf(status);
  async function cancel(){
    if(!window.confirm('Cancel this order?'))return;
    wait(true);fail('');
    try{set((await (await post({action:'cancel',order_id:id})).json()).status);}
    catch(e){fail((e as Error).message);}finally{wait(false);}
  }
  return <section className="tracking" aria-label="Order status">
    <div className="inline"><Bike/><b role="status">{status==='CANCELLED'?'Order cancelled':labels[index]||'Connecting to your order…'}</b><small>#{id.slice(0,6)}</small></div>
    {index>=0&&<small className="next-stage">{index===4?'Enjoy your meal!':'Next · '+labels[index+1]}</small>}
    {index>=0&&<progress max={5} value={index+1} aria-label="Delivery progress"/>}
    {lost&&!done&&<p role="alert">Live updates interrupted. <a href="/chat">Reconnect</a></p>}
    {index>=0&&index<2&&<button className="soft" disabled={busy} onClick={cancel}>{busy?'Cancelling…':'Cancel order'}</button>}
    {error&&<p role="alert">{error}</p>}
  </section>;
}
type Entry={id:string,user:string,text:string,trace:string[]};
function Trace({steps}:{steps:string[]}){
  if(!steps.length)return null;
  return <details><summary>{steps.length} tool {steps.length===1?'call':'calls'} · {tools[steps.at(-1)!]}</summary>
    <ol>{steps.map((s,i)=><li key={s+i}>{tools[s]} <code>{s}</code></li>)}</ol></details>;
}
type Preview=NonNullable<Reply['approval']>;
function Review({cart,approval,send,busy,profile}:{cart:Cart,approval:Preview,send:(s:string,preview?:boolean)=>void,busy:boolean,profile:Profile}){
  const [expired,set]=useState(false);
  useEffect(()=>{
    const timer=setTimeout(()=>set(true),Math.max(0,Date.parse(approval.expires)-Date.now()));
    return ()=>clearTimeout(timer);
  },[approval]);
  return <section className="review" aria-label="Order preview">
    <div className="eyebrow"><ReceiptText/> {approval.second?'Second approval · over ₹2,000':'Order preview'}</div>
    <h2>{cart.items[0]?.restaurant_name}</h2>
    <div className="delivery">
      <p><MapPin size={17}/>{[profile.address,profile.city].filter(Boolean).join(', ')}</p>
      <p><Timer size={17}/>Estimated delivery in {Math.max(...cart.items.map(i=>i.eta_minutes))} min</p>
    </div>
    {cart.items.map(i=><div className="row" key={i.dish_id}><span>{i.quantity} × {i.name}</span><b>{money(i.quantity*i.price)}</b></div>)}
    <div className="row total"><strong>Total</strong><strong>{money(cart.total)}</strong></div>
    {expired?<><p role="status">This preview has expired.</p><button disabled={busy} onClick={()=>send('Review my cart',true)}>Refresh preview</button></>:<div className="wrap">
      <button disabled={busy} onClick={()=>send('yes')}><Check/>{approval.second?'Approve again':'Approve'}</button>
      <button className="soft" disabled={busy} onClick={()=>send('no')}>Cancel</button>
    </div>}
  </section>;
}
export default function Chat({profile}:{profile:Profile}){
  const [cart,update]=useState(profile.cart),[orders,track]=useState(profile.orders),[approval,approve]=useState<Preview>();
  const [messages,history]=useState<Entry[]>([]),[text,type]=useState(''),[busy,wait]=useState(''),[error,fail]=useState('');
  const dialog=useRef<HTMLDialogElement>(null),bottom=useRef<HTMLDivElement>(null),input=useRef<HTMLInputElement>(null);
  const voice=useVoice(words=>{
    type(draft=>[draft,words].filter(Boolean).join(' ').slice(0,1500));
    input.current?.focus();
  });
  const [hour,setHour]=useState<number>();
  useEffect(()=>{
    const refresh=()=>setHour(new Date().getHours());
    refresh();
    const timer=setInterval(refresh,60000);
    return ()=>clearInterval(timer);
  },[]);
  function startDraft(){
    dialog.current?.close();
    if(!text)type('Show me dosa');
    input.current?.focus();
  }
  function submitDraft(){
    if(approval&&/^yes$/i.test(text.trim())){
      voice.stop();
      fail('Use the Approve button on your order preview to continue.');
      return;
    }
    void send(text);
  }
  const count=cart.items.reduce((n,i)=>n+i.quantity,0);
  useEffect(()=>{
    if(!messages.length)return;
    const end=bottom.current;
    const viewport=end?.parentElement;
    if(!viewport)return;
    const follow=()=>{viewport.scrollTop=viewport.scrollHeight;};
    follow();
    const observer=new ResizeObserver(follow);
    observer.observe(viewport);
    return ()=>observer.disconnect();
  },[messages,approval]);
  useEffect(()=>{
    const desktop=matchMedia('(min-width: 900px)');
    const close=()=>{if(desktop.matches)dialog.current?.close();};
    desktop.addEventListener('change',close);
    return ()=>desktop.removeEventListener('change',close);
  },[]);
  async function quantity(dish_id:string,quantity:number){
    if(busy)return;
    wait('cart');fail('');approve(undefined);
    try{update(await (await post({action:'quantity',dish_id,quantity})).json());}
    catch(e){fail((e as Error).message);}finally{wait('');}
  }
  async function send(value:string,preview=false){
    if(busy||!value.trim())return;
    voice.stop();
    dialog.current?.close();
    wait('chat');fail('');type('');approve(undefined);
    const entry:Entry={id:crypto.randomUUID(),user:value,text:'',trace:[]};
    history(list=>[...list,entry]);
    function paint(){const next={...entry};history(list=>[...list.slice(0,-1),next]);}
    try{
      let reply:Reply|undefined;
      if(preview){
        entry.trace=['preview_order'];paint();
        reply=await (await post({action:'preview'})).json();
      }else{
        const r=await post({action:'chat',text:value,ref:approval?.ref});
        const reader=r.body!.pipeThrough(new TextDecoderStream()).getReader();
        let rest='';
        while(true){
          const part=await reader.read();
          if(part.done)break;
          const lines=(rest+part.value).split('\n');rest=lines.pop()!;
          for(const line of lines){
            const event=JSON.parse(line);
            if(event.error)throw new Error(event.error);
            if(event.tool){entry.trace=[...entry.trace,event.tool];paint();}
            if(event.delta){entry.text+=event.delta;paint();}
            if(event.reply)reply=event.reply;
          }
        }
      }
      if(!reply)throw new Error('Reply interrupted. Refresh to check your cart.');
      entry.text=reply.message;paint();
      voice.speak(reply.message);
      update(reply.cart);approve(reply.approval);
      if(reply.orderId)track(list=>[{id:reply!.orderId!},...list]);
    }catch(e){fail((e as Error).message);}
    finally{wait('');}
  }
  const warning=error&&<div role="alert">{error==='Failed to fetch'?'We lost the connection. Refresh to check your cart before trying again.':error} <a href="/chat">Refresh</a></div>;
  const panel=<>
    <div className="row"><h2 className="inline"><ShoppingBag/>Your cart ({count})</h2>
      <button className="icon mobile" aria-label="Close cart" onClick={()=>dialog.current?.close()}><X/></button></div>
    {!count?<div className="empty"><DishArt name="dosa"/>
        <h3>What sounds good?</h3>
        <p>Ask Genie for a dish, then adjust portions here.</p>
        <button type="button" className="soft" onClick={startDraft}>
          {text?'Continue your message':'Try “Show me dosa”'}
        </button></div>:<>
      <h3>{cart.items[0]?.restaurant_name}</h3>
      {cart.items.map(i=><div className="line" key={i.dish_id}>
        <div className="row"><b className="dish"><DishArt name={i.name}/>{i.name}</b><b>{money(i.price*i.quantity)}</b></div>
        <div className="row"><small>{i.eta_minutes} min · Spice {i.spice_level}/5</small>
        <div className="stepper"><button aria-label={(i.quantity===1?'Remove ':'Decrease ')+i.name} disabled={!!busy} onClick={()=>quantity(i.dish_id,i.quantity-1)}>{i.quantity===1?<Trash2/>:<Minus/>}</button>
        {i.quantity}<button aria-label={'Increase '+i.name} disabled={!!busy||i.quantity===50} onClick={()=>quantity(i.dish_id,i.quantity+1)}><Plus/></button></div></div>
      </div>)}
      <div className="row total" role="status" aria-atomic="true"><b>Total</b><strong>{money(cart.total)}</strong></div>
      {profile.budget!=null&&<p className="remaining">{cart.total>profile.budget?money(cart.total-profile.budget)+' over your budget':money(profile.budget-cart.total)+' left in your budget'}</p>}
      <button className="wide" disabled={!!busy} onClick={()=>send('Review my cart',true)}>{busy==='cart'?<Busy label="Updating…"/>:'Review order'}</button>
    </>}
  </>;
  return <div className="workspace">
    <section className="conversation" aria-label="Genie chat">
      {!!orders.length&&<div className="orders">{orders.map(o=><Order key={o.id} id={o.id}/>)}</div>}
      <div className={messages.length?"scroll":"scroll welcome"}>
        {!!messages.length&&<h1 className="mini">✦ Genie</h1>}
        {!messages.length&&<div className="intro">
          <Bowl/><h1>What’s cooking?</h1>
          <p>Tell Genie what you’re craving in English or Hinglish. I’ll check your budget, diet and delivery time.</p>
          <div className="suggestions">{hour!==undefined&&suggestions(hour).map(label=>{
            const Icon=/minute|min\b/.test(label)?Timer:/spicy|chatpata/i.test(label)?Flame:Utensils;
            return <button className="suggest" key={label} onClick={()=>send(label)}><Icon/>{label}</button>;
          })}</div>
        </div>}
        <div role="log" aria-label="Messages" aria-busy={busy==='chat'}>
          {messages.map(m=><div key={m.id} className="exchange"><p className="mine">{m.user}</p><Trace steps={m.trace}/>
            {m.text&&<div className="reply"><b>✦ Genie</b><p>{m.text}</p></div>}</div>)}
        </div>
        {busy==='chat'&&<Busy label="Genie is working…"/>}
        {approval&&<Review key={approval.ref} cart={cart} approval={approval} send={send} busy={!!busy} profile={profile}/>}
        <div ref={bottom}/>
      </div>
      {warning}
      {(voice.listening||voice.notice)&&<div role="status" className="voice-note">{voice.listening?'Listening… Review your message before sending.':voice.notice}</div>}
      <form className="composer" onSubmit={e=>{e.preventDefault();submitDraft();}}>
        <input ref={input} aria-label="Message Genie" placeholder="Ask Genie…" value={text} onChange={e=>type(e.target.value)} maxLength={1500}/>
        <VoiceButtons voice={voice} busy={!!busy}/>
        <button aria-label="Send message" disabled={!!busy||!text.trim()}><ArrowUp/></button>
      </form>
      <button className="mobile bag" onClick={()=>dialog.current?.showModal()}><ShoppingBag/>View cart ({count})<b>{money(cart.total)}</b></button>
    </section>
    <aside aria-label="Shopping cart">{panel}</aside>
    <dialog aria-label="Shopping cart" ref={dialog}>{panel}{warning}</dialog>
  </div>;
}
