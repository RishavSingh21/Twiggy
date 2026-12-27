import {chromium} from 'playwright-core';
import {AxeBuilder} from '@axe-core/playwright';
import assert from 'node:assert/strict';
import type {Db} from '../../src/db.ts';

export async function checkUI(origin:string,executablePath:string,db:Db){
  const browser=await chromium.launch({executablePath,headless:true});
  try{
    const context=await browser.newContext({viewport:{width:375,height:812}});
    const page=await context.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror',e=>console.log(e.message));
    const violations=new Set<string>();
    async function audit(name:string){
      if(process.env.UI_SCREENSHOTS){
        await page.evaluate(()=>document.fonts.ready.then(()=>true));
        await page.screenshot({path:'screenshots/'+name+'.png',fullPage:true});
      }
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),name+' overflows');
      const result=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
      for(const v of result.violations)for(const node of v.nodes)violations.add(name+' '+v.id+' '+node.target+' '+node.failureSummary);
    }
    const button=(name:string|RegExp)=>page.getByRole('button',{name});
    await page.goto(origin+'/login');
    await audit('login');
    await page.getByText('Sign up').click();
    await page.getByLabel('Email').fill('mobile@example.org');
    await page.getByLabel('Password').fill('new-password');
    await audit('signup');
    await button('Sign up').click();
    await button(/View cart/).waitFor();
    await audit('chat');
    await page.setViewportSize({width:320,height:568});
    await audit('compact');
    await page.setViewportSize({width:1280,height:850});
    await audit('desktop-chat');
    await page.setViewportSize({width:375,height:812});
    await page.getByLabel('Edit profile').click();
    await page.getByLabel('Delivery address').fill('Test street');
    await page.getByLabel('Order budget').fill('1000');
    await page.getByLabel('peanut').check();
    await button('Save changes').click();
    await page.getByText(/Preferences saved/).waitFor();
    await button(/dark mode/).click();
    await audit('profile dark');
    const [user]=await db.query("SELECT id,address FROM users WHERE email='mobile@example.org'");
    assert.equal(user.address,'Test street');
    await db.query("UPDATE carts SET restaurant_id='R001' WHERE user_id=$1",[user.id]);
    await db.query("INSERT INTO cart_items VALUES($1,'D0001',1)",[user.id]);
    await page.getByText('Back to chat').click();
    await button(/View cart/).click();
    await button(/Increase/).click();
    await page.getByRole('dialog').getByText('₹686').first().waitFor();
    await page.getByRole('dialog').getByText('₹314 left in your budget').waitFor();
    await audit('sheet');
    await page.keyboard.press('Escape');
    assert(await button(/View cart/).evaluate(el=>document.activeElement===el));
    await button(/View cart/).click();
    await button('Review order').click();
    await button('Cancel').click();
    await page.getByText(/No order placed/).waitFor();
    await button(/View cart/).click();
    await button('Review order').click();
    await button('Approve').waitFor();
    await page.getByText('Test street, Bengaluru').waitFor();
    await page.getByText(/Estimated delivery in/).waitFor();
    await audit('preview');
    await button('Approve').click();
    await button('Cancel order').waitFor();
    await db.query("UPDATE orders SET placed_at=now()-interval '12 seconds' WHERE user_id=$1",[user.id]);
    await page.getByText('Restaurant accepted').waitFor();
    await audit('tracking');
    page.once('dialog',d=>d.accept());
    await button('Cancel order').click();
    await page.getByText('Order cancelled').waitFor();
    await page.setViewportSize({width:1280,height:850});
    await page.getByRole('complementary').waitFor();
    await audit('desktop');
    assert.deepEqual([...violations],[]);
  }finally{await browser.close();}
}
