'use client';
import {useEffect,useRef,useState} from 'react';
import {Mic,Square,Volume2,VolumeX} from 'lucide-react';

type Listener={
  lang:string;
  start():void;
  abort():void;
  onresult?:(event:{results:ArrayLike<ArrayLike<{transcript:string}>>})=>void;
  onerror?:(event:{error:string})=>void;
  onend?:()=>void;
};
type Recognition=new()=>Listener;
function recognition(){
  const browser=window as Window & {SpeechRecognition?:Recognition,webkitSpeechRecognition?:Recognition};
  return browser.SpeechRecognition??browser.webkitSpeechRecognition;
}

export function useVoice(append:(text:string)=>void){
  const [mic,setMic]=useState(false),[audio,setAudio]=useState(false);
  const [listening,setListening]=useState(false),[spoken,setSpoken]=useState(false);
  const [notice,setNotice]=useState('');
  const current=useRef<Listener|null>(null),enabled=useRef(false);
  useEffect(()=>{
    setMic(typeof recognition()==='function');
    setAudio(!!window.speechSynthesis&&typeof window.SpeechSynthesisUtterance==='function');
    return ()=>{
      const listener=current.current;
      current.current=null;
      listener?.abort();
      if(enabled.current)window.speechSynthesis.cancel();
      enabled.current=false;
    };
  },[]);
  function stop(){
    const listener=current.current;
    current.current=null;
    listener?.abort();
    setListening(false);
    setNotice('');
    if(enabled.current)window.speechSynthesis.cancel();
  }
  function dictate(){
    stop();
    const Engine=recognition();
    if(listening||!Engine)return;
    try{
      const listener=new Engine();
      current.current=listener;
      listener.lang=navigator.language.startsWith('hi')?'hi-IN':'en-IN';
      listener.onresult=e=>{
        if(current.current!==listener)return;
        const words=e.results[0]?.[0]?.transcript.trim();
        if(words)append(words);
      };
      listener.onerror=e=>{
        if(current.current!==listener)return;
        stop();
        setNotice(e.error==='not-allowed'?'Allow microphone access or type your message.':'I missed that. Try again or type a message.');
      };
      listener.onend=()=>{
        if(current.current===listener){current.current=null;setListening(false);}
      };
      setListening(true);
      listener.start();
    }catch{stop();setNotice('The microphone is unavailable. You can still type.');}
  }
  function toggle(){
    stop();
    enabled.current=!enabled.current;
    setSpoken(enabled.current);
  }
  function speak(text:string){
    if(!enabled.current||!text)return;
    const failed=()=>setNotice('Audio unavailable. Read Genie’s reply above.');
    try{
      const reply=new SpeechSynthesisUtterance(text);
      reply.lang=/[\u0900-\u097f]/.test(text)?'hi-IN':'en-IN';
      reply.onerror=e=>{if(!['interrupted','canceled'].includes(e.error))failed();};
      window.speechSynthesis.speak(reply);
    }catch{failed();}
  }
  return {mic,audio,listening,spoken,notice,stop,dictate,toggle,speak};
}

export function VoiceButtons({voice,busy}:{voice:ReturnType<typeof useVoice>,busy:boolean}){
  return <>
    {voice.audio&&<button type="button" className="soft" aria-label="Spoken replies" title="Spoken replies"
      aria-pressed={voice.spoken} onClick={voice.toggle}>{voice.spoken?<Volume2/>:<VolumeX/>}</button>}
    {voice.mic&&<button type="button" className="soft" disabled={busy} aria-label={voice.listening?'Stop listening':'Dictate message'}
      aria-pressed={voice.listening} onClick={voice.dictate}>{voice.listening?<Square/>:<Mic/>}</button>}
  </>;
}
