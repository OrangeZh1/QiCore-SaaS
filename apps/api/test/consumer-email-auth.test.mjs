import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {setApplicationDefinitions} from '../src/applications/catalog-state.mjs';
import {passwordHash} from '../src/core/admin-identity.mjs';
import {ConsumerEmailAuth} from '../src/core/consumer-email-auth.mjs';
import {StorageSecrets} from '../src/storage/secrets.mjs';

setApplicationDefinitions(['app-a','app-b'].map(key=>({key,name:key,permissions:[]})));
const address='reader@example.test',nextAddress='new@example.test',ip='192.0.2.31';
const receipt={accepted:true,retryAfterSeconds:60};
const invalid={code:'EMAIL_CODE_INVALID',status:400};
const matches=(row,where)=>Object.entries(where).every(([key,value])=>key==='expiresAt'?row.expiresAt>value.gt:row[key]===value);

// Model the atomic Redis operations and expiry independently of wall-clock time.
function memoryRedis(){
 let now=0;
 const records=new Map();
 const put=(key,value,seconds)=>records.set(key,{value,until:now+seconds});
 const get=key=>records.get(key)?.until>now?records.get(key).value:null;
 return{records,advance:seconds=>{now+=seconds},async eval(script,count,...values){
  const [request,challenge,...limits]=values.slice(0,count),args=values.slice(count);
  const [first,second,third]=args,old=get(request);
  switch(script.split('\n')[0]){
   case '-- email:reserve':
    if(old)return old==='accepted:'+first?'accepted':old===first?'pending':'conflict';
    if(limits.some((key,i)=>get(key)>=args[2+2*i]))return 'limited';
    for(const [i,key] of limits.entries()){
     if(get(key))records.get(key).value++;
     else put(key,1,args[3+2*i]);
    }
    put(request,first,86400);put(challenge,second,600);return 'send';
   case '-- email:activate':
    if(old!==first||get(challenge)!==second)return 0;
    records.get(challenge).value=third;put(request,'accepted:'+first,86400);return 1;
   case '-- email:verify':{
    const row=JSON.parse(old);
    if(!row?.ready)return 0;
    if(first==='consume')return row.requestId===second&&records.delete(request)?1:0;
    assert.equal(first,'check');
    if(row.attempts>=5)return 0;
    row.attempts++;records.get(request).value=JSON.stringify(row);
    return row.digest===second?row.requestId:0;
   }
   default:throw Error('unexpected redis operation');
  }
 }};
}

function fixture(){
 const redis=memoryRedis(),outbox=[],sessions=[],profiles=[],identities=[],audits=[];
 const secrets=new StorageSecrets('.'),key=randomBytes(32);
 // Exercise the real authenticated encryption with a disposable in-memory key.
 secrets.key=()=>key;secrets.assertExistingKey=async()=>{};
 const transport={configured:true,async send(message){outbox.push(message)}};
 const db={
  tenant:{findUnique:async()=>({enabled:true})},
  tenantApplication:{findUnique:async()=>({enabled:true,activeSlot:1})},
  $queryRaw:async()=>[],
  async $transaction(fn){
   const rows=structuredClone(identities),count=audits.length;
   await this.onBegin?.();
   try{return await fn(this)}catch(error){
    identities.splice(0,identities.length,...rows);audits.length=count;throw error;
   }
  },
  session:{findFirst:async({where})=>sessions.find(row=>matches(row,where))},
  consumerProfile:{findUnique:async({where})=>{
   const row=profiles.find(p=>matches(p,where.tenantId_applicationKey_userId));
   return row?{...row}:null;
  }},
  consumerExternalIdentity:{
   findFirst:async({where})=>identities.find(row=>matches(row,where)),
   findUnique:async({where})=>identities.find(row=>matches(row,where.tenantId_applicationKey_provider_appId_subjectHash)),
   deleteMany:async({where})=>{
    for(let i=identities.length-1;i>=0;i--)if(matches(identities[i],where))identities.splice(i,1);
   },
   create:async({data})=>{identities.push(data)}
  },
  audit:{create:async({data})=>{audits.push(data)}}
 };
 function login(userId='reader',tenantId='tenant-a',applicationKey='app-a'){
  const scope={tenantId,applicationKey,userId};
  if(!profiles.some(p=>matches(p,scope)))profiles.push({...scope,passwordHash:null,enabled:true,email:address});
  const s={...scope,role:'user',token:randomUUID(),expiresAt:new Date(Date.now()+3600000)};
  sessions.push({...s});return s;
 }
 const auth=new ConsumerEmailAuth(db,redis,secrets,transport),s=login();
 const send=(target=address,session=s,requestId=randomUUID())=>auth.send(session,{email:target,requestId},ip);
 const bind=(session=s,values={})=>auth.bindEmail(session,{...outbox.at(-1),...values});
 return{db,auth,redis,transport,outbox,identities,audits,sessions,profiles,s,login,send,bind};
}

