import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import ts from 'typescript'
import * as vue from 'vue'
import {parse,compileScript} from 'vue/compiler-sfc'
import {renderToString} from 'vue/server-renderer'
import * as navigation from '../app/utils/console-navigation.ts'
import * as tenantEntry from '../app/utils/tenant-entry.ts'
import {consoleTitle} from '../app/utils/console-title.ts'
import {isTenantPage,legacyTenantRoute} from '../app/utils/tenant-routes.ts'
import {platformConsole} from '../app/config/console.ts'

function load(source,modules,globals={}){
 const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
 const exports={}
 new Function('exports','require',...Object.keys(globals),code)(exports,name=>modules[name]||{default:()=>null},...Object.values(globals))
 return exports
}
const menus=load(await readFile(new URL('../app/utils/application-navigation.ts',import.meta.url),'utf8'),{'./console-navigation':navigation})

// Compile the same script and template used by Nuxt. Stub the outer frame so
// both the session guard and the real, reactive menu tree can be exercised.
async function shell(path,permissions){
 const source=await readFile(new URL('../app/components/'+path,import.meta.url),'utf8')
 const script=compileScript(parse(source,{filename:path}).descriptor,{id:'shell',inlineTemplate:true})
 const session=vue.ref({id:'user',permissions}),current=vue.ref({accountId:'user',site:{id:'a',enabled:true}})
 const tenantId=vue.ref('a'),route={path:path.startsWith('tenant/')?'/tenant/workbench':'/admin'}
 let groups
 const frame={default:(props,{slots})=>vue.h('main',{'data-home':props['brand-to']},slots.default?.())}
 const component=load(script.content,{
  vue,'../../utils/console-navigation':navigation,'../../utils/application-navigation':menus,
  '../../utils/tenant-entry':tenantEntry,'../../config/console':{platformConsole},
  './ConsoleFrame.vue':frame,'../console/ConsoleFrame.vue':frame,
  '@orangezh1/qisvc-console-ui/components/ConsoleErrorState':{default:(_props,{slots})=>vue.h('aside',slots.actions?.())}
 },{
  computed:vue.computed,onMounted:vue.onMounted,onBeforeUnmount:vue.onBeforeUnmount,
  useRoute:()=>route,useApi:()=>({session}),useTenantContext:()=>({current,tenantId}),
  useConsoleNavigation:()=>({path:vue.ref(route.path)}),
  useConsoleMenuExpansion:(_portal,menu)=>{groups=menu;return {openGroups:vue.ref([]),toggleGroup(){}}}
 }).default
 async function render(){
  const app=vue.createSSRApp({render:()=>vue.h(component,{},()=>vue.h('div','private page'))})
  app.component('UButton',(props,{slots})=>vue.h('a',{href:props.to},slots.default?.()))
  return renderToString(app)
 }
 const paths=rows=>rows.flatMap(item=>item.to?[item.to]:paths(item.children||item.items))
 return {session,current,tenantId,render,paths:()=>paths(groups.value)}
}

test('platform shell stops rendering the protected slot and landing link after logout or 401',async()=>{
 const p=await shell('console/PlatformConsoleShell.vue',['overview.read'])
 assert.match(await p.render(),/data-home="\/admin".*private page/)
 p.session.value=null
 const html=await p.render()
 assert.doesNotMatch(html,/private page|data-home/)
 assert.match(html,/href="\/admin\/login"/)
 p.session.value={id:'next',permissions:['roles.read']}
 assert.match(await p.render(),/data-home="\/admin\/roles"/)
})

test('active app menus use only supported features and effective permissions, preserving shared site controls',async()=>{
 const p=await shell('tenant/TenantConsoleShell.vue',['tenant:orders.read','tenant:consumers.read','tenant:clientSettings.read','tenant:materials.read','tenant:settings.read','tenant:roles.read'])
 const site=p.current.value.site
 site.application={key:'demo',state:'forbidden'}
 site.clientAccess={key:'demo',permissions:[],features:['payments','transactions','consumers']}
 await p.render()
 const shared=['/tenant/workbench','/tenant/materials','/tenant/roles','/tenant/site','/tenant/storage']
 assert.deepEqual(p.paths(),shared)
 site.application.state='available'
 site.clientAccess={key:'demo',permissions:['orders.read','settings.read'],features:['transactions','subscriptions','wechatMini']}
 assert.deepEqual(p.paths(),['/tenant/workbench','/tenant/transactions','/tenant/materials','/tenant/mini-program','/tenant/roles','/tenant/site','/tenant/storage','/tenant/subscriptions','/tenant/message-records'])
 site.clientAccess.permissions=[]
 assert.deepEqual(p.paths(),shared)
 p.tenantId.value='b'
 assert.deepEqual(p.paths(),[])
})

