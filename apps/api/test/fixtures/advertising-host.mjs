import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {configureSourceComponents} from '../../dist/applications/source-catalog.js';
import {passwordHash} from '../../dist/core/admin-auth.mjs';
import {decorationBlock} from '../../dist/core/decoration-contract.mjs';
import {miniAdDefaults} from '../../dist/core/tenant-mini-ads.mjs';

// Exercises the host's actual loader and HTTP/SSR entry points with a business-free application.
export async function verifyAdvertisingHost({root,db,databaseUrl,base,origin,uiOrigin,startApi}){
 const key='ads-fixture',appId='wx1234567890abcdef',path=join(root,'ads-application');await mkdir(join(path,'server'),{recursive:true});
 await writeFile(join(path,'application.json'),JSON.stringify({format:'qicore-application-v1',key,packageKey:'app_fixture',version:'1.0.0',name:'广告验收应用',pendingTasks:[]}));
 await writeFile(join(path,'server/main.mjs'),`export function createApplication(sdk){const d=sdk.modules['core/decoration-contract.mjs'];return{format:'qicore-application-v1',version:'1.0.0',definition:{key:'${key}',name:'广告验收应用',licensePackageKey:'app_fixture',permissions:['settings.read','settings.write'],wechatMini:true,decoration:{...d.basicDecoration,defaults:()=>d.defaultDecoration()},defaultConfig:()=>({}),validateConfig:v=>v},createRuntime:()=>({key:'${key}',consumerPaths:[],connect(){},async initialize(){},async tick(){},async admin(){return null},async consumer(){return null},async health(){return true},async close(){}})}}`);
 const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
 const files=[];
 for(const name of ['application.json','server/main.mjs']){
  const bytes=await readFile(join(path,name));files.push({path:name,sha256:sha256(bytes),size:bytes.length});
 }
 const manifest=join(root,'ads-manifest.json'),catalog=join(root,'catalog.json');
 const bytes=JSON.stringify({format:'qilicense-full-release-v1',package_type:'app_update',package_key:'app_fixture',
  version:'1.0.0',from_version:'0.0.0',files,runtime:{name:'node',major:24,platform:'linux',arch:process.arch},
  framework:{packageKey:'frm_fixture',range:'>=0.1.0 <1.0.0'},entrypoint:'server/main.mjs',dependencies:[],migrations:[],databaseCompatibility:'backward-compatible'});
 await writeFile(manifest,bytes);
 const env={QICORE_SOURCE_CATALOG:catalog,DATABASE_URL:databaseUrl,ADMIN_STATE_PATH:join(root,'admin')};
 await writeFile(catalog,JSON.stringify([{directory:path,manifest,sha256:'0'.repeat(64)}]));
 await assert.rejects(configureSourceComponents('0.1.0',false,env),/SOURCE_COMPONENT_MANIFEST_DIGEST_MISMATCH/);
 await writeFile(catalog,JSON.stringify([{directory:path,manifest,sha256:sha256(bytes)}]));
 const components=await configureSourceComponents('0.1.0',false,env);
 const identities=JSON.parse(await readFile(join(root,'admin/source-components/application-identities.json'),'utf8'));
 assert.ok(identities.applications.some(item=>item.key===key&&item.packageKey==='app_fixture'));
 assert.deepEqual(await configureSourceComponents('0.1.0',false,env),components);
 const native={QICORE_LOCAL_COMPONENTS:JSON.stringify(components)};
 await startApi(native);
 const builtin=await db.adminRole.findUnique({where:{systemCode:'tenant-admin'}});
 assert.ok(builtin.permissions.includes(key+':settings.read'),'an existing empty installation must grant the newly loaded app to its built-in tenant administrators');
 assert.ok(builtin.permissions.includes(key+':settings.write'));
 for(const tenantId of ['ads-alpha','ads-beta']){await db.tenant.create({data:{id:tenantId,name:tenantId,applications:{create:{applicationKey:key,config:{marker:'retained'}}}}});await db.tenantMiniProgramSetting.create({data:{tenantId,applicationKey:key,config:{appId},version:3}})}
 const role=await db.adminRole.create({data:{id:'ads-admin-role',name:'广告管理员',portal:'tenant',permissions:[key+':settings.read',key+':settings.write']}}),password='fixture-only-password';
 await db.adminAccount.create({data:{id:'ads-admin',username:'adsAdmin',nickname:'广告管理员',passwordHash:await passwordHash(password),roleId:role.id,scopes:{create:{tenantId:'ads-alpha'}}}});
 const login=await fetch(base+'/api/v1/admin/auth/login',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({username:'adsAdmin',password,portal:'tenant'})});assert.equal(login.status,200);const session=(await login.json()).data,cookie=login.headers.getSetCookie().find(c=>c.startsWith('qicore_tenant_session=')).split(';')[0],headers={origin,cookie,'x-console-portal':'tenant','x-csrf-token':session.csrfToken,'content-type':'application/json'};
 const endpoint='/api/v1/admin/tenants/ads-alpha/mini-program/'+key+'/ads',request=(url,method='GET',body,override={})=>fetch(base+url,{method,headers:{...headers,...override},...(body?{body:JSON.stringify(body)}:{})});
 assert.equal((await fetch(base+endpoint)).status,401);const initial=await request(endpoint);assert.equal(initial.status,200);const old=(await initial.json()).data;assert.equal(old.version,0);assert.equal(old.canWrite,true);
 const config={...miniAdDefaults(),mode:'manual',homeBanner:'adunit-home00001',rewarded:'adunit-reward001'},input={version:0,appId,config};
 assert.equal((await request(endpoint,'PUT',input,{'x-csrf-token':'wrong'})).status,403);assert.equal((await request(endpoint,'PUT',input,{origin:'https://outside.invalid'})).status,403);assert.equal((await request(endpoint.replace('ads-alpha','ads-beta'),'PUT',input)).status,403);
 const saved=await request(endpoint,'PUT',input);assert.equal(saved.status,200);assert.equal((await saved.json()).data.version,1);assert.equal((await request(endpoint,'PUT',input)).status,409);
 const query='/api/v1/public/mini-ads?tenantId=ads-alpha&applicationKey='+key+'&appId='+appId,published=await fetch(base+query);assert.match(published.headers.get('cache-control'),/no-store/);const publicView=(await published.json()).data;assert.equal(publicView.homeBanner,config.homeBanner);assert.equal(publicView.rewarded.adUnitId,config.rewarded);assert.equal(publicView.rewarded.grantsReward,false);assert.equal(publicView.rewarded.verification,'client-event');
 assert.equal((await fetch(base+query.replace(appId,'wxabcdef1234567890'))).status,403);assert.equal((await fetch(base+query.replace('ads-alpha','ads-beta')).then(r=>r.json())).data.homeBanner,'');
 for(const url of ['/api/v1/reward-ads/sessions','/api/v1/ads','/api/v1/apps/'+key+'/ads'])assert.equal((await request(url,'POST',{completed:true,isEnded:true})).status,404,'framework must not grant rewards');
 const decorationEndpoint='/api/v1/admin/tenants/ads-alpha/decoration',d=(await(await request(decorationEndpoint)).json()).data,current=d.current,scheme=structuredClone(current.scheme);scheme.home.blocks.unshift(decorationBlock('wechat-ad','ad-position'));const decor=await request(decorationEndpoint+'/'+key,'PUT',{version:d.version,action:'save',id:current.id,name:current.name,scheme});assert.equal(decor.status,200,await decor.text());
 const snapshot=await db.tenantMiniAdSetting.findMany(),decorationSnapshot=await db.tenantDecoration.findMany();await startApi(native);assert.deepEqual(await db.tenantMiniAdSetting.findMany(),snapshot);assert.deepEqual(await db.tenantDecoration.findMany(),decorationSnapshot);assert.equal((await(await fetch(base+query)).json()).data.homeBanner,config.homeBanner);
 for(let n=0;n<2;n++){const ui=await fetch(uiOrigin+'/tenant/mini-program?tab=ads',{headers:{cookie}});assert.equal(ui.status,200);const html=await ui.text();assert.match(html,/<title>微信小程序 · 租户后台 · QiCore<\/title>/);assert.ok(html.includes('adunit-home00001'));assert.ok(html.includes('id="ad-rewarded"'));assert.doesNotMatch(html,/DCloud AppID|云端桥接地址/)}
 await db.adminRole.update({where:{id:role.id},data:{permissions:[key+':settings.read']}});assert.equal((await(await request(endpoint)).json()).data.canWrite,false);assert.equal((await request(endpoint,'PUT',{...input,version:1})).status,403);
 await db.tenantApplication.update({where:{tenantId_applicationKey:{tenantId:'ads-alpha',applicationKey:key}},data:{enabled:false}});assert.equal((await fetch(base+query)).status,403);
 const disabledPage=await fetch(uiOrigin+'/tenant/mini-program?tab=ads',{headers:{cookie}});assert.equal(disabledPage.status,200);const disabledHtml=await disabledPage.text();assert.ok(disabledHtml.includes('没有可查看的应用'));assert.ok(disabledHtml.includes('重试'),'failed direct ad-tab entry must keep the error and recovery control visible');
 await db.tenantApplication.update({where:{tenantId_applicationKey:{tenantId:'ads-alpha',applicationKey:key}},data:{enabled:true}});
 // Removing the app from the trusted startup inventory must not erase its configuration.
 await startApi();assert.equal((await fetch(base+query)).status,404);assert.equal((await request(endpoint)).status,403);assert.deepEqual(await db.tenantMiniAdSetting.findMany(),snapshot);assert.deepEqual(await db.tenantDecoration.findMany(),decorationSnapshot);
 assert.deepEqual((await db.adminRole.findUnique({where:{id:role.id}})).permissions,[key+':settings.read'],'custom grants must survive restart and unload unchanged');
 assert.ok((await db.adminRole.findUnique({where:{id:builtin.id}})).permissions.includes(key+':settings.write'),'unload retains historical grants for reinstall');
 const tables=await db.$queryRawUnsafe('SHOW TABLES');assert.ok(!tables.some(row=>['Work','Unlock','AdSession','RewardAdSession'].includes(Object.values(row)[0])));
}
