import {MockLanguageModelV4,convertArrayToReadableStream} from 'ai/test';

// A small deterministic tool planner for regression runs without a provider.
// Only reads the agent prompt. It has no access to expected outcomes or IDs.
export function offline(){
  let step=0;
  return new MockLanguageModelV4({doStream:async ({prompt})=>{
    const part=prompt.at(-1)?.content[0];
    if(!part||typeof part==='string'||part.type!=='text')throw new Error('Expected user text');
    const {request,results}=JSON.parse(part.text) as {request:string,results:{dish_id?:string,price:number}[][]};
    const text=request.toLowerCase();
    const quantity=Number(text.match(/\b(\d+)\s+(?:paneer|chicken|egg)/)?.[1]||(/for two/.test(text)?2:1));
    const dish=text.match(/chicken biryani|paneer biryani|egg fried rice|prawn curry|spice house \d+/)?.[0];
    const cuisine=text.includes('dessert')?'Desserts':text.includes('chinese')?'Chinese':undefined;
    const price=text.match(/under\s+(\d+)/)?.[1];
    const eta=text.match(/(\d+)\s+minutes/)?.[1];
    function plan():[string,object]{
      if(!dish&&!cuisine&&!/jain|veg|spicy|lunch|dinner/.test(text))
        return ['clarify',{topic:'food'}];
      if(!results.length)return ['search',{query:dish,cuisine,max_price:price?Number(price)/quantity:undefined,
        max_eta:eta?Number(eta):undefined,min_spice:text.includes('spicy')?4:undefined,veg:/vegetarian|jain/.test(text)||undefined}];
      const match=results.flat().filter(d=>d.dish_id).sort((a,b)=>a.price-b.price)[0];
      if(!match)return ['answer',{message:'I could not find a compatible dish for this request.'}];
      return ['edit',{operation:'add',dish_id:match.dish_id,quantity}];
    }
    const [toolName,input]=plan();
    return {stream:convertArrayToReadableStream([
      {type:'stream-start' as const,warnings:[]},
      {type:'tool-call' as const,toolName,toolCallId:String(++step),input:JSON.stringify(input)},
      {type:'finish' as const,finishReason:{unified:'tool-calls' as const,raw:undefined},
        usage:{inputTokens:{total:0,noCache:0,cacheRead:0,cacheWrite:0},outputTokens:{total:0,text:0,reasoning:0}}}
    ])};
  }});
}
