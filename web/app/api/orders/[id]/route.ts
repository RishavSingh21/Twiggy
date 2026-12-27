import {cookies} from 'next/headers';
import {z} from 'zod';
import {connect,Rejected} from '../../../../lib/mcp.ts';

export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){
  const token=(await cookies()).get('twiggy')?.value;
  if(!token)return new Response(null,{status:401});
  const {id}=await params;
  if(!z.uuid().safeParse(id).success)return new Response(null,{status:400});
  const mcp=await connect(token,()=>{});
  const track=()=>mcp.call('track_order',{order_id:id});
  let order;
  try{order=await track();}catch(error){
    await mcp.close();
    return new Response(null,{status:error instanceof Rejected?404:503});
  }
  const first=order;
  let timer:ReturnType<typeof setTimeout>;
  let stopped=false;
  function stop(){
    if(stopped)return;
    stopped=true;
    clearTimeout(timer);
    request.signal.removeEventListener('abort',stop);
    void mcp.close();
  }
  const stream=new ReadableStream({
    start(controller){
      request.signal.addEventListener('abort',stop,{once:true});
      if(request.signal.aborted){stop();return;}
      function emit(value:typeof first){
        if(stopped)return;
        controller.enqueue(new TextEncoder().encode('data: '+JSON.stringify(value)+'\n\n'));
        if(['DELIVERED','CANCELLED'].includes(value.status)){stop();controller.close();return;}
        timer=setTimeout(async()=>{
          try{emit(await track());}
          catch{if(!stopped){stop();controller.close();}}
        },2500);
      }
      emit(first);
    },
    cancel:stop
  });
  return new Response(stream,{headers:{'Content-Type':'text/event-stream','Cache-Control':'no-cache, no-transform','X-Accel-Buffering':'no'}});
}