test('editable profile email is not proof, and only the scoped encrypted identity is returned',async()=>{
 const f=fixture();
 assert.deepEqual(await f.auth.binding(f.s),{email:null,enabled:true});
 assert.deepEqual(await f.send(' READER@Example.TEST '),receipt);
 assert.equal(f.outbox[0].email,address);assert.match(f.outbox[0].code,/^\d{6}$/);
 assert.deepEqual(await f.bind(),{bound:true,email:address});
 assert.deepEqual(await f.auth.binding(f.s),{email:address,enabled:true});
 const [row]=f.identities;
 assert.equal(row.provider,'email');assert.equal(row.appId,'email');
 assert.equal(row.userId,f.s.userId);assert.match(row.subjectHash,/^[0-9a-f]{64}$/);
 assert.deepEqual(f.audits.map(a=>a.action),['consumer.email.send','consumer.email.bind']);
 assert.equal(f.audits[0].details.recipientMasked,'r***@e***.test');
 assert.equal(f.audits[0].details.status,'ACCEPTED');
 assert.equal(f.audits[1].details.recipientMasked,undefined);
 const stored=JSON.stringify([row,f.audits,[...f.redis.records]]);
 for(const value of [address,f.s.token,ip,'"'+f.outbox[0].code+'"'])assert.ok(!stored.includes(value));
 assert.deepEqual(await f.auth.binding(f.login('other')),{email:null,enabled:true});
 f.transport.configured=false;
 assert.deepEqual(await f.auth.binding(f.s),{email:address,enabled:false});
 row.identityCipher='broken';
 await assert.rejects(f.auth.binding(f.s),{code:'EMAIL_AUTH_UNAVAILABLE',status:503});
});

test('each request resolves its own site transport and never falls back to a previous sender',async()=>{
 const f=fixture(),other=f.login('reader','tenant-b'),otherApp=f.login('reader','tenant-a','app-b');
 let enabled=true;
 f.auth.transport={
  configured:true,async send(){assert.fail('server-wide transport must not be used')},
  async transportFor(s){
   return s.tenantId===f.s.tenantId&&s.applicationKey===f.s.applicationKey&&enabled?f.transport:{configured:false};
  }
 };
 assert.deepEqual(await f.auth.binding(f.s),{email:null,enabled:true});
 await f.send();
 for(const session of [other,otherApp]){
  assert.deepEqual(await f.auth.binding(session),{email:null,enabled:false});
  await assert.rejects(f.send(address,session),{code:'EMAIL_AUTH_NOT_READY',status:503});
 }
 enabled=false;
 await assert.rejects(f.bind(),{code:'EMAIL_AUTH_NOT_READY',status:503});
 enabled=true;await f.bind();enabled=false;
 assert.deepEqual(await f.auth.binding(f.s),{email:address,enabled:false});
 assert.equal(f.outbox.length,1);
});

test('a password is required on first binding and replacement, changes are rechecked under lock',async()=>{
 const f=fixture(),password='fixture-password';
 f.profiles[0].passwordHash=await passwordHash(password);
 await f.send();
 await assert.rejects(f.bind(),{code:'PASSWORD_INVALID'});
 await f.bind(f.s,{password});
 f.redis.advance(60);await f.send(nextAddress);
 await assert.rejects(f.bind(f.s,{password:'wrong'}),{code:'PASSWORD_INVALID'});
 assert.equal((await f.auth.binding(f.s)).email,address);
 f.db.onBegin=()=>{f.profiles[0].passwordHash=null};
 await assert.rejects(f.bind(f.s,{password}),{code:'PASSWORD_INVALID'});
 assert.equal((await f.auth.binding(f.s)).email,address);
 f.redis.advance(60);await f.send(nextAddress);await f.bind();
 assert.equal(f.identities.length,1);assert.equal((await f.auth.binding(f.s)).email,nextAddress);
 assert.equal(f.profiles[0].email,address,'binding never edits a contact field');
});

