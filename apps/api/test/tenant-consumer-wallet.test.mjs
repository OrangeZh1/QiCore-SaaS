import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setApplicationDefinitions} from '../src/applications/catalog-state.mjs';
import {TenantConsumers} from '../src/core/tenant-consumers.mjs';
import {Recharge} from '../src/core/recharge.mjs';

const tenantId='site-a',permissions=['consumers.read','entitlements.read','entitlements.write'];
// A profile adapter cannot grant access by filling in asset fields itself.
const profile=userId=>({userId,user:{id:userId},wallet:{points:999},assets:{points:999},membership:{active:true}});
const consumers={
 list:async()=>({items:['one','two'].map(profile),total:2,page:1,pageSize:20}),
 detail:async(_db,_site,id)=>profile(id)
};
const historic={points:7,membership:{active:false,expiresAt:null}};
const consumerAssets={
 summaries:async(db,site,ids)=>{db.legacyReads++;assert.equal(site,tenantId);return new Map(ids.map(id=>[id,historic]))},
 read:async(db,site,id)=>{db.legacyReads++;assert.equal(site,tenantId);assert.equal(id,'one');return historic}
};
setApplicationDefinitions([
 {key:'wallet-only',payments:true},{key:'combined',payments:true,consumerAssets},
 {key:'wallet-membership',payments:true,consumerAssets:{...consumerAssets,pointsSource:'wallet'}},
 {key:'legacy',consumerAssets},{key:'profiles'}
].map(app=>({...app,name:app.key,permissions,consumers})));

function setup(key,{grants=permissions,enabled=false,revoke=false}={}){
 const prefix=key==='system'?'tenant':key;
 const session={_admin:true,id:'operator',role:'tenant',tenantIds:[tenantId],tokenHash:'fixture',permissions:grants.map(p=>prefix+':'+p)};
 const scope={tenantId,applicationKey:key};
 let current=session.permissions;
 const db={
  legacyReads:0,settingsReads:0,walletReads:0,
  async $transaction(callback){
   const result=await callback(db);
   if(revoke)current=[prefix+':consumers.read'];
   return result;
  },
  adminAccount:{findUnique:async()=>({enabled:true,role:{portal:'tenant',enabled:true,permissions:current},scopes:[{tenantId}]})},
  adminSession:{findFirst:async()=>({})},tenant:{findUnique:async()=>({enabled:true})},
  tenantApplication:{findMany:async()=>key==='system'?[]:[{applicationKey:key}]},
  memberLevel:{findMany:async()=>[]},memberTag:{findMany:async()=>[]},memberRule:{findUnique:async()=>null},
  tenantConsumerSetting:{findUnique:async()=>null},
  consumerProfile:{
   findMany:async({where})=>where.userId?[]:[{userId:'one'},{userId:'two'}],
   count:async()=>2,findUnique:async()=>({userId:'one'})
  },
  rechargeSetting:{count:async({where})=>{
   db.settingsReads++;assert.deepEqual(where,{...scope,version:{gt:0}});return Number(enabled);
  }},
  walletAccount:{findMany:async({where})=>{
   db.walletReads++;
   assert.deepEqual(where,{...scope,userId:typeof where.userId==='string'?'one':{in:['one','two']}});
   return [{userId:'one',asset:'balance',amount:125n},{userId:'one',asset:'points',amount:42n}];
  }}
 };
 const service=new TenantConsumers(db);
 const list=()=>service.list(session,tenantId,{applicationKey:key});
 const detail=()=>service.detail(session,tenantId,key,'one');
 return{db,session,list,detail};
}

test('wallet-only and system users keep real funds without recharge settings, including empty accounts',async()=>{
 for(const key of ['wallet-only','system']){
  const fixture=setup(key),list=await fixture.list(),detail=await fixture.detail();
  for(const view of [list,detail]){
   assert.equal(view.walletAccess,'readable');assert.equal(view.walletEnabled,false);
   assert.equal(view.canManageWallet,true);assert.equal(view.canManageAssets,false);
   assert.equal(view.membershipAccess,'unavailable');
  }
  for(const row of [list.items[0],detail]){
   assert.deepEqual(row.wallet,{points:42,balanceCents:125});
   assert.equal(row.membership,undefined);assert.equal(row.assets,undefined);
  }
  assert.deepEqual(list.items[1].wallet,{points:0,balanceCents:0});
  assert.equal(fixture.db.walletReads,2,'one batched query for the page and one for the detail');
 }
});

test('a read-only wallet does not grant adjustments or membership access',async()=>{
 const fixture=setup('wallet-only',{grants:['consumers.read','entitlements.read'],enabled:true});
 for(const view of [await fixture.list(),await fixture.detail()]){
  assert.equal(view.walletAccess,'readable');assert.equal(view.walletEnabled,true);
  assert.equal(view.canManageWallet,false);assert.equal(view.canManageAssets,false);
 }
 await assert.rejects(new Recharge(fixture.db).adminAssets(fixture.session,tenantId,'wallet-only','one',{kind:'gift'}),{code:'FORBIDDEN'});
});

