import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {PlatformOverview} from '../src/core/platform-overview.mjs';
import {isolatedDatabase} from './fixtures/isolated-database.mjs';

test('platform overview counts tenant-scope impersonation activity and keeps platform maintenance separate',{skip:!process.env.TEST_DATABASE_URL},async t=>{
 const {db}=await isolatedDatabase(t);
 await db.tenant.createMany({data:[{id:'site-a',name:'A'},{id:'site-b',name:'B'}]});
 await db.adminRole.create({data:{id:'root-role',portal:'admin',name:'Root',permissions:['overview.read']}});
 await db.adminAccount.create({data:{id:'root',username:'root',nickname:'Root',passwordHash:'fixture',roleId:'root-role'}});
 const audit=(scope,tenantId,actor,action)=>({id:randomUUID(),scope,tenantId,actor,action,details:{}});
 await db.audit.createMany({data:[audit('tenant','site-a','root','mini.config.save'),audit('tenant','site-a','owner','channel.h5.save'),audit('tenant','site-b','owner-b','consumer.settings.save'),audit('platform','site-a','root','tenant.edit'),audit('platform','site-a','root','tenant.impersonation.start'),audit('platform','__platform__','root','admin.login'),audit('platform','__platform__','root','admin.demo-login')]});
 const service=new PlatformOverview(db),result=await service.view({_admin:true,role:'root',permissions:['overview.read']},{ready:true,latencyMs:0});
 assert.equal(result.counts.tenantTotalOperations,3);assert.equal(result.counts.todayOperations,3);assert.equal(result.counts.activeTenants,2);assert.equal(result.counts.logins,1);
 assert.equal(result.activity.at(-1).total,3);
 await assert.rejects(service.view({_admin:true,role:'tenant',permissions:['overview.read']},{ready:true}),e=>e.code==='FORBIDDEN');
});
