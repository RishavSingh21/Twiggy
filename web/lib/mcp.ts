import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { z } from 'zod';

export const endpoint = () => process.env.TWIGGY_URL || 'http://127.0.0.1:3001';
const dish=z.object({dish_id:z.string(),restaurant_id:z.string(),restaurant_name:z.string(),
  name:z.string(),price:z.number(),rating:z.number(),spice_level:z.number(),eta_minutes:z.number(),
  allergens:z.array(z.string()),veg_type:z.string(),jain_friendly:z.boolean()});
const cart=z.object({items:z.array(dish.extend({quantity:z.number()})),total:z.number(),version:z.number()});
const order=z.object({order_id:z.uuid(),status:z.string(),total:z.number()});
const outputs={
  view_cart:cart, add_to_cart:cart,
  search_restaurants:z.object({restaurants:z.array(z.object({restaurant_id:z.string(),restaurant_name:z.string(),cuisine:z.string()}))}),
  get_menu:z.object({dishes:z.array(dish)}),
  preview_order:cart.extend({confirmation_id:z.uuid(),expires_at:z.string(),requires_second_confirmation:z.boolean()}),
  place_order:order,track_order:order,cancel_order:order
};
export type Cart=z.infer<typeof cart>;
export type Preview=z.infer<typeof outputs.preview_order>;
export class Rejected extends Error {}
export async function connect(token:string,trace:(name:string)=>void,base=endpoint(),onCart?:(snapshot:Cart)=>void){
  const client=new Client({name:'twiggy-genie',version:'1.0.0'});
  await client.connect(new StreamableHTTPClientTransport(new URL('/mcp',base),{
    requestInit:{headers:{Authorization:'Bearer '+token},redirect:'error'}
  }));
  return {
    close:()=>client.close(),
    async call<K extends keyof typeof outputs>(name:K,args:Record<string,unknown>={}){
      trace(name);
      const result=await client.callTool({name,arguments:args});
      if(result.isError){
        const error=z.array(z.object({text:z.string()})).safeParse(result.content);
        throw new Rejected(error.data?.[0]?.text || 'Request rejected');
      }
      if(onCart && ['add_to_cart','view_cart','preview_order'].includes(name))onCart(cart.parse(result.structuredContent));
      return outputs[name].parse(result.structuredContent) as z.infer<typeof outputs[K]>;
    }
  };
}
export type Commerce=Awaited<ReturnType<typeof connect>>;
