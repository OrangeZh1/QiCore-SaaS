<script setup lang="ts">
import AdminConsole from '../../components/console/AdminConsole.vue'
import ConsoleValidatedForm from '../../components/console/ConsoleValidatedForm.vue'
import ConsoleDiscardChangesDialog from '../../components/console/ConsoleDiscardChangesDialog.vue'
import ConsoleSettingsActions from '../../components/console/ConsoleSettingsActions.vue'
import ConsolePageHeading from '@orangezh1/qisvc-console-ui/components/ConsolePageHeading'
import ConsoleSettingsField from '@orangezh1/qisvc-console-ui/components/ConsoleSettingsField'
import ConsoleInput from '@orangezh1/qisvc-console-ui/components/ConsoleInput'

definePageMeta({layout:'tenant',key:route=>route.path})
type Fields={enabled:boolean;host:string;port:number;user:string;from:string}
type View=Fields&{applicationKey:string|null;applications:{key:string;name:string}[];canWrite:boolean;version:number;updatedAt:string|null;hasPassword:boolean}
type ReadAction='refresh'|'retry'|'application'
const auth=useApi('tenant'),context=useTenantContext(),tenantId=context.tenantId.value,accountId=auth.session.value?.id,toast=useToast()
const endpoint='/admin/tenants/'+encodeURIComponent(tenantId)+'/email-settings'
const initial=await useAsyncData<View>('tenant-email:'+accountId+':'+tenantId,(_nuxt,{signal})=>auth.api<View>(endpoint,'GET',undefined,{signal}))
const data=ref<View|null>(initial.data.value??null),error=ref(initial.error.value?.message||'')
const password=ref(''),clearSecret=ref(false),busy=ref<ReadAction|'save'|null>(null)
const lifetime=new AbortController()
const ports=[{label:'465 · SSL/TLS',value:465},{label:'587 · STARTTLS',value:587}]
function fields({enabled,host,port,user,from}:Fields){return {enabled,host,port,user,from}}
const form=ref<Fields|null>(data.value?.applicationKey?fields(data.value):null)
const dirty=computed(()=>!!form.value&&!!data.value&&(!!password.value||clearSecret.value||JSON.stringify(form.value)!==JSON.stringify(fields(data.value))))
const locked=computed(()=>!!busy.value||!data.value?.canWrite||!data.value.applicationKey)
const discard=useDiscardChanges(()=>!!busy.value)
const mismatch=computed(()=>!!data.value?.hasPassword&&!!form.value&&(
 form.value.host.trim().toLowerCase()!==data.value.host||form.value.port!==data.value.port||form.value.user.trim()!==data.value.user
))
const needsPassword=computed(()=>!clearSecret.value&&(mismatch.value||!!form.value?.enabled&&!data.value?.hasPassword))
const active=()=>!lifetime.signal.aborted&&!!accountId&&context.tenantId.value===tenantId&&auth.session.value?.id===accountId
function fill(value:View|null){
 data.value=value
 form.value=value?.applicationKey?fields(value):null
 password.value=''
 clearSecret.value=false
 error.value=''
}
watch(active,current=>{
 if(!current){lifetime.abort();fill(null)}
},{flush:'sync'})
// A password entered for one relay must not follow a subsequent destination change.
watch([()=>form.value?.host.trim().toLowerCase(),()=>form.value?.port,()=>form.value?.user.trim()],()=>{
 password.value=''
},{flush:'sync'})
function cancel(){if(!busy.value)fill(data.value)}
function showError(e:any,fallback:string){
 if(!active())return
 if(e.status===401||e.status===403||e.status===404)fill(null)
 error.value=e.message||fallback
}
async function refresh(source:ReadAction='refresh',key=data.value?.applicationKey||''){
 if(!active()||busy.value)return
 if(dirty.value){discard.request(()=>{cancel();void refresh(source,key)});return}
 busy.value=source
 error.value=''
 try{
  const result=await auth.api<View>(endpoint+(key?'?applicationKey='+encodeURIComponent(key):''),'GET',undefined,{signal:lifetime.signal})
  if(active())fill(result)
 }catch(e){showError(e,'邮件配置读取失败')}
 finally{busy.value=null}
}
async function save(){
 if(!active()||locked.value||!dirty.value||!form.value||!data.value?.applicationKey)return
 const {enabled,port}=form.value,host=form.value.host.trim().toLowerCase(),user=form.value.user.trim(),from=form.value.from.trim()
 if(host&&(!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host)||/\.(?:localhost|local|internal|lan|home|arpa)$/.test(host))){error.value='请填写邮件服务器域名';return}
 if(!ports.some(item=>item.value===port)){error.value='请选择 465 或 587 端口';return}
 if((enabled||password.value)&&(!host||!user)){error.value='请填写邮件服务器和登录名';return}
 if(enabled&&!from){error.value='请填写发件邮箱';return}
 if(clearSecret.value&&(enabled||password.value)){error.value='请先停用邮件发送并留空密码';return}
 if(needsPassword.value&&!password.value){error.value=mismatch.value?'更换邮件服务器、端口或登录名后，请重新填写密码':'请填写邮件密码';return}
 const body={version:data.value.version,enabled,host,port,user,from,...(password.value?{password:password.value}:{}),...(clearSecret.value?{clearPassword:true}:{})}
 busy.value='save'
 error.value=''
 try{
  const result=await auth.api<View>(endpoint+'/'+encodeURIComponent(data.value.applicationKey),'PUT',body,{signal:lifetime.signal})
  if(active()){fill(result);toast.add({title:'邮件配置已保存',color:'success'})}
 }catch(e){showError(e,'保存失败，修改已保留')}
 finally{busy.value=null}
}
usePageLeaveGuard(()=>{
 if(!auth.session.value)return
 if(busy.value){toast.add({title:'正在处理，请稍候再离开',color:'neutral'});return false}
 if(dirty.value)return discard.decide(cancel)
})
useUnsavedBeforeUnload(()=>dirty.value||busy.value==='save')
onBeforeUnmount(()=>{lifetime.abort();password.value='';busy.value=null})
</script>

