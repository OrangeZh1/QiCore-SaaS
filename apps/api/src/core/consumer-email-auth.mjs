import {createHash,createHmac,randomBytes,randomInt,randomUUID} from 'node:crypto';
import {z} from 'zod';
import {ConsumerProfiles} from '../applications/consumer-profiles.mjs';
import {passwordHash,passwordMatches} from './admin-identity.mjs';
import {readConsumerSettings,nextMemberNumber} from './tenant-consumer-settings.mjs';
import {assertConsumerConsent} from './consumer-consent.mjs';
import {initializeMember} from './member-management.mjs';
import {fail} from './errors.mjs';

const email=z.string().max(254).regex(/^[^\x00-\x1f\x7f]+$/).trim().toLowerCase().pipe(z.email());
const code=z.string().regex(/^\d{6}$/);
const password=z.string().min(6).max(128);
const consent=z.strictObject({terms:z.number().int().positive().optional(),privacy:z.number().int().positive().optional()}).optional();
const publicScope={tenantId:z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),applicationKey:z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),email};
const publicSend=z.strictObject({...publicScope,purpose:z.enum(['login','register','reset']),requestId:z.uuid()});
const registerInput=z.strictObject({...publicScope,code,password,consent});
const resetInput=z.strictObject({...publicScope,code,password});
const loginInput=z.union([z.strictObject({...publicScope,code,consent}),z.strictObject({...publicScope,password:z.string().min(1).max(128),consent})]);
const sendInput=z.strictObject({email,requestId:z.uuid()});
const bindInput=z.strictObject({email,code,password:z.string().max(128).optional()});
const scope=s=>({tenantId:s.tenantId,applicationKey:s.applicationKey});
const user=s=>({...scope(s),userId:s.userId});
const owner=s=>({...user(s),provider:'email',appId:'email'});
const byAddress=(s,subjectHash)=>({tenantId_applicationKey_provider_appId_subjectHash:{...scope(s),provider:'email',appId:'email',subjectHash}});
const byUser=s=>({tenantId_applicationKey_userId:user(s)});
const hash=value=>createHash('sha256').update(value).digest('hex');
const aad=(s,subjectHash)=>JSON.stringify(['consumer-email',s.tenantId,s.applicationKey,s.userId,subjectHash]);
const receipt=()=>({accepted:true,retryAfterSeconds:60});
const invalidCode=()=>fail('EMAIL_CODE_INVALID','邮箱验证码错误、已失效或已使用',400);
const invalidPassword=()=>fail('PASSWORD_INVALID','请输入当前账号的正确密码后绑定邮箱',400);
const unavailable=()=>fail('EMAIL_AUTH_UNAVAILABLE','邮箱验证服务暂不可用，请稍后重试',503);
const notReady=()=>fail('EMAIL_AUTH_NOT_READY','本站尚未配置邮件发送服务，请联系管理员',503);
const invalidLogin=()=>fail('CONSUMER_LOGIN_INVALID','邮箱验证未通过或账号不可用',401);
function parse(schema,body){
 const parsed=schema.safeParse(body);
 if(!parsed.success)fail('EMAIL_AUTH_INPUT','请检查站点、邮箱和验证信息',400);
 return parsed.data;
}
const codeDigest=(ctx,value)=>ctx.digest('code',ctx.session,ctx.subjectHash,value,...(ctx.proof?[ctx.proof]:[]));
function maskRecipient(address){
 const [local,domain]=address.split('@'),labels=domain.split('.');
 const mask=value=>(value.length>1&&/^[a-z0-9]/.test(value)?value[0]:'')+'***';
 return mask(local)+'@'+mask(labels[0])+'.'+labels.at(-1);
}
function deliveryFailure(error){
 // A transport timeout can happen after the relay has accepted the message.
 const rejected=['EMAIL_SEND_REJECTED','PRIVATE_NETWORK_REJECTED','EMAIL_CONFIG_CONFLICT'];
 if(rejected.includes(error?.code)||rejected.includes(error?.message))return 'FAILED';
 return Number.isInteger(error?.responseCode)&&error.responseCode>=500&&error.responseCode<600?'FAILED':'UNKNOWN';
}

