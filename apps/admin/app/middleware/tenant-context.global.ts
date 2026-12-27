import {tenantLandingUrl,rememberedTenant,type TenantEntryView} from '../utils/tenant-entry'
import type {TenantSiteBranding} from '../composables/useSiteBranding'
import {isTenantPage,legacyTenantRoute} from '../utils/tenant-routes'
export default defineNuxtRouteMiddleware(async (to,from)=>{
 const sequence=useState<number>('tenant-navigation-sequence',()=>0),attempt=++sequence.value
 // Canonicalize before any identity or layout decisions: /tenant/ is the same selector as /tenant.
 if(/^\/tenant(?:\/|$)/.test(to.path)&&to.path.endsWith('/'))return navigateTo({path:to.path.replace(/\/+$/,''),query:to.query,hash:to.hash},{replace:true,redirectCode:302})
 if((to.path!=='/tenant'&&!to.path.startsWith('/tenant/'))||to.path==='/tenant/login')return
 // An application's router cannot render host pages. Hand off before loading
 // context that the destination SSR must validate again anyway.
 const nativeRoutes=(useRuntimeConfig().public as {nativeApplication?:{routes:string[]}}).nativeApplication?.routes
 const outsideApplication=!!nativeRoutes&&!nativeRoutes.includes(to.path)
 // Component leave guards have already accepted this navigation. Hand installed
 // application routes to their server renderer before legacy tenant-ID parsing.
 if(import.meta.client&&(outsideApplication||!nativeRoutes&&useTenantContext().current.value?.site.consoleRoutes?.some(route=>route.path===to.path))){
  const href=prepareConsoleMenuNavigation('tenant',to.fullPath)
  const destination=new URL(href,window.location.origin)
  if(destination.origin!==window.location.origin||destination.pathname!==to.path)return false
  window.addEventListener('beforeunload',event=>event.stopImmediatePropagation(),{capture:true,once:true})
  useNuxtApp().$consoleDocumentNavigation?.()
  // An external navigateTo stops Nuxt's scope immediately. Unhead 3.5 then
  // removes the palette while the incoming document is still being fetched.
  if(useNuxtApp().isHydrating)return navigateTo(href,{external:true})
  window.location.assign(href)
  return false
 }
 if(to.path==='/tenant/entitlements'||to.path==='/tenant/entitlement-ledger')return navigateTo({path:to.path.endsWith('/entitlements')?'/tenant/users':'/tenant/points-ledger',query:to.query,hash:to.hash},{replace:true,redirectCode:302})
 const legacy=nativeRoutes?.includes(to.path)?null:legacyTenantRoute(to.path),legacyId=legacy?.tenantId||''
 if(!legacy&&!isTenantPage(to.path)&&!nativeRoutes?.includes(to.path))throw createError({statusCode:404,statusMessage:'页面不存在'})
 const oldQuery=to.path==='/tenant'&&typeof to.query.tenant==='string'?to.query.tenant:''
 if(to.path==='/tenant'&&!oldQuery&&to.query.switch==='1')return
 const entryPath=legacy?.path||(oldQuery?'/tenant/applications':to.path),applicationEntry=/^\/tenant\/apps\/[^/]+$/.test(entryPath)
 function checkRecharge(selected?:TenantEntryView['tenant']){
  if((entryPath==='/tenant/recharge'||entryPath==='/tenant/packages')&&selected?.clientAccess?.builtInRecharge===false){
   throw createError({statusCode:403,statusMessage:'当前应用已关闭内置充值'})
  }
 }
 const auth=useApi('tenant');if(!auth.session.value)await auth.restore();if(attempt!==sequence.value)return false;if(!auth.session.value)return navigateTo('/tenant/login',{replace:true})
 const context=useTenantContext(),account=auth.session.value
 const identity=(session:typeof account)=>JSON.stringify([session.id,session.csrfToken,session.delegated,session.tenantId])
 const accountIdentity=identity(account)
 const remembered=context.recent.value?.accountId===account.id?context.recent.value.tenantId:''
 if(to.path==='/tenant'&&!oldQuery){
  const preferred=account.delegated?account.tenantId:remembered||(account.tenantIds.length===1?account.tenantIds[0]:'')
  const endpoint='/admin/tenant-entry'+(preferred?'?tenantId='+encodeURIComponent(preferred):'')
  const initial=await useAsyncData<TenantEntryView>('tenant-entry:'+account.id+':',(_nuxt,{signal})=>auth.api<TenantEntryView>(endpoint,'GET',undefined,{signal}))
  if(attempt!==sequence.value||auth.session.value&&identity(auth.session.value)!==accountIdentity)return false
  if(!auth.session.value)return navigateTo('/tenant/login',{replace:true})
  if(initial.error.value)throw createError({statusCode:(initial.error.value as {status?:number}).status||503,statusMessage:'暂时无法读取当前站点，请重试'})
  if(!initial.data.value)return
  const site=account.delegated?initial.data.value.tenants.find(site=>site.id===account.tenantId):rememberedTenant(initial.data.value.tenants,remembered)
  if(!site)return
  const selected=initial.data.value.tenant?.id===site.id?initial.data.value:await auth.api<TenantEntryView>('/admin/tenant-entry?tenantId='+encodeURIComponent(site.id))
  if(attempt!==sequence.value||!auth.session.value||identity(auth.session.value)!==accountIdentity)return false
  const target=tenantLandingUrl(selected)
  if(target&&selected.tenant){context.choose(selected.tenant);return navigateTo(target,{replace:true,redirectCode:302,external:selected.tenant.consoleRoutes?.some(item=>item.path===target)===true})}
  return
 }
 const id=legacyId||oldQuery||(account.delegated?account.tenantId:'')||context.tenantId.value||remembered||(account.tenantIds.length===1?account.tenantIds[0]:'')
 if(!id)return navigateTo('/tenant',{replace:true})
 const branding=useSiteBranding(),brand=branding.tenantBrand.value
 const site=context.current.value?.site
 const sameScope=context.tenantId.value===id&&context.current.value?.accountId===account.id&&brand?.accountId===account.id&&brand.tenantId===id&&Date.parse(account.expiresAt)>Date.now()&&site?.enabled&&(!site.expiresAt||Date.parse(site.expiresAt)>Date.now())
 if(import.meta.client&&sameScope&&!legacy&&!oldQuery&&entryPath!=='/tenant/applications'&&!applicationEntry){
  const app=useNuxtApp()
  // Reuse this document's server-verified state during hydration. Query-only UI
  // changes do not change its identity; data APIs continue to enforce permissions.
  const queryScope=(query:typeof to.query)=>JSON.stringify(Object.entries(query).filter(([key])=>!['tab','page','__qicore_menu'].includes(key)).sort(([a],[b])=>a.localeCompare(b)))
  if(app.isHydrating&&app.payload.serverRendered||to.path===from?.path&&queryScope(to.query)===queryScope(from.query)){
   checkRecharge(site)
   if(entryPath!=='/tenant/packages')return
  }
 }
 let entry:TenantEntryView
 const reuseBrand=import.meta.client&&sameScope&&brand?.sessionKey===accountIdentity
 const [entryResult,brandResult]=await Promise.allSettled([
  auth.api<TenantEntryView>('/admin/tenant-entry?tenantId='+encodeURIComponent(id)),
  reuseBrand?Promise.resolve(brand):auth.api<TenantSiteBranding>('/admin/tenants/'+encodeURIComponent(id)+'/branding')
 ])
 // A later navigation/login owns the view, even when this earlier read finishes last.
 if(attempt!==sequence.value||auth.session.value&&identity(auth.session.value)!==accountIdentity)return false
 if(!auth.session.value)return navigateTo('/tenant/login',{replace:true})
 if(entryResult.status==='rejected'){const e=entryResult.reason;if(e.status===401)return navigateTo('/tenant/login',{replace:true});throw createError({statusCode:e.status||503,statusMessage:'暂时无法读取当前站点，请重试'})}
 entry=entryResult.value
 if(!entry.tenant||entry.tenant.id!==id||!entry.tenants.some(site=>site.id===id)||account.delegated&&id!==account.tenantId){context.current.value=null;return navigateTo('/tenant',{replace:true})}
 let tenantBrand:TenantSiteBranding|null=null
 if(!['tenant-disabled','tenant-expired','system-unavailable'].includes(entry.access)){
  if(brandResult.status==='rejected'){const e=brandResult.reason;if(e.status===401)return navigateTo('/tenant/login',{replace:true});throw createError({statusCode:e.status||503,statusMessage:'暂时无法读取站点品牌，请重试'})}
  tenantBrand=brandResult.value
  if(tenantBrand.tenantId!==id)throw createError({statusCode:503,statusMessage:'站点品牌范围不匹配'})
 }
 if(entry.permissions&&auth.session.value)auth.session.value={...auth.session.value,permissionsByTenant:{...auth.session.value.permissionsByTenant,[id]:entry.permissions}}
 context.choose(entry.tenant);branding.tenantBrand.value=tenantBrand?{...tenantBrand,accountId:account.id,sessionKey:accountIdentity}:null
 if(entryPath!=='/tenant/applications'&&['tenant-disabled','tenant-expired','system-unavailable'].includes(entry.access))return navigateTo('/tenant/applications',{replace:true,redirectCode:302})
 checkRecharge(entry.tenant)
 if(entryPath==='/tenant/packages')return navigateTo({path:'/tenant/recharge',query:to.query,hash:to.hash},{replace:true,redirectCode:302})
 if(entryPath==='/tenant/applications'||applicationEntry){
  // Retired application status URLs are redirects only, including old bookmarks.
  const target=tenantLandingUrl(entry)||(applicationEntry?'/tenant/applications':null)
  if(target){const query={...to.query};delete query.tenant;delete query.from;return navigateTo({path:target,query,hash:to.hash},{replace:true,redirectCode:302,external:entry.tenant.consoleRoutes?.some(item=>item.path===target)===true})}
 }
 if(legacy||oldQuery){const path=entryPath,query={...to.query};delete query.tenant;delete query.from;return navigateTo({path,query,hash:to.hash},{replace:true,redirectCode:302})}
})
