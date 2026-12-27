import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setApplicationDefinitions} from '../src/applications/catalog-state.mjs';
import {frameworkGrant} from '../src/applications/framework.mjs';
import {basicDecoration,decorationBlock} from '../src/core/decoration-contract.mjs';
import {accountAssetItems} from '../src/core/decoration-components.mjs';
import {DecorationPreviews} from '../src/core/decoration-previews.mjs';
import {TenantDecoration} from '../src/core/tenant-decoration.mjs';
import {TenantH5} from '../src/core/tenant-h5.mjs';
import {Recharge,rechargeDefaults,rechargePayments} from '../src/core/recharge.mjs';

test('未声明支付适配器的应用保留历史充值订单，业务分类为空且未知订单返回 404', async()=>{
 const identity={tenantId:'shop',applicationKey:'gallery',userId:'viewer'};
 const db={rechargeOrder:{count:async({where})=>{assert.equal(where.applicationKey,identity.applicationKey);return 0}}};
 const history={items:[{id:'paid'}],total:1,page:1,pageSize:10};
 const service={list:async(tx,s,q)=>{assert.equal(tx,db);assert.equal(s,identity);assert.deepEqual(q,{page:1,pageSize:10});return history}};
 const adapter=rechargePayments(service,identity.applicationKey);
 const page={page:1,pageSize:10};
 assert.equal(await adapter.orders(db,identity,{...page,category:'all'}),history);
 assert.deepEqual(await adapter.orders(db,identity,{...page,category:'packages'}),{...page,items:[],total:0});
 await assert.rejects(adapter.lock(db,'shop','absent'),{code:'NOT_FOUND',status:404});
 const business=rechargePayments(service,'other',{orders:async()=>({items:[{id:'package'}]})});
 assert.equal((await business.orders(db,{...identity,applicationKey:'other'},{category:'packages'})).items[0].id,'package');
});
import {walletHash} from '../src/core/wallet.mjs';
import {virtualRechargeSources,virtualRechargeOrder} from '../src/payments/virtual-recharge.mjs';

const permissions=['consumers.read','entitlements.read','entitlements.write','orders.read','orders.manage','settings.read'];
setApplicationDefinitions([
 {key:'managed',builtInRecharge:false},
 {key:'ordinary'},
 {key:'explicit',builtInRecharge:true},
 {key:'no-payments',builtInRecharge:false,payments:false}
].map(app=>({name:app.key,permissions,payments:true,virtualRecharge:true,decoration:basicDecoration,...app})));

const tenantId='site-a',userId='member-a',packageId=randomUUID(),tierId=randomUUID();
const existing=()=>({version:7,config:{
 points:[{id:packageId,name:'Points',points:10,giftPoints:1,priceCents:100,enabled:true,sort:0}],
 balance:{customEnabled:true,minCents:50,maxCents:1000,tiers:[{id:tierId,amountCents:500,giftCents:10,enabled:true,sort:0}]}
}});
const disabled={code:'BUILT_IN_RECHARGE_DISABLED',status:403};