// Reserve the idempotency key and all quotas together, before contacting SMTP.
// A failed or ambiguous send cannot be redispatched by replaying its requestId.
const reserve=`-- email:reserve
local old=redis.call('GET',KEYS[1])
if old then
 if old=='accepted:'..ARGV[1] then return 'accepted' end
 if old==ARGV[1] then return 'pending' end
 return 'conflict'
end
for i=3,#KEYS do
 if tonumber(redis.call('GET',KEYS[i]) or '0')>=tonumber(ARGV[2*i-3]) then return 'limited' end
end
for i=3,#KEYS do
 if redis.call('INCR',KEYS[i])==1 then redis.call('EXPIRE',KEYS[i],ARGV[2*i-2]) end
end
redis.call('SET',KEYS[1],ARGV[1],'EX',86400)
redis.call('SET',KEYS[2],ARGV[2],'EX',600)
return 'send'`;

// Never activate an expired or superseded delivery, even if SMTP finishes late.
const activate=`-- email:activate
if redis.call('GET',KEYS[1])~=ARGV[1] or redis.call('GET',KEYS[2])~=ARGV[2] then return 0 end
local ttl=redis.call('PTTL',KEYS[2])
if ttl<=0 then return 0 end
redis.call('SET',KEYS[2],ARGV[3],'PX',ttl)
redis.call('SET',KEYS[1],'accepted:'..ARGV[1],'EX',86400)
return 1`;

// Count password failures as attempts too. Only one caller can redeem the
// verified request, and neither an attempt nor a replay extends its lifetime.
const verify=`-- email:verify
local raw=redis.call('GET',KEYS[1])
if not raw then return 0 end
local v=cjson.decode(raw)
if not v.ready then return 0 end
if ARGV[1]=='consume' then
 if v.requestId~=ARGV[2] then return 0 end
 return redis.call('DEL',KEYS[1])
end
local ttl=redis.call('PTTL',KEYS[1])
if ttl<=0 or v.attempts>=5 then return 0 end
v.attempts=v.attempts+1
redis.call('SET',KEYS[1],cjson.encode(v),'PX',ttl)
if v.digest==ARGV[2] then return v.requestId end
return 0`;

const countAttempt=`-- email:limit
local n=redis.call('INCR',KEYS[1])
if n==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end
return n`;

