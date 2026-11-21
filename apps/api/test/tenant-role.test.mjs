import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';

test('existing installation gains trusted application permissions only in the built-in role, without widening scoped or custom roles',async t=>{
 const root=mkdtempSync(join(tmpdir(),'qicore-role-check-'));t.after(()=>{assert.ok(resolve(root).startsWith(resolve(tmpdir())));rmSync(root,{recursive:true,force:true})});
 const path=join(root,'application');mkdirSync(join(path,'server'),{recursive:true});
 writeFileSync(join(path,'application.json'),JSON.stringify({format:'qicore-application-v1',key:'fixture',packageKey:'app_fixture',version:'1.0.0',name:'Fixture',pendingTasks:[]}));
 writeFileSync(join(path,'server/main.mjs'),"export const format='qicore-application-v1',version='1.0.0';export const definition={key:'fixture',licensePackageKey:'app_fixture',name:'Fixture',permissions:['settings.read','settings.write'],defaultConfig:()=>({}),validateConfig:x=>x};export function createRuntime(){}");
 process.env.QICORE_LOCAL_COMPONENTS=JSON.stringify({app_fixture:{version:'1.0.0',manifestSha256:'b'.repeat(64),path,type:'app',entrypoint:'server/main.mjs'}});
 const {AdminAuth,ensureTenantAdministratorRole}=await import('../dist/core/admin-auth.mjs');
 const {foundationTenantPermissions}=await import('../dist/core/admin-identity.mjs');
 const {tenantGrants}=await import('../dist/core/tenant-access.mjs');
 const {TenantApplications}=await import('../dist/applications/service.mjs');
 const role={id:'builtin',systemCode:'tenant-admin',portal:'tenant',enabled:true,version:1,permissions:[...foundationTenantPermissions,'removed:records.read']},audits=[];
 const db={adminAccount:{count:async()=>1},$queryRaw:async()=>[],adminRole:{
  upsert:async q=>{assert.equal(q.where.systemCode,'tenant-admin');return role},findUniqueOrThrow:async()=>role,
  update:async q=>{role.permissions=q.data.permissions;role.version++;return role}
 },audit:{create:async({data})=>audits.push(data)}};db.$transaction=async fn=>fn(db);
 const auth=new AdminAuth(db,{}, {directory:join(root,'auth')});await auth.bootstrap();
 assert.ok(role.permissions.includes('fixture:settings.read'));assert.ok(role.permissions.includes('fixture:settings.write'));
 assert.ok(role.permissions.includes('removed:records.read'));assert.equal(role.version,2);assert.equal(audits.length,1);
 await auth.bootstrap();await ensureTenantAdministratorRole(db);assert.equal(role.version,2);assert.equal(audits.length,1);
 const account={id:'owner',role,scopes:[{tenantId:'tenant-one',enabled:true}]};
 const apiView=auth.view(account);assert.ok(apiView.permissions.includes('fixture:settings.read'));assert.ok(!apiView.permissions.includes('removed:records.read'));
 const apps=new TenantApplications({tenant:{findMany:async()=>[{id:'tenant-one',name:'Tenant',enabled:true}]},tenantApplication:{findMany:async()=>[{tenantId:'tenant-one',applicationKey:'fixture',enabled:true}]}});apps.actor=async()=>account;
 assert.equal((await apps.entry({id:'owner'},{tenantId:'tenant-one'})).applications[0].state,'available');
 assert.deepEqual(tenantGrants({...account,role:{permissions:['tenant:settings.read']}},'tenant-one'),['tenant:settings.read']);
 assert.deepEqual(tenantGrants({...account,scopes:[{tenantId:'tenant-one',enabled:true,permissionRoleId:'restricted',permissionRole:{tenantId:'tenant-one',enabled:true,permissions:['fixture:settings.read']}}]},'tenant-one'),['fixture:settings.read']);
 role.enabled=false;await ensureTenantAdministratorRole(db);assert.equal(role.enabled,false);
 role.portal='admin';await assert.rejects(ensureTenantAdministratorRole(db),{code:'ROLE_UNAVAILABLE'});
});
