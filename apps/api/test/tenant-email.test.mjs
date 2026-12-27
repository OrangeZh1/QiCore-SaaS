import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {setApplicationDefinitions} from '../src/applications/catalog-state.mjs';
import {StorageSecrets} from '../src/storage/secrets.mjs';
import {TenantEmail} from '../src/core/tenant-email.mjs';

const permissions=['settings.read','settings.write'];
setApplicationDefinitions(['app-a','app-b','no-consumers'].map(key=>({
 key,name:key,permissions,consumers:key==='no-consumers'?undefined:{}
})));
const config={enabled:true,host:'smtp.example.com',port:465,user:'sender',from:'sender@example.com'};
const password='fixture-only-secret',tenantId='site-a',applicationKey='app-a';
const id=({tenantId,applicationKey})=>tenantId+'/'+applicationKey;
const full={version:0,...config,password};
function fixture(){
 const rows=new Map(),audits=[],sent=[],factories=[],locks=[];
 const bindings=new Map([[tenantId,applicationKey],['site-b',applicationKey],['site-c','app-b'],['site-d','no-consumers'],['site-e','system']]);
 const grants=['app-a','app-b','no-consumers'].flatMap(key=>permissions.map(p=>key+':'+p)).concat('tenant:clientSettings.read','tenant:clientSettings.write');
 const s={_admin:true,role:'tenant',id:'operator',tokenHash:'fixture',tenantIds:[...bindings.keys()],permissions:grants};
 const db={
  permissions:grants,
  async $transaction(run){
   const state=structuredClone(rows),n=audits.length;
   this.onBegin?.();
   try{return await run(this)}catch(e){rows.clear();for(const entry of state)rows.set(...entry);audits.length=n;throw e}
  },
  $queryRaw:async(_query,...ids)=>{locks.push(ids);return[]},
  tenant:{findUnique:async()=>({enabled:true})},
  adminSession:{findFirst:async()=>({})},
  adminAccount:{findUnique:async()=>({enabled:true,role:{portal:'tenant',enabled:true,permissions:db.permissions},
   scopes:s.tenantIds.map(tenantId=>({tenantId}))})},
  tenantApplication:{
   findMany:async({where})=>bindings.get(where.tenantId)==='system'?[]:[{applicationKey:bindings.get(where.tenantId)}],
   findFirst:async()=>null,
   findUnique:async({where:{tenantId_applicationKey:q}})=>bindings.get(q.tenantId)===q.applicationKey?
    {...q,enabled:true,activeSlot:q.applicationKey==='system'?null:1}:null
  },
  tenantEmailSetting:{
   findUnique:async({where})=>{db.onRead?.();return rows.get(id(where.tenantId_applicationKey))??null},
   upsert:async({where,create,update})=>{
    const key=id(where.tenantId_applicationKey),old=rows.get(key);
    const row={...(old?{...old,...update}:create),updatedAt:new Date()};
    rows.set(key,row);return row;
   }
  },
  session:{findFirst:async({where})=>where.token===id(where)&&where.userId==='member'&&where.role==='user'?{}:null},
  consumerProfile:{findUnique:async()=>({enabled:true})},
  audit:{create:async({data})=>audits.push(data)}
 };
 const secrets=new StorageSecrets('.'),key=randomBytes(32);
 secrets.key=()=>key;secrets.assertExistingKey=async()=>{};
 const transport=options=>{
  factories.push(options);
  return{configured:true,async send(message){sent.push({options,message})}};
 };
 const service=new TenantEmail(db,secrets,{transport});
 const consumer=(site=tenantId,app=bindings.get(site))=>({tenantId:site,applicationKey:app,role:'user',userId:'member',token:site+'/'+app});
 const save=(body=full,site=tenantId,app=bindings.get(site))=>service.save(s,site,app,body);
 return{db,s,rows,audits,locks,sent,factories,secrets,service,consumer,save,bindings};
}