function fixture(key='managed',setting=null){
 const scope={tenantId,applicationKey:key},binding={...scope,enabled:true,activeSlot:key==='system'?null:1};
 const grants=permissions.map(p=>key==='system'?frameworkGrant(p):key+':'+p);
 const admin={_admin:true,role:'tenant',id:'operator',tenantIds:[tenantId],tokenHash:'fixture',permissions:[...grants]};
 const user={...scope,userId,role:'user',token:'fixture'},audit=[],locks=[],orders=[];
 const db={
  async $transaction(action,options){assert.equal(options.isolationLevel,'Serializable');return action(db)},
  async $queryRaw(sql,...values){assert.match(sql.join('?'),/FOR UPDATE/);locks.push(values);return[]},
  adminAccount:{findUnique:async()=>({enabled:true,role:{enabled:true,portal:'tenant',permissions:grants},scopes:[{tenantId}]})},
  adminSession:{findFirst:async()=>({})},
  tenant:{findMany:async()=>[{id:tenantId,enabled:true}],findUnique:async({where})=>where.id===tenantId?{enabled:true}:null},
  tenantApplication:{
   findMany:async()=>key==='system'?[]:[binding],findFirst:async()=>null,
   findUnique:async({where})=>where.tenantId_applicationKey.applicationKey===key?binding:null
  },
  session:{findUnique:async({where})=>where.token===user.token?{...user,expiresAt:new Date(Date.now()+60000)}:null},
  consumerProfile:{findUnique:async()=>({enabled:true}),count:async()=>1},
  walletAccount:{findMany:async()=>[{asset:'points',amount:12n,version:2}]},
  rechargeSetting:{
   findUnique:async({where})=>{assert.deepEqual(where.tenantId_applicationKey,scope);return setting},
   create:async({data})=>{
    assert.deepEqual(locks.slice(-2),[[tenantId],[tenantId,key]]);
    assert.deepEqual(data,{...scope,config:rechargeDefaults()});assert.equal(setting,null);
    return setting={version:1,config:data.config};
   },
   upsert:async({update})=>setting={version:setting.version+1,config:update.config}
  },
  rechargeOrder:{
   findUnique:async({where})=>orders.find(o=>o.requestKey===where.tenantId_applicationKey_userId_requestKey.requestKey),
   findFirst:async({where})=>orders.find(o=>o.id===where.id||o.requestKey===where.requestKey),
   count:async()=>orders.length,findMany:async()=>orders,
   create:async({data})=>{orders.push(data);return data}
  },
  paymentRecord:{findMany:async()=>[]},audit:{create:async({data})=>audit.push(data)}
 };
 const service=new Recharge(db);
 return{db,scope,user,admin,binding,grants,service,orders,audit,setting:()=>setting,
  enable:body=>service.enableWallet(admin,tenantId,key,body),entry:async()=>(await service.apps.entry(admin,{tenantId})).tenant.clientAccess};
}

test('opting out hides saved tiers and virtual offers, preserves authorization and protects both config routes',async()=>{
 const {db,scope,user,admin,service,entry,setting,audit}=fixture('managed',existing());
 const access=await entry();
 assert.equal(access.builtInRecharge,false);assert.ok(access.features.includes('payments'));
 db.rechargeSetting.findUnique=async()=>assert.fail('disabled catalogs and configuration must not read saved tiers');
 const empty={builtInRecharge:false,version:0,...rechargeDefaults()};
 assert.deepEqual(await service.publicCatalog(scope),empty);
 assert.deepEqual(await service.catalog(user),{...empty,policy:{expiresAt:null,customGiftCents:0,refund:'unused_order_all_assets'}});
 assert.deepEqual(await virtualRechargeSources(db,tenantId,'managed'),[]);
 for(const key of [undefined,'managed']){
  await assert.rejects(service.config(admin,tenantId,key),disabled);
  await assert.rejects(service.saveConfig(admin,tenantId,key,existing()),disabled);
 }
 await assert.rejects(service.publicCatalog({...scope,tenantId:'site-b'}),{code:'TENANT_MISSING'});
 await assert.rejects(service.catalog({...user,token:'expired'}),{code:'UNAUTHENTICATED'});
 assert.deepEqual(setting(),existing());assert.deepEqual(audit,[]);
});

