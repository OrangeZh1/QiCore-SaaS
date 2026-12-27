// Page URLs are account-scoped. Tenant IDs are accepted only by the legacy redirect.
const pages=new Set(['workbench','recharge','recharge-orders','administrators','roles','channels','h5','member-levels','member-tags','help','help-editor','decoration-login','decoration-theme','decoration-navigation','page-routes','decoration-templates','policy-editor','decoration-editor','decoration','user-settings','user-registration','customer-service','points-ledger','after-sales','subscriptions','notifications','message-records','sms','email','site','storage','mini-program','official-account','policies','payments','entitlements','entitlement-ledger','transactions','packages','users','materials','applications','login'])
export function isTenantPage(path:string){
 return path==='/tenant'||pages.has(path.replace(/^\/tenant\//,''))&&/^\/tenant\/[^/]+$/.test(path)||/^\/tenant\/(?:apps\/[a-z0-9][a-z0-9-]{0,63}|payments\/(?:wechat|alipay|wechat-virtual))$/.test(path)
}
export function legacyTenantRoute(path:string){
 if(isTenantPage(path))return null
 const match=/^\/tenant\/([^/]+)(?:\/(.+))?$/.exec(path)
 if(!match)return null
 let tenantId:string
 try{tenantId=decodeURIComponent(match[1]!)}catch{return null}
 const target='/tenant/'+(match[2]||'applications')
 if(!/^[a-zA-Z0-9_-]{1,64}$/.test(tenantId)||!isTenantPage(target)||target==='/tenant/login')return null
 return{tenantId,path:target}
}