test('empty defaults, isolated versioned writes and audit fields expose no SMTP secret',async()=>{
 const f=fixture();
 const defaults=await f.service.view(f.s,tenantId,{});
 assert.deepEqual(defaults,{applicationKey,applications:[{key:applicationKey,name:applicationKey}],canWrite:true,version:0,
  updatedAt:null,enabled:false,host:'',port:465,user:'',from:'',hasPassword:false});
 assert.equal(f.rows.size,0);
 const saved=await f.save({...full,host:' SMTP.Example.com '});
 assert.deepEqual(saved,{...defaults,...config,version:1,updatedAt:f.rows.get(id(f.consumer())).updatedAt,hasPassword:true});
 assert.deepEqual(f.locks,[[tenantId],[tenantId,applicationKey]]);
 const row=f.rows.get(id(f.consumer()));
 assert.deepEqual(row.config,config);assert.ok(row.secretsCipher);
 assert.ok(!JSON.stringify([saved,row,f.audits]).includes(password));
 for(const secret of [config.host,config.user,config.from,row.secretsCipher])assert.ok(!JSON.stringify(f.audits).includes(secret));
 assert.equal(f.audits[0].action,'email.config.save');
 await assert.rejects(f.save(),{code:'EMAIL_CONFIG_CONFLICT',status:409});
 assert.equal(f.audits.length,1);assert.equal(f.factories.length,0);assert.equal(f.sent.length,0);
});

test('changing relay credentials needs a new password; disabling can preserve or explicitly clear it',async()=>{
 const f=fixture();await f.save();
 const keep={version:1,...config,password:''};
 for(const changes of [{host:'other.example.com'},{port:587},{user:'another'}]){
  await assert.rejects(f.save({...keep,...changes}),{code:'EMAIL_PASSWORD_REQUIRED',status:409});
 }
 const edited=await f.save({...keep,from:'different@example.com'});
 assert.equal(edited.hasPassword,true);
 const sender=await f.service.transportFor(f.consumer());
 await sender.send({email:'recipient@example.test',code:'123456'});
 assert.deepEqual(f.sent[0].options,{host:config.host,port:465,user:config.user,from:edited.from,pass:password});
 const disabled=await f.save({...config,version:2,enabled:false});
 assert.equal(disabled.hasPassword,true);assert.equal((await f.service.transportFor(f.consumer())).configured,false);
 await assert.rejects(sender.send({}),{code:'EMAIL_CONFIG_CONFLICT'});assert.equal(f.sent.length,1);
 const cleared=await f.save({...config,version:3,enabled:false,clearPassword:true});
 assert.equal(cleared.hasPassword,false);assert.equal(f.rows.get(id(f.consumer())).secretsCipher,null);
 await assert.rejects(f.save({...config,version:4}),{code:'EMAIL_CONFIG_INCOMPLETE'});
 await f.save({...config,version:4,password:'new-secret',user:'another',port:587});
 assert.equal((await f.service.transportFor(f.consumer())).configured,true);
 assert.equal(f.factories.at(-1).pass,'new-secret');
});

test('reject unsupported domains, ports, missing values and conflicting input without saving',async()=>{
 const f=fixture();
 for(const host of ['127.0.0.1','[::1]','localhost','internal.local','myhost.internal','http://host.example.com','bad..domain.com','user@host.com','a.example.com\n']){
  await assert.rejects(f.save({...full,host}),{code:'EMAIL_INPUT_INVALID'});
 }
 for(const change of [{port:25},{port:2525},{port:'465'},{from:'bad-address'},{user:'one\rtwo'},{clearPassword:true},{unknown:1}]){
  await assert.rejects(f.save({...full,...change}),{code:'EMAIL_INPUT_INVALID'});
 }
 for(const field of ['host','user','from','password'])await assert.rejects(f.save({...full,[field]:''}),{code:'EMAIL_CONFIG_INCOMPLETE'});
 assert.equal(f.rows.size,0);assert.equal(f.audits.length,0);
});

test('tenant grants, consumer capability, live binding and rechecks guard reads and writes',async()=>{
 const f=fixture(),readOnly={...f.s,permissions:['app-a:settings.read']};
 assert.equal((await f.service.view(readOnly,tenantId)).canWrite,false);
 await assert.rejects(f.service.save(readOnly,tenantId,applicationKey,full),{code:'FORBIDDEN'});
 await assert.rejects(f.service.view({...f.s,permissions:['app-a:settings.write']},tenantId),{code:'FORBIDDEN'});
 await assert.rejects(f.service.view(f.s,'site-d'),{code:'FORBIDDEN'});
 await assert.rejects(f.service.view(f.s,'unknown'),{code:'FORBIDDEN'});
 await assert.rejects(f.save(full,tenantId,'app-b'),{code:'FORBIDDEN'});
 f.db.onBegin=()=>{f.db.permissions=readOnly.permissions};
 await assert.rejects(f.save(),{code:'FORBIDDEN'});
 f.db.onRead=()=>{f.db.permissions=[]};
 await assert.rejects(f.service.view(f.s,tenantId),{code:'FORBIDDEN'});
 assert.equal(f.rows.size,0);assert.equal(f.audits.length,0);
});

