import type {ApplicationConsoleRoute} from './application-navigation'
type ClientFeature='consumers'|'payments'|'pointsLedger'|'transactions'|'decoration'|'helpCenter'|'sms'|'subscriptions'|'wechatMini'|'wechatOfficial'
type ClientAccess={key:string;permissions:string[];features:ClientFeature[];builtInRecharge?:boolean}
export type TenantChoice={application?:ApplicationChoice|null;clientAccess?:ClientAccess;consoleRoutes?:ApplicationConsoleRoute[];canViewOverview?:boolean;canEnter?:boolean;id:string;name:string;enabled:boolean;expiresAt:string|null}
export type ApplicationChoice={consoleRoutes?:ApplicationConsoleRoute[];key:string;name:string;state:string;expiresAt:string|null}
export type TenantEntryView={permissions?:string[];tenants:TenantChoice[];tenant:TenantChoice|null;applications:ApplicationChoice[];application:ApplicationChoice|null;access:string;canViewOverview:boolean}

// A running app can be inaccessible to this role. Its public-domain grants
// must not implicitly select the system client while the app is active.
export function tenantMenuAccess(site:TenantChoice,grants:readonly string[]){
 const access=site.clientAccess,app=site.application
 const legacyKeys=!access&&app===undefined?new Set(grants.filter(p=>p.includes(':')&&!p.startsWith('tenant:')).map(p=>p.split(':')[0])):null
 const canRead=(feature:ClientFeature,permission='settings.read')=>{
  if(access)return access.features.includes(feature)&&access.permissions.includes(permission)
  // Older entry responses only carry a binding and the filtered site grants.
  if(app?.state==='forbidden')return false
  if(app?.state==='available')return grants.includes(app.key+':'+permission)||grants.includes(permission)
  const systemGrant='tenant:'+(permission==='settings.read'?'clientSettings.read':permission)
  if(app!==undefined)return grants.includes(systemGrant)
  // Pre-binding responses have no application field. Do not combine multiple
  // application namespaces when a legacy response has no unique scope.
  if(legacyKeys?.size)return legacyKeys.size===1&&grants.includes([...legacyKeys][0]+':'+permission)
  return grants.includes(systemGrant)||grants.includes(permission)
 }
 const materials=grants.includes('tenant:materials.read')||(access
  ?access.key!=='system'&&access.permissions.includes('materials.read')
  :app?.state==='available'&&grants.includes(app.key+':materials.read'))
 return {canRead,materials}
}
export const tenantAccessCopy:Record<string,{title:string;description:string;color:'success'|'warning'|'error'|'neutral'}>={
  'choose-tenant':{title:'请选择租户',description:'选择本次要管理的租户，查看它的应用。',color:'neutral'},
  'no-tenants':{title:'尚未关联租户',description:'请联系平台管理员关联租户后再进入。',color:'warning'},
  'no-applications':{title:'暂无可用应用',description:'查看下方应用状态，或联系管理员开通应用、分配权限。',color:'warning'},
  'not-open':{title:'应用尚未开通',description:'请联系平台管理员为当前租户开通此应用。',color:'warning'},
  'license-unavailable':{title:'应用授权不可用',description:'当前应用未获得有效使用授权，请联系平台管理员核实。',color:'warning'},
  disabled:{title:'应用已停用',description:'请联系平台管理员确认应用状态。',color:'warning'},
  expired:{title:'应用已到期',description:'请联系平台管理员处理应用续期。',color:'warning'},
  forbidden:{title:'暂无访问权限',description:'当前账号不能访问此租户或应用，请联系管理员核对授权。',color:'error'},
  'tenant-disabled':{title:'租户已停用',description:'请联系平台管理员确认租户状态。',color:'warning'},
  'tenant-expired':{title:'租户已到期',description:'请联系平台管理员处理租户续期。',color:'warning'},
  'unknown-application':{title:'应用不存在',description:'请返回站点，使用当前租户可访问的入口。',color:'warning'},
  'system-unavailable':{title:'应用暂时不可用',description:'平台服务当前不可用，请稍后重试或联系平台管理员。',color:'warning'},
}
export const applicationStateLabel:Record<string,string>={available:'可访问','not-open':'未开通','not-installed':'未安装','license-unavailable':'授权不可用',disabled:'已停用',expired:'已到期',forbidden:'无权限'}
export function tenantEntryUrl(tenantId:string,_applicationKey?:string){return tenantId?'/tenant/applications':'/tenant'}
export function tenantWorkbenchUrl(_tenantId?:string){return '/tenant/workbench'}
export function tenantCanEnter(site:TenantChoice){return site.enabled&&(site.canEnter??(!site.expiresAt||Date.parse(site.expiresAt)>Date.now()))}
export function rememberedTenant(tenants:TenantChoice[],previousId:string,explicitSwitch=false){
 if(explicitSwitch)return undefined
 const available=tenants.filter(tenantCanEnter)
 return previousId?available.find(site=>site.id===previousId):available.length===1?available[0]:undefined
}
// Routes here have already been filtered by the server for this tenant/account.
export function tenantLandingUrl(entry:TenantEntryView,applicationKey?:string){
 if(!entry.tenant||!tenantCanEnter(entry.tenant)||['forbidden','tenant-disabled','tenant-expired','system-unavailable'].includes(entry.access))return null
 const apps=entry.applications.filter(app=>app.state==='available'&&(!applicationKey||app.key===applicationKey))
 if(apps.length!==1)return applicationKey?null:'/tenant/workbench'
 const routes=(apps[0]!.consoleRoutes||[]).filter(route=>/^\/tenant\/[a-z0-9-]+$/.test(route.path)&&!['/tenant/applications','/tenant/login'].includes(route.path))
 return routes.find(route=>route.group==='workbench')?.path||'/tenant/workbench'
}
export function canViewTenantOverview(permissions:string[],available=true){return available&&permissions.some(p=>p==='overview.read'||!p.startsWith('tenant:')&&p.endsWith(':overview.read'))}
