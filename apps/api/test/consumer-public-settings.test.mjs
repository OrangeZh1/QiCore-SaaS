import test from 'node:test';
import assert from 'node:assert/strict';
import {ConsumerAuth} from '../src/core/consumer-auth.mjs';

test('公开登录设置仅返回本站版权备案和当前应用邮件能力',async()=>{
  const platform={copyright:'平台',filing:{icpNumber:'ICP',policeNumber:'P',icpLink:'',policeLink:'',hidden:'private'}};
  const site={copyright:'站点',filing:{icpNumber:'I',icpLink:'https://example.test/',policeNumber:'',policeLink:''}};
  const db={
    tenantConsumerSetting:{findUnique:async()=>null},
    tenantPolicyDocument:{findMany:async()=>[{kind:'terms',title:'用户协议',currentVersion:3}]},
    tenantDecoration:{findUnique:async()=>({published:{}})},
    tenant:{findUnique:async()=>({name:'示例'})},
    tenantSiteSetting:{findUnique:async({where})=>where.tenantId==='first'?{config:site}:null},
    siteSetting:{findUnique:async()=>({config:platform})}
  };
  const auth=new ConsumerAuth(db,{}, {emailEnabled:async(id,key)=>id==='first'&&key==='shop'});
  const calls=[];
  auth.applications.available=async(...args)=>calls.push(args);
  for(const [tenantId,applicationKey,enabled,expected] of [
    ['first','shop',true,site],['first','editor',false,site],['second','shop',false,platform]
  ]){
    const current=await auth.settings({tenantId,applicationKey});
    assert.equal(current.registration.emailEnabled,enabled);
    assert.equal(current.copyright,expected.copyright);
    assert.equal(current.filing.icpNumber,expected.filing.icpNumber);
    assert.equal(current.filing.policeNumber,expected.filing.policeNumber);
    assert.equal(current.filing.hidden,undefined);
    assert.deepEqual(current.policies,[{kind:'terms',title:'用户协议',version:3}]);
    assert.deepEqual(calls.slice(-2),[[tenantId,applicationKey],[tenantId,applicationKey]]);
  }
});
