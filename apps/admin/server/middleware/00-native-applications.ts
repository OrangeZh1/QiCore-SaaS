import {installedWebApplications,applicationRenderer} from '../utils/native-applications'
import {consoleRenderContext} from '../../app/utils/console-render-context'

export default defineEventHandler(async event=>{
 const url=getRequestURL(event,{xForwardedHost:false,xForwardedProto:false})
 const path=url.pathname.replace(/\/$/,'')
 if(!path.startsWith('/tenant/'))return
 // The shared workbench remains available independently of an application renderer.
 const candidates=(await installedWebApplications()).filter(app=>app.web.admin?.routes.some(route=>route.path===path))
 if(!candidates.length)return
 if(!['GET','HEAD'].includes(event.method))throw createError({statusCode:405})
 const headers={cookie:getRequestHeader(event,'cookie')||'','X-Console-Portal':'tenant'},base=String(useRuntimeConfig().apiInternalBase)
 let session:any,entry:any
 try{
  session=(await $fetch<any>(base+'/admin/auth/me',{headers})).data
  if(session.role!=='tenant')throw createError({statusCode:403})
  let selected:any;try{selected=JSON.parse(getCookie(event,'qicore_last_tenant_site')||'null')}catch{}
  const tenantId=session.delegated?session.tenantId:selected?.accountId===session.id&&session.tenantIds.includes(selected.tenantId)?selected.tenantId:session.tenantIds.length===1?session.tenantIds[0]:null
  if(!tenantId)return sendRedirect(event,'/tenant',302)
  entry=(await $fetch<any>(base+'/admin/tenant-entry',{headers,query:{tenantId}})).data
 }catch(error:any){if(error.statusCode===401||error.status===401)return sendRedirect(event,'/tenant/login',302);throw error}
 // The API verifies the account and the tenant's unique binding; the cookie is only a selection hint.
 const matches=candidates.filter(app=>entry.applications?.some((item:any)=>(app.applicationKey==='*'||item.key===(app.applicationKey||app.key))&&item.state==='available'&&item.consoleRoutes?.some((route:any)=>route.path===path&&(app.applicationKey?route.pluginKey===app.key:!route.pluginKey)))||app.applicationKey==='*'&&entry.tenant?.consoleRoutes?.some((route:any)=>route.path===path&&route.pluginKey===app.key&&route.applicationKey==='system'))
 if(!matches.length&&path==='/tenant/workbench')return
 if(matches.length!==1)throw createError({statusCode:403,statusMessage:'当前站点无权访问此应用页面'})
 const app=matches[0]!
 setHeader(event,'cache-control','no-store, private');setHeader(event,'x-content-type-options','nosniff')
 // The development renderer runs on another port. Preserve the gateway origin
 // for the SDK's one-use menu handoff, overriding incoming forwarded headers.
 if(app.adminOrigin)return proxyRequest(event,app.adminOrigin+event.path,{
  headers:{'x-forwarded-host':url.host,'x-forwarded-proto':url.protocol.slice(0,-1)}
 })
 // Reuse only this request's verified dispatch context inside its own renderer.
 // A separate-process development proxy intentionally falls back to fresh reads.
 const request=event.node.req as typeof event.node.req&{[consoleRenderContext]?:unknown}
 const applicationKey=app.applicationKey==='*'?(entry.applications?.find((item:any)=>item.state==='available'&&item.consoleRoutes?.some((route:any)=>route.path===path&&route.pluginKey===app.key))?.key||'system'):app.applicationKey||app.key
 Object.defineProperty(request,consoleRenderContext,{value:{applicationKey,path,session,entry},configurable:true})
 try{await (await applicationRenderer(app))(request,event.node.res)}finally{delete request[consoleRenderContext]}
})
