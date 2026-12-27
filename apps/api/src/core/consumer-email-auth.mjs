import {createHmac,randomInt,randomUUID} from 'node:crypto';
import {z} from 'zod';
import {ConsumerProfiles} from '../applications/consumer-profiles.mjs';
import {passwordMatches} from './admin-identity.mjs';
import {fail} from './errors.mjs';

const email=z.string().max(254).regex(/^[^\x00-\x1f\x7f]+$/).trim().toLowerCase().pipe(z.email());
const sendInput=z.strictObject({email,requestId:z.uuid()});
const bindInput=z.strictObject({email,code:z.string().regex(/^\d{6}$/),password:z.string().max(128).optional()});
const scope=s=>({tenantId:s.tenantId,applicationKey:s.applicationKey});
const user=s=>({...scope(s),userId:s.userId});
const owner=s=>({...user(s),provider:'email',appId:'email'});
const aad=(s,subjectHash)=>JSON.stringify(['consumer-email',s.tenantId,s.applicationKey,s.userId,subjectHash]);
const receipt=()=>({accepted:true,retryAfterSeconds:60});
const invalidCode=()=>fail('EMAIL_CODE_INVALID','邮箱验证码错误、已失效或已使用',400);
const invalidPassword=()=>fail('PASSWORD_INVALID','请输入当前账号的正确密码后绑定邮箱',400);
const unavailable=()=>fail('EMAIL_AUTH_UNAVAILABLE','邮箱验证服务暂不可用，请稍后重试',503);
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
  if(required&&!transport.configured)fail('EMAIL_AUTH_NOT_READY','本站尚未配置邮件发送服务，请联系管理员',503);
  return transport;
 }
 async run(script,keys,...args){
  try{return await this.redis.eval(script,keys.length,...keys,...args)}catch{unavailable()}
 }
 async context(s,address,initialize=false){
  let key;
  try{
   if(initialize)await this.secrets.assertExistingKey(this.db);
   key=this.secrets.key(initialize);
  }catch{unavailable()}
  const digest=(...parts)=>createHmac('sha256',key).update(JSON.stringify(['consumer-email',s.tenantId,s.applicationKey,...parts])).digest('hex');
  const subjectHash=digest('address',address),actor=digest('user',s.userId),session=digest('session',s.userId,s.token);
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
  const {email:address,requestId}=parsed.data;
  const ctx=await this.context(s,address,true),{prefix,digest,actor,session,subjectHash,challenge}=ctx;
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
  await this.authorize(s);
  let status='ACCEPTED';
  try{await sender.send({email:address,code})}
  catch(error){status=deliveryFailure(error)}
  await this.audit(this.db,s,ctx,'send',{requestId,recipientMasked:maskRecipient(address),status,accepted:status==='ACCEPTED'});
  if(status!=='ACCEPTED')fail('EMAIL_SEND_FAILED',status==='FAILED'?'邮件发送失败，请联系管理员检查配置':'邮件发送未确认，请稍后重新获取验证码',503);
  const active=JSON.stringify({requestId,ready:true,attempts:0,digest:digest('code',session,subjectHash,code)});
  if(await this.run(activate,[request,challenge],payload,pending,active)!==1)invalidCode();
  return receipt();
 }
 async bindEmail(s,body){
  await this.authorize(s);await this.sender(s);
  const parsed=bindInput.safeParse(body);
  if(!parsed.success)fail('EMAIL_AUTH_INPUT','请检查邮箱地址、六位验证码和当前密码',400);
  const {email:address,code,password}=parsed.data;
  const ctx=await this.context(s,address),{subjectHash,challenge,session,digest}=ctx;
  const requestId=await this.run(verify,[challenge],'check',digest('code',session,subjectHash,code));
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
   const identity={...owner(s),subjectHash};
   const existing=await db.consumerExternalIdentity.findUnique({where:{tenantId_applicationKey_provider_appId_subjectHash:{
    ...scope(s),provider:'email',appId:'email',subjectHash
   }}});
   if(existing&&existing.userId!==s.userId)fail('EMAIL_ALREADY_BOUND','该邮箱已绑定其他账号，不能自动合并',409);
   if(!existing){
    await this.secrets.assertExistingKey(db);
    const identityCipher=this.secrets.encrypt(aad(s,subjectHash),{email:address});
    await db.consumerExternalIdentity.deleteMany({where:owner(s)});
    await db.consumerExternalIdentity.create({data:{...identity,identityCipher}});
   }
   await this.audit(db,s,ctx,'bind',{requestId});
   return{bound:true,email:address};
  });
 }
}
