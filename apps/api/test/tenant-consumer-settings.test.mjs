import {test} from 'node:test';
import assert from 'node:assert/strict';
import {TenantConsumerSettings,consumerSettingDefaults,nextMemberNumber} from '../src/core/tenant-consumer-settings.mjs';

function fixture(existing=null){
 const tenantId='tenant-a',key='app-a',session={id:'admin'};
 let row=existing;
 const db={
  $queryRaw:async(sql,...params)=>{assert.match(sql.join('?'),/FOR UPDATE/);assert.deepEqual(params,[tenantId,key])},
  tenantConsumerSetting:{
   findUnique:async({where})=>{assert.deepEqual(where,{tenantId_applicationKey:{tenantId,applicationKey:key}});return structuredClone(row)},
   upsert:async({create,update})=>{
    if(!row)row={nextNumber:1,...create};
    else row={...row,...update,version:row.version+(update.version?.increment??0)};
   }
  },
  tenant:{findUnique:async()=>({name:'测试站点'})},tenantSiteSetting:{findUnique:async()=>null},audit:{create:async()=>{}}
 };
 const settings=new TenantConsumerSettings(db);
 settings.apps={admin:async()=>{},transaction:work=>work(db),featureContext:async()=>({selected:{key},sources:[],permissions:['settings.read','settings.write']})};
 return {
  issue:()=>nextMemberNumber(db,tenantId,key),
  save:users=>settings.save(session,tenantId,key,'users',{version:row?.version??0,config:{...consumerSettingDefaults().users,...users}})
 };
}

test('未设置编号时从 001 开始，可改为两位并在 99 后继续递增',async()=>{
 const defaults=fixture();
 assert.equal(await defaults.issue(),'001');
 assert.equal(await defaults.issue(),'002');
 const two=fixture();
 assert.equal((await two.save({digits:2})).nextNumber,1);
 assert.equal(await two.issue(),'01');
 await two.save({digits:2,start:99});
 assert.equal(await two.issue(),'99');
 assert.equal(await two.issue(),'100');
});

test('保留旧编号配置，变更前缀、位数或调低起点均不复用已分配的序号',async()=>{
 const config=consumerSettingDefaults();
 config.users={prefix:'HY',digits:8,start:1,defaultAvatar:null};
 const service=fixture({config,version:0,nextNumber:8});
 assert.equal(await service.issue(),'HY00000008');
 assert.equal((await service.save({digits:2})).nextNumber,9);
 assert.equal(await service.issue(),'09');
 await service.save({digits:12,prefix:'VIP',start:27});
 assert.equal(await service.issue(),'VIP000000000027');
 await service.save({digits:3,start:1});
 assert.equal(await service.issue(),'028');
});

test('位数必须为 2 至 12 的整数，拒绝非法设置后仍能按原规则分配',async()=>{
 const service=fixture();
 for(const digits of [1,2.5,13]){
  await assert.rejects(service.save({digits}),{code:'CONSUMER_SETTINGS_INVALID',message:/会员编号位数/});
 }
 assert.equal(await service.issue(),'001');
});
