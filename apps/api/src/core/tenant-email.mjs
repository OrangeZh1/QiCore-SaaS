import {randomUUID} from 'node:crypto';
import {isIP} from 'node:net';
import {z} from 'zod';
import {TenantApplications} from '../applications/service.mjs';
import {application} from '../applications/registry.mjs';
import {ConsumerProfiles} from '../applications/consumer-profiles.mjs';
import {tenantEmailTransport} from '../channels/email.mjs';
import {formValidationMessage} from './form-validation.mjs';
import {fail} from './errors.mjs';

const key=z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const text=max=>z.string().max(max).regex(/^[^\x00-\x1f\x7f]*$/,'不能包含控制字符');
const domain=/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const fields={
 enabled:z.boolean(),
 host:text(253).trim().toLowerCase().refine(host=>!host||domain.test(host)&&!isIP(host)&&!/(?:^|\.)(?:localhost|local|internal|lan|home|arpa)$/.test(host),'请填写邮件服务器域名'),
 port:z.literal([465,587]),
 user:text(512).trim(),
 from:text(254).trim().pipe(z.union([z.literal(''),z.email()]))
};
const query=z.strictObject({applicationKey:key.optional()});
const logsQuery=z.strictObject({
 page:z.coerce.number().int().min(1).max(100000).default(1),
 pageSize:z.coerce.number().int().refine(n=>[10,20,50].includes(n),'须为 10、20 或 50').default(20)
});
const messages={
 ACCEPTED:'邮件服务器已受理，实际送达情况请以收件箱为准',
 UNKNOWN:'发送结果未确认，请核对邮件服务商记录',
 FAILED:'邮件发送失败，请检查邮件配置或服务商记录'
};
const purposes={bind:'邮箱绑定',login:'邮箱登录',register:'邮箱注册',reset:'找回密码'};
function deliveryRecord({id,createdAt,details}){
 // Older entries only stored accepted. False did not distinguish a rejection from a timeout.
 const status=details?.status==='FAILED'?'FAILED':details?.status==='ACCEPTED'||(details?.status==null&&details?.accepted===true)?'ACCEPTED':'UNKNOWN';
 const masked=details?.recipientMasked;
 const recipientMasked=typeof masked==='string'&&/^[a-z0-9]?\*{3}@[a-z0-9]?\*{3}\.[a-z]{2,63}$/.test(masked)?masked:'';
 const purpose=details?.purpose??'bind';
 const purposeLabel=typeof purpose==='string'&&Object.hasOwn(purposes,purpose)?purposes[purpose]:'邮箱验证';
 return{id,createdAt,recipientMasked,purposeLabel,status,message:messages[status]};
}
const settings=z.strictObject(fields);
const saveInput=z.strictObject({...fields,version:z.number().int().nonnegative(),password:text(1024).default(''),clearPassword:z.boolean().default(false)});
const defaults={enabled:false,host:'',port:465,user:'',from:''};
const disabled={configured:false,async send(){fail('EMAIL_AUTH_NOT_READY','本站尚未配置邮件发送服务，请联系管理员',503)}};
const where=(tenantId,applicationKey)=>({tenantId_applicationKey:{tenantId,applicationKey}});
const aad=(tenantId,applicationKey,{host,port,user})=>JSON.stringify(['tenant-email',tenantId,applicationKey,host,port,user]);
const unavailable=()=>fail('EMAIL_KEYS_UNAVAILABLE','邮件服务凭据不可用，请检查密钥或重新配置密码',503);
function parse(schema,value){
 const result=schema.safeParse(value);
 if(!result.success)fail('EMAIL_INPUT_INVALID',formValidationMessage(result.error,{host:'邮件服务器',port:'端口',user:'登录名',from:'发件邮箱',clearPassword:'清除密码'}));
 return result.data;
}
function configOf(row){
 if(!row)return defaults;
 const parsed=settings.safeParse(row.config);
 if(!parsed.success)fail('EMAIL_CONFIG_INVALID','邮件设置无效，请重新配置',503);
 return parsed.data;
}

