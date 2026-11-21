import assert from 'node:assert/strict';
import {join} from 'node:path';

export async function verifyStorageHost({base,uiBase,cookie,tenantCookie,evidence}){
 for(const [path,credential,title] of [['/admin/storage',cookie,'存储设置 · 总后台 · QiCore'],['/tenant/storage',tenantCookie,'存储设置 · 租户后台 · QiCore']]){
  const response=await fetch(uiBase+path,{headers:{cookie:credential}});assert.equal(response.status,200,path);const html=await response.text();
  assert.equal(html.match(/<title>(.*?)<\/title>/)?.[1],title);
  if(path==='/admin/storage')assert.ok(html.includes('存储说明'));
  else {assert.ok(html.includes('使用平台统一存储'));assert.ok(html.includes('由平台统一维护，本站无需配置'));assert.doesNotMatch(html,/存储说明|站点 ID：/)}
  assert.doesNotMatch(html,/启用此服务商|存储设置读取失败/);
 }
 const site=await fetch(base+'/api/v1/admin/tenants/retained/storage',{headers:{cookie:tenantCookie,'x-console-portal':'tenant'}});assert.equal(site.status,200);
 const value=(await site.json()).data;assert.equal(value.siteId,'retained');assert.equal(value.inherited,true);assert.equal(value.providers.length,0);assert.equal(value.canWrite,false);
 if(process.env.TEST_STORAGE_BROWSER!=='1')return;
 const {chromium}=await import('playwright'),browser=await chromium.launch({headless:true,channel:process.env.TEST_BROWSER_CHANNEL||undefined});
 try{
  const context=await browser.newContext({viewport:{width:1440,height:1000}});
  await context.addCookies([cookie,tenantCookie].map(item=>{const index=item.indexOf('=');return{name:item.slice(0,index),value:item.slice(index+1),url:uiBase,httpOnly:true,sameSite:'Lax'}}));
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  const hydrated=()=>page.waitForFunction(()=>document.querySelector('#__nuxt')?.__vue_app__?.config.globalProperties.$nuxt?.isHydrating===false);
  await page.goto(uiBase+'/admin/storage');await hydrated();await page.getByRole('heading',{name:'存储设置',exact:true}).waitFor();
  assert.equal(await page.title(),'存储设置 · 总后台 · QiCore');assert.equal(await page.getByText('已启用',{exact:true}).count(),1);
  await page.screenshot({path:join(evidence,'storage-platform.png'),fullPage:true});
  await page.getByRole('row').filter({hasText:'七牛 Kodo'}).getByRole('button',{name:'设置',exact:true}).click();
  await page.getByRole('dialog').waitFor();assert.equal(await page.getByRole('switch').count(),0);await page.getByText('资源域名',{exact:true}).waitFor();
  await page.getByRole('dialog').evaluate(async el=>{await Promise.all(el.getAnimations({subtree:true}).map(animation=>animation.finished.catch(()=>{})))});
  const drawer=await page.getByRole('dialog').boundingBox();assert.ok(drawer.x>=0&&drawer.x+drawer.width<=1440);
  await page.screenshot({path:join(evidence,'storage-cloud-drawer.png'),fullPage:true});await page.keyboard.press('Escape');
  await page.goto(uiBase+'/tenant/workbench');await hydrated();await page.getByRole('button',{name:'系统设置',exact:true}).click();await page.locator('a[href="/tenant/storage"]').click();
  await page.getByText('使用平台统一存储',{exact:true}).waitFor();assert.equal(await page.title(),'存储设置 · 租户后台 · QiCore');
  await page.screenshot({path:join(evidence,'storage-tenant-inherited.png'),fullPage:true});await page.reload();await page.getByText('使用平台统一存储',{exact:true}).waitFor();assert.equal(await page.title(),'存储设置 · 租户后台 · QiCore');
  assert.deepEqual(errors,[]);await context.close();
 }finally{await browser.close()}
}
