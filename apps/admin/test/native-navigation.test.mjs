import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';
import * as navigation from '../app/utils/console-navigation.ts';
import {tenantLandingUrl,tenantEntryUrl,rememberedTenant} from '../app/utils/tenant-entry.ts';
import {isTenantPage,legacyTenantRoute} from '../app/utils/tenant-routes.ts';
import {consoleTitle} from '../app/utils/console-title.ts';
import {createRequire} from 'node:module';
import {dirname,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {effectScope} from 'vue';
import {createRouter,createMemoryHistory,isNavigationFailure} from 'vue-router';

test('tenant handoff preserves the UI theme, query and hash until the next document takes over', async t => {
  const source = (await readFile(new URL('../app/middleware/tenant-context.global.ts', import.meta.url), 'utf8'))
    .replaceAll('import.meta.client', 'true');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const require = createRequire(import.meta.url);
  const nuxt = createRequire(require.resolve('nuxt/package.json'));
  const { useHead } = await import(pathToFileURL(nuxt.resolve('@unhead/vue')).href);
  const scope = effectScope();
  t.after(() => scope.stop());
  const styles = new Set();
  const head = {
    push({ style: [{ id }] }) {
      styles.add(id);
      return { dispose: () => styles.delete(id) };
    },
  };
  scope.run(() => useHead({ style: [{ id: 'nuxt-ui-colors' }] }, { head }));
  assert.ok(styles.has('nuxt-ui-colors'));

  const output = {}, moves = [];
  const path = '/tenant/example', fullPath = path + '?tab=history#record';
  const entry = { current: { value: { site: { consoleRoutes: [{ path }] } } } };
  const location = { origin: 'https://example.test', assign: url => moves.push(url) };
  const prepare = (portal, href) => {
    assert.deepEqual([portal, href], ['tenant', fullPath]);
    return path + '?tab=history&__qicore_menu=test#record';
  };
  // Nuxt's external navigateTo stops the outgoing scope before assigning the URL.
  const navigateTo = href => { scope.stop(); location.assign(href); return false };
  new Function('require', 'exports', 'defineNuxtRouteMiddleware', 'useTenantContext', 'navigateTo',
    'window', 'useState', 'prepareConsoleMenuNavigation', 'useRuntimeConfig', 'useNuxtApp', outputText)(
    () => ({ legacyTenantRoute: () => assert.fail('Native route reached legacy parser') }),
    output, fn => fn, () => entry, navigateTo, { addEventListener() {}, location }, () => ({ value: 0 }),
    prepare, () => ({ public: {} }), () => ({ $consoleDocumentNavigation: () => moves.push('handoff') }),
  );
  assert.equal(await output.default({ path, fullPath, query: { tab: 'history' }, hash: '#record' }), false);
  assert.deepEqual(moves, ['handoff', path + '?tab=history&__qicore_menu=test#record']);
  assert.ok(styles.has('nuxt-ui-colors'));
  scope.stop();
  assert.equal(styles.size, 0);
});
test('application navigation reuses existing groups, order and active-state markers',async()=>{
 const code=ts.transpileModule(await readFile(new URL('../app/utils/application-navigation.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,output={};
 new Function('require','exports',code)(()=>navigation,output);
 const base=[{key:'transactions',label:'交易管理',icon:'i-lucide-credit-card',items:[{label:'充值订单',icon:'i-lucide-wallet',to:'/tenant/recharge-orders'}]}];
 const routes=[{path:'/tenant/example',label:'业务订单',group:'transactions',icon:'i-lucide-receipt-text'},{path:'/tenant/example-home',label:'工作台',group:'workbench',icon:'i-lucide-layout-dashboard'}];
 const result=output.applicationMenus(base,routes,'/tenant/example');assert.deepEqual(result.map(x=>x.key),['workbench','transactions']);assert.equal(result[0].to,'/tenant/example-home');assert.deepEqual(result[1].items.map(x=>x.to),['/tenant/example','/tenant/recharge-orders']);assert.equal(result[1].items[0].active,true);assert.equal(base[0].items.length,1);
});

test('tenant entry chooses its authorized workbench and never guesses an application',()=>{
 const app={key:'example',state:'available',consoleRoutes:[{path:'/tenant/orders',group:'transactions'},{path:'/tenant/dashboard',group:'workbench'}]},entry={tenant:{id:'a',enabled:true,expiresAt:null},applications:[app],access:'choose-application'};
 assert.equal(tenantLandingUrl(entry),'/tenant/dashboard');
 assert.equal(tenantLandingUrl({...entry,applications:[{...app,consoleRoutes:app.consoleRoutes.slice(0,1)}]}),'/tenant/workbench');
 assert.equal(tenantLandingUrl({...entry,applications:[{...app,consoleRoutes:app.consoleRoutes.slice(0,1)}]},app.key),'/tenant/workbench');
 assert.equal(tenantEntryUrl('a',app.key),'/tenant/applications','legacy callers cannot generate an application status link');
 for(const access of ['tenant-disabled','tenant-expired','system-unavailable','forbidden'])assert.equal(tenantLandingUrl({...entry,access}),null);
 assert.equal(tenantLandingUrl({...entry,access:'no-applications',applications:[]}),'/tenant/workbench');
 assert.equal(tenantLandingUrl({...entry,applications:[{...app,state:'expired'}]}),'/tenant/workbench');
 assert.equal(tenantLandingUrl({...entry,applications:[app,{...app,key:'second'}]}),'/tenant/workbench');
 assert.equal(tenantLandingUrl(entry,'another'),null);
 const expired={...entry,tenant:{...entry.tenant,expiresAt:'2000-01-01T00:00:00Z'}};
 assert.equal(tenantLandingUrl(expired),null);
 assert.equal(tenantLandingUrl({...expired,tenant:{...expired.tenant,canEnter:true}}),'/tenant/dashboard','server-verified platform maintenance access may enter an expired tenant');
 assert.equal(tenantLandingUrl({...entry,tenant:{...entry.tenant,canEnter:false}}),null);
 assert.equal(tenantLandingUrl({...entry,applications:[{...app,consoleRoutes:[{path:'/tenant/applications'},{path:'https://untrusted.test'},{path:'/tenant/login'}]}]}),'/tenant/workbench');
 assert.equal(consoleTitle('/tenant/workbench','平台','租户'),'工作台 · 租户后台 · 租户');
 assert.equal(consoleTitle('/tenant/applications','平台','租户'),'站点状态 · 租户后台 · 租户');
});

test('tenant selector resumes only a currently accessible remembered site and respects explicit switching',()=>{
 const first={id:'first',enabled:true,expiresAt:null},last={id:'last',enabled:true,expiresAt:null};
 assert.equal(rememberedTenant([first,last],'last'),last);assert.equal(rememberedTenant([first],''),first);
 assert.equal(rememberedTenant([first,last],''),undefined);assert.equal(rememberedTenant([first,last],'last',true),undefined);
 assert.equal(rememberedTenant([first],'last'),undefined);assert.equal(rememberedTenant([{...last,enabled:false}],'last'),undefined);assert.equal(rememberedTenant([{...last,expiresAt:'2000-01-01T00:00:00.000Z'}],'last'),undefined);
});

test('direct entry and client navigation redirect retired selectors and application URLs to the current authorized workbench',async()=>{
 for(const client of [false,true])for(const path of ['/tenant/applications','/tenant/apps/example','/tenant/apps/old-app','/tenant/a/apps/example'])for(const workbench of [true,false]){
  const source=(await readFile(new URL('../app/middleware/tenant-context.global.ts',import.meta.url),'utf8')).replaceAll('import.meta.client',String(client));
  const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,output={},moves=[];
  const site={id:'a',enabled:true,expiresAt:null,consoleRoutes:workbench?[{path:'/tenant/dashboard',group:'workbench'}]:[]},context={current:{value:null},tenantId:{value:'a'},recent:{value:null},choose(value){this.current.value={site:value}}};
  const entry={tenant:site,tenants:[site],applications:[{key:'example',state:'available',consoleRoutes:workbench?[{path:'/tenant/dashboard',group:'workbench'}]:[]}],access:'choose-application'};
  const auth={session:{value:{id:'u',tenantIds:['a']}},api:async path=>path.includes('/branding')?{tenantId:'a'}:entry};
  new Function('require','exports','defineNuxtRouteMiddleware','useTenantContext','useApi','useSiteBranding','navigateTo','createError','useState','useRuntimeConfig',code)(
   name=>name.includes('tenant-entry')?{tenantLandingUrl}:{legacyTenantRoute,isTenantPage},output,fn=>fn,()=>context,()=>auth,()=>({tenantBrand:{value:null}}),(path,options)=>moves.push({path,options}),value=>Error(value.statusMessage),()=>({value:0}),()=>({public:{}}));
  await output.default({path,query:{tab:'recent'},hash:'#section'});
  assert.deepEqual(moves,[{path:{path:workbench?'/tenant/dashboard':'/tenant/workbench',query:{tab:'recent'},hash:'#section'},options:{replace:true,redirectCode:302,external:workbench}}]);
 }
});

test('Nuxt does not render 404 for an aborted cross-document navigation or cancelled draft',async()=>{
 const require=createRequire(import.meta.url),source=await readFile(join(dirname(require.resolve('nuxt/package.json')),'dist/pages/runtime/plugins/router.js'),'utf8');
 const start=source.indexOf('router.afterEach((to, _from, failure) => {'),end=source.indexOf('\n\t\t});',start);
 assert.ok(start>0&&end>start,'installed Nuxt must carry the navigation failure patch');
 const router=createRouter({history:createMemoryHistory(),routes:[{path:'/tenant/workbench',component:{}}]}),errors=[];
 await router.push('/tenant/workbench');await router.isReady();
 new Function('router','error','nuxtApp','showError','createError',source.slice(start,end)+'\n});')(router,{value:null},{runWithContext:fn=>fn()},value=>errors.push(value),value=>value);
 let allowed=false;router.beforeEach(()=>allowed);
 assert.equal(isNavigationFailure(await router.push('/tenant/users')),true);assert.equal(errors.length,0);assert.equal(router.currentRoute.value.path,'/tenant/workbench');
 // Genuine successful navigation to an unknown route must still report a 404.
 allowed=true;await router.push('/tenant/missing');assert.equal(errors.length,1);assert.equal(errors[0].status,404);
});