test('a challenge belongs to one address, session, user, tenant and application; redemption is single-use',async()=>{
 const f=fixture();await f.send();
 for(const s of [f.login(),f.login('another'),f.login('reader','tenant-b'),f.login('reader','tenant-a','app-b')]){
  await assert.rejects(f.bind(s),invalid);
 }
 await assert.rejects(f.bind(f.s,{email:nextAddress}),invalid);
 const results=await Promise.allSettled([f.bind(),f.bind()]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 assert.equal(results.find(r=>r.status==='rejected').reason.code,invalid.code);
 await assert.rejects(f.bind(),invalid);
 assert.equal(f.identities.length,1);assert.equal(f.audits.filter(a=>a.action==='consumer.email.bind').length,1);
});

test('one address cannot merge accounts; another site or application has its own binding',async()=>{
 const f=fixture();await f.send();await f.bind();
 const other=f.login('other');
 f.redis.advance(60);await f.send(address,other);
 await assert.rejects(f.bind(other),{code:'EMAIL_ALREADY_BOUND',status:409});
 for(const s of [f.login('reader','tenant-b'),f.login('reader','tenant-a','app-b')]){
  await f.send(address,s);await f.bind(s);assert.equal((await f.auth.binding(s)).email,address);
 }
 assert.equal(new Set(f.identities.map(r=>r.subjectHash)).size,3);
});

test('expiry, failed-attempt limit and both user and recipient cooldowns survive retries',async()=>{
 const f=fixture(),requestId=randomUUID();
 await f.send(address,f.s,requestId);assert.deepEqual(await f.send(address,f.s,requestId),receipt);
 assert.equal(f.outbox.length,1);
 assert.equal(f.audits.length,1,'a replay must not create another delivery record');
 await assert.rejects(f.send(nextAddress,f.s,requestId),{code:'EMAIL_REQUEST_CONFLICT'});
 await assert.rejects(f.send(address,f.login(),requestId),{code:'EMAIL_REQUEST_CONFLICT'});
 await assert.rejects(f.send(nextAddress),{code:'EMAIL_RATE_LIMITED',status:429});
 await assert.rejects(f.send(address,f.login('other')),{code:'EMAIL_RATE_LIMITED'});
 for(let n=0;n<5;n++)await assert.rejects(f.bind(f.s,{code:'000000'}),invalid);
 await assert.rejects(f.bind(),invalid);
 f.redis.advance(60);await f.send();
 f.redis.advance(599);await assert.rejects(f.bind(f.s,{code:'000000'}),invalid);
 f.redis.advance(1);await assert.rejects(f.bind(),invalid);
 assert.equal(f.identities.length,0);
});

test('email audit masks short addresses and distinguishes definitive rejection from an uncertain send',async()=>{
 for(const [reason,status] of [
  [Error('EMAIL_SEND_REJECTED'),'FAILED'],
  [Object.assign(Error('SMTP rejection'),{responseCode:550}),'FAILED'],
  [Error('timeout'),'UNKNOWN']
 ]){
  const f=fixture(),requestId=randomUUID(),target='a@b.test';
  f.transport.send=async message=>{f.outbox.push(message);throw reason};
  await assert.rejects(f.send(target,f.s,requestId),{code:'EMAIL_SEND_FAILED'});
  await assert.rejects(f.send(target,f.s,requestId),{code:'EMAIL_RESULT_UNKNOWN'});
  assert.equal(f.audits.length,1);assert.equal(f.outbox.length,1);
  const [audit]=f.audits;
  assert.equal(audit.action,'consumer.email.send');assert.equal(audit.scope,'tenant');
  assert.equal(audit.tenantId,f.s.tenantId);assert.equal(audit.applicationKey,f.s.applicationKey);
  assert.equal(audit.details.recipientMasked,'***@***.test');
  assert.equal(audit.details.status,status);assert.equal(audit.details.accepted,false);
  const text=JSON.stringify(audit);
  for(const sensitive of [reason.message,target,'"'+f.outbox[0].code+'"'])assert.ok(!text.includes(sensitive));
 }
});

test('changing session, account or recipient cannot exceed per-user, address and IP quotas',async()=>{
 const f=fixture(),limited={code:'EMAIL_RATE_LIMITED',status:429};
 for(let n=0;n<10;n++){await f.send(address,f.login());f.redis.advance(60)}
 await assert.rejects(f.send(nextAddress,f.login()),limited);
 await assert.rejects(f.send(address,f.login('different')),limited);
 f.redis.advance(3600);await f.send(nextAddress);
 await assert.rejects(f.send(address,f.login('different')),limited);
 for(let n=0;n<29;n++)await f.send('reader'+n+'@example.test',f.login('reader'+n));
 await assert.rejects(f.send('another@example.test',f.login('another')),limited);
 f.redis.advance(86400);await f.send();
 assert.equal(f.outbox.length,41);
});

test('an in-flight or late delivery cannot activate another request or send twice',async()=>{
 const f=fixture(),started=Promise.withResolvers(),finish=Promise.withResolvers(),requestId=randomUUID();
 f.transport.send=async message=>{f.outbox.push(message);started.resolve();await finish.promise};
 const sending=f.send(address,f.s,requestId);await started.promise;
 await assert.rejects(f.bind(),invalid);
 await assert.rejects(f.send(address,f.s,requestId),{code:'EMAIL_RESULT_UNKNOWN'});
 assert.equal(f.outbox.length,1);
 f.redis.advance(60);f.transport.send=async message=>{f.outbox.push(message)};
 await f.send();finish.resolve();await assert.rejects(sending,invalid);
 await f.bind();assert.equal(f.identities.length,1);
});

test('disabled transport, bad inputs and unavailable infrastructure fail closed without exposing mail data',async()=>{
 const f=fixture();f.transport.configured=false;
 assert.deepEqual(await f.auth.binding(f.s),{email:null,enabled:false});
 await assert.rejects(f.send(),{code:'EMAIL_AUTH_NOT_READY',status:503});
 await assert.rejects(f.bind(),{code:'EMAIL_AUTH_NOT_READY',status:503});
 f.transport.configured=true;
 for(const email of ['bogus',address+'\r\nBcc: b@example.test'])await assert.rejects(f.send(email),{code:'EMAIL_AUTH_INPUT'});
 await assert.rejects(f.auth.send(f.s,{email:address,requestId:randomUUID(),userId:'other'},ip),{code:'EMAIL_AUTH_INPUT'});
 for(const code of ['12345','12345a',123456])await assert.rejects(f.bind(f.s,{email:address,code}),{code:'EMAIL_AUTH_INPUT'});
 assert.equal(f.outbox.length,0);
 const requestId=randomUUID();
 f.transport.send=async message=>{f.outbox.push(message);throw Error(JSON.stringify(message))};
 await assert.rejects(f.send(address,f.s,requestId),e=>e.code==='EMAIL_SEND_FAILED'&&!e.message.includes(address)&&!e.message.includes(f.outbox[0].code));
 await assert.rejects(f.bind(),invalid);
 await assert.rejects(f.send(address,f.s,requestId),{code:'EMAIL_RESULT_UNKNOWN'});
 f.redis.eval=async()=>{throw Error('unavailable')};
 await assert.rejects(f.send(),{code:'EMAIL_AUTH_UNAVAILABLE',status:503});
 assert.equal(f.outbox.length,1);assert.equal(f.identities.length,0);
});

test('deny expired, disabled or changed sessions and roll back the old identity when replacement fails',async()=>{
 const f=fixture();
 await assert.rejects(f.send(address,{...f.s,role:'tenant'}),{code:'UNAUTHENTICATED'});
 await assert.rejects(f.send(address,{...f.s,userId:'other'}),{code:'UNAUTHENTICATED'});
 f.profiles[0].enabled=false;await assert.rejects(f.send(),{code:'CONSUMER_DISABLED'});
 f.profiles[0].enabled=true;await f.send();await f.bind();
 f.redis.advance(60);await f.send(nextAddress);
 f.db.consumerExternalIdentity.create=async()=>{throw Error('fixture write failed')};
 await assert.rejects(f.bind(),/fixture write failed/);
 assert.equal((await f.auth.binding(f.s)).email,address);
 f.redis.advance(60);await f.send(nextAddress);
 f.db.onBegin=()=>{f.sessions[0].expiresAt=new Date(0)};
 await assert.rejects(f.bind(),{code:'UNAUTHENTICATED',status:401});
 await assert.rejects(f.auth.binding(f.s),{code:'UNAUTHENTICATED'});
 assert.equal(f.audits.filter(a=>a.action==='consumer.email.bind').length,1);
});
