import test from 'node:test';
import assert from 'node:assert/strict';
import {publicApplicationCatalog} from '../src/applications/public-catalog.mjs';
import {TenantApplications} from '../src/applications/service.mjs';

const scope={tenantId:'sample',applicationKey:'demo'};
test('即使数据库忽略大小写，目录也不接受不同拼写的站点编号',async()=>{
  const apps=new TenantApplications({tenant:{findUnique:async()=>({id:'Sample',enabled:true})}});
  apps.assertLicensed=()=>{};
  const runtime={key:'demo',publicCatalog(){assert.fail('unexpected disclosure')}};
  await assert.rejects(publicApplicationCatalog(scope,apps,()=>runtime),{code:'TENANT_MISSING',status:404});
});
test('应用公开目录只转交站点和应用，前后复核当前访问资格',async()=>{
  const trace=[];
  const apps={async available(...args){trace.push(args)}};
  const catalog={items:[]};
  const runtime={key:'demo',async publicCatalog(input){trace.push(input);return catalog}};
  assert.equal(await publicApplicationCatalog(scope,apps,()=>runtime),catalog);
  assert.deepEqual(trace,[['sample','demo'],scope,['sample','demo']]);
  await assert.rejects(publicApplicationCatalog({...scope,userId:'injected'},apps,()=>runtime),{code:'CATALOG_INPUT_INVALID'});
  await assert.rejects(publicApplicationCatalog(scope,apps,()=>({key:'demo'})),{code:'NOT_FOUND'});
  await assert.rejects(publicApplicationCatalog(scope,apps,()=>({...runtime,key:'other'})),{code:'NOT_FOUND'});
  assert.equal(trace.length,3);
});

test('站点已停用时不调用目录，读取中撤销授权不返回数据',async()=>{
  for(const limit of [1,2]){
    let checks=0,reads=0;
    const apps={async available(){if(++checks===limit)throw Error('disabled')}};
    await assert.rejects(publicApplicationCatalog(scope,apps,()=>({key:'demo',publicCatalog(){reads++;return {}}})),/disabled/);
    assert.equal(reads,limit-1);
  }
});