test('new orders are blocked while original orders, virtual snapshots and request conflicts remain recoverable',async()=>{
 const {user,admin,service,orders,audit}=fixture('managed',existing());
 const input={kind:'points_recharge',packageId,version:7,requestKey:randomUUID()};
 for(const q of [input,{kind:'balance_recharge',tierId},{kind:'balance_custom',amountCents:50}]){
  await assert.rejects(service.create(user,{...q,version:7,requestKey:randomUUID()}),disabled);
 }
 assert.deepEqual(orders,[]);assert.deepEqual(audit,[]);
 const old={...user,id:'previous',requestKey:input.requestKey,payloadHash:walletHash(input),kind:input.kind,status:'paid',
  amount:100,currency:'CNY',product:{...existing().config.points[0],asset:'points',base:10,gift:1}};
 orders.push(old);
 assert.equal((await service.create(user,input)).id,old.id);
 await assert.rejects(service.create(user,{...input,version:8}),{code:'RECHARGE_REQUEST_CONFLICT',status:409});
 assert.equal((await service.byRequest(user,input.requestKey)).id,old.id);
 assert.equal((await service.detail(user,old.id)).id,old.id);
 assert.equal((await service.consumerOrders(user,{})).items[0].id,old.id);
 assert.equal((await service.adminOrders(admin,tenantId,'managed',{})).items[0].id,old.id);
 assert.equal(virtualRechargeOrder({...old,_recharge:true}).snapshot.id,packageId);
 assert.equal(orders.length,1);assert.deepEqual(audit,[]);
});

test('explicit wallet activation locks the site, records one empty setting and keeps adjustments gated until then',async()=>{
 const {service,admin,user,enable,setting,audit}=fixture(),args=[admin,tenantId,'managed',userId];
 const before=await service.adminAssets(...args);
 assert.equal(before.builtInRecharge,false);assert.equal(before.enabled,false);assert.equal(before.assets.points.amount,12);
 assert.equal((await service.wallet.read(user)).points.amount,12);
 for(const kind of ['gift','adjust'])await assert.rejects(service.adminAssets(...args,{kind}),{code:'WALLET_NOT_ENABLED',status:409});
 assert.equal(setting(),null);assert.deepEqual(audit,[]);
 const expected={applicationKey:'managed',enabled:true,version:1};
 assert.deepEqual(await enable({}),{...expected,created:true});
 assert.deepEqual(await enable(),{...expected,created:false});
 assert.deepEqual(setting(),{version:1,config:rechargeDefaults()});
 assert.equal(audit.length,1);assert.equal(audit[0].action,'wallet.enable');assert.equal(audit[0].actor,admin.id);
 assert.equal(audit[0].tenantId,tenantId);assert.equal(audit[0].applicationKey,'managed');
 assert.equal((await service.adminAssets(...args)).enabled,true);
 await assert.rejects(service.config(admin,tenantId,'managed'),disabled);
});

test('an activated application wallet can post and replay adjustments while both ledger views stay readable',async()=>{
 const {db,scope,service,admin,user,enable,audit}=fixture(),args=[admin,tenantId,'managed',userId];
 const account={...scope,userId,asset:'points',id:'wallet',amount:0n,version:0},entries=[],lots=[];
 db.walletAccount={
  upsert:async()=>account,findMany:async()=>[account],
  findUnique:async({where})=>{assert.deepEqual(where.tenantId_applicationKey_userId_asset,{...scope,userId,asset:'points'});return account},
  update:async({data})=>{account.amount=data.amount;account.version+=data.version.increment}
 };
 db.walletEntry={
  findUnique:async({where})=>entries.find(e=>e.requestKey===where.accountId_requestKey.requestKey),
  create:async({data})=>{entries.push(data);return data},findMany:async()=>entries,count:async()=>entries.length
 };
 db.walletLot={
  create:async({data})=>{lots.push(data);return data},findMany:async()=>lots,
  update:async({data})=>{lots[0].remaining-=data.remaining.decrement}
 };
 await enable();
 for(const q of [{kind:'gift',amount:12,version:0},{kind:'adjust',amount:5,version:1}]){
  const input={...q,reason:'调整测试',requestKey:randomUUID()},first=await service.adminAssets(...args,input);
  assert.equal(first.builtInRecharge,false);assert.equal(first.enabled,true);
  assert.deepEqual(await service.adminAssets(...args,input),first);
 }
 assert.equal((await service.wallet.read(user)).points.amount,7);assert.equal(lots[0].remaining,7n);
 const ledger=await service.adminRecords(...args,'points',{});
 assert.deepEqual(ledger,await service.wallet.consumerRecords(user,'points',{}));
 assert.deepEqual(ledger.items.map(e=>e.delta),[12,-5]);
 assert.deepEqual(audit.map(row=>row.action),['wallet.enable','wallet.gift','wallet.adjust']);
});