export class TenantEmail {
 constructor(db,secrets,{transport=tenantEmailTransport}={}){
  this.db=db;this.secrets=secrets;this.transport=transport;
  this.apps=new TenantApplications(db);this.profiles=new ConsumerProfiles(db);
 }
 async context(db,s,tenantId,applicationKey,write=false){
  parse(key,tenantId);
  if(write||applicationKey!==undefined)parse(key,applicationKey);
  if(write)await this.apps.admin(s,tenantId,applicationKey,'settings.write',db,true);
  return this.apps.featureContext(db,s,tenantId,applicationKey,'consumers','settings.read');
 }
 async view(s,tenantId,input={}){
  const q=parse(query,input),ctx=await this.context(this.db,s,tenantId,q.applicationKey);
  const applicationKey=ctx.selected?.key??null;
  const row=applicationKey?await this.db.tenantEmailSetting.findUnique({where:where(tenantId,applicationKey)}):null;
  const current=await this.context(this.db,s,tenantId,applicationKey??q.applicationKey);
  return{applicationKey,applications:current.sources,canWrite:current.permissions.includes('settings.write'),
   version:row?.version??0,updatedAt:row?.updatedAt??null,...configOf(row),hasPassword:!!row?.secretsCipher};
 }
 async logs(s,tenantId,applicationKey,input={}){
  parse(key,applicationKey);
  const q=parse(logsQuery,input);
  await this.context(this.db,s,tenantId,applicationKey);
  const where={scope:'tenant',tenantId,applicationKey,action:'consumer.email.send'};
  const result=await this.db.$transaction(async db=>{
   const total=await db.audit.count({where}),page=Math.min(q.page,Math.max(1,Math.ceil(total/q.pageSize)));
   const rows=await db.audit.findMany({where,select:{id:true,createdAt:true,details:true},
    orderBy:[{createdAt:'desc'},{id:'desc'}],skip:(page-1)*q.pageSize,take:q.pageSize});
   return{items:rows.map(deliveryRecord),page,pageSize:q.pageSize,total};
  },{isolationLevel:'RepeatableRead'});
  await this.context(this.db,s,tenantId,applicationKey);
  return result;
 }
 password(tenantId,applicationKey,config,cipher){
  try{
   const value=this.secrets.decrypt(aad(tenantId,applicationKey,config),cipher);
   if(typeof value.pass==='string'&&value.pass.length)return value.pass;
  }catch{/* Keep storage errors and credential values out of the response. */}
  unavailable();
 }
 async save(s,tenantId,applicationKey,input){
  const {version,password,clearPassword,...config}=parse(saveInput,input);
  if(clearPassword&&password)fail('EMAIL_INPUT_INVALID','不能同时填写和清除邮件密码');
  if(clearPassword&&config.enabled)fail('EMAIL_INPUT_INVALID','请先关闭邮件发送再清除密码');
  if((config.enabled||password)&&(!config.host||!config.user))fail('EMAIL_CONFIG_INCOMPLETE','请填写邮件服务器和登录名');
  if(config.enabled&&!config.from)fail('EMAIL_CONFIG_INCOMPLETE','请填写发件邮箱');
  await this.context(this.db,s,tenantId,applicationKey);
  await this.apps.transaction(async db=>{
   await this.context(db,s,tenantId,applicationKey,true);
   const target=where(tenantId,applicationKey),old=await db.tenantEmailSetting.findUnique({where:target});
   if((old?.version??0)!==version)fail('EMAIL_CONFIG_CONFLICT','邮件设置已更新，请重新读取后编辑',409);
   let secretsCipher=clearPassword?null:old?.secretsCipher??null;
   if(password){
    try{
     await this.secrets.assertExistingKey(db);
     secretsCipher=this.secrets.encrypt(aad(tenantId,applicationKey,config),{pass:password});
    }catch{unavailable()}
   }else if(secretsCipher){
    if(aad(tenantId,applicationKey,configOf(old))!==aad(tenantId,applicationKey,config)){
     fail('EMAIL_PASSWORD_REQUIRED','更换邮件服务器、端口或登录名时请重新填写密码',409);
    }
    if(config.enabled)this.password(tenantId,applicationKey,config,secretsCipher);
   }
   if(config.enabled&&!secretsCipher)fail('EMAIL_CONFIG_INCOMPLETE','请填写邮件密码');
   const data={config,secretsCipher,version:version+1};
   await db.tenantEmailSetting.upsert({where:target,create:{tenantId,applicationKey,...data},update:data});
   await db.audit.create({data:{id:randomUUID(),scope:'tenant',tenantId,applicationKey,actor:s.impersonatedBy||s.id,
    action:'email.config.save',details:{version:data.version,enabled:config.enabled,passwordChanged:!!password,passwordCleared:clearPassword,
     ...(s.delegated?{targetAdminId:s.id}:{})}}});
  });
  return this.view(s,tenantId,{applicationKey});
 }
 async transportFor(s){
  if(!s?.tenantId||!s.userId)fail('UNAUTHENTICATED','请重新登录后绑定邮箱',401);
  await this.profiles.authorize(s);
  if(!application(s.applicationKey).consumers)return disabled;
  return this.#sender(s.tenantId,s.applicationKey);
 }
 async publicStatus(tenantId,applicationKey,db=this.db,lock=false){
  parse(key,tenantId);parse(key,applicationKey);
  await this.apps.available(tenantId,applicationKey,db,lock);
  if(!application(applicationKey).consumers)return false;
  const row=await db.tenantEmailSetting.findUnique({where:where(tenantId,applicationKey),select:{config:true,secretsCipher:true}});
  const config=configOf(row);
  return !!(config.enabled&&config.host&&config.user&&config.from&&row?.secretsCipher);
 }
 async publicTransportFor(tenantId,applicationKey){
  if(!await this.publicStatus(tenantId,applicationKey))return disabled;
  return this.#sender(tenantId,applicationKey);
 }
 async #sender(tenantId,applicationKey){
  const target=where(tenantId,applicationKey);
  const row=await this.db.tenantEmailSetting.findUnique({where:target}),config=configOf(row);
  if(!config.enabled||!row?.secretsCipher)return disabled;
  const {host,port,user,from}=config;
  if(!host||!user||!from)return disabled;
  const pass=this.password(tenantId,applicationKey,config,row.secretsCipher);
  const sender=await this.transport({host,port,user,from,pass});
  if(!sender?.configured)return disabled;
  return{configured:true,send:async message=>{
   // A delivery can wait for a quota reservation. Do not use a retired relay.
   await this.apps.available(tenantId,applicationKey);
   const current=await this.db.tenantEmailSetting.findUnique({where:target,select:{version:true}});
   if(current?.version!==row.version)fail('EMAIL_CONFIG_CONFLICT','邮件设置已变化，请重新获取验证码',409);
   return sender.send(message);
  }};
 }
}
