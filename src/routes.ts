import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Express } from 'express';
import { rateLimit } from 'express-rate-limit';
import { requireUser } from './auth.ts';
import type { Db } from './db.ts';
import { CommerceError, run, tools, type Action } from './commerce.ts';

export function registerCommerce(app:Express,db:Db) {
  const auth = requireUser(db);
  const paths: Record<Action,['get'|'post',string]> = {
    search_restaurants:['post','/api/restaurants/search'],
    get_menu:['post','/api/menu'],
    add_to_cart:['post','/api/cart/items'],
    view_cart:['get','/api/cart'],
    preview_order:['post','/api/orders/preview'],
    place_order:['post','/api/orders'],
    track_order:['get','/api/orders/:order_id'],
    cancel_order:['post','/api/orders/:order_id/cancel']
  };
  const names = Object.keys(paths) as Action[];
  for (const name of names) {
    const [method,path] = paths[name];
    app[method](path,auth,async (req,res)=>{
      const args = tools[name].input.parse(path.includes(':order_id') ? req.params : req.body ?? {});
      res.json(await run(db,res.locals.userId,name,args));
    });
  }
  app.post('/mcp',rateLimit({windowMs:60000,limit:300}),auth,async (req,res)=>{
    const server = new McpServer({name:'twiggy',version:'1.0.0'});
    const transport = new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
    res.once('close',()=>{ void server.close(); });
    for (const name of names) {
      const {description,input,output} = tools[name];
      server.registerTool(name,{description,inputSchema:input,outputSchema:output},async (args:unknown)=>{
        try {
          const value = await run(db,res.locals.userId,name,args);
          return {content:[{type:'text' as const,text:JSON.stringify(value)}],structuredContent:value};
        } catch (error) {
          if (!(error instanceof CommerceError)) {
            console.error(error);
            return {isError:true,content:[{type:'text' as const,text:'Commerce service error'}]};
          }
          return {isError:true,content:[{type:'text' as const,text:error.message}]};
        }
      });
    }
    await server.connect(transport);
    await transport.handleRequest(req,res,req.body);
  });
  app.all('/mcp',(_req,res)=>void res.set('Allow','POST').sendStatus(405));
}
