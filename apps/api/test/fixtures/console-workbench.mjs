import assert from 'node:assert/strict';

export async function checkWorkbench(uiBase,cookie,{updates}){
 const {chromium}=await import('playwright');
 const browser=await chromium.launch({headless:true});
 try{
  const context=await browser.newContext({viewport:{width:1440,height:960}});
  const i=cookie.indexOf('=');
  await context.addCookies([{name:cookie.slice(0,i),value:cookie.slice(i+1),url:uiBase,httpOnly:true,sameSite:'Lax'}]);
  const page=await context.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  const ready=()=>page.waitForFunction(()=>document.querySelector('#__nuxt')?.__vue_app__?.config.globalProperties.$nuxt?.isHydrating===false);
  const menu=page.locator('a.qisvc-console-sidebar-link[href="/admin"]');
  const title='工作台 · 总后台 · QiCore';
  const assertWorkbench=async response=>{
   assert.equal(response.status(),200);
   const html=await response.text();
   assert.equal(html.match(/<title>(.*?)<\/title>/)?.[1],title);
   const icon=html.match(/<link[^>]+rel="icon"[^>]+href="([^"]+)"/)?.[1];
   assert.ok(icon);
   await ready();
   assert.equal(await page.title(),title);
   assert.equal(await page.locator('link[rel="icon"]').first().getAttribute('href'),icon);
   await menu.first().waitFor();
   assert.equal(await menu.first().innerText(),'工作台');
   assert.equal(await menu.first().getAttribute('aria-current'),'page');
   assert.equal((await page.locator('a.qisvc-console-sidebar-link[href="/admin/updates"]').count())>0,updates);
  };
  await assertWorkbench(await page.goto(uiBase+'/admin'));
  await assertWorkbench(await page.reload());
  await page.goto(uiBase+'/admin/storage');await ready();
  await menu.first().click();
  await page.waitForURL(uiBase+'/admin');
  await page.waitForFunction(expected=>document.title===expected,title);
  assert.deepEqual(errors,[]);
 }finally{await browser.close()}
}
