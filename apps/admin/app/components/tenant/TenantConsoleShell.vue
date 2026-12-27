<script setup lang="ts">
import {applicationMenus} from '../../utils/application-navigation'
import TenantSiteSwitcher from './TenantSiteSwitcher.vue'
import ConsoleFrame from '../console/ConsoleFrame.vue'
import ConsoleSidebarLink from '@orangezh1/qisvc-console-ui/components/ConsoleSidebarLink'
import AreaSidebarGroup from '../console/AreaSidebarGroup.vue'
import {consoleBreadcrumbs,type ConsoleMenuGroup,type ConsoleMenuItem} from '../../utils/console-navigation'
import {tenantMenuAccess} from '../../utils/tenant-entry'
defineProps<{refreshing?:boolean}>()
const emit=defineEmits<{refresh:[]}>(),route=useRoute(),auth=useApi('tenant')
const {path:menuPath,target}=useConsoleNavigation()
// Keep the layout and breadcrumb with the rendered page until Nuxt resolves its successor.
const displayPath=computed(()=>target?.value?.error?menuPath.value:target?.value?.sourcePath||route.path)
const sitePage=computed(()=>['/tenant/site','/tenant/storage'].includes(displayPath.value))
const recordsPage=computed(()=>/^\/tenant\/payments\/(wechat|alipay|wechat-virtual)\/?$/.test(displayPath.value)||/^\/tenant\/(recharge|recharge-orders|channels|h5|member-levels|member-tags|user-settings|user-registration|after-sales|points-ledger|entitlements|entitlement-ledger|transactions|payments|mini-program|official-account|help|help-editor|customer-service|policy-editor|policies|subscriptions|sms|email|notifications|message-records)\/?$/.test(displayPath.value))
const usersPage=computed(()=>/^\/tenant\/users\/?$/.test(displayPath.value))
const packagesPage=computed(()=>/^\/tenant\/packages\/?$/.test(displayPath.value))
const decorationSettingsPage=computed(()=>['/tenant/decoration-login','/tenant/decoration-theme','/tenant/decoration-navigation'].includes(displayPath.value))
const decorationOverviewPage=computed(()=>displayPath.value==='/tenant/decoration')
const decorationPage=computed(()=>['/tenant/decoration','/tenant/decoration-login','/tenant/decoration-theme','/tenant/decoration-navigation','/tenant/page-routes','/tenant/decoration-templates'].includes(displayPath.value))
const materialPage=computed(()=>/^\/tenant\/materials\/?$/.test(displayPath.value))
const tenantContext=useTenantContext(),{tenantId}=tenantContext
let entryRefresh:AbortController|undefined
async function refreshEntry(){
 if(entryRefresh||document.visibilityState!=='visible'||!tenantId.value)return
 const path=route.path,previous=tenantContext.current.value?.site,previousRoute=previous?.consoleRoutes?.find(item=>item.path===path)
 const controller=new AbortController();entryRefresh=controller
 try{
  const entry=await tenantContext.refresh(controller.signal);if(!entry||controller.signal.aborted||route.path!==path)return
  if(!entry.tenant)return navigateTo('/tenant',{external:true,replace:true})
  if(['tenant-disabled','tenant-expired','system-unavailable'].includes(entry.access))return navigateTo('/tenant/applications',{external:true,replace:true})
  const nextRoute=entry.tenant.consoleRoutes?.find(item=>item.path===route.path)
  const workbench=entry.tenant.consoleRoutes?.find(item=>item.group==='workbench')?.path
  if(previousRoute&&(!nextRoute||previousRoute.applicationKey!==nextRoute.applicationKey)||path==='/tenant/workbench'&&!previousRoute&&workbench)return navigateTo(workbench||'/tenant/workbench',{external:true,replace:true})
 }catch{/* The next request still enforces authorization; background refresh does not clear a valid view on a network failure. */}
 finally{if(entryRefresh===controller)entryRefresh=undefined}
}
onMounted(()=>{window.addEventListener('focus',refreshEntry);document.addEventListener('visibilitychange',refreshEntry)})
onBeforeUnmount(()=>{entryRefresh?.abort();window.removeEventListener('focus',refreshEntry);document.removeEventListener('visibilitychange',refreshEntry)})
const menuGroups=computed<ConsoleMenuGroup[]>(()=>{
 const site=tenantContext.current.value?.site,session=auth.session.value
 if(!site||!session||!tenantId.value||site.id!==tenantId.value||site.canEnter===false||site.enabled===false)return []
 const grants=session.permissions,routes=site.consoleRoutes||[]
 const {canRead,materials}=tenantMenuAccess(site,grants)
 const consumerSettings=canRead('consumers'),decoration=canRead('decoration'),sms=canRead('sms')
 const orders=canRead('payments','orders.read')
 const baseGroups:ConsoleMenuGroup[]=[{
  key:'workbench',label:'工作台',icon:'i-lucide-layout-dashboard',
  to:routes.find(item=>item.group==='workbench')?.path||'/tenant/workbench',items:[]
 }]
 const items=(...entries:(ConsoleMenuItem|false)[])=>entries.filter((entry):entry is ConsoleMenuItem=>entry!==false)
 function group(key:string,label:string,icon:string,entries:ConsoleMenuItem[]){
  if(entries.length)baseGroups.push({key,label,icon,items:entries})
 }
 const users=canRead('consumers','consumers.read')
 group('users','用户管理','i-lucide-users',items(
  users&&{label:'用户列表',icon:'i-lucide-users',to:'/tenant/users'},
  users&&{label:'会员等级',icon:'i-lucide-badge-check',to:'/tenant/member-levels'},
  users&&{label:'会员标签',icon:'i-lucide-tags',to:'/tenant/member-tags'},
  canRead('pointsLedger','entitlements.read')&&{label:'积分流水',icon:'i-lucide-list-ordered',to:'/tenant/points-ledger'}
 ))
 group('transactions','交易管理','i-lucide-credit-card',items(
  orders&&{label:'充值订单',icon:'i-lucide-banknote',to:'/tenant/recharge-orders'},
  orders&&!routes.some(item=>item.afterSales)&&{label:'订单管理',icon:'i-lucide-receipt-text',to:'/tenant/after-sales'},
  site.clientAccess?.builtInRecharge!==false&&canRead('payments','entitlements.read')&&{label:'充值配置',icon:'i-lucide-wallet',to:'/tenant/recharge'},
  canRead('transactions','orders.read')&&{label:'交易流水',icon:'i-lucide-arrow-right-left',to:'/tenant/transactions'}
 ))
 if(materials)baseGroups.push({key:'materials',label:'素材管理',icon:'i-lucide-images',to:'/tenant/materials',items:[]})
 group('content','内容管理','i-lucide-file-text',items(
  canRead('helpCenter')&&{label:'帮助中心',icon:'i-lucide-circle-help',to:'/tenant/help'},
  consumerSettings&&{label:'客服设置',icon:'i-lucide-headphones',to:'/tenant/customer-service'}
 ))
 const mobile=items(
  decoration&&{label:'页面装修',icon:'i-lucide-layout-grid',to:'/tenant/decoration'},
  consumerSettings&&{label:'登录页设置',icon:'i-lucide-log-in',to:'/tenant/decoration-login'},
  decoration&&{label:'主题风格',icon:'i-lucide-palette',to:'/tenant/decoration-theme'},
  decoration&&{label:'底部导航',icon:'i-lucide-panel-bottom',to:'/tenant/decoration-navigation'},
  decoration&&{label:'页面路径',icon:'i-lucide-link',to:'/tenant/page-routes'},
  decoration&&{label:'模板库',icon:'i-lucide-bookmark',to:'/tenant/decoration-templates'}
 )
 if(mobile.length)group('decoration','装修管理','i-lucide-panels-top-left',[
  {key:'decoration-mobile',label:'手机端',icon:'i-lucide-smartphone',children:mobile}
 ])
 group('channels','渠道管理','i-lucide-waypoints',items(
  canRead('wechatMini')&&{label:'微信小程序',icon:'i-lucide-smartphone',to:'/tenant/mini-program'},
  canRead('wechatOfficial')&&{label:'微信公众号',icon:'i-lucide-message-circle',to:'/tenant/official-account'},
  consumerSettings&&{label:'H5端',icon:'i-lucide-globe',to:'/tenant/h5'}
 ))
 group('permissions','权限管理','i-lucide-shield-check',items(
  grants.includes('tenant:accounts.read')&&{label:'管理员',icon:'i-lucide-users',to:'/tenant/administrators'},
  grants.includes('tenant:roles.read')&&{label:'角色',icon:'i-lucide-shield-check',to:'/tenant/roles'}
 ))
 const messages=items(
  sms&&{label:'短信配置',icon:'i-lucide-smartphone',to:'/tenant/sms'},
  consumerSettings&&{label:'邮件配置',icon:'i-lucide-inbox',to:'/tenant/email'},
  canRead('subscriptions')&&{label:'订阅消息',icon:'i-lucide-message-circle',to:'/tenant/subscriptions'},
  (sms||consumerSettings)&&{label:'通知设置',icon:'i-lucide-settings',to:'/tenant/notifications'},
  (sms||consumerSettings||canRead('subscriptions'))&&{label:'发送记录',icon:'i-lucide-history',to:'/tenant/message-records'}
 )
 const siteSettings=grants.includes('tenant:settings.read')
 group('settings','系统设置','i-lucide-settings',items(
  siteSettings&&{label:'站点设置',icon:'i-lucide-settings',to:'/tenant/site'},
  siteSettings&&{label:'存储设置',icon:'i-lucide-database',to:'/tenant/storage'},
  consumerSettings&&{key:'login-registration',label:'登录注册',icon:'i-lucide-log-in',children:[
   {label:'用户设置',icon:'i-lucide-user-round',to:'/tenant/user-settings'},
   {label:'用户注册',icon:'i-lucide-user-plus',to:'/tenant/user-registration'},
   {label:'协议管理',icon:'i-lucide-file-text',to:'/tenant/policies'}
  ]},
  canRead('payments')&&{key:'payment-settings',label:'支付配置',icon:'i-lucide-credit-card',children:[
   {label:'支付方式',icon:'i-lucide-list-ordered',to:'/tenant/payments'},
   {label:'微信支付',icon:'i-lucide-credit-card',to:'/tenant/payments/wechat'},
   {label:'支付宝',icon:'i-lucide-wallet',to:'/tenant/payments/alipay'}
  ]},
  messages.length>0&&{key:'message-settings',label:'消息配置',icon:'i-lucide-message-circle',children:messages}
 ))
 return applicationMenus(baseGroups,routes,menuPath.value)
})
const breadcrumbs=computed(()=>tenantContext.current.value?.site.consoleRoutes?.some(item=>item.path===displayPath.value)||['/tenant/workbench','/tenant/administrators','/tenant/roles'].includes(displayPath.value)||decorationPage.value||sitePage.value||recordsPage.value||packagesPage.value||usersPage.value?consoleBreadcrumbs(menuGroups.value,displayPath.value):materialPage.value?[{label:'素材管理'}]:[{label:displayPath.value==='/tenant/applications'?'站点状态':'选择租户站点'}])
const {openGroups,toggleGroup}=useConsoleMenuExpansion('tenant',menuGroups,()=>tenantId.value)
function refreshPage(){emit('refresh')}
</script>
<template><ConsoleFrame :class="{'decoration-overview-shell':decorationOverviewPage,'h5-channel-shell':displayPath==='/tenant/h5'}" :fill="materialPage||decorationSettingsPage||decorationOverviewPage||displayPath==='/tenant/h5'" :workspace="decorationSettingsPage||decorationOverviewPage||displayPath==='/tenant/h5'" :stretch="displayPath==='/tenant/official-account'" :standalone="displayPath==='/tenant'" portal="tenant" brand-to="/tenant" :breadcrumbs="breadcrumbs" :refreshing="refreshing" @refresh="refreshPage"><template #context><TenantSiteSwitcher/></template><template #navigation="{collapsed}"><template v-for="group in menuGroups" :key="group.key"><ConsoleSidebarLink v-if="group.to" :label="group.label" :icon="group.icon" :to="group.to" :active="menuPath===group.to||group.key==='channels'&&['/tenant/mini-program','/tenant/official-account','/tenant/h5'].includes(menuPath)" :collapsed="collapsed"/><AreaSidebarGroup v-else :group-key="group.key" :label="group.label" :icon="group.icon" :items="group.items" :open-groups="openGroups" :collapsed="collapsed" @toggle="toggleGroup"/></template></template><slot/></ConsoleFrame></template>

<style scoped>@media(max-width:900px){.h5-channel-shell :deep(.qisvc-console-panel){height:auto;min-height:100dvh;overflow:visible}.h5-channel-shell :deep(.qisvc-console-panel-body){overflow:visible!important}.h5-channel-shell :deep(.console-frame-stage){height:auto}.h5-channel-shell :deep(.console-page-content){flex:none}}</style>