test('scoped sessions and ciphertext reject cross-tenant, cross-application and changed server reuse',async()=>{
 const f=fixture();await f.save();
 const sender=f.consumer(),stored=f.rows.get(id(sender));
 await assert.rejects(f.service.transportFor({...sender,tenantId:'site-b'}),{code:'UNAUTHENTICATED'});
 await assert.rejects(f.service.transportFor({...sender,applicationKey:'app-b'}),{code:'UNAUTHENTICATED'});
 for(const site of ['site-b','site-c','site-e']){
  const s=f.consumer(site);
  assert.equal((await f.service.transportFor(s)).configured,false);
  f.rows.set(id(s),{...stored,tenantId:s.tenantId,applicationKey:s.applicationKey});
  await assert.rejects(f.service.transportFor(s),{code:'EMAIL_KEYS_UNAVAILABLE',status:503});
  f.rows.delete(id(s));
 }
 for(const change of [{host:'changed.example.com'},{port:587},{user:'other'}]){
  f.rows.set(id(sender),{...stored,config:{...config,...change}});
  await assert.rejects(f.service.transportFor(sender),{code:'EMAIL_KEYS_UNAVAILABLE'});
 }
 assert.equal(f.factories.length,0);
 await f.save({...full,user:'system-sender'},'site-e');
 assert.equal((await f.service.transportFor(f.consumer('site-e'))).configured,true);
 assert.equal(f.factories[0].user,'system-sender');
});

test('switching applications on the same site never inherits SMTP credentials or selects the old relay',async()=>{
 const f=fixture(),original=f.consumer();
 await f.save();
 f.bindings.set(tenantId,'app-b');
 const selected=f.consumer();
 await assert.rejects(f.service.transportFor(original),{code:'APPLICATION_NOT_OPEN'});
 const empty=await f.service.view(f.s,tenantId);
 assert.equal(empty.applicationKey,'app-b');assert.equal(empty.hasPassword,false);
 assert.equal((await f.service.transportFor(selected)).configured,false);
 f.rows.set(id(selected),{...f.rows.get(id(original)),applicationKey:'app-b'});
 await assert.rejects(f.service.transportFor(selected),{code:'EMAIL_KEYS_UNAVAILABLE'});
 f.rows.delete(id(selected));
 await f.save({...full,user:'another-sender',password:'different-secret'});
 await f.service.transportFor(selected);
 assert.equal(f.factories.at(-1).user,'another-sender');
 f.bindings.set(tenantId,applicationKey);
 await f.service.transportFor(original);
 assert.equal(f.factories.at(-1).user,config.user);
 assert.equal(f.rows.size,2);
});

function deliveryFixture(){
 const f=fixture(),expected={scope:'tenant',tenantId,applicationKey,action:'consumer.email.send'};
 const record=(id,details,changes={})=>f.audits.push({...expected,id,createdAt:new Date(10),details,...changes});
 function filtered(where){
  assert.deepEqual(where,expected);
  return f.audits.filter(row=>Object.entries(where).every(([field,value])=>row[field]===value));
 }
 f.db.audit.count=async({where})=>filtered(where).length;
 f.db.audit.findMany=async({where,orderBy,select,skip,take})=>{
  assert.deepEqual(orderBy,[{createdAt:'desc'},{id:'desc'}]);
  assert.deepEqual(select,{id:true,createdAt:true,details:true});
  f.db.onRead?.();
  return filtered(where).sort((a,b)=>b.createdAt-a.createdAt||b.id.localeCompare(a.id)).slice(skip,skip+take);
 };
 const logs=(query={})=>f.service.logs(f.s,tenantId,applicationKey,query);
 return{...f,record,logs};
}

