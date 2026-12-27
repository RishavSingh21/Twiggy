'use client';
import {useEffect,useState,type FormEvent} from 'react';
import {Moon,Sun,MapPin,CircleUserRound,ArrowLeft,LogOut,LoaderCircle} from 'lucide-react';
import Bowl from './bowl';
import Chat from './chat';
import type {Cart} from '../lib/mcp';

export type Profile={email:string,city:string,address:string,diet:string,allergens:string[],budget:number|null,cart:Cart,orders:{id:string}[]};
export async function post(command:object){
  const r=await fetch('/api/genie',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(command)});
  if(!r.ok){
    if(r.status===401&&location.pathname!=='/login')location.assign('/login');
    throw new Error((await r.json().catch(()=>({}))).error||'Service unavailable. Please try again.');
  }
  return r;
}
export function Busy({label}:{label:string}){return <span role="status" className="inline"><LoaderCircle className="spin"/>{label}</span>}
function Theme(){
  const [dark,set]=useState(false);
  useEffect(()=>set(document.documentElement.dataset.theme==='dark'),[]);
  return <button type="button" className="icon" aria-label={dark?'Switch to light mode':'Switch to dark mode'} onClick={()=>{
    const theme=dark?'light':'dark';
    document.documentElement.dataset.theme=theme;
    set(!dark);localStorage.theme=theme;
  }}>{dark?<Sun/>:<Moon/>}</button>;
}
function Choices({profile:p}:{profile?:Profile}){
  return <>
    <div className="pair">
      <label>City<select name="city" defaultValue={p?.city}>{['Bengaluru','Chennai','Delhi','Hyderabad','Mumbai','Pune'].map(x=><option key={x}>{x}</option>)}</select></label>
      <label>Diet<select name="diet" defaultValue={p?.diet}>{Object.entries({veg:'Vegetarian',jain:'Jain',eggetarian:'Eggetarian',nonveg:'Non-vegetarian'}).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
    </div>
    <label>Delivery address<input autoComplete="street-address" name="address" maxLength={300} defaultValue={p?.address} placeholder="Flat, street and neighbourhood"/></label>
    <label>Order budget in ₹ (optional)<input name="budget" type="number" min={1} max={2147483647} inputMode="numeric" defaultValue={p?.budget??''} placeholder="No spending limit"/></label>
    <fieldset><legend>Allergens to avoid</legend><div className="wrap">{['peanut','tree_nut','dairy','egg','gluten','soy','shellfish'].map(a=><label key={a} className="chip">
      <input name="allergen" value={a} type="checkbox" defaultChecked={p?.allergens.includes(a)}/>{a.replace('_',' ')}
    </label>)}</div></fieldset>
  </>;
}
export default function App({screen}:{screen:string}){
  const [p,set]=useState<Profile>(),[error,fail]=useState(''),[busy,wait]=useState(false),[saved,save]=useState(false);
  const login=screen==='login',profile=screen==='profile',chat=screen==='chat',signed=profile||chat;
  async function load(){
    fail('');
    try{set(await (await post({action:'init'})).json());}catch(e){fail((e as Error).message);}
  }
  useEffect(()=>{if(signed)void load();},[signed]);
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();wait(true);fail('');save(false);
    const form=new FormData(e.currentTarget);
    try{
      await post({action:screen,email:form.get('email'),password:form.get('password'),profile:login?undefined:{
        address:form.get('address'),diet:form.get('diet'),city:form.get('city'),budget:Number(form.get('budget'))||undefined,allergens:form.getAll('allergen')}});
      if(profile)save(true);else location.assign('/chat');
    }catch(e){fail((e as Error).message);}finally{wait(false);}
  }
  return <>
    <a className="skip" href="#main">Skip to content</a>
    <header><nav aria-label="Main">
      <a className="brand" href={signed?'/chat':'/'}>twiggy<span>✦</span></a>
      {p&&<a className="location" href="/profile"><MapPin size={17}/>{p.city}</a>}
      <Theme/>
      {chat&&<a className="icon" aria-label="Edit profile" href="/profile"><CircleUserRound/></a>}
      {profile&&<button className="icon" aria-label="Sign out" onClick={async()=>{try{await post({action:'logout'});location.assign('/login');}catch{fail('Could not sign out. Try again.');}}}><LogOut/></button>}
    </nav></header>
    <main id="main">
    {signed&&!p?<div className="center">{error?<><p role="alert">{error}</p><button onClick={load}>Try again</button></>:<Busy label="Loading your preferences…"/>}</div>:
      chat&&p?<Chat profile={p}/>:<section className="auth">
        <div className="poster"><Bowl/><h2>{profile?'Your plate, your way.':'Good food. Great mood.'}</h2><p>Tell Genie what you’re craving. Check the cart before you commit.</p></div>
        <form className="account" onSubmit={submit} onChange={()=>save(false)}>
          {profile&&<a href="/chat" className="inline"><ArrowLeft/>Back to chat</a>}
          <h1>{profile?'Your profile':login?'Welcome back':'Create an account'}</h1>
          {profile?<p>{p?.email}</p>:<>
            <label>Email<input type="email" name="email" autoComplete="email" required/></label>
            <label>Password<input type="password" name="password" autoComplete={login?'current-password':'new-password'} minLength={8} maxLength={128} required placeholder="At least 8 characters"/></label>
          </>}
          {!login&&<Choices profile={p}/>}
          {error&&<p role="alert">{error}</p>}
          {saved&&<p role="status">Preferences saved. Review your cart again before ordering.</p>}
          <button disabled={busy}>{busy?<Busy label="Please wait…"/>:profile?'Save changes':login?'Log in':'Sign up'}</button>
          {!profile&&<div className="foot">{login?'New here? ':'Already have an account? '}<a href={login?'/signup':'/login'}>{login?'Sign up':'Log in'}</a></div>}
        </form>
      </section>}
    </main>
  </>;
}
