import {afterEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {readFile} from 'node:fs/promises';
import {build,transform} from 'esbuild';
import * as framework from '../../../apps/api/src/core/decoration-framework.mjs';
const require=createRequire(new URL('../../../apps/admin/package.json',import.meta.url)),vue=require('vue');
const output=await build({entryPoints:[fileURLToPath(new URL('../client/lib/use-recharge.ts',import.meta.url))],bundle:true,write:false,format:'cjs',platform:'node',external:['vue','@dcloudio/uni-app','./api','./wallet','./runtime-config']});
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const fixtures=new Set();
afterEach(()=>{for(const cleanup of fixtures)cleanup();fixtures.clear()});
const offers={version:1,points:[{id:'one',name:'基础积分套餐',points:100,giftPoints:20,priceCents:990}],balance:{tiers:[]}};
function fixture(asset){
 let token='',logins=0,ready;const calls=[],storage=new Map(),hooks={},runtime={apiBase:'/api/v1',tenantId:'tenant',applicationKey:'app'},modals=[],opened=[];
 const scope=()=>token?'tenant:app:'+token:'tenant:app:guest',request=(path,method='GET',body)=>new Promise((resolve,reject)=>calls.push({path,method,body,resolve,reject}));
 const bridge={getToken:()=>token,identityScope:scope,consumerScope:scope,consumerReady:async()=>ready?ready():!!token,runtimeConfig:()=>runtime,api:request,readWallet:()=>request('/wallet'),message:error=>error.message,consumerLogin(){logins++},rechargeKey:()=> 'fixture-request'};
 const hook=name=>fn=>{const previous=hooks[name];hooks[name]=()=>{previous?.();return fn()}};
 const vueApi={...vue,onMounted:hook('mount'),onBeforeUnmount:hook('unmount')};
 const lifecycle={onShow:hook('show'),onHide:hook('hide'),onUnload:hook('unload')};
 const module={exports:{}};new Function('require','module','exports','uni',output.outputFiles[0].text)(name=>name==='vue'?vueApi:name==='@dcloudio/uni-app'?lifecycle:bridge,module,module.exports,{getStorageSync:key=>storage.get(key),setStorageSync:(key,value)=>storage.set(key,value),removeStorageSync:key=>storage.delete(key),navigateTo:({url})=>opened.push(url),showModal:options=>new Promise(resolve=>modals.push({options,resolve}))});
 const effects=vue.effectScope(),state=effects.run(()=>module.exports.useRecharge(asset));
 fixtures.add(()=>{hooks.unmount?.();effects.stop()});hooks.mount?.();
 return{state,calls,token:value=>token=value,hooks,runtime,storage,opened,modals,logins:()=>logins,ready:fn=>ready=fn};
}
async function withPending(input,id){
 const asset=input.kind==='points_recharge'?'points':'balance',f=fixture(asset),key='zjz-recharge:tenant:app:user:'+asset;
 f.token('user');f.storage.set(key,{input:{...input,requestKey:'original'},id});
 const loading=f.state.load();await tick();
 f.calls[0].resolve(id?{id,status:'pending'}:null);f.calls[1].resolve({});f.calls[2].resolve(offers);await loading;f.calls.length=0;
 return{...f,key};
}
test('recharge resumes the exact pending choice and only replaces it after confirming a different one',async()=>{
 for(const [original,next] of [
  [{kind:'balance_custom',amountCents:1000,version:1},{kind:'balance_custom',amountCents:5000,version:1}],
  [{kind:'balance_recharge',tierId:'tier1',version:1},{kind:'balance_recharge',tierId:'tier2',version:1}],
  [{kind:'points_recharge',packageId:'one',version:1},{kind:'points_recharge',packageId:'two',version:1}],
  [{kind:'points_recharge',packageId:'one',version:1},{kind:'points_recharge',packageId:'one',version:2}]
 ]){
  const f=await withPending(original,'old'),s=f.state,old={id:'old',status:'pending',amountCents:1000};
  for(const input of [undefined,original]){
   const resume=s.submit(input);assert.equal(s.createAction.value,input?'create':'resume');assert.equal(s.action.value,'');
   f.calls.shift().resolve(old);await resume;assert.match(f.opened.shift(),/orderId=old/);assert.equal(f.modals.length,0);
  }
  const cancel=s.submit(next);f.calls.shift().resolve(old);await tick();assert.equal(s.createAction.value,'create');
  const modal=f.modals.shift();assert.match(modal.options.content,/10\.00/);modal.resolve({confirm:false});await cancel;
  assert.equal(f.storage.get(f.key).id,'old');assert.equal(s.createAction.value,'');assert.equal(f.calls.length,0);assert.equal(f.opened.length,0);
  const create=s.submit(next);f.calls.shift().resolve(old);await tick();f.modals.shift().resolve({confirm:true});await tick();
  await s.submit(next);assert.equal(f.calls.length,1);const post=f.calls.shift();assert.equal(post.method,'POST');assert.deepEqual(post.body,{...next,requestKey:'fixture-request'});
  post.resolve({id:'new'});await create;assert.match(f.opened.shift(),/orderId=new/);assert.equal(s.createAction.value,'');assert.equal(f.storage.get(f.key).id,'new');
 }
});
test('unknown recharge results keep their key, and a delayed confirmation cannot create for another identity',async()=>{
 const old={kind:'balance_custom',amountCents:1000,version:1},next={...old,amountCents:5000};
 const f=await withPending(old);await f.state.submit(next);assert.equal(f.calls.length,0);assert.match(f.state.createError.value,/恢复原订单/);
 const recovery=f.state.submit();assert.match(f.calls[0].path,/by-request\/original/);f.calls.shift().resolve(null);await tick();
 const post=f.calls.shift();assert.deepEqual(post.body,{...old,requestKey:'original'});post.reject(Object.assign(Error('offline'),{status:0}));await recovery;
 assert.equal(f.storage.get(f.key).input.requestKey,'original');assert.equal(f.state.createAction.value,'');assert.equal(f.opened.length,0);
 const g=await withPending(old,'old'),request=g.state.submit(next);g.calls.shift().resolve({id:'old',status:'pending',amountCents:1000});await tick();
 g.token('other');g.modals.shift().resolve({confirm:true});await request;assert.equal(g.calls.length,0);assert.equal(g.opened.length,0);assert.equal(g.storage.get(g.key).id,'old');
 assert.equal(g.state.pending.value,null);assert.equal(g.state.createAction.value,'');
});
test('guest balance remains private; signed-in data cannot return after sign-out',async()=>{
 for(const asset of ['balance']){
  const f=fixture(asset),s=f.state;await s.load();assert.equal(s.guest.value,true);assert.equal(s.wallet.value,null);assert.equal(s.catalog.value,null);assert.equal(f.calls.length,0);assert.equal(s.action.value,'');
  f.token('user');const login=s.load();await tick();assert.deepEqual(f.calls.map(call=>call.path),['/wallet','/recharge/catalog']);
  const wallet={points:{amount:12},balance:{amount:3400}},catalog={version:1,points:[{id:'one'}],balance:{tiers:[]}};f.calls[0].resolve(wallet);f.calls[1].resolve(catalog);await login;assert.equal(s.guest.value,false);assert.equal(s.wallet.value.points.amount,12);assert.equal(s.catalog.value.points.length,1);
  const stale=s.load('reload');await tick();f.token('');await s.load();assert.equal(s.guest.value,true);assert.equal(s.wallet.value,null);assert.equal(s.catalog.value,null);
  f.calls[2].resolve(wallet);f.calls[3].resolve(catalog);await stale;assert.equal(s.wallet.value,null);assert.equal(s.catalog.value,null);assert.equal(s.action.value,'');assert.equal(f.calls.length,4);f.hooks.unload();
 }
});

test('guests browse public points offers and enter login without creating an order',async()=>{
 const f=fixture('points'),s=f.state,loading=s.load();await tick();
 assert.deepEqual(f.calls.map(call=>call.path),['/public/client/recharge-catalog?tenantId=tenant&applicationKey=app']);
 assert.equal(s.action.value,'initial');assert.equal(s.createAction.value,'');assert.equal(s.wallet.value,null);
 f.calls[0].resolve(offers);await loading;assert.equal(s.catalog.value.points[0].priceCents,990);assert.equal(s.action.value,'');
 await s.submit({kind:'points_recharge',packageId:'one',version:1});assert.equal(f.logins(),1);assert.equal(f.calls.length,1);assert.equal(f.storage.size,0);
});

test('points discard stale public/private results across login, sign-out and site changes',async()=>{
 const f=fixture('points'),s=f.state,guest=s.load();await tick();
 f.token('user');const login=s.load();await tick();
 f.calls[0].resolve(offers);await guest;assert.equal(s.catalog.value,null);assert.equal(s.action.value,'initial');
 const wallet={points:{amount:12},balance:{amount:3400}};
 f.calls[1].resolve(wallet);f.calls[2].resolve(offers);await login;assert.equal(s.wallet.value.points.amount,12);assert.equal(s.guest.value,false);
 const stale=s.load('reload');await tick();f.token('');const logout=s.load();await tick();
 assert.equal(s.wallet.value,null);assert.equal(s.catalog.value,null);assert.equal(s.pending.value,null);
 f.calls[5].resolve(offers);await logout;f.calls[3].resolve(wallet);f.calls[4].resolve({...offers,version:99});await stale;
 assert.equal(s.wallet.value,null);assert.equal(s.catalog.value.version,1);assert.equal(s.guest.value,true);
 const oldSite=s.load('reload');await tick();f.runtime.tenantId='other';const newSite=s.load();await tick();
 assert.match(f.calls[7].path,/tenantId=other&applicationKey=app/);f.calls[6].resolve(offers);await oldSite;assert.equal(s.catalog.value,null);assert.equal(s.action.value,'initial');
 f.calls[7].resolve({...offers,points:[]});await newSite;assert.deepEqual(s.catalog.value.points,[]);assert.equal(s.action.value,'');
 const unloaded=s.load('reload');await tick();f.hooks.unload();f.calls[8].resolve(offers);await unloaded;assert.equal(s.catalog.value,null);
});

test('expired sessions fall back to public offers; failures retry with independent loading',async()=>{
 const f=fixture('points'),s=f.state;f.token('expired');f.ready(()=>{f.token('');throw Object.assign(Error('expired'),{status:401})});
 const expired=s.load();await tick();assert.match(f.calls[0].path,/^\/public\/client\/recharge-catalog/);
 f.calls[0].reject(Error('套餐读取失败'));await expired;assert.equal(s.error.value,'套餐读取失败');assert.equal(s.action.value,'');
 f.ready(null);const retry=s.load('retry');await tick();assert.equal(s.action.value,'retry');assert.equal(s.createAction.value,'');
 await s.load('retry');await s.submit({kind:'points_recharge',packageId:'one',version:1});assert.equal(f.calls.length,2);assert.equal(f.logins(),0);
 f.calls[1].resolve(offers);await retry;assert.equal(s.error.value,'');assert.equal(s.action.value,'');
 f.token('user');const login=s.load();await tick();f.token('');f.calls[2].reject(Object.assign(Error('expired on server'),{status:401}));f.calls[3].resolve(offers);await tick();
 assert.match(f.calls[4].path,/^\/public\/client\/recharge-catalog/);f.calls[4].resolve(offers);await login;
 assert.equal(s.guest.value,true);assert.equal(s.wallet.value,null);assert.equal(s.catalog.value.version,1);assert.equal(s.action.value,'');
});

async function compile(file,resolve){
 const compiler=require('vue/compiler-sfc');
 const {descriptor}=compiler.parse(await readFile(new URL(file,import.meta.url),'utf8'),{templateParseOptions:{isCustomElement:tag=>['view','text','image','scroll-view','page-meta'].includes(tag)}});
 const script=compiler.compileScript(descriptor,{id:'guest-recharge',inlineTemplate:true,templateOptions:{compilerOptions:{isCustomElement:tag=>['view','text','image','scroll-view','page-meta'].includes(tag)}}});
 const {code}=await transform(script.content,{loader:'ts',format:'cjs'}),module={exports:{}};
 new Function('require','module','exports',code)(name=>name==='vue'?vue:resolve(name),module,module.exports);return module.exports;
}

test('关闭内置充值后积分与余额只显示明细和历史订单，旧请求仅查单不重放',async()=>{
 const disabled={version:0,builtInRecharge:false,points:[],balance:{tiers:[],customEnabled:false,minCents:1,maxCents:0}};
 for(const asset of ['points','balance']){
  const input=asset==='points'?{kind:'points_recharge',version:1,packageId:'one'}:{kind:'balance_custom',version:1,amountCents:1000};
  const f=fixture(asset),key='zjz-recharge:tenant:app:user:'+asset;
  f.token('user');f.storage.set(key,{input:{...input,requestKey:'pending'}});
  const load=f.state.load();await tick();assert.match(f.calls[0].path,/by-request\/pending$/);
  f.calls[0].resolve(null);f.calls[1].resolve({points:{amount:42},balance:{amount:1234}});f.calls[2].resolve(disabled);await load;
  assert.equal(f.state.builtInRecharge.value,false);assert.equal(f.state.wallet.value.points.amount,42);
  await f.state.submit(input);assert.equal(f.calls.length,3);
  const lookup=f.state.submit();f.calls[3].resolve(null);await lookup;
  assert.equal(f.calls.length,4);assert.ok(f.calls.every(request=>request.method==='GET'));assert.ok(f.storage.has(key));
  const found=f.state.submit();f.calls[4].resolve({id:'historic'});await tick();f.calls[5].resolve({id:'historic',status:'pending'});await found;
  assert.match(f.opened[0],/orderId=historic/);assert.ok(f.calls.every(request=>request.method==='GET'));
  const page=await compile('../client/pages/'+(asset==='points'?'member':'recharge')+'/index.vue',name=>{
   if(name.endsWith('ClientAssetRecords.vue'))return {props:['kind'],render(){return vue.h('span',this.kind+'-records')}};
   if(name.endsWith('ClientAssetTabs.vue'))return {render:()=>vue.h('span','充值选项')};
   if(name.endsWith('.vue'))return {render:()=>null};
   if(name==='@dcloudio/uni-app')return {onLoad(){}};
   if(name.endsWith('/use-recharge'))return {useRecharge:()=>f.state};
   if(name.includes('decoration-framework'))return framework;
   return {isH5:true,money:n=>(n/100).toFixed(2),consumerLogin(){}};
  });
  const html=await require('vue/server-renderer').renderToString(vue.createSSRApp(page.default));
  assert.ok(html.includes(asset+'-records'));assert.match(html,/订单记录/);assert.doesNotMatch(html,/充值选项|充值金额|暂无积分套餐|确认充值|继续原订单/);
 }
 const guest=fixture('points'),load=guest.state.load();await tick();guest.calls[0].resolve(disabled);await load;
 await guest.state.submit({kind:'points_recharge',packageId:'one',version:1});assert.equal(guest.logins(),0);assert.equal(guest.calls.length,1);
});

test('充值能力在提交前关闭时保留钱包和会话，拒绝后不再次建单',async()=>{
 const f=fixture('points');f.token('user');
 const load=f.state.load();await tick();f.calls[0].resolve({points:{amount:8},balance:{amount:0}});f.calls[1].resolve(offers);await load;
 const input={kind:'points_recharge',version:1,packageId:'one'},save=f.state.submit(input);
 f.calls[2].reject(Object.assign(Error('已关闭'),{status:403,code:'BUILT_IN_RECHARGE_DISABLED'}));await save;
 assert.equal(f.state.wallet.value.points.amount,8);assert.equal(f.state.guest.value,false);assert.equal(f.state.builtInRecharge.value,false);
 await f.state.submit(input);assert.equal(f.calls.length,3);
});

test('points page renders public pricing, gifts, login purchase and an honest empty state',async()=>{
 const f=fixture('points'),loading=f.state.load();await tick();f.calls[0].resolve(offers);await loading;
 const pageState=await compile('../client/components/ClientPageState.vue',name=>name.includes('decoration-framework')?framework:{isH5:true});
 const page=await compile('../client/pages/member/index.vue',name=>name.includes('ClientPageState.vue')?pageState:name.includes('ClientNavigation.vue')?{props:['title'],render(){return vue.h('header',this.title)}}:name.endsWith('.vue')?{render:()=>null}:name==='@dcloudio/uni-app'?{onLoad:fn=>fn({tab:'records'})}:name.endsWith('/use-recharge')?{useRecharge:()=>f.state}:name.includes('decoration-framework')?framework:{isH5:true,money:n=>(n/100).toFixed(2),consumerLogin(){}});
 const render=()=>require('vue/server-renderer').renderToString(vue.createSSRApp(page.default));
 const guest=await render();assert.match(guest,/积分套餐/);assert.match(guest,/基础积分套餐/);assert.match(guest,/9\.90/);assert.match(guest,/赠送 20 积分/);assert.match(guest,/合计到账 120 积分/);assert.match(guest,/登录后充值/);
 assert.doesNotMatch(guest,/我的积分|可用积分|订单记录|继续原订单/);
 assert.match(guest,/登录查看积分/);assert.match(guest,/guest-login/);
 f.state.catalog.value={...offers,points:[]};const empty=await render();assert.match(empty,/暂无积分套餐/);assert.match(empty,/套餐上架后会在这里展示/);assert.doesNotMatch(empty,/purchase-footer|登录后充值|选择充值套餐/);
});

test('balance page distinguishes guests, unknown balances, failed reads and real zero balances',async()=>{
 const ssr=require('vue/server-renderer'),f=fixture('balance');await f.state.load();
 const pageState=await compile('../client/components/ClientPageState.vue',name=>name.includes('decoration-framework')?framework:{isH5:true});
 const page=await compile('../client/pages/recharge/index.vue',name=>name.includes('ClientPageState.vue')?pageState:name.endsWith('.vue')?{render:()=>null}:name==='@dcloudio/uni-app'?{onLoad(){}}:name.endsWith('/use-recharge')?{useRecharge:()=>f.state}:{money:n=>(n/100).toFixed(2),consumerLogin(){}});
 const render=()=>ssr.renderToString(vue.createSSRApp(page.default));
 const guest=await render();assert.match(guest,/登录后查看余额/);assert.match(guest,/去登录/);
 assert.doesNotMatch(guest,/asset-summary|账户余额|0\.00|充值金额|自定义充值金额|订单记录|继续原订单|确认充值|recharge-card|recharge-footer/);assert.equal(f.calls.length,0);
 const guestLoading=f.state.load();const checking=await render();assert.doesNotMatch(checking,/asset-summary|正在读取余额信息|0\.00/);await guestLoading;
 f.token('user');const login=f.state.load();await tick();
 const loading=await render();assert.match(loading,/>—<\/view>/);assert.match(loading,/正在读取余额信息/);assert.doesNotMatch(loading,/0\.00|登录后查看余额|订单记录/);
 const catalog={version:1,balance:{tiers:[{id:'tier',amountCents:1000,giftCents:0}],customEnabled:false}};
 f.calls[0].reject(Error('余额读取失败'));f.calls[1].resolve(catalog);await login;
 const failed=await render();assert.match(failed,/>—<\/view>/);assert.match(failed,/余额读取失败/);assert.match(failed,/重新加载/);assert.doesNotMatch(failed,/0\.00|正在读取余额信息/);assert.equal(f.state.action.value,'');
 const retry=f.state.load('retry');await tick();const retrying=await render();assert.match(retrying,/<button[^>]*loading="true"[^>]*>重新加载<\/button>/);assert.equal(f.state.createAction.value,'');
 f.calls[2].resolve({points:{amount:0},balance:{amount:0}});f.calls[3].resolve(catalog);await retry;
 const zero=await render();assert.match(zero,/>¥0\.00<\/view>/);assert.doesNotMatch(zero,/余额读取失败|登录后查看余额/);assert.equal(f.state.action.value,'');
 const refresh=f.state.load('reload');await tick();f.calls[4].resolve({points:{amount:0},balance:{amount:3400}});f.calls[5].resolve(catalog);await refresh;
 const signedIn=await render();assert.match(signedIn,/34\.00/);assert.match(signedIn,/订单记录/);assert.match(signedIn,/recharge-card/);assert.match(signedIn,/确认充值/);assert.doesNotMatch(signedIn,/登录后查看余额/);
 f.token('');await f.state.load();const signedOut=await render();assert.match(signedOut,/登录后查看余额/);assert.doesNotMatch(signedOut,/asset-summary|34\.00|0\.00|订单记录|recharge-card|recharge-footer/);assert.equal(f.calls.length,6);f.hooks.unload();
});
