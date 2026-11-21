import type {TenantChoice,TenantEntryView} from '../utils/tenant-entry'
export function useTenantContext(){
 const auth=useApi('tenant'),current=useState<{accountId:string;site:TenantChoice}|null>('tenant-current-site',()=>null)
 const recent=useCookie<{accountId:string;tenantId:string}|null>('qicore_last_tenant_site',{default:()=>null,sameSite:'lax',path:'/',maxAge:30*86400})
 const tenantId=computed(()=>current.value?.accountId===auth.session.value?.id&&(!auth.session.value?.delegated||current.value?.site.id===auth.session.value.tenantId)?current.value?.site.id||'':'')
 function choose(site:TenantChoice){const accountId=auth.session.value?.id;if(!accountId)return;current.value={accountId,site};if(!auth.session.value?.delegated)recent.value={accountId,tenantId:site.id}}
 async function refresh(signal?:AbortSignal){
  const accountId=auth.session.value?.id,id=tenantId.value;if(!accountId||!id)return null
  const entry=await auth.api<TenantEntryView>('/admin/tenant-entry?tenantId='+encodeURIComponent(id),'GET',undefined,{signal})
  if(signal?.aborted||auth.session.value?.id!==accountId||tenantId.value!==id)return null
  if(!entry.tenant||entry.tenant.id!==id){current.value=null;return entry}
  if(entry.permissions)auth.session.value={...auth.session.value,permissionsByTenant:{...auth.session.value.permissionsByTenant,[id]:entry.permissions}}
  choose(entry.tenant);return entry
 }
 return{current,recent,tenantId,choose,refresh}
}
