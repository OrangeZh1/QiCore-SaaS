import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setApplicationDefinitions} from '../src/applications/catalog-state.mjs';
import {TenantApplications} from '../src/applications/service.mjs';
import {reclaimExpiredPaymentLeases} from '../src/payments/pending-work.mjs';

const tenantId='fixture',key='domain-check';
setApplicationDefinitions([{key,name:key,permissions:['orders.read'],payments:true}]);

test('client access follows the live binding, including a role without an application grant',async()=>{
 const site={id:tenantId,enabled:true};
 const binding={tenantId,applicationKey:key,activeSlot:1,enabled:true};
 const db={tenant:{findMany:async()=>[{...site}]},tenantApplication:{findMany:async()=>[binding]}};
 const service=new TenantApplications(db);
 const permissions=['tenant:orders.read'];
 service.actor=async()=>({scopes:[{tenantId}],role:{permissions}});
 const access=async()=>(await service.entry({permissions},{tenantId})).tenant.clientAccess;
 assert.deepEqual(await access(),{key,permissions:[],features:['payments']});
 permissions.push(key+':orders.read');
 assert.deepEqual((await access()).permissions,['orders.read']);
 const missing=await service.entry({id:'fixture'},{tenantId});
 assert.deepEqual(missing.tenant.clientAccess.permissions,[],'missing session grants must not activate menu entries');
 binding.enabled=false;
 const fallback=await access();
 assert.equal(fallback.key,'system');
 assert.deepEqual(fallback.permissions,['orders.read']);
 assert.ok(fallback.features.includes('payments'));
});

test('a lease renewed after discovery cannot be cleared by a previous owner',async()=>{
 const now=new Date(),expired={id:'old',leaseToken:'old',leaseUntil:new Date(1)};
 let updates=0;
 const db={paymentRecord:{
  async findMany({where}){
   assert.equal(where.tenantId,tenantId);assert.equal(where.applicationKey,key);
   assert.equal(where.leaseUntil.lte,now);assert.ok(!where.state.in.includes('READY'));
   return [expired];
  },
  async updateMany({where,data}){
   assert.equal(where.leaseToken,expired.leaseToken);assert.equal(where.leaseUntil,expired.leaseUntil);
   assert.equal(where.id,expired.id);assert.equal(where.applicationKey,key);
   assert.deepEqual(data,{leaseToken:null,leaseUntil:null});updates++;
   return {count:0};
  }
 }};
 await reclaimExpiredPaymentLeases(db,tenantId,key,now);
 assert.equal(updates,1);
});