test('only scoped email sends are exposed with fixed messages and validated masks, including old audit rows',async()=>{
 const f=deliveryFixture();
 f.record('4',{status:'ACCEPTED',recipientMasked:'r***@e***.com',requestId:'private-id',subjectHash:'private-digest',message:'internal error'});
 f.record('3',{accepted:true});
 f.record('2',{accepted:false,recipientMasked:'unmasked@example.com',code:'123456'});
 f.record('1',{status:'FAILED',recipientMasked:'***@***.com',error:'internal error'});
 f.record('0',{status:'UNKNOWN',recipientMasked:'r***@e***.com\nextra'});
 for(const scope of [{scope:'platform'},{tenantId:'site-b'},{applicationKey:'app-b'},{action:'consumer.email.bind'},{action:'email.config.save'}]){
  f.record('foreign',{accepted:true},scope);
 }
 const result=await f.logs();
 assert.deepEqual([result.page,result.pageSize,result.total],[1,20,5]);
 assert.deepEqual(result.items.map(row=>[row.id,row.status,row.recipientMasked]),[
  ['4','ACCEPTED','r***@e***.com'],['3','ACCEPTED',''],['2','UNKNOWN',''],['1','FAILED','***@***.com'],['0','UNKNOWN','']
 ]);
 for(const row of result.items){
  assert.deepEqual(Object.keys(row).sort(),['createdAt','id','message','purposeLabel','recipientMasked','status']);
  assert.equal(row.purposeLabel,'邮箱绑定');
 }
 assert.match(result.items[0].message,/受理/);assert.doesNotMatch(result.items[0].message,/已送达/);
 assert.match(result.items[2].message,/未确认/);
 assert.doesNotMatch(JSON.stringify(result),/private-|internal|unmasked|123456|extra|foreign/);
 assert.equal(f.factories.length,0);
});

test('delivery pagination clamps to the last page, orders ties deterministically and rejects unsupported filters',async()=>{
 const f=deliveryFixture();
 assert.deepEqual(await f.logs({page:'99'}),{items:[],page:1,pageSize:20,total:0});
 for(let i=0;i<12;i++)f.record(String(i).padStart(2,'0'),{accepted:true});
 const last=await f.logs({page:'100',pageSize:'10'});
 assert.deepEqual([last.page,last.pageSize,last.total],[2,10,12]);
 assert.deepEqual(last.items.map(row=>row.id),['01','00']);
 for(const query of [{page:'0'},{pageSize:'12'},{page:1.5},{applicationKey:'app-b'},{action:'consumer.email.bind'}]){
  await assert.rejects(f.logs(query),{code:'EMAIL_INPUT_INVALID'});
 }
});

test('email log access requires settings.read and an explicit current domain before and after the query',async()=>{
 const f=deliveryFixture();
 await assert.rejects(f.service.logs(f.s,tenantId,undefined),{code:'EMAIL_INPUT_INVALID'});
 await assert.rejects(f.service.logs(f.s,tenantId,'app-b'),{code:'FORBIDDEN'});
 await assert.rejects(f.service.logs(f.s,'site-d','no-consumers'),{code:'FORBIDDEN'});
 await assert.rejects(f.service.logs({...f.s,permissions:['app-a:settings.write']},tenantId,applicationKey),{code:'FORBIDDEN'});
 f.s.permissions=['app-a:settings.read'];
 f.record('accepted',{accepted:true});
 assert.equal((await f.logs()).total,1);
 f.db.onRead=()=>{f.db.permissions=[]};
 await assert.rejects(f.logs(),{code:'FORBIDDEN'});
 f.db.permissions=f.s.permissions;
 f.db.onRead=()=>{f.bindings.set(tenantId,'app-b')};
 await assert.rejects(f.logs(),{code:'FORBIDDEN'});
});

test('public status and delivery require an active consumer domain with its own enabled email setting',async()=>{
 const f=fixture(),status=()=>f.service.publicStatus(tenantId,applicationKey);
 assert.equal(await status(),false);
 await f.save();
 assert.equal(await status(),true);assert.equal(f.factories.length,0);
 assert.equal(await f.service.publicStatus('site-b',applicationKey),false);
 assert.equal(await f.service.publicStatus('site-d','no-consumers'),false);
 await assert.rejects(f.service.publicStatus(tenantId,'app-b'),{code:'APPLICATION_NOT_OPEN'});
 const sender=await f.service.publicTransportFor(tenantId,applicationKey);
 f.bindings.set(tenantId,'app-b');
 await assert.rejects(sender.send({}),{code:'APPLICATION_NOT_OPEN'});
 f.bindings.set(tenantId,applicationKey);
 f.rows.get(id(f.consumer())).secretsCipher=null;
 assert.equal(await status(),false);
 f.db.tenant.findUnique=async()=>({enabled:false});
 await assert.rejects(status(),{code:'TENANT_DISABLED'});
 assert.equal(f.sent.length,0);
});

test('email log purposes use public labels without rendering untrusted audit text',async()=>{
 const f=deliveryFixture();
 for(const [i,purpose] of ['bad input','bind','login','register','reset'].entries())f.record(String(i),{purpose,status:'ACCEPTED'});
 assert.deepEqual((await f.logs()).items.map(row=>row.purposeLabel),['找回密码','邮箱注册','邮箱登录','邮箱绑定','邮箱验证']);
});