<template>
 <AdminConsole :refreshing="busy==='refresh'" @refresh="refresh()">
  <div class="space-y-5">
   <ConsolePageHeading title="邮件配置">
    <template #actions>
     <USelect v-if="data&&data.applications.length>1" :model-value="data.applicationKey||''" :items="data.applications.map(app=>({value:app.key,label:app.name}))" aria-label="邮件配置所属应用" :loading="busy==='application'" :disabled="!!busy" @update:model-value="refresh('application',$event)"/>
    </template>
   </ConsolePageHeading>
   <UAlert v-if="error" color="error" :title="error">
    <template v-if="!data" #actions><UButton :loading="busy==='retry'" :disabled="!!busy" @click="refresh('retry')">重试</UButton></template>
   </UAlert>
   <ConsoleValidatedForm v-if="data&&form" class="email-settings surface-card" @submit="save" @invalid="error=$event">
    <div class="space-y-6 p-5 sm:p-7">
     <ConsoleSettingsField label="邮件发送">
      <div class="flex items-center gap-3">
       <USwitch v-model="form.enabled" aria-label="启用邮件发送" :disabled="locked||clearSecret"/>
       <span class="text-sm">{{form.enabled?'已启用':'已停用'}}</span>
       <UBadge v-if="!data.canWrite" variant="subtle" color="neutral">只读</UBadge>
      </div>
     </ConsoleSettingsField>
     <ConsoleSettingsField label="SMTP 服务器" input-id="email-host">
      <ConsoleInput id="email-host" v-model="form.host" placeholder="smtp.example.com" autocomplete="off" :maxlength="253" :required="form.enabled||!!password" :disabled="locked"/>
     </ConsoleSettingsField>
     <ConsoleSettingsField label="端口" input-id="email-port">
      <USelect id="email-port" v-model="form.port" :items="ports" class="w-full" :disabled="locked"/>
     </ConsoleSettingsField>
     <ConsoleSettingsField label="登录名" input-id="email-user">
      <ConsoleInput id="email-user" v-model="form.user" autocomplete="off" :maxlength="512" :required="form.enabled||!!password" :disabled="locked"/>
     </ConsoleSettingsField>
     <ConsoleSettingsField label="密码或授权码" input-id="email-password">
      <ConsoleInput id="email-password" v-model="password" type="password" autocomplete="new-password" :maxlength="1024" :required="needsPassword" :disabled="locked||clearSecret" :placeholder="clearSecret?'保存后清除':mismatch?'请重新填写':data.hasPassword?'已保存，留空保留':'尚未设置'"/>
      <p v-if="mismatch&&!clearSecret" class="mt-2 text-xs text-muted">更换服务器、端口或登录名后，请重新填写密码。</p>
      <UCheckbox v-if="data.canWrite&&data.hasPassword&&!form.enabled" v-model="clearSecret" class="mt-3" label="清除已保存的密码" :disabled="locked||!!password"/>
     </ConsoleSettingsField>
     <ConsoleSettingsField label="发件邮箱" input-id="email-from">
      <ConsoleInput id="email-from" v-model="form.from" type="email" autocomplete="off" placeholder="notice@example.com" :maxlength="254" :required="form.enabled" :disabled="locked"/>
     </ConsoleSettingsField>
    </div>
    <ConsoleSettingsActions v-if="data.canWrite" :dirty="dirty" :busy="!!busy" :saving="busy==='save'" :can-write="data.canWrite" @cancel="discard.request(cancel)"/>
   </ConsoleValidatedForm>
   <UAlert v-else-if="data&&!error" color="neutral" title="当前站点暂无可用的邮件配置"/>
   <ConsoleDiscardChangesDialog :controller="discard"/>
  </div>
 </AdminConsole>
</template>

<style scoped>
.email-settings{--settings-label-width:9rem;--settings-content-width:32rem}
</style>
