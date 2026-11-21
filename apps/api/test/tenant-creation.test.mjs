import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {TenantManagement} from '../dist/core/tenant-management.js';
import {setApplicationDefinitions} from '../dist/applications/catalog-state.mjs';
import {bindApplicationLicensing,TenantApplications} from '../dist/applications/service.mjs';
import {isolatedDatabase} from './fixtures/isolated-database.mjs';

test('new tenant identifiers contain exactly five lowercase letters or digits',()=>{
 const service=new TenantManagement({},()=>Buffer.alloc(32));
 const ids=Array.from({length:100},()=>service.nextTenantId());assert.ok(ids.every(id=>/^[a-z0-9]{5}$/.test(id)));assert.ok(new Set(ids).size>1);
});

test('transaction retries yield to the lock holder without widening the four-attempt bound',async()=>{
 for(const create of [db=>new TenantManagement(db,()=>Buffer.alloc(32)),db=>new TenantApplications(db)]){
  let attempts=0,actionCalls=0,released=false;const deadlock=Object.assign(Error('fixture deadlock'),{code:'P2010',meta:{code:'1213'}});
  const releaseTimer=setTimeout(()=>{released=true},0);
  const action=async()=>{actionCalls++;return 'committed'};
  const service=create({$transaction:async fn=>{attempts++;assert.equal(fn,action);if(!released)throw deadlock;return fn()}});
  try{assert.equal(await service.transaction(action),'committed')}finally{clearTimeout(releaseTimer)}assert.equal(attempts,2);assert.equal(actionCalls,1);
  attempts=0;const exhausted=create({$transaction:async()=>{attempts++;throw deadlock}});
  await assert.rejects(exhausted.transaction(action),error=>error===deadlock);assert.equal(attempts,4);
  attempts=0;const invalid=Object.assign(Error('fixture invalid SQL'),{code:'P2010',meta:{code:'1054'}}),notRetryable=create({$transaction:async()=>{attempts++;throw invalid}});
  await assert.rejects(notRetryable.transaction(action),error=>error===invalid);assert.equal(attempts,1);
 }
});

test('server-generated tenant IDs retry collisions, replay requests and enforce quotas without changing legacy IDs',{skip:!process.env.TEST_DATABASE_URL},async t=>{
 const {db}=await isolatedDatabase(t),key='tenant-id-fixture',permissions=['tenants.read','tenants.write','accounts.read','accounts.write'];let limit=10;
 setApplicationDefinitions([{key,name:'Tenant fixture',permissions:[],defaultConfig:()=>({}),validateConfig:value=>value}]);
 bindApplicationLicensing(db,{allowed:()=>true,assert(){},limit:()=>limit});
 await db.adminRole.createMany({data:[{id:'platform-role',name:'Platform',portal:'admin',permissions},{id:'owner-role',name:'Owner',portal:'tenant',permissions:[]}]});
 await db.adminAccount.createMany({data:[{id:'platform',username:'platform',nickname:'Platform',passwordHash:'fixture',roleId:'platform-role'},{id:'owner',username:'owner',nickname:'Owner',passwordHash:'fixture',roleId:'owner-role'}]});
 await db.adminSession.create({data:{tokenHash:'a'.repeat(64),csrfHash:'b'.repeat(64),adminId:'platform',portal:'admin',expiresAt:new Date(Date.now()+60000)}});
 const legacy=await db.tenant.create({data:{id:'photo-dev',name:'Legacy',applications:{create:{applicationKey:key,config:{retained:true}}}}});
 await db.tenant.create({data:{id:'abc12',name:'Collision fixture'}});
 const s={_admin:true,role:'root',id:'platform',permissions,tokenHash:'a'.repeat(64)},service=new TenantManagement(db,()=>Buffer.alloc(32)),randomId=service.nextTenantId.bind(service);
 const input=()=>({requestId:randomUUID(),name:'新租户',applicationKey:key,ownerAdminId:'owner'});
 let attempts=0;const candidates=['abc12','abc12','0xy9z'];service.nextTenantId=()=>{attempts++;return candidates.shift()};
 const request=input(),created=await service.createTenant(s,request);assert.equal(created.id,'0xy9z');assert.equal(attempts,3);assert.equal(created.ownerAdminId,'owner');
 assert.equal((await service.createTenant(s,request)).id,created.id);assert.equal(attempts,3);assert.equal(await db.tenantApplication.count({where:{tenantId:created.id}}),1);
 await assert.rejects(service.createTenant(s,{...request,name:'不同内容'}),{code:'REQUEST_CONFLICT'});
 await assert.rejects(service.createTenant(s,{...input(),id:'manual-id'}),{code:'FORM_INVALID'});
 const before=await db.tenant.count();attempts=0;service.nextTenantId=()=>{attempts++;return'abc12'};
 await assert.rejects(service.createTenant(s,input()),{code:'ACCOUNT_CONFLICT'});assert.equal(attempts,4,'collision retries are bounded');assert.equal(await db.tenant.count(),before);
 service.nextTenantId=randomId;limit=await db.tenantApplication.count({where:{applicationKey:key}})+1;
 const repeated=input(),results=await Promise.all([service.createTenant(s,repeated),service.createTenant(s,repeated),service.createTenant(s,repeated)]);
 assert.ok(results.every(row=>row.id===results[0].id));assert.match(results[0].id,/^[a-z0-9]{5}$/);assert.equal(await db.tenant.count(),before+1);assert.equal(await db.tenantApplication.count({where:{applicationKey:key}}),limit);
 limit++;
 const competing=await Promise.allSettled([service.createTenant(s,input()),service.createTenant(s,input())]);
 assert.equal(competing.filter(row=>row.status==='fulfilled').length,1);assert.equal(competing.find(row=>row.status==='rejected').reason.code,'APPLICATION_TENANT_LIMIT');assert.equal(await db.tenantApplication.count({where:{applicationKey:key}}),limit);
 limit++;const inline=await service.createTenant(s,{requestId:randomUUID(),name:'初始管理员入口',applicationKey:key,administrator:{username:'initial-owner',nickname:'Initial owner',password:'fixture-password-123'}});
 assert.match(inline.id,/^[a-z0-9]{5}$/);assert.equal(await db.adminTenantScope.count({where:{tenantId:inline.id,adminId:inline.ownerAdminId}}),1);
 assert.deepEqual(await db.tenant.findUnique({where:{id:legacy.id}}),legacy);assert.deepEqual((await db.tenantApplication.findUnique({where:{tenantId_applicationKey:{tenantId:legacy.id,applicationKey:key}}})).config,{retained:true});
 assert.ok((await service.tenants(s,{})).items.some(row=>row.id==='photo-dev'));
});
