export function consoleTitle(path:string,platformName:string,tenantName:string){
  const [pathname,query]=path.split('?'),route=pathname!.replace(/\/+$/,'')||'/'
  if(route==='/admin/login')return `总后台登录 · ${platformName}`
  const paymentPage=/^\/tenant\/payments\/(wechat|alipay|wechat-virtual)$/.exec(route)
  if(paymentPage)return `${({'wechat':'微信支付','alipay':'支付宝','wechat-virtual':'微信支付'} as Record<string,string>)[paymentPage[1]!]} · 租户后台 · ${tenantName}`
  const tenantPages:Record<string,string>={workbench:'工作台',recharge:'充值配置','recharge-orders':'充值订单',administrators:'管理员',roles:'角色',channels:'渠道管理',h5:'H5端','member-levels':'会员等级','member-tags':'会员标签','help':'帮助中心','help-editor':'帮助文章编辑','decoration-login':'登录页设置','decoration-theme':'主题风格','decoration-navigation':'底部导航','page-routes':'页面路径','decoration-templates':'模板库','policy-editor':'协议编辑','decoration-editor':'装修编辑器',decoration:'页面装修','customer-service':'客服设置','user-settings':'用户设置','user-registration':'用户注册','points-ledger':'积分流水','after-sales':'订单管理',subscriptions:'订阅消息',notifications:'通知设置','message-records':'发送记录',sms:'短信配置',email:'邮件配置',site:'站点设置',storage:'存储设置','mini-program':'微信小程序','official-account':'微信公众号',policies:'协议管理',payments:'支付方式',entitlements:'权益管理','entitlement-ledger':'权益流水',transactions:'交易流水',users:'用户列表',packages:'套餐管理',materials:'素材管理',applications:'站点状态'}
  const cleanTenant=/^\/tenant\/([^/]+)$/.exec(route)
  if(cleanTenant&&tenantPages[cleanTenant[1]!])return `${tenantPages[cleanTenant[1]!]} · 租户后台 · ${tenantName}`
  if(/^\/tenant\/apps\/[^/]+$/.test(route))return `站点状态 · 租户后台 · ${tenantName}`
  if(route==='/tenant/login')return `租户后台登录 · ${tenantName}`
  if(route==='/admin/materials')return `素材管理 · 总后台 · ${platformName}`
  if(/^\/tenant\/[^/]+\/materials$/.test(route))return `素材管理 · 租户后台 · ${tenantName}`
  if(/^\/tenant\/[^/]+\/apps\/[^/]+$/.test(route))return `站点状态 · 租户后台 · ${tenantName}`
  if(/^\/tenant\/[^/]+$/.test(route))return `工作台 · 租户后台 · ${tenantName}`
  if(route==='/tenant')return `${new URLSearchParams(query).has('tenant')?'站点状态':'选择租户站点'} · 租户后台 · ${tenantName}`
  if(route==='/admin/system-cache')return `系统缓存 · 总后台 · ${platformName}`
  if(route==='/admin/scheduled-tasks')return `定时任务 · 总后台 · ${platformName}`
  if(route.startsWith('/admin/scheduled-tasks/'))return `${route.endsWith('/new')?'新增定时任务':'编辑定时任务'} · 总后台 · ${platformName}`
  const titles:Record<string,string>={'/admin':'工作台','/admin/profile':'个人资料','/admin/tenants':'租户列表','/admin/saas-users':'SaaS用户','/admin/storage':'存储设置','/admin/site':'网站设置','/admin/roles':'角色','/admin/administrators':'管理员','/admin/system-logs':'系统日志','/admin/environment':'系统环境','/admin/data-security':'数据安全'}
  return titles[route]?`${titles[route]} · 总后台 · ${platformName}`:platformName
}
