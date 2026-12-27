import assert from 'node:assert/strict';
import type {TestContext} from 'node:test';
import {chromium,type Page} from 'playwright-core';
import {connect} from '../lib/mcp.ts';
import type {Db} from '../../src/db.ts';

export async function checkoutTests(t:TestContext,origin:string,api:string,executablePath:string,db:Db){
  const browser=await chromium.launch({executablePath});
  const button=(page:Page,name:string|RegExp)=>page.getByRole('button',{name,exact:typeof name==='string'});
  async function scenario(name:string,run:(page:Page,orders:()=>Promise<number>,seedCart:(dish:string,quantity:number)=>Promise<void>)=>Promise<void>){
    await t.test(name,async test=>{
      const context=await browser.newContext({viewport:{width:390,height:844}});
      test.after(()=>context.close());
      const page=await context.newPage();
      page.setDefaultTimeout(8000);
      const email=crypto.randomUUID()+'@example.org';
      await page.goto(origin+'/signup');
      await page.getByLabel('Email').fill(email);
      await page.getByLabel('Password').fill('test-password');
      await button(page,'Sign up').click();
      await button(page,/View cart/).waitFor();
      const cookie=(await context.cookies()).find(c=>c.name==='twiggy');
      assert(cookie?.httpOnly);
      const orders=async()=>Number((await db.query('SELECT count(*) n FROM orders o JOIN users u ON u.id=o.user_id WHERE u.email=$1',[email]))[0].n);
      async function seedCart(dish_id:string,quantity:number){
        const mcp=await connect(cookie!.value,()=>{},api);
        try{await mcp.call('add_to_cart',{dish_id,quantity});}finally{await mcp.close();}
        await page.reload();
        await button(page,/View cart/).click();
      }
      await run(page,orders,seedCart);
    });
  }
  try{
    await scenario('signup creates an authenticated empty account',async(page,orders)=>{
      assert.equal(new URL(page.url()).pathname,'/chat');
      assert.equal(await orders(),0);
      assert(!await page.evaluate(()=>document.cookie.includes('twiggy=')));
    });
    await scenario('unsupported speech controls are hidden',async page=>{
      await page.addInitScript(()=>{
        for(const key of ['SpeechRecognition','webkitSpeechRecognition','speechSynthesis']){
          Object.defineProperty(window,key,{value:undefined});
        }
      });
      await page.reload();
      await button(page,/View cart/).waitFor();
      assert.equal(await button(page,'Dictate message').count(),0);
      assert.equal(await button(page,'Spoken replies').count(),0);
      assert.equal(await page.locator('.suggest').count(),3);
      await button(page,/View cart/).click();
      await button(page,/Try .*Show me dosa/).click();
      const draft=page.getByLabel('Message Genie');
      assert.equal(await draft.inputValue(),'Show me dosa');
      await draft.fill('My own draft');
      await button(page,/View cart/).click();
      await button(page,'Continue your message').click();
      assert.equal(await draft.inputValue(),'My own draft');
    });
    await scenario('dictation only fills a draft, even on a pending preview',async(page,orders,seed)=>{
      await page.addInitScript(()=>{
        Object.assign(window,{
          SpeechRecognition:class {
            onresult!:(event:unknown)=>void;
            onend!:()=>void;
            start(){this.onresult({results:[[{transcript:'yes'}]]});this.onend();}
            abort(){}
          }
        });
        window.speechSynthesis.speak=utterance=>{document.body.dataset.spoken=utterance.text;};
      });
      await seed('D0001',1);
      await button(page,'Close cart').click();
      await button(page,'Spoken replies').click();
      await button(page,/View cart/).click();
      await button(page,'Review order').click();
      await button(page,'Approve').waitFor();
      assert.match(await page.locator('body').getAttribute('data-spoken')||'',/Review your order/);
      await button(page,'Dictate message').click();
      assert.equal(await page.getByLabel('Message Genie').inputValue(),'yes');
      await button(page,'Send message').click();
      await page.getByRole('alert').filter({hasText:/Use the Approve button/}).waitFor();
      assert.equal(await orders(),0);
      await button(page,'Approve').click();
      await button(page,'Cancel order').waitFor();
      assert.equal(await orders(),1);
    });
    await scenario('approve a preview and see the order in tracking',async(page,orders,seed)=>{
      await seed('D0001',1);
      await button(page,'Review order').click();
      await button(page,'Approve').waitFor();
      assert.equal(await orders(),0);
      await button(page,'Approve').click();
      await button(page,'Cancel order').waitFor();
      assert.equal(await orders(),1);
    });
    await scenario('rejecting the preview invalidates yes and keeps the cart',async(page,orders,seed)=>{
      await seed('D0001',1);
      await button(page,'Review order').click();
      await button(page,'Cancel').click();
      await page.getByText(/No order placed/).waitFor();
      await page.getByLabel('Message Genie').fill('yes');
      await button(page,'Send message').click();
      await page.getByText(/no longer active/).waitFor();
      await button(page,/View cart \(1\)/).waitFor();
      assert.equal(await orders(),0);
    });
    await scenario('gluten allergy blocks both a new addition and preview of existing upma',async(page,orders,seed)=>{
      await seed('D0003',1);
      await page.keyboard.press('Escape');
      await page.getByLabel('Edit profile').click();
      await page.getByLabel('gluten').check();
      await button(page,'Save changes').click();
      await page.getByText(/Preferences saved/).waitFor();
      await page.getByText('Back to chat').click();
      await button(page,/View cart/).click();
      await button(page,/Increase/).click();
      await page.getByRole('dialog').getByText(/allergen conflict/).waitFor();
      await button(page,'Review order').click();
      await page.getByRole('alert').filter({hasText:/allergen conflict/}).waitFor();
      assert.equal(await button(page,'Approve').count(),0);
      assert.equal(await orders(),0);
    });
    await scenario('₹2,058 requires two separate approvals',async(page,orders,seed)=>{
      await seed('D0001',6);
      await button(page,'Review order').click();
      await button(page,'Approve').click();
      await button(page,'Approve again').waitFor();
      assert.equal(await orders(),0);
      await button(page,'Approve again').click();
      await button(page,'Cancel order').waitFor();
      assert.equal(await orders(),1);
    });
  }finally{await browser.close();}
}