test('仅显式关闭内置充值隐藏充值配置，保留历史订单、支付方式、用户和售后',async()=>{
 const p=await shell('tenant/TenantConsoleShell.vue',[]),site=p.current.value.site
 site.clientAccess={key:'system',permissions:['settings.read','consumers.read','entitlements.read','orders.read'],features:['consumers','payments']}
 await p.render()
 const paths=p.paths()
 for(const path of ['/tenant/users','/tenant/recharge','/tenant/recharge-orders','/tenant/payments','/tenant/after-sales'])assert.ok(paths.includes(path))
 site.clientAccess.key='demo'
 assert.deepEqual(p.paths(),paths)
 site.clientAccess.builtInRecharge=false
 assert.deepEqual(p.paths(),paths.filter(path=>path!=='/tenant/recharge'))
 site.clientAccess.builtInRecharge=true
 assert.deepEqual(p.paths(),paths)
})

test('邮件配置使用会员设置读取权限，支持系统域且与短信权限独立',async()=>{
 const path='/tenant/email'
 assert.equal(isTenantPage(path),true)
 assert.equal(legacyTenantRoute(path),null)
 assert.deepEqual(legacyTenantRoute('/tenant/alpha/email'),{tenantId:'alpha',path})
 assert.equal(consoleTitle(path,'平台','示例站点'),'邮件配置 · 租户后台 · 示例站点')
 assert.equal(consoleTitle(path+'/?tab=config','平台','示例站点'),'邮件配置 · 租户后台 · 示例站点')
 const p=await shell('tenant/TenantConsoleShell.vue',['tenant:clientSettings.read'])
 const site=p.current.value.site
 site.application=null
 await p.render()
 assert.ok(p.paths().includes(path))
 site.application={key:'demo',state:'available'}
 site.clientAccess={key:'demo',permissions:['settings.read'],features:['consumers']}
 assert.ok(p.paths().includes(path));assert.ok(!p.paths().includes('/tenant/sms'))
 assert.ok(p.paths().includes('/tenant/notifications'));assert.ok(p.paths().includes('/tenant/message-records'))
 site.clientAccess.features=['sms']
 assert.ok(!p.paths().includes(path));assert.ok(p.paths().includes('/tenant/sms'))
 site.clientAccess.features=['consumers'];site.clientAccess.permissions=['consumers.read']
 assert.ok(!p.paths().includes(path))
 assert.ok(!p.paths().includes('/tenant/notifications'));assert.ok(!p.paths().includes('/tenant/message-records'))
})

test('system and older entry responses keep public menus without mixing app grants',async()=>{
 const p=await shell('tenant/TenantConsoleShell.vue',['tenant:orders.read','tenant:settings.read','old:consumers.read'])
 const site=p.current.value.site
 site.application=null
 site.clientAccess={key:'system',permissions:['orders.read'],features:['payments','transactions']}
 await p.render()
 const orders=['/tenant/workbench','/tenant/recharge-orders','/tenant/after-sales','/tenant/transactions','/tenant/site','/tenant/storage']
 assert.deepEqual(p.paths(),orders)
 delete site.clientAccess
 assert.deepEqual(p.paths(),orders)
 site.application={key:'demo',state:'disabled'}
 assert.deepEqual(p.paths(),orders)
 for(const state of ['forbidden','available']){
  site.application.state=state
  assert.deepEqual(p.paths(),['/tenant/workbench','/tenant/site','/tenant/storage'])
 }
 p.session.value.permissions.push('demo:orders.read')
 assert.deepEqual(p.paths(),orders)
 site.canEnter=false
 assert.deepEqual(p.paths(),[])
})