export class ConsumerEmailAuth {
 constructor(db,redis,secrets,transport){
  this.db=db;this.redis=redis;this.secrets=secrets;this.transport=transport;
  this.profiles=new ConsumerProfiles(db);
 }
 async authorize(s,db=this.db,lock=false){
  if(![s?.tenantId,s?.applicationKey,s?.userId,s?.token].every(v=>typeof v==='string'&&v.length))fail('UNAUTHENTICATED','请重新登录后绑定邮箱',401);
  await this.profiles.authorize(s,db,lock);
 }
 async sender(s,required=true){
  // Resolve per request. A shared service must never retain another site's sender.
  const transport=this.transport.transportFor?await this.transport.transportFor(s):this.transport;
  if(required&&!transport.configured)notReady();
  return transport;
 }
 async run(script,keys,...args){
  try{return await this.redis.eval(script,keys.length,...keys,...args)}catch{unavailable()}
 }
 async context(s,address,initialize=false,purpose='bind'){
  let key;
  try{
   if(initialize)await this.secrets.assertExistingKey(this.db);
   key=this.secrets.key(initialize);
  }catch{unavailable()}
  const digest=(...parts)=>createHmac('sha256',key).update(JSON.stringify(['consumer-email',s.tenantId,s.applicationKey,...parts])).digest('hex');
  const subjectHash=digest('address',address);
  const actor=purpose==='bind'?digest('user',s.userId):digest('recipient',subjectHash);
  const session=purpose==='bind'?digest('session',s.userId,s.token):digest('public',purpose);
  const prefix='consumer-email:{'+s.tenantId+':'+s.applicationKey+'}:';
  return{subjectHash,actor,digest,prefix,session,challenge:prefix+'challenge:'+session+':'+subjectHash};
 }
 async audit(db,s,context,action,details){
  await db.audit.create({data:{id:randomUUID(),scope:'tenant',...scope(s),actor:'consumer:'+context.actor.slice(0,48),
   action:'consumer.email.'+action,details:{subjectHash:context.subjectHash,...details}}});
 }
 async binding(s){
  await this.authorize(s);
  const row=await this.db.consumerExternalIdentity.findFirst({where:owner(s),select:{subjectHash:true,identityCipher:true}});
  let address=null;
  if(row){
   try{address=email.parse(this.secrets.decrypt(aad(s,row.subjectHash),row.identityCipher).email)}catch{unavailable()}
   if((await this.context(s,address)).subjectHash!==row.subjectHash)unavailable();
  }
  const sender=await this.sender(s,false);
  await this.authorize(s);
  return{email:address,enabled:sender.configured};
 }
 async send(s,body,ip){
  await this.authorize(s);
  const sender=await this.sender(s);
  const parsed=sendInput.safeParse(body);
  if(!parsed.success)fail('EMAIL_AUTH_INPUT','请检查邮箱地址和请求编号',400);
  const ctx=await this.context(s,parsed.data.email,true);
  return this.#deliver(s,parsed.data,ip,'bind',ctx,sender);
 }
 async #deliver(s,{email:address,requestId},ip,purpose,ctx,sender){
  const {prefix,digest,actor,session,subjectHash,challenge}=ctx;
  const request=prefix+'request:'+requestId,payload=digest('request',session,subjectHash);
  const code=String(randomInt(100000,1000000));
  const pending=JSON.stringify({requestId,ready:false});
  const result=await this.run(reserve,[request,challenge,prefix+'address:'+subjectHash,prefix+'user:'+actor,
   prefix+'daily:'+subjectHash,prefix+'hourly:'+actor,prefix+'ip:'+digest('ip',ip)],
   payload,pending,1,60,1,60,10,86400,10,3600,30,3600);
  if(result==='accepted')return receipt();
  if(result==='conflict')fail('EMAIL_REQUEST_CONFLICT','验证码请求编号已用于其他操作',409);
  if(result==='pending')fail('EMAIL_RESULT_UNKNOWN','原发送请求尚未确认，请勿重复发送',503);
  if(result==='limited')fail('EMAIL_RATE_LIMITED','邮箱验证码发送过于频繁，请稍后重试',429);
  if(result!=='send')unavailable();
  if(purpose==='bind')await this.authorize(s);
  else await this.#publicAccess(s,purpose);
  let status='ACCEPTED';
  try{await sender.send({email:address,code,purpose})}
  catch(error){status=deliveryFailure(error)}
  await this.audit(this.db,s,ctx,'send',{requestId,purpose,recipientMasked:maskRecipient(address),status,accepted:status==='ACCEPTED'});
  if(status!=='ACCEPTED')fail('EMAIL_SEND_FAILED',status==='FAILED'?'邮件发送失败，请联系管理员检查配置':'邮件发送未确认，请稍后重新获取验证码',503);
  const active=JSON.stringify({requestId,ready:true,attempts:0,digest:codeDigest(ctx,code)});
  if(await this.run(activate,[request,challenge],payload,pending,active)!==1)invalidCode();
  return receipt();
 }
 async bindEmail(s,body){
  await this.authorize(s);await this.sender(s);
  const parsed=bindInput.safeParse(body);
  if(!parsed.success)fail('EMAIL_AUTH_INPUT','请检查邮箱地址、六位验证码和当前密码',400);
  const {email:address,code,password}=parsed.data;
  const ctx=await this.context(s,address),{subjectHash,challenge}=ctx;
  const requestId=await this.run(verify,[challenge],'check',codeDigest(ctx,code));
  if(!requestId)invalidCode();
  const profile=db=>db.consumerProfile.findUnique({where:{tenantId_applicationKey_userId:user(s)},select:{passwordHash:true}});
  const before=await profile(this.db);
  if(!before)fail('UNAUTHENTICATED','请重新登录后绑定邮箱',401);
  if(before.passwordHash&&!await passwordMatches(password||'',before.passwordHash))invalidPassword();
  if(await this.run(verify,[challenge],'consume',requestId)!==1)invalidCode();
  return this.profiles.applications.transaction(async db=>{
   await this.authorize(s,db,true);
   const current=await profile(db);
   if(!current||current.passwordHash!==before.passwordHash)invalidPassword();
   const existing=await db.consumerExternalIdentity.findUnique({where:byAddress(s,subjectHash)});
   if(existing&&existing.userId!==s.userId)fail('EMAIL_ALREADY_BOUND','该邮箱已绑定其他账号，不能自动合并',409);
   if(!existing){
    await db.consumerExternalIdentity.deleteMany({where:owner(s)});
    await this.#createIdentity(db,s,ctx,address);
   }
   await this.audit(db,s,ctx,'bind',{requestId});
   return{bound:true,email:address};
  });
 }
 async #createIdentity(db,s,{subjectHash},address){
  await this.secrets.assertExistingKey(db);
  const identityCipher=this.secrets.encrypt(aad(s,subjectHash),{email:address});
  await db.consumerExternalIdentity.create({data:{...owner(s),subjectHash,identityCipher}});
 }
 async #publicAccess(q,purpose,db=this.db,lock=false){
  // Only the site's verified consumer domain can opt in to public email auth.
  if(!await this.transport.publicStatus?.(q.tenantId,q.applicationKey,db,lock))notReady();
  const {registration}= (await readConsumerSettings(db,q.tenantId,q.applicationKey)).config;
  if(purpose!=='login'&&!registration.passwordLoginEnabled)fail('PASSWORD_LOGIN_DISABLED','本站已关闭账号密码登录',403);
  if(purpose==='register'&&!registration.autoRegister)fail('AUTO_REGISTER_DISABLED','本站暂不开放新用户注册',403);
 }
 async #account(db,q,ctx){
  const bound=await db.consumerExternalIdentity.findUnique({where:byAddress(q,ctx.subjectHash)});
  if(!bound)return null;
  const identity={...scope(q),userId:bound.userId};
  try{
   if(this.secrets.decrypt(aad(identity,ctx.subjectHash),bound.identityCipher).email!==q.email)return null;
  }catch{return null}
  const profile=await db.consumerProfile.findUnique({where:byUser(identity),select:{enabled:true,deletedAt:true,passwordHash:true}});
  if(!profile?.enabled||profile.deletedAt)return null;
  // An old code may not follow a changed binding or a password reset.
  const proof=ctx.digest('credentials',identity.userId,bound.identityCipher,profile.passwordHash);
  return{...identity,proof,passwordHash:profile.passwordHash};
 }
 async sendPublic(body,ip){
  const q=parse(publicSend,body);
  await this.#publicAccess(q,q.purpose);
  const sender=await this.transport.publicTransportFor(q.tenantId,q.applicationKey);
  if(!sender?.configured)notReady();
  const ctx=await this.context(q,q.email,true,q.purpose);
  // Delivery and its response are independent of whether the account exists.
  if(q.purpose!=='register')ctx.proof=(await this.#account(this.db,q,ctx))?.proof??'unbound';
  return this.#deliver(q,q,ip,q.purpose,ctx,sender);
 }
 async #limit(key,seconds,max){
  const count=Number(await this.run(countAttempt,[key],seconds));
  if(!Number.isSafeInteger(count)||count<=0)unavailable();
  if(count>max)fail('CONSUMER_LOGIN_LIMIT','尝试过于频繁，请稍后再试',429);
 }
 async #attempt(q,purpose,ip){
  const source=hash(ip||'local');
  await this.#limit('consumer-login-ip:'+source,60,60);
  if(purpose==='register')await this.#limit('consumer-register:'+source,3600,10);
  await this.#publicAccess(q,purpose);
  const ctx=await this.context(q,q.email,false,purpose);
  await this.#limit(ctx.prefix+'attempt:'+purpose+':'+ctx.digest('attempt',source,ctx.subjectHash),900,10);
  await this.#limit(ctx.prefix+'attempts:'+ctx.subjectHash,900,30);
  if(purpose!=='reset')await assertConsumerConsent(this.db,q.tenantId,q.applicationKey,q.consent);
  const account=purpose==='register'?null:await this.#account(this.db,q,ctx);
  if(purpose==='password'){
   // Run the same password check for unknown, inactive and passwordless accounts.
   this.dummy??=passwordHash(randomBytes(32).toString('hex'));
   const dummy=await this.dummy;
   if(!await passwordMatches(q.password,account?.passwordHash||dummy)||!account?.passwordHash)invalidLogin();
  }else{
   if(purpose!=='register')ctx.proof=account?.proof??'unbound';
   const requestId=await this.run(verify,[ctx.challenge],'check',codeDigest(ctx,q.code));
   if(!requestId||await this.run(verify,[ctx.challenge],'consume',requestId)!==1)invalidCode();
   if(purpose!=='register'&&!account)invalidCode();
  }
  return{ctx,account};
 }
 async #session(db,identity,ctx,action,policies){
  const token=randomBytes(32).toString('hex'),expiresAt=new Date(Date.now()+8*3600000);
  const session={...user(identity),role:'user',expiresAt};
  await db.session.create({data:{...session,authProvider:'email',token:hash(token)}});
  await this.audit(db,identity,{...ctx,actor:ctx.digest('user',identity.userId)},action,
   {policies:policies.map(({kind,version})=>({kind,version}))});
  return{...session,token};
 }
 async register(body,ip){
  const q=parse(registerInput,body),{ctx}=await this.#attempt(q,'register',ip);
  const secret=await passwordHash(q.password);
  return this.profiles.applications.transaction(async db=>{
   await this.#publicAccess(q,'register',db,true);
   const policies=await assertConsumerConsent(db,q.tenantId,q.applicationKey,q.consent);
   if(await db.consumerExternalIdentity.findUnique({where:byAddress(q,ctx.subjectHash)}))invalidCode();
   const identity={...scope(q),userId:'email'+randomBytes(16).toString('hex')};
   const memberNumber=await nextMemberNumber(db,q.tenantId,q.applicationKey);
   await db.consumerProfile.create({data:{...identity,nickname:'',memberNumber,passwordHash:secret}});
   await initializeMember(db,q.tenantId,q.applicationKey,identity.userId);
   await this.#createIdentity(db,identity,ctx,q.email);
   return this.#session(db,identity,ctx,'register',policies);
  });
 }
 async login(body,ip){
  const q=parse(loginInput,body),purpose=q.password!==undefined?'password':'login';
  const {ctx,account}=await this.#attempt(q,purpose,ip);
  return this.profiles.applications.transaction(async db=>{
   await this.#publicAccess(q,purpose,db,true);
   const policies=await assertConsumerConsent(db,q.tenantId,q.applicationKey,q.consent);
   const current=await this.#account(db,q,ctx);
   if(!current||current.proof!==account.proof)invalidLogin();
   return this.#session(db,current,ctx,'login',policies);
  });
 }
 async reset(body,ip){
  const q=parse(resetInput,body),{ctx,account}=await this.#attempt(q,'reset',ip);
  const secret=await passwordHash(q.password);
  return this.profiles.applications.transaction(async db=>{
   await this.#publicAccess(q,'reset',db,true);
   const current=await this.#account(db,q,ctx);
   if(!current||current.proof!==account.proof)invalidCode();
   await db.consumerProfile.update({where:byUser(current),data:{passwordHash:secret,version:{increment:1}}});
   await db.session.deleteMany({where:{...user(current),role:'user'}});
   await this.audit(db,current,{...ctx,actor:ctx.digest('user',current.userId)},'reset',{});
   return{updated:true};
  });
 }
}