test('wallet activation keeps all prior data and rejects client-supplied settings or missing grants and bindings',async()=>{
 const old=fixture('managed',existing());
 assert.deepEqual(await old.enable(),{applicationKey:'managed',enabled:true,version:7,created:false});
 assert.deepEqual(old.setting(),existing());assert.deepEqual(old.audit,[]);
 for(const grant of ['entitlements.read','entitlements.write']){
  for(const authority of ['session','current']){
   const current=fixture(),grants=authority==='session'?current.admin.permissions:current.grants;
   grants.splice(grants.indexOf('managed:'+grant),1);
   await assert.rejects(current.enable(),{code:'FORBIDDEN'});
   assert.equal(current.setting(),null);
  }
 }
 const f=fixture();
 await assert.rejects(f.enable({config:rechargeDefaults()}),{code:'WALLET_INPUT_INVALID'});
 await assert.rejects(f.service.enableWallet(f.admin,'site-b','managed'),{code:'FORBIDDEN'});
 await assert.rejects(f.service.enableWallet(f.admin,tenantId,'ordinary'),{code:'FORBIDDEN'});
 await assert.rejects(fixture('no-payments').enable(),{code:'FORBIDDEN'});
 f.binding.activeSlot=null;
 await assert.rejects(f.enable(),{code:'APPLICATION_NOT_OPEN'});
 assert.equal(f.setting(),null);assert.deepEqual(f.audit,[]);
});

test('system, ordinary applications and explicit opt-in retain configuration, catalogs and order creation',async()=>{
 for(const key of ['system','ordinary','explicit']){
  const {service,admin,user,scope,enable,entry}=fixture(key,existing());
  assert.equal(Object.hasOwn(await entry(),'builtInRecharge'),false);
  assert.deepEqual(await service.publicCatalog(scope),{version:7,...existing().config});
  assert.equal((await service.catalog(user)).points.length,1);
  assert.equal((await service.config(admin,tenantId,key)).version,7);
  await assert.rejects(enable(),{code:'WALLET_ENABLE_UNAVAILABLE',status:403});
  assert.equal((await service.saveConfig(admin,tenantId,key,existing())).version,8);
  assert.equal((await service.create(user,{kind:'points_recharge',requestKey:randomUUID(),packageId,version:8})).amountCents,100);
 }
});

test('asset actions use the same trusted option for guests, members, H5 and both decoration previews',async()=>{
 const block=decorationBlock('assets','wallet'),original=structuredClone(block);
 for(const key of ['managed','ordinary','system']){
  const {db,scope,user,admin}=fixture(key);
  db.tenantDecoration={findUnique:async()=>null};
  db.tenantConsumerSetting={findUnique:async()=>null};
  const decoration=new TenantDecoration(db,{}),previews=new DecorationPreviews(db,{}),h5=new TenantH5(db,{});
  h5.resolve=async()=>scope;
  previews.entries.set('sample',{s:admin,tenantId,key,scheme:basicDecoration.defaults(),expiresAt:Date.now()+60000});
  const views=[await decoration.view(admin,tenantId),await decoration.publicView(scope),await decoration.published(user),
   await h5.publicDecoration({}),await previews.view('sample')];
  for(const view of views){
   assert.equal(view.builtInRecharge,key==='managed'?false:undefined);
   for(const member of [null,{accountAssets:{points:42,balanceCents:123}}]){
    const items=accountAssetItems(member,block,view.builtInRecharge);
    assert.deepEqual(items.map(item=>[item.action,item.target]),key==='managed'
     ?[['积分明细','system:points-records'],['余额明细','system:balance-records']]
     :[['积分充值','member'],['余额充值','system:recharge']]);
    assert.deepEqual(items.map(item=>item.value),member?['42','1.23']:['0','0.00']);
   }
  }
 }
 assert.deepEqual(block,original);
});