test('membership supplied separately does not hide wallet funds or enable adjustments before recharge setup',async()=>{
 const key='wallet-membership',fixture=setup(key),list=await fixture.list(),detail=await fixture.detail();
 for(const view of [list,detail]){
  assert.equal(view.walletAccess,'readable');assert.equal(view.membershipAccess,'readable');
  assert.equal(view.walletEnabled,false);assert.equal(view.canManageWallet,true);
 }
 for(const row of [list.items[0],detail]){
  assert.deepEqual(row.wallet,{points:42,balanceCents:125});assert.deepEqual(row.membership,historic.membership);
 }
 assert.equal(list.items[1].wallet.points,0);
 const scope={tenantId,applicationKey:key};
 fixture.db.$queryRaw=async()=>[];
 fixture.db.tenantApplication.findUnique=async({where})=>{
  assert.deepEqual(where.tenantId_applicationKey,scope);return{...scope,activeSlot:1,enabled:true};
 };
 fixture.db.rechargeSetting.findUnique=async({where})=>{
  assert.deepEqual(where.tenantId_applicationKey,scope);return null;
 };
 const service=new Recharge(fixture.db);
 for(const kind of ['gift','adjust']){
  await assert.rejects(service.adminAssets(fixture.session,tenantId,key,'one',{kind}),{code:'WALLET_NOT_ENABLED',status:409});
 }
});

test('missing permissions and absent providers return distinct states without reading any assets',async()=>{
 for(const [key,wallet,membership] of [
  ['combined','denied','denied'],['wallet-membership','denied','denied'],
  ['wallet-only','denied','unavailable'],['legacy','unavailable','denied'],['profiles','unavailable','unavailable']
 ]){
  const fixture=setup(key,{grants:['consumers.read','entitlements.write'],enabled:true});
  const list=await fixture.list(),detail=await fixture.detail();
  for(const view of [list,detail]){
   assert.equal(view.walletAccess,wallet);assert.equal(view.membershipAccess,membership);
   assert.equal(view.walletEnabled,false);assert.equal(view.canManageWallet,false);assert.equal(view.canManageAssets,false);
  }
  for(const row of [...list.items,detail]){
   assert.equal(row.wallet,undefined);assert.equal(row.assets,undefined);assert.equal(row.membership,undefined);
  }
  assert.equal(fixture.db.walletReads+fixture.db.settingsReads+fixture.db.legacyReads,0);
 }
});

test('legacy points remain primary until explicit recharge opt-in, membership always belongs to the adapter',async()=>{
 for(const [key,enabled] of [['legacy',false],['combined',false],['combined',true]]){
  const fixture=setup(key,{enabled}),list=await fixture.list(),detail=await fixture.detail();
  for(const view of [list,detail]){
   assert.equal(view.membershipAccess,'readable');assert.equal(view.canManageAssets,true);
   assert.equal(view.walletAccess,enabled?'readable':'unavailable');assert.equal(view.walletEnabled,enabled);
   assert.equal(view.canManageWallet,key==='combined');
  }
  for(const row of [list.items[0],detail]){
   assert.deepEqual(row.assets,historic);assert.deepEqual(row.membership,historic.membership);
   assert.deepEqual(row.wallet,enabled?{points:42,balanceCents:125}:undefined);
  }
  assert.equal(fixture.db.walletReads,enabled?2:0);
 }
});

test('revocation before returning a snapshot rejects both list and detail',async()=>{
 for(const operation of ['list','detail']){
  const fixture=setup('wallet-only',{revoke:true});
  await assert.rejects(fixture[operation](),{code:'FORBIDDEN'});
  assert.equal(fixture.db.walletReads,1);
 }
});

test('wallet and membership permissions do not grant access to consumer profiles',async()=>{
 const fixture=setup('wallet-membership',{grants:['entitlements.read','entitlements.write'],enabled:true});
 await assert.rejects(fixture.list(),{code:'FORBIDDEN',status:403});
 await assert.rejects(fixture.detail(),{code:'FORBIDDEN',status:403});
 assert.equal(fixture.db.walletReads+fixture.db.settingsReads+fixture.db.legacyReads,0);
});

test('a wallet lookup cannot fall through to another tenant or an unspecified application',async()=>{
 const {db,session}=setup('wallet-only'),service=new TenantConsumers(db);
 await assert.rejects(service.list(session,'site-b',{applicationKey:'wallet-only'}),{code:'FORBIDDEN'});
 await assert.rejects(service.detail(session,tenantId,'combined','one'),{code:'FORBIDDEN'});
 await assert.rejects(service.detail(session,tenantId,undefined,'one'),{code:'CONSUMER_INPUT_INVALID'});
 assert.equal(db.walletReads+db.settingsReads+db.legacyReads,0);
});
