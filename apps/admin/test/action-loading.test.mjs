import {test} from 'node:test';

import assert from 'node:assert/strict';

import {readFile} from 'node:fs/promises';

import {setImmediate} from 'node:timers/promises';

import ts from 'typescript';

import * as vue from 'vue';

import {createDiscardChanges} from '../app/composables/useDiscardChanges.ts';

import * as scheduleHelpers from '../app/utils/task-schedule.ts';

import * as navigation from '../app/utils/console-navigation.ts';

import * as tenantEntry from '../app/utils/tenant-entry.ts';

import * as customerService from '../../api/src/core/customer-service.mjs';
import * as authAppearance from '../../api/src/core/consumer-auth-appearance.mjs';

import {platformConsole} from '../app/config/console.ts';
const applicationNavigation={};
new Function('require','exports',ts.transpileModule(await readFile(new URL('../app/utils/application-navigation.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(()=>navigation,applicationNavigation);
const menuExpansionCode=ts.transpileModule((await readFile(new URL('../app/composables/useConsoleMenuExpansion.ts',import.meta.url),'utf8')).replaceAll('import.meta.client','true').replaceAll('import.meta.server','false'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;

test('transaction menus use order grants while settings grants remain independent',async t=>{
 for(const permissions of [['orders.read'],['demo:orders.read'],['settings.read'],['tenant:settings.read'],[]]){
  const p=await page(t,'components/tenant/TenantConsoleShell.vue',{tenantId:'fixture',permissions});
  const transactions=p.menuGroups.value.find(group=>group.key==='transactions');
  assert.equal(!!transactions,permissions.some(p=>p.endsWith('orders.read')));
  if(transactions)assert.deepEqual(transactions.items.map(item=>item.to),['/tenant/recharge-orders','/tenant/after-sales','/tenant/transactions']);
  assert.ok(!p.menuGroups.value.some(group=>group.key==='production'));
 }
});

test('after-sales merges only into an authorized application route that declares the shared tab',async t=>{
 for(const routes of [[],[{path:'/tenant/orders',label:'订单管理',permission:'orders.read',group:'transactions',icon:'i-lucide-receipt-text',applicationKey:'example'}]]){
  const p=await page(t,'components/tenant/TenantConsoleShell.vue',{tenantId:'fixture',permissions:['tenant:orders.read'],consoleRoutes:routes});
  assert.ok(p.menuGroups.value.find(group=>group.key==='transactions').items.some(item=>item.to==='/tenant/after-sales'));
 }
 const route={path:'/tenant/orders',label:'订单管理',permission:'orders.read',group:'transactions',icon:'i-lucide-receipt-text',applicationKey:'example',afterSales:true};
 const p=await page(t,'components/tenant/TenantConsoleShell.vue',{tenantId:'fixture',permissions:['example:orders.read'],consoleRoutes:[route],path:'/tenant/orders'});
 const items=p.menuGroups.value.find(group=>group.key==='transactions').items;
 assert.equal(items.filter(item=>item.label==='订单管理').length,1);assert.ok(!items.some(item=>item.to==='/tenant/after-sales'));assert.equal(items.find(item=>item.to==='/tenant/orders').active,true);
});


// Execute the real local page script with deferred requests, without a network or user credentials.
async function page(t,path,options={}){
  const file=await readFile(new URL('../app/'+path,import.meta.url),'utf8'),script=file.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)[1].replaceAll('import.meta.dev','true').replaceAll('import.meta.client','true').replaceAll('import.meta.server','false'),requests=[],stops=[],routeGuards=[],routeUpdateGuards=[];
  const session=vue.ref({id:'fixture',role:'root',permissions:['materials.read','materials.write','cache.read','cache.clear','tasks.read','tasks.write','backups.read','backups.create','backups.download','backups.delete','backups.restore','roles.read','roles.write','accounts.read','accounts.write','tenants.read','audit.read','settings.read','services.read','overview.read'],nickname:'原昵称',avatar:null,profileVersion:1});
  const routeState=vue.reactive({query:options.query||{},path:options.path||'/admin',params:{id:'new',...options.params}});
  let restores=0;const cookies=options.cookies||{};
  const request=(name,options={})=>new Promise((resolve,reject)=>requests.push({name,resolve,reject,signal:options.signal,body:options.body,method:options.method}));
  const auth={session,api:(url,method,body,options)=>request(url,{...options,body,method}),restore:()=>++restores===1?Promise.resolve(session.value):request('restore'),login:()=>request('login'),demoLogin:()=>request('demo'),logout:()=>request('logout')};
  const recoveryStorage=options.storage||new Map();
  const env={navigator:{clipboard:{writeText:value=>request('clipboard:'+value)}},sessionStorage:{getItem:k=>recoveryStorage.get(k)||null,setItem:(k,v)=>recoveryStorage.set(k,v),removeItem:k=>recoveryStorage.delete(k)},require:path=>path.includes('async-component')?{defineConsoleAsyncComponent:()=>({})}:path.includes('customer-service')?customerService:path.includes('consumer-auth-appearance')?authAppearance:path.includes('tenant-entry')?tenantEntry:path.includes('task-schedule')?scheduleHelpers:path.includes('application-navigation')?applicationNavigation:path.includes('console-navigation')?navigation:path.includes('/config/console')?{platformConsole}:({platformLanding:()=>'/admin'}),exports:{},useRequestURL:()=>new URL(options.requestUrl||'http://localhost:3400/tenant/payments/wechat-virtual'),useState:(_key,init)=>vue.ref(init()),useCookie:key=>cookies[key]||(cookies[key]=vue.ref(null)),toRaw:vue.toRaw,ref:vue.ref,reactive:vue.reactive,computed:vue.computed,watch:(...args)=>{const stop=vue.watch(...args);stops.push(stop);return stop},onBeforeRouteLeave:fn=>routeGuards.push(fn),onBeforeUnmount:fn=>stops.push(fn),onMounted:fn=>{if(options.mounted)fn()},onActivated:()=>{},onDeactivated:()=>{},useRuntimeConfig:()=>({public:{apiBase:'/api/v1'}}),useApi:()=>auth,useToast:()=>({add:()=>{}}),useSiteBranding:()=>({site:vue.ref({platform:{name:'测试平台'},tenant:{name:'测试租户'}}),tenantBrand:vue.ref(null)}),useRoute:()=>routeState,definePageMeta:()=>{},defineProps:()=>({portal:'admin',...options.props}),withDefaults:(value,defaults)=>({...defaults,...value}),defineModel:(name,options)=>vue.ref(typeof options?.default==='function'?options.default():options?.default??[]),defineEmits:()=>()=>{},defineExpose:()=>{},useId:()=>'fixture',useAsyncData:()=>({data:vue.ref(path.includes('scheduled-tasks/[id]')?{task:null,commands:[]}:{items:[],total:0,catalog:[],actions:[],commands:[],count:0,canClear:true,groups:[],canManage:true,canUpload:true,policy:{revisionId:'test',maxFileMb:20,label:'local'}}),error:vue.ref(null)}),navigateTo:async (target,navigationOptions)=>{options.navigations?.push(target);options.navigationOptions?.push(navigationOptions);if(options.deferNavigation)await request('navigate:'+target)},createError:x=>Error(x.statusMessage),window:{addEventListener(){},removeEventListener(){}},document:{addEventListener(){},removeEventListener(){},visibilityState:'visible',createElement:()=>({click(){},remove(){}}),body:{appendChild(){}}}};
  env.useDiscardChanges=blocked=>{const dialog=createDiscardChanges(blocked);stops.push(dialog.dispose);return dialog};
  env.useTenantContext=()=>options.tenantContext||({refresh:signal=>request('tenant-context-refresh',{signal}),current:vue.ref({accountId:session.value.id,site:{id:options.tenantId||'',consoleRoutes:options.consoleRoutes||[]}}),tenantId:vue.computed(()=>options.tenantId||routeState.params.tenantId||''),recent:cookies.qicore_last_tenant_site||(cookies.qicore_last_tenant_site=vue.ref(null)),choose:site=>{cookies.qicore_last_tenant_site.value={accountId:session.value.id,tenantId:site.id}}});
  env.usePageLeaveGuard=guard=>{routeGuards.push(guard);routeUpdateGuards.push(guard)};
  env.useUnsavedBeforeUnload=()=>{};
  const navigationTarget=vue.ref(null);env.useConsoleNavigation=()=>({target:navigationTarget,path:vue.computed(()=>navigationTarget.value?.path||routeState.path)});
  const menuExpansion={};new Function(...Object.keys(env),menuExpansionCode)(...Object.values({...env,require:()=>navigation,exports:menuExpansion}));env.useConsoleMenuExpansion=menuExpansion.useConsoleMenuExpansion;
  env.useRouteTab=(fallback,values,key='tab')=>vue.computed({get:()=>(typeof values==='function'?values():values).includes(routeState.query[key])?routeState.query[key]:fallback,set:value=>routeState.query={...routeState.query,[key]:value}});
  if(options.asyncData)env.useAsyncData=options.asyncData;
  if(options.permissions)session.value.permissions=options.permissions;
  if(options.model)env.defineModel=()=>vue.ref(options.model);
  if(options.window)Object.assign(env.window,options.window);
  const code=ts.transpileModule(script,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const keys=['availableChannels','notifications','emailState','changeLogPage','columns','enableWallet','virtualTabs','methods','needsSync','unifyWechat','current','dialogOpen','dialogAction','taskError','recovering','recoveryError','initialized','recover','refreshTask','runningAction','projects','uploadPrivateKey','refreshEntry','checkingLicense','checkLicense','enterTenant','entering','accountItems','enabled','tab','inspectOperation','checkOperation','executeOperation','operationPreview','operationError','operationChecking','operationExecuting','needsDiscard','hasDefaultMessages','callbackUrl','callbackLocal','open','keyFields','changeSubject','virtualTab','selectVirtualTab','goodsPanel','ordersPanel','refreshPage','generateMessageKey','copyMessageKey','copyingMessage','requestLeave','channel','state','detailAction','move','saving','custom','customBaseline','selectAsset','records','reading','loadRecords','saveCustom','persist','makePreview','previewInfo','previewLoading','previewAction','read','appAction','checkApplication','updateApplication','purchaseGrowthPerYuan','enabledConditions','targetId','deleteOpen','beforeUnload','applicationOptions','applicationBusy','applicationError','applicationLoadSource','loadApplications','userBusy','saving','frameworkOpen','historyOpen','repairOpen','repairTarget','inspectRepair','unavailableReason','filteredApplications','visibleApplications','beginUpdate','executing','resuming','resumeCloseout','applicationOpen','selectedApplication','inspectApplication','copy','copying','checkDomain','checking','domainResult','editCategory','saveCategory','categoryOpen','editorOpen','roleBusy','roleSearch','lookupRoles','guard','readonly','select','breadcrumbs','editor','openRules','saveRules','registrationGrowth','ruleError','rulesOpen','levelFilter','tagFilter','memberTarget','draft','mediaBusy','editorHtml','showPreview','previewHtml','publish','showHistory','showDraft','kind','refundAmount','refundAttempt','refundInfo','refundLookup','reason','actionError','closeAction','autoSelect','selectionAttempt','edit','close','logChannel','changeLogChannel','discard','closeNotification','closeSettings','openSettings','editOpen','openNotification','notificationForm','notificationSaving','notificationDirty','notificationError','saveNotification','cancelNotification','logs','logAction','loadLogs','logsError','checkResult','checkError','resetForm','sending','testPhone','testPurpose','sendTest','testResult','attempt','accessKeyId','secret','value','previewSrc','clear','branding','uploads','editForm','editError','useOriginal','saveEditor','askUpload','askPublish','start','query','confirmAction','uploadCount','publishCount','taskActive','blocked','refundOpen','refundBusy','refundReason','refundError','refundOrder','askRefund','submitRefund','catalog','catalogBusy','history','historyBusy','submitBusy','rowBusy','refreshRow','pending','appSecret','clearSecret','mismatch','secrets','provider','selectProvider','result','from','to','filterError','usagePage','setUsagePage','closeDetail','toggle','changeType','fields','imageBusy','editOpen','mutation','askDelete','deleteUsers','deleteError','chooseApplication','applicationKey','hasUsers','usersPage','prepareCleanup','cleanup','cleanupPreview','cleanupOpen','cleanupResult','cleanupError','showWork','previewTarget','src','loading','detail','detailBusy','detailSource','detailError','readDetail','openDetail','previewBusy','previewError','imageOpen','imageSrc','changeProtocol','changeModel','qualities','customAllowed','sizes','qualityChoice','backgroundChoice','checkAction','submit','latest','apiKey','clearKey','sizeChoice','width','height','changeSize','confirmOpen','testError','cancel','setFormat','addBackground','removeBackground','dirty','locked','retentionDays','uploadMb','askBatchDelete','deleteIds','deleteSource','q','openEditor','formVersion','confirmDelete','deleteVersion','modal','editing','sizeError','refreshing','selectScope','scopeError','money','percent','recent','returnLabel','switching','openSelector','previous','visibleTenants','search','navigating','leave','leaving','leaveError','viewScale','angle','pan','zoom','rotate','resetView','closeView','closeAutoFocus','contentMounted','afterLeave','openGroups','menuGroups','toggleGroup','revealActiveGroup','selectRow','selectAll','selectKind','selectGroup','setPage','setPageSize','upload','selected','kind','group','deleteRows','deleteFolder','dialog','dialogError','target','saveName','move','moveOpen','open','clearCache','confirm','ask','confirmOpen','preview','previewBusy','previewSource','previewError','times','form','formError','ready','commands','requestId','load','filter','reset','busy','loadAction','busyAction','action','active','check','data','checkErrors','checkMotion','page','rows','error','nickname','save','refresh','submit','demoLogin','logout','username','password','exportLogs','exporting','verify','download','askCreate','create','askDelete','remove','selected','deleteOpen','deleteError','askRestore','restoreDatabase','restorePlan','restoreConfirm','restoreStatus','pollRestore','listBusy','listAction'];
  const model=await new (Object.getPrototypeOf(async function(){}).constructor)(...Object.keys(env),code+'\nreturn {'+keys.map(k=>`${k}:typeof ${k}==='undefined'?undefined:${k}`).join(',')+'}')( ...Object.values(env));
  t.after(()=>{for(const stop of stops)stop()});return{...model,requests,routeState,canLeave:(to={fullPath:'/after'})=>routeGuards.map(guard=>guard(to)),canUpdate:()=>routeUpdateGuards.map(guard=>guard()),unmount:()=>stops.forEach(stop=>stop()),sessionRef:session,template:file.split('</script>')[1]};
}


test('shared discard controller keeps drafts until confirmation, respects busy state and cancels pending actions on unmount',()=>{
 const busy=vue.ref(false),dialog=createDiscardChanges(()=>busy.value);let discarded=0;dialog.request(()=>discarded++);assert.equal(dialog.open.value,true);dialog.request(()=>discarded+=10);dialog.keep();assert.equal(discarded,0);assert.equal(dialog.open.value,false);
 dialog.request(()=>discarded++);busy.value=true;dialog.confirm();assert.equal(discarded,0);assert.equal(dialog.open.value,true);busy.value=false;dialog.confirm();dialog.confirm();assert.equal(discarded,1);
 dialog.request(()=>discarded++);dialog.dispose();dialog.confirm();assert.equal(discarded,1);busy.value=true;dialog.request(()=>discarded++);assert.equal(dialog.open.value,false);
});

for(const name of ['tenants','saas-users','roles','administrators','system-logs'])test(`${name}: reset from a later page makes one request; stale success and failure do not cross action states`,async t=>{
  const p=await page(t,'pages/admin/'+name+'.vue');p.page.value=3;p.filter('reset');await vue.nextTick();assert.equal(p.page.value,1);assert.equal(p.requests.length,1);assert.equal(p.loadAction.value,'reset');assert.equal(p.busy.value,true);
  p.filter('search');assert.equal(p.requests.length,2);assert.equal(p.loadAction.value,'search');
  p.requests[0].resolve({items:[{id:'stale'}],total:1});await setImmediate();assert.equal(p.busy.value,true);assert.equal(p.rows.value.items.length,0);
  p.requests[1].reject(Error('simulated failure'));await setImmediate();assert.equal(p.busy.value,false);assert.equal(p.error.value,'simulated failure');
  const refresh=p.load('refresh');assert.equal(p.loadAction.value,'refresh');assert.equal(p.busy.value,true);p.requests[2].resolve({items:[],total:0});await refresh;assert.equal(p.busy.value,false);
  const mutation=p.load('mutation');assert.equal(p.loadAction.value,'mutation');p.requests[3].resolve({items:[],total:0});await mutation;
  assert.doesNotMatch(p.template,/:loading="busy"|:refreshing="busy"/);assert.match(p.template,/loadAction==='search'/);assert.match(p.template,/loadAction==='reset'/);assert.match(p.template,/loadAction==='refresh'/);
});


test('tenant material context binds requests and cancels the old scope on unmount',async t=>{
 const p=await page(t,'components/console/MaterialBrowser.vue',{props:{portal:'tenant',endpoint:'/admin/tenants/alpha/materials/shared'}});
 const first=p.load('refresh'),retry=p.load('retry');assert.match(p.requests[0].name,/^\/admin\/tenants\/alpha\/materials\/shared\?/);assert.equal(p.requests[0].signal.aborted,true);p.requests[0].resolve({items:[{id:'stale'}],groups:[],total:1});await first;assert.equal(p.loadAction.value,'retry');
 p.requests[1].reject(Error('failed'));await retry;assert.equal(p.busy.value,false);
 const pending=p.load('refresh');p.unmount();assert.equal(p.requests[2].signal.aborted,true);p.requests[2].resolve({items:[{id:'old-scope'}],groups:[],total:1});await pending;assert.equal(p.data.value.items.length,0);
});

test('tenant material scope navigation owns its loading state on failure, cancellation and success',async t=>{
 const p=await page(t,'pages/tenant/materials.vue',{path:'/tenant/materials',params:{tenantId:'alpha'},query:{scope:'shared'},deferNavigation:true});
 const first=p.selectScope('id-photo');assert.equal(p.switching.value,true);assert.equal(p.refreshing.value,false);await p.selectScope('other');assert.equal(p.requests.length,1);p.requests[0].reject(Error('failed'));await first;assert.equal(p.switching.value,false);assert.equal(p.scopeError.value,'failed');
 const next=p.selectScope('id-photo');p.requests[1].resolve(false);await next;assert.equal(p.switching.value,false);
 const done=p.selectScope('id-photo');p.requests[2].resolve();await done;assert.equal(p.scopeError.value,'');assert.equal(p.switching.value,false);
});


const templateListing=()=>({items:[{id:'one',name:'一寸',width:25,height:35,unit:'mm',widthPx:295,heightPx:413,source:'示例来源',verifiedAt:'未核验'}],total:3,templateCount:3,page:1,version:3,canWrite:true,limits:{dpi:300,minPixels:64,maxPixels:2000}});

const productionView=()=>({version:3,settings:{autoCleanupWorks:false,retentionHours:24,dpi:300,minPixels:64,maxPixels:2000,maxUploadBytes:10485760,jpgQuality:90,dailyGenerateLimit:30,maxGenerateAttempts:3,formats:['jpg','png'],backgrounds:[{name:'白底',value:'#ffffff'}]},canWrite:true,developmentOnly:true,templateCount:3,limits:{maxRetentionHours:8760,maxDpi:1200,maxPixels:4000,maxUploadBytes:20971520}});


for(const recordKind of ['entitlements','entitlement-ledger','points-ledger','transactions'])test(`${recordKind}: delayed actions, date reset, detail retry/cancellation and application switches stay independent`,async t=>{
 const listing={items:[],total:0,page:1,pageSize:20,applicationKey:'id-photo',applications:[{key:'id-photo',name:'证件照'}],catalog:{types:[],statuses:[]}},p=await page(t,'components/tenant/TenantRecords.vue',{props:{recordKind},tenantId:'alpha',asyncData:async()=>({data:vue.ref(listing),error:vue.ref(null)})});
 assert.equal(p.money('2147483647','CNY'),'¥21,474,836.47');p.from.value='2026-10-12';p.to.value='2026-10-11';p.filter('search');assert.equal(p.requests.length,0);assert.ok(p.filterError.value);
 p.provider.value='wechat-virtual';p.page.value=4;p.filter('reset');assert.equal(p.requests.length,1);assert.equal(p.page.value,1);assert.equal(p.provider.value,'all');assert.equal(new URL(p.requests[0].name,'http://local').searchParams.has('provider'),false);assert.equal(p.from.value,'');assert.equal(p.to.value,'');assert.equal(p.loadAction.value,'reset');
 p.provider.value='wechat-virtual';p.filter('search');assert.equal(new URL(p.requests[1].name,'http://local').searchParams.get('provider'),recordKind==='transactions'?'wechat-virtual':null);assert.equal(p.requests[0].signal.aborted,true);p.requests[0].resolve({...listing,items:[{id:'stale'}]});await setImmediate();assert.equal(p.busy.value,true);p.requests[1].reject(Error('offline'));await setImmediate();assert.equal(p.busy.value,false);assert.equal(p.error.value,'offline');
 p.openDetail({id:'entry'});assert.equal(p.detailSource.value,'row');p.requests[2].reject(Error('detail failed'));await setImmediate();assert.equal(p.detailBusy.value,false);assert.equal(p.busy.value,false);
 const retry=p.readDetail('retry');p.requests[3].resolve({id:'entry',usage:{items:[],total:23,page:1,pageSize:10}});await retry;assert.equal(p.detail.value.id,'entry');p.setUsagePage(2);assert.equal(p.requests[4].name.endsWith('?page=2&pageSize=10'),true);assert.equal(p.detailSource.value,'page');assert.equal(p.busy.value,false);
 p.closeDetail();p.requests[4].resolve({id:'entry',usage:{items:[],total:23,page:2,pageSize:10}});await setImmediate();assert.equal(p.detail.value,null);assert.equal(p.detailBusy.value,false);
 p.openDetail({id:'old-app'});p.chooseApplication('second-app');assert.equal(p.requests[5].signal.aborted,true);p.requests[5].resolve({id:'stale-detail'});p.requests[6].resolve({...listing,applicationKey:'second-app'});await setImmediate();assert.equal(p.detail.value,null);assert.equal(p.rows.value.applicationKey,'second-app');
 const refresh=p.load('refresh');p.unmount();assert.equal(p.requests[7].signal.aborted,true);p.requests[7].resolve({...listing,items:[{id:'unmounted'}]});await refresh;assert.equal(p.rows.value.items.length,0);assert.equal(p.busy.value,false);
 assert.match(p.template,/:loading="busy&&loadAction==='search'"/);assert.match(p.template,/:loading="busy&&loadAction==='reset'"/);assert.match(p.template,/:loading="detailBusy&&detailSource==='row'&&target\?\.id===row.original.id"/);
});


for(const name of ['roles','administrators'])test('tenant '+name+': delayed, failed and superseded queries; save reload and discard own their states',async t=>{
 const listing={items:[],total:0,canWrite:true,catalog:[{key:'tenant:settings.read',label:'查看',group:'站点',grantable:true},{key:'tenant:settings.write',label:'修改',group:'站点',grantable:true}]};
 const p=await page(t,'pages/tenant/'+name+'.vue',{tenantId:'alpha',permissions:['tenant:roles.read','tenant:accounts.read'],asyncData:async()=>({data:vue.ref(listing),error:vue.ref(null)})});
 p.page.value=4;p.q.value='pending';p.filter('search');assert.equal(p.requests.length,1);assert.equal(p.loadAction.value,'search');assert.match(p.requests[0].name,/page=1/);
 p.filter('reset');assert.equal(p.requests.length,2);assert.equal(p.requests[0].signal.aborted,true);assert.equal(p.loadAction.value,'reset');p.requests[0].resolve({...listing,total:99});await setImmediate();assert.equal(p.rows.value.total,0);assert.equal(p.loadAction.value,'reset');
 p.requests[1].reject(Error('查询失败'));await setImmediate();assert.equal(p.loadAction.value,'');assert.equal(p.error.value,'查询失败');
 const refresh=p.load('refresh');assert.equal(p.loadAction.value,'refresh');p.requests[2].resolve(listing);await refresh;assert.equal(p.error.value,'');
 if(name==='roles'){p.open(null);p.form.name='运营';p.select(listing.catalog.slice(1),true);assert.deepEqual(p.form.permissions,['tenant:settings.read','tenant:settings.write'])}
 else {p.open('create');assert.equal(p.roleBusy.value,true);assert.equal(p.loadAction.value,'');p.requests.at(-1).resolve({items:[{id:'role',name:'运营',assignable:true}],total:1});await setImmediate();Object.assign(p.form,{username:'staff001',nickname:'运营',roleId:'role',password:'password-example',confirmPassword:'password-example'})}
 p.guard(()=>p.editorOpen.value=false);assert.equal(p.discard.open.value,true);p.discard.keep();assert.equal(p.editorOpen.value,true);
 const failed=p.save();assert.equal(p.mutation.value,'save');assert.equal(p.loadAction.value,'');p.requests.at(-1).reject(Error('保存失败'));await failed;assert.equal(p.formError.value,'保存失败');assert.equal(p.mutation.value,'');assert.equal(p.editorOpen.value,true);
 const saved=p.save();p.requests.at(-1).resolve({});await setImmediate();assert.equal(p.editorOpen.value,false);assert.equal(p.loadAction.value,'mutation');assert.equal(p.mutation.value,'save');p.requests.at(-1).resolve(listing);await saved;assert.equal(p.loadAction.value,'');assert.equal(p.mutation.value,'');
 const late=p.load('refresh');const pending=p.requests.at(-1);p.unmount();assert.equal(pending.signal.aborted,true);pending.resolve({...listing,total:99});await late;assert.equal(p.rows.value.total,0);
});



test('client access links own delayed copy state across overlap, failure and disposal',async t=>{
 const first=await page(t,'components/console/ConsoleAccessLink.vue',{props:{url:'http://localhost/h5/site/'}}),second=await page(t,'components/console/ConsoleAccessLink.vue',{props:{url:'http://localhost/h5/other/'}});
 const copy=first.copy();assert.equal(first.copying.value,true);assert.equal(second.copying.value,false);await first.copy();assert.equal(first.requests.length,1);first.requests[0].reject(Error('clipboard unavailable'));await copy;assert.equal(first.copying.value,false);
 const retry=first.copy();first.requests[1].resolve();await retry;assert.equal(first.copying.value,false);
 const late=first.copy();first.unmount();first.requests[2].resolve();await late;assert.equal(second.copying.value,false);
});

test('mini ad settings keep save, refresh and retry loading independent and protect unsaved edits',async t=>{
 const view={applicationKey:'id-photo',appId:'wx1234567890abcdef',boundAppId:'',appIdChanged:false,version:0,config:{homeBanner:'',profileBanner:'',homeInterstitial:'',rewarded:''},canWrite:true,updatedAt:null,rewarded:{available:false,message:'待验证'}};
 const p=await page(t,'components/tenant/TenantMiniAds.vue',{props:{endpoint:'/admin/tenants/alpha/mini-program/id-photo/ads'},asyncData:async()=>({data:vue.ref(structuredClone(view)),error:vue.ref(null)})});
 p.form.value.homeBanner='adunit-1234567890abcdef';const first=p.save();assert.equal(p.busy.value,'save');assert.equal(p.refreshing.value,false);await p.refresh();assert.equal(p.requests.length,1);let left=false;p.requestLeave(()=>left=true);assert.equal(left,false);assert.equal(p.discard.open.value,false);
 p.requests[0].reject(Error('保存失败'));await first;assert.equal(p.busy.value,null);assert.equal(p.dirty.value,true);assert.equal(p.form.value.homeBanner,'adunit-1234567890abcdef');
 const retry=p.save();assert.equal(p.requests[1].body.appId,view.appId);assert.deepEqual(Object.keys(p.requests[1].body).sort(),['appId','config','version']);p.requests[1].resolve({...view,version:1,config:{...p.form.value}});await retry;assert.equal(p.dirty.value,false);assert.equal(p.requests.length,2);
 p.form.value.profileBanner='adunit-abcdef1234567890';await p.refresh();assert.equal(p.discard.open.value,true);assert.equal(p.requests.length,2);p.discard.keep();assert.equal(p.dirty.value,true);await p.refresh();p.discard.confirm();assert.equal(p.busy.value,'refresh');assert.equal(p.refreshing.value,true);p.requests[2].reject(Error('读取失败'));await setImmediate();assert.equal(p.busy.value,null);
 const read=p.refresh('retry');assert.equal(p.busy.value,'retry');assert.equal(p.refreshing.value,false);p.unmount();assert.equal(p.requests[3].signal.aborted,true);p.requests[3].resolve({...view,version:99});await read;assert.equal(p.data.value.version,1);
});

test('mini ad settings clear old AppID placements and cannot save a read-only or missing mini identity',async t=>{
 const view={applicationKey:'id-photo',appId:'wx1234567890abcdef',boundAppId:'wxabcdef1234567890',appIdChanged:true,version:2,config:{homeBanner:'adunit-oldoldold',profileBanner:'',homeInterstitial:'',rewarded:''},canWrite:true,updatedAt:null,rewarded:{available:false,message:'待验证'}};
 const p=await page(t,'components/tenant/TenantMiniAds.vue',{props:{endpoint:'/ads'},asyncData:async()=>({data:vue.ref(view),error:vue.ref(null)})});assert.equal(p.form.value.homeBanner,'');const clear=p.save();assert.equal(p.requests[0].body.config.homeBanner,'');p.requests[0].resolve({...view,version:3,appIdChanged:false,config:{...p.form.value}});await clear;
 p.form.value.homeBanner='adunit-1234567890abcdef';p.data.value.canWrite=false;await p.save();assert.equal(p.requests.length,1);p.data.value.canWrite=true;p.data.value.appId='';assert.equal(p.locked.value,false,'missing AppID blocks saving, not selecting a mode or editing a local draft');p.form.value.mode='manual';await p.save();assert.equal(p.requests.length,1);
});

test('direct ad-tab entry falls back to a visible error or application chooser until a usable application is loaded',async t=>{
 const p=await page(t,'pages/tenant/mini-program.vue',{tenantId:'alpha',query:{tab:'ads'},asyncData:async()=>({data:vue.ref(null),error:vue.ref(Error('配置读取失败'))})});
 assert.equal(p.tab.value,'settings');assert.equal(p.error.value,'配置读取失败');p.refreshPage();assert.equal(p.busy.value,'refresh');assert.equal(p.requests.length,1);
 p.requests[0].resolve({applicationKey:'fixture',applications:[],version:1,config:{appId:'wx1234567890abcdef'},canWrite:true});await setImmediate();assert.equal(p.tab.value,'ads');assert.equal(p.busy.value,null);
 p.data.value={...p.data.value,applicationKey:null};assert.equal(p.tab.value,'settings');
});


test('会员编号预览支持两位或三位，保存和刷新保留已分配的序号',async t=>{
 const config={users:{prefix:'',digits:3,start:1,defaultAvatar:null},registration:{appearance:authAppearance.consumerAuthAppearanceDefaults()}};
 const value={applicationKey:'fixture',applications:[],canWrite:true,version:0,config,nextNumber:1};
 const p=await page(t,'components/tenant/TenantConsumerSettings.vue',{tenantId:'fixture',props:{section:'users'},asyncData:()=>({data:vue.ref(value),error:vue.ref(null)})});
 assert.match(p.template,/id="member-digits"[^>]*:min="2"[^>]*:max="12"[^>]*:step="1"/);
 assert.equal(p.preview.value,'001');
 p.form.value.users.digits=2;
 assert.equal(p.preview.value,'01');
 const save=p.save();
 assert.equal(p.busy.value,'save');assert.equal(p.requests[0].body.config.digits,2);assert.equal(p.requests[0].body.config.prefix,'');
 const saved={...value,version:1,config:{...config,users:{...config.users,digits:2}}};
 p.requests[0].resolve(saved);await save;assert.equal(p.busy.value,null);
 const refresh=p.refresh();assert.equal(p.busy.value,'refresh');
 p.requests[1].resolve({...saved,nextNumber:100});await refresh;
 assert.equal(p.busy.value,null);assert.equal(p.preview.value,'100');
 Object.assign(p.form.value.users,{prefix:'HY',digits:8});
 assert.equal(p.preview.value,'HY00000100');
 p.form.value.users.digits=1;
 assert.equal(p.preview.value,'');
});

function messagePage(t,view,features,query={},key='demo'){
 const site={id:'alpha',enabled:true,clientAccess:{key,features,permissions:['settings.read']}};
 const tenantContext={tenantId:vue.ref('alpha'),current:vue.ref({accountId:'fixture',site})};
 return page(t,'components/tenant/TenantMessages.vue',{tenantContext,props:{view},query,asyncData:()=>({data:vue.ref(null),error:vue.ref(null)})}).then(p=>({...p,tenantContext}));
}

const registrationSettings=(applicationKey='demo',passwordLoginEnabled=true,autoRegister=true)=>({applicationKey,config:{registration:{autoRegister,passwordLoginEnabled}}});
const emailPurposes=['邮箱注册','邮箱登录','找回密码','邮箱绑定'];

test('手机登录页预览按当前客户端的手机号找回流程显示',async()=>{
 const preview=await readFile(new URL('../app/components/tenant/ConsumerLoginPreview.vue',import.meta.url),'utf8');
 assert.match(preview,/验证已绑定的手机号，设置新密码/);
 assert.match(preview,/请输入已绑定的手机号/);
 assert.doesNotMatch(preview,/手机号或邮箱/);
});

test('通知页同站换应用和身份变化时自动读取当前配置，旧响应不能覆盖新数据或清除新状态',async t=>{
 const p=await messagePage(t,'notifications',['consumers','sms']);
 const site=p.tenantContext.current.value.site;
 const first=p.refresh();
 site.clientAccess={key:'other',features:['consumers'],permissions:['settings.read']};
 assert.equal(p.requests.length,5);
 assert.ok(p.requests.slice(0,3).every(request=>request.signal.aborted));
 assert.equal(p.busy.value,'background');
 assert.deepEqual(p.requests.slice(3).map(request=>request.name),[
  '/admin/tenants/alpha/email-settings?applicationKey=other',
  '/admin/tenants/alpha/consumer-settings?applicationKey=other'
 ]);
 site.clientAccess={key:'demo',features:['sms','consumers'],permissions:['settings.read']};
 assert.equal(p.requests.length,8);assert.ok(p.requests.slice(3,5).every(request=>request.signal.aborted));
 p.requests[0].resolve({applicationKey:'demo',channels:[],notifications:[]});
 p.requests[1].resolve({...emailView,applicationKey:'demo'});p.requests[2].resolve(registrationSettings());await first;
 assert.equal(p.busy.value,'background');assert.equal(p.emailState.value,null);assert.equal(p.data.value,null);
 p.requests[5].resolve({applicationKey:'demo',channels:[],notifications:[{label:'新短信',enabled:true}]});
 p.requests[6].resolve({...emailView,applicationKey:'demo',enabled:false});p.requests[7].resolve(registrationSettings());
 await setImmediate();
 assert.equal(p.busy.value,null);assert.equal(p.notifications.value[0].label,'新短信');
 assert.equal(p.emailState.value.status,'已停用');
 p.requests[3].reject(Error('旧站错误'));p.requests[4].resolve(registrationSettings('other'));await setImmediate();
 assert.equal(p.error.value,'');assert.equal(p.emailState.value.status,'已停用');
 const old=p.refresh();p.sessionRef.value={...p.sessionRef.value,id:'another'};
 assert.ok(p.requests.slice(8).every(request=>request.signal.aborted));assert.equal(p.requests.length,11);
 assert.equal(p.busy.value,null);assert.equal(p.notifications.value.length,0);
 p.sessionRef.value={...p.sessionRef.value,id:'fixture'};
 assert.equal(p.requests.length,14);assert.equal(p.busy.value,'background');
 p.requests.slice(8,11).forEach(request=>request.reject(Error('旧账号错误')));await old;
 assert.equal(p.busy.value,'background');assert.equal(p.error.value,'');
 p.requests[11].resolve({applicationKey:'demo',channels:[],notifications:[]});
 p.requests[12].resolve({...emailView,applicationKey:'demo'});p.requests[13].resolve(registrationSettings());
 await setImmediate();assert.equal(p.busy.value,null);assert.equal(p.emailState.value.status,'已启用');
 site.clientAccess.permissions=[];
 assert.equal(p.notifications.value.length,0);assert.equal(p.requests.length,14);
});

test('通知保存响应晚于切换应用时不会把旧短信模板写回当前视图',async t=>{
 const p=await messagePage(t,'notifications',['sms']);
 const initial=p.refresh(),sms={applicationKey:'demo',version:1,canWrite:true,channels:[],notifications:[]};
 p.requests[0].resolve(sms);await initial;
 p.openNotification({purpose:'login',enabled:true,provider:'aliyun',templateId:'old',content:'验证码 {code}'});
 p.notificationForm.value.content='请使用 {code}';
 const saving=p.saveNotification();assert.equal(p.notificationSaving.value,true);
 p.tenantContext.current.value.site.clientAccess={key:'other',features:['consumers'],permissions:['settings.read']};
 assert.equal(p.requests[1].signal.aborted,true);assert.equal(p.notificationSaving.value,false);assert.equal(p.notificationForm.value,null);
 p.requests[1].resolve(sms);await saving;
 assert.equal(p.data.value,null);assert.equal(p.applicationKey.value,'other');assert.equal(p.busy.value,'background');
 p.requests[2].resolve({...emailView,applicationKey:'other'});p.requests[3].resolve(registrationSettings('other'));
 await setImmediate();assert.equal(p.busy.value,null);assert.equal(p.emailState.value.status,'已启用');
});

test('通知设置区分短信和邮件，同站点邮件场景共用配置，单一渠道失败不影响另一渠道',async t=>{
 const p=await messagePage(t,'notifications',['consumers','sms']);
 const sms={applicationKey:'demo',channels:[],notifications:[{label:'登录',typeLabel:'验证码',enabled:true}],canWrite:false};
 const load=p.refresh();
 assert.equal(p.busy.value,'refresh');assert.equal(p.requests.length,3);
 assert.equal(p.requests[0].name,'/admin/tenants/alpha/sms-settings?applicationKey=demo');
 assert.equal(p.requests[1].name,'/admin/tenants/alpha/email-settings?applicationKey=demo');
 assert.equal(p.requests[2].name,'/admin/tenants/alpha/consumer-settings?applicationKey=demo');
 p.requests[0].resolve(sms);p.requests[1].reject(Error('unavailable'));p.requests[2].resolve(registrationSettings());await load;
 assert.equal(p.busy.value,null);assert.match(p.error.value,/邮件配置读取失败/);
 assert.deepEqual(p.notifications.value.map(x=>[x.channel,x.label,x.status]),[['短信','登录','已配置'],...emailPurposes.map(label=>['邮件',label,'状态未知'])]);
 const retry=p.refresh('retry');assert.equal(p.busy.value,'retry');assert.match(p.error.value,/读取失败/);
 p.requests[3].resolve(sms);p.requests[4].resolve({...emailView,applicationKey:'demo'});p.requests[5].resolve(registrationSettings());await retry;
 assert.equal(p.error.value,'');assert.equal(p.emailState.value.status,'已启用');
 assert.deepEqual(Object.keys(p.emailState.value).sort(),['autoRegister','canWrite','passwordLoginEnabled','status']);
 assert.equal(p.notifications.value[1].type,'邮箱验证码');assert.match(p.template,/to="\/tenant\/email"/);
 const stale=p.refresh();p.tenantContext.tenantId.value='beta';
 p.requests[6].resolve(sms);p.requests[7].resolve({...emailView,applicationKey:'demo'});p.requests[8].resolve(registrationSettings());await stale;
 assert.equal(p.emailState.value,null);assert.equal(p.notifications.value.length,0);
});

test('邮箱注册和找回密码遵循已有注册规则，校验失败不会把受限场景标成已启用',async t=>{
 const p=await messagePage(t,'notifications',['consumers']);
 for(const [rules,registration,reset] of [
  [registrationSettings(),'已启用','已启用'],
  [registrationSettings('demo',true,false),'自动注册已关闭','已启用'],
  [registrationSettings('demo',false,true),'密码登录已关闭','密码登录已关闭'],
  [registrationSettings('another'),'状态未知','状态未知'],
  [null,'状态未知','状态未知']
 ]){
  const start=p.requests.length,load=p.refresh();
  p.requests[start].resolve({...emailView,applicationKey:'demo'});await setImmediate();assert.equal(p.busy.value,'refresh');
  if(rules)p.requests[start+1].resolve(rules);else p.requests[start+1].reject(Error('读取失败'));
  await load;assert.equal(p.busy.value,null);
  assert.deepEqual(p.notifications.value.map(row=>row.label),emailPurposes);
  assert.deepEqual(p.notifications.value.map(row=>row.status),[registration,'已启用',reset,'已启用']);
  assert.ok(p.notifications.value.every(row=>row.channel==='邮件'&&row.type==='邮箱验证码'&&!row.sms));
  assert.equal(!!p.error.value,registration==='状态未知');
 }
 for(const missing of [{hasPassword:false},{host:''},{user:''},{from:''}]){
  const load=p.refresh(),[mail,rules]=p.requests.slice(-2);
  mail.resolve({...emailView,applicationKey:'demo',...missing});rules.resolve(registrationSettings());await load;
  assert.ok(p.notifications.value.every(row=>row.status==='配置不完整'));
 }
});

test('只有消费者权限时可读邮件场景与停用后的历史，只有短信权限时不发邮件请求',async t=>{
 const single=await messagePage(t,'notifications',['consumers'],{},'system');
 const refresh=single.refresh();assert.equal(single.requests.length,2);assert.match(single.requests[0].name,/email-settings\?applicationKey=system/);
 single.requests[0].resolve({...emailView,enabled:false});single.requests[1].resolve(registrationSettings('system'));await refresh;
 assert.ok(single.notifications.value.every(row=>row.status==='已停用'));
 const email=await messagePage(t,'logs',['consumers'],{channel:'sms'},'system');
 assert.equal(email.logChannel.value,'email');const read=email.loadLogs('background');
 assert.equal(email.requests[0].name,'/admin/tenants/alpha/email-settings/system/logs?page=1&pageSize=20');
 email.requests[0].resolve({items:[],total:0,pageSize:20,page:1});await read;
 const sms=await messagePage(t,'logs',['sms'],{channel:'email'});sms.changeLogChannel('email');
 assert.equal(sms.logChannel.value,'sms');const header=sms.loadLogs('header');assert.equal(sms.logAction.value,'header');
 assert.match(sms.requests[0].name,/sms-settings\/demo\/logs/);sms.requests[0].resolve({items:[],total:0,pageSize:20,page:1});await header;
 const settings=await messagePage(t,'notifications',['sms']),load=settings.refresh();assert.equal(settings.requests.length,1);
 assert.match(settings.requests[0].name,/sms-settings/);settings.requests[0].resolve({applicationKey:'demo',channels:[],notifications:[]});await load;
 assert.equal(settings.emailState.value,null);
});

test('邮件发送记录只展示掩码与处理结果，切换渠道、重试及站点变更隔离迟到响应',async t=>{
 const p=await messagePage(t,'logs',['consumers','subscriptions','sms']);
 const first=p.loadLogs('refresh',2);assert.equal(p.logAction.value,'refresh');
 p.changeLogChannel('email');assert.equal(p.logAction.value,'channel');assert.equal(p.requests[0].signal.aborted,true);
 assert.equal(p.requests[1].name,'/admin/tenants/alpha/email-settings/demo/logs?page=1&pageSize=20');
 assert.deepEqual(p.columns.value.map(x=>x.accessorKey),['recipientMasked','purposeLabel','status','message','createdAt']);
 p.requests[0].resolve({items:[{id:'late'}]});await first;assert.equal(p.logs.value.items.length,0);assert.equal(p.logAction.value,'channel');
 p.requests[1].reject(Error('fixture@example.com'));await setImmediate();assert.equal(p.logAction.value,null);
 assert.doesNotMatch(p.logsError.value,/@/);assert.match(p.logsError.value,/读取失败/);
 const retry=p.loadLogs('retry');assert.equal(p.logAction.value,'retry');assert.ok(p.logsError.value);
 const items=['ACCEPTED','UNKNOWN','FAILED','ACCEPTED','UNKNOWN'].map((status,index)=>({id:String(index),createdAt:'2026-01-01T00:00:00Z',recipientMasked:index?'a***@b***.test':'fixture@example.com',purposeLabel:emailPurposes[index]||'fixture@example.com',status,message:index?'已处理':'123456',email:'fixture@example.com',code:'123456'}));
 p.requests[2].resolve({items,page:1,pageSize:20,total:items.length});await retry;
 assert.equal(p.logsError.value,'');assert.equal(p.logAction.value,null);
 assert.deepEqual(p.logs.value.items.map(row=>row.purposeLabel),[...emailPurposes,'—']);
 assert.equal(p.logs.value.items[1].recipientMasked,'a***@b***.test');assert.doesNotMatch(JSON.stringify(p.logs.value.items),/fixture@example|123456/);
 p.changeLogChannel('wechat');assert.equal(p.logs.value.items.length,0);assert.match(p.requests[3].name,/subscription-settings\/demo\/logs/);
 p.tenantContext.tenantId.value='beta';assert.equal(p.requests[3].signal.aborted,true);
 p.requests[3].resolve({items});await setImmediate();assert.equal(p.logs.value.items.length,0);assert.equal(p.logAction.value,null);
});

const emailView={
 applicationKey:'system',applications:[{key:'system',name:'系统'}],canWrite:true,version:3,updatedAt:null,
 enabled:true,host:'smtp.example.com',port:465,user:'sender',from:'sender@example.com',hasPassword:true
};
const emailPage=(t,view=emailView,options={})=>page(t,'pages/tenant/email.vue',{
 tenantId:'alpha',asyncData:()=>({data:vue.ref(structuredClone(view)),error:vue.ref(view?null:Error('读取失败'))}),...options
});

test('邮件配置使用当前站点和应用，保存、刷新、重试和切换的反馈互不串用',async t=>{
 const p=await emailPage(t,null),endpoint='/admin/tenants/alpha/email-settings';
 const retry=p.refresh('retry');assert.equal(p.busy.value,'retry');assert.equal(p.requests[0].name,endpoint);
 await p.refresh();assert.equal(p.requests.length,1);
 p.requests[0].resolve(emailView);await retry;assert.equal(p.busy.value,null);
 p.form.value.from='another@example.com';
 const save=p.save();assert.equal(p.busy.value,'save');assert.equal(p.locked.value,true);
 assert.equal(p.requests[1].name,endpoint+'/system');assert.equal(p.requests[1].method,'PUT');
 assert.deepEqual(p.requests[1].body,{version:3,enabled:true,host:'smtp.example.com',port:465,user:'sender',from:'another@example.com'});
 await p.refresh();await p.save();assert.equal(p.requests.length,2);
 p.requests[1].reject(Error('配置已更新'));await save;assert.equal(p.busy.value,null);assert.equal(p.dirty.value,true);
 assert.equal(p.form.value.from,'another@example.com');assert.equal(p.error.value,'配置已更新');
 await p.refresh();assert.equal(p.discard.open.value,true);assert.equal(p.requests.length,2);
 p.discard.confirm();assert.equal(p.busy.value,'refresh');assert.equal(p.requests[2].name,endpoint+'?applicationKey=system');
 p.requests[2].resolve({...emailView,version:4});await setImmediate();assert.equal(p.busy.value,null);
 const change=p.refresh('application','demo');assert.equal(p.busy.value,'application');
 assert.equal(p.requests[3].name,endpoint+'?applicationKey=demo');p.requests[3].resolve({...emailView,applicationKey:'demo',canWrite:false});
 await change;assert.equal(p.locked.value,true);assert.equal(p.busy.value,null);
 p.form.value.from='write@example.com';await p.save();assert.equal(p.requests.length,4);
 assert.match(p.template,/:refreshing="busy==='refresh'"/);assert.match(p.template,/:saving="busy==='save'"/);
 assert.match(p.template,/:loading="busy==='retry'"/);assert.match(p.template,/:loading="busy==='application'"/);
});

test('邮件服务器只接受域名和指定端口，替换登录信息需要密码，停用时可明确清除',async t=>{
 const p=await emailPage(t);
 for(const changes of [{host:'127.0.0.1'},{host:'smtp.local'},{host:'https://smtp.example.com'},{port:25}]){
  Object.assign(p.form.value,changes);p.password.value='fixture';await p.save();assert.ok(p.error.value);p.cancel();
 }
 for(const changes of [{host:'other.example.com'},{port:587},{user:'other'}]){
  Object.assign(p.form.value,changes);await p.save();assert.match(p.error.value,/重新填写密码/);p.cancel();
 }
 assert.equal(p.requests.length,0);
 p.form.value.port=587;p.password.value='fixture';
 const save=p.save();assert.equal(p.requests[0].body.password,'fixture');assert.equal(p.requests[0].body.clearPassword,undefined);
 p.requests[0].resolve({...emailView,version:4,port:587});await save;
 assert.equal(p.password.value,'');assert.equal(p.dirty.value,false);
 p.clearSecret.value=true;await p.save();assert.equal(p.requests.length,1);
 p.form.value.enabled=false;
 const clear=p.save();assert.equal(p.requests[1].body.version,4);assert.equal(p.requests[1].body.clearPassword,true);assert.equal(p.requests[1].body.password,undefined);
 p.requests[1].resolve({...emailView,version:5,port:587,enabled:false,hasPassword:false});await clear;
 p.form.value.enabled=true;await p.save();assert.match(p.error.value,/填写邮件密码/);assert.equal(p.requests.length,2);
});

test('邮件配置离开时保护草稿，权限失效或组件销毁时不保留密码或接受迟到响应',async t=>{
 const p=await emailPage(t);p.password.value='fixture';
 const [decision]=p.canLeave();assert.equal(p.discard.open.value,true);p.discard.keep();assert.equal(await decision,false);
 assert.equal(p.password.value,'fixture');
 const denied=p.save();p.requests[0].reject(Object.assign(Error('无权限'),{status:403}));await denied;
 assert.equal(p.form.value,null);assert.equal(p.password.value,'');assert.equal(p.locked.value,true);
 const late=p.refresh('retry');p.unmount();assert.equal(p.requests[1].signal.aborted,true);
 p.requests[1].resolve(emailView);await late;assert.equal(p.data.value,null);assert.equal(p.busy.value,null);
});

test('邮件密码不跟随服务器或身份变化，站点切换后旧响应失效',async t=>{
 const tenantId=vue.ref('alpha'),p=await emailPage(t,emailView,{tenantContext:{tenantId}});
 p.password.value='fixture';p.form.value.host='other.example.com';assert.equal(p.password.value,'');
 p.password.value='replacement';const save=p.save();assert.equal(p.busy.value,'save');
 tenantId.value='beta';assert.equal(p.password.value,'');assert.equal(p.form.value,null);
 assert.equal(p.requests[0].signal.aborted,true);p.requests[0].resolve(emailView);await save;
 assert.equal(p.data.value,null);assert.equal(p.busy.value,null);
 const other=await emailPage(t);other.password.value='fixture';other.sessionRef.value=null;
 assert.equal(other.password.value,'');assert.equal(other.data.value,null);
});

test('customer service settings keep save, refresh and failed retries independent and preserve edits',async t=>{
 const config={users:{prefix:'HY',digits:8,start:1,defaultAvatar:null},registration:{passwordLoginEnabled:true,smsLoginEnabled:false,showPolicies:false,autoRegister:true,appearance:authAppearance.consumerAuthAppearanceDefaults()},customerService:customerService.customerServiceDefaults()},value={siteName:'测试',applicationKey:'fixture',applications:[],canWrite:true,version:1,config,nextNumber:1};
 const p=await page(t,'components/tenant/TenantConsumerSettings.vue',{tenantId:'fixture',props:{section:'customerService'},asyncData:()=>({data:vue.ref(value),error:vue.ref(null)})});
 p.form.value.customerService.wechat='support';const save=p.save();assert.equal(p.busy.value,'save');assert.match(p.requests[0].name,/customerService$/);assert.equal(p.requests[0].body.config.wechat,'support');assert.equal(p.requests[0].body.config.users,undefined);p.requests[0].reject(Error('save failed'));await save;assert.equal(p.busy.value,null);assert.equal(p.form.value.customerService.wechat,'support');
 p.cancel();const refresh=p.refresh();assert.equal(p.busy.value,'refresh');p.requests[1].resolve(value);await refresh;assert.equal(p.busy.value,null);
 const retry=p.refresh('retry');assert.equal(p.busy.value,'retry');p.unmount();p.requests[2].resolve({...value,version:99});await retry;assert.equal(p.data.value.version,1);
});

test('关闭内置充值时可显式启用本站钱包，重复触发、失败与取消均不影响积分操作',async t=>{
 const assets={points:{amount:20,version:1},balance:{amount:0,version:0}};
 async function drawer(canWrite=true,builtInRecharge=false){
  const p=await page(t,'components/tenant/ConsumerWallet.vue',{tenantId:'site',props:{applicationKey:'demo',endpoint:'/user/wallet',canWrite}});
  const load=p.load();p.requests[0].resolve({assets,enabled:false,builtInRecharge});await load;return p;
 }
 for(const p of [await drawer(false),await drawer(true,true)]){await p.enableWallet();assert.equal(p.requests.length,1)}
 const p=await drawer(),first=p.enableWallet();
 assert.equal(p.action.value,'enable');assert.equal(p.reading.value,'');assert.equal(p.enabled.value,false);
 assert.equal(p.requests[1].name,'/admin/tenants/site/recharge/demo/enable-wallet');assert.equal(p.requests[1].method,'POST');assert.deepEqual(p.requests[1].body,{});
 await p.enableWallet();await p.save();assert.equal(p.requests.length,2);
 p.requests[1].reject(Error('启用失败'));await first;assert.equal(p.action.value,'');assert.equal(p.enabled.value,false);
 const retry=p.enableWallet();p.requests[2].resolve({applicationKey:'demo',enabled:true,version:2,created:false});await retry;
 assert.equal(p.enabled.value,true);assert.equal(p.data.value.points.amount,20);assert.equal(p.action.value,'');
 await p.enableWallet();assert.equal(p.requests.length,3);
 const late=await drawer(),cancel=late.enableWallet();late.unmount();assert.equal(late.requests[1].signal.aborted,true);
 late.requests[1].resolve({applicationKey:'demo',enabled:true,created:true,version:1});await cancel;assert.equal(late.enabled.value,false);assert.equal(late.action.value,'');
 assert.match(p.template,/:loading="action==='enable'"/);assert.match(p.template,/:loading="action==='save'"/);
});

test('wallet adjustment waits for explicit activation and keeps delayed reads and writes independent',async t=>{
 const p=await page(t,'components/tenant/ConsumerWallet.vue',{props:{endpoint:'/wallet-fixture',canWrite:true}}),assets={points:{amount:20,version:1},balance:{amount:0,version:0}};
 const load=p.load();assert.equal(p.action.value,'load');assert.equal(p.reading.value,'');p.requests[0].resolve({assets,enabled:false});await load;
 Object.assign(p.form,{amount:'20',reason:'测试赠送'});await p.save();assert.equal(p.requests.length,1);assert.equal(p.enabled.value,false);
 assert.match(p.template,/本站尚未启用公共钱包/);assert.match(p.template,/v-if="canWrite&&data&&enabled"/);
 const refresh=p.load('refresh');p.requests[1].resolve({assets,enabled:true});await refresh;
 const save=p.save();assert.equal(p.action.value,'save');assert.equal(p.reading.value,'');assert.equal(p.requests[2].method,'POST');
 p.requests[2].resolve({assets:{...assets,points:{amount:40,version:2}},enabled:true});await setImmediate();assert.equal(p.action.value,'save');assert.equal(p.reading.value,'mutation');
 p.requests[3].resolve({items:[],total:0,page:1,pageSize:20});await save;assert.equal(p.action.value,'');assert.equal(p.reading.value,'');assert.equal(p.attempt.value,null);
 Object.assign(p.form,{amount:'1',reason:'失效配置'});const denied=p.save();p.requests[4].reject(Object.assign(Error('请先启用公共钱包'),{status:409}));await denied;assert.equal(p.action.value,'');assert.equal(p.attempt.value,null);assert.equal(p.error.value,'请先启用公共钱包');
 const late=p.load('retry');p.unmount();assert.equal(p.requests[5].signal.aborted,true);p.requests[5].resolve({assets,enabled:false});await late;assert.equal(p.enabled.value,true,'disposed reads cannot overwrite the last accepted context');
});

test('tenant login reserves a new tab before the request and closes only its pending blank tab on failure',async t=>{
 const tabs=[],navigations=[];let blocked=false;
 const window={location:{origin:'http://127.0.0.1:3500'},open(url,target){if(blocked)return null;const tab={closed:false,opener:{},location:{href:url,replace(value){this.href=value}},close(){this.closed=true}};tabs.push(tab);assert.equal(target,'_blank');return tab}};
 const p=await page(t,'pages/admin/tenants.vue',{window,navigations});
 const enter=p.enterTenant({id:'target'});assert.equal(tabs.length,1);assert.equal(tabs[0].opener,null);assert.equal(tabs[0].location.href,'about:blank');assert.equal(p.entering.value,'target');assert.equal(p.busy.value,false);assert.equal(p.requests.length,1);
 await p.enterTenant({id:'another'});assert.equal(tabs.length,1);p.requests[0].resolve({tenantId:'target'});await enter;
 assert.equal(tabs[0].location.href,'http://127.0.0.1:3500/tenant/applications');assert.equal(tabs[0].closed,false);assert.deepEqual(navigations,[]);assert.equal(p.entering.value,'');
 const failed=p.enterTenant({id:'target'});p.requests[1].reject(Error('代登录失败'));await failed;assert.equal(tabs[1].closed,true);assert.equal(p.error.value,'代登录失败');assert.equal(p.entering.value,'');
 blocked=true;await p.enterTenant({id:'target'});assert.equal(p.requests.length,2);assert.match(p.error.value,/拦截/);assert.equal(p.entering.value,'');blocked=false;
 const closed=p.enterTenant({id:'target'});tabs[2].close();p.requests[2].resolve({});await closed;assert.match(p.error.value,/已关闭/);
 const abandoned=p.enterTenant({id:'target'});p.unmount();assert.equal(p.requests[3].signal.aborted,true);assert.equal(tabs[3].closed,true);p.requests[3].resolve({});await abandoned;assert.equal(tabs[3].location.href,'about:blank');assert.equal(tabs[0].closed,false);
});

test('compact delegation exit keeps its own loading state, retries failures and preserves normal logout',async t=>{
 const navigations=[],navigationOptions=[],p=await page(t,'components/console/ConsoleFrame.vue',{props:{portal:'tenant'},navigations,navigationOptions});
 p.sessionRef.value={...p.sessionRef.value,role:'tenant',delegated:true};
 const exit=p.leave('delegation');assert.equal(p.leaving.value,'delegation');await p.leave('header');assert.equal(p.requests.length,1);p.requests[0].reject(Error('退出失败'));await exit;
 assert.equal(p.leaveError.value,'退出失败');assert.equal(p.leaving.value,null);assert.equal(p.sessionRef.value.delegated,true);assert.deepEqual(navigations,[]);
 const retry=p.leave('delegation');p.requests[1].resolve({loggedOut:true});await retry;assert.deepEqual(navigations,['/admin/tenants']);assert.deepEqual(navigationOptions,[{replace:true,external:true}]);assert.equal(p.sessionRef.value.delegated,true,'the departing tenant page must not remount before the platform document loads');assert.equal(p.leaving.value,null);
 assert.doesNotMatch(p.template,/平台代登录中|leaving==='banner'/);assert.equal((p.template.match(/aria-label="退出代登录，返回平台"/g)||[]).length,2);assert.equal((p.template.match(/返回平台<\/span><\/UButton><ConsoleThemeToggle/g)||[]).length,2);
 p.sessionRef.value={role:'tenant',delegated:false};assert.equal(p.accountItems.value.at(-1)[0].label,'退出登录');const normal=p.leave('header');assert.equal(p.leaving.value,'header');p.requests[2].resolve({loggedOut:true});await normal;assert.equal(navigations.at(-1),'/tenant/login');
});

test('default workbench refresh, retry and cancellation have independent action state',async t=>{
 const navigations=[],p=await page(t,'pages/tenant/workbench.vue',{navigations});
 const first=p.refresh('refresh');assert.equal(p.loadAction.value,'refresh');await p.refresh('retry');assert.equal(p.requests.length,1);p.requests[0].reject(Error('读取失败'));await first;assert.equal(p.loadAction.value,null);assert.equal(p.error.value,'读取失败');
 const retry=p.refresh('retry');assert.equal(p.loadAction.value,'retry');p.requests[1].resolve({tenant:{id:'site',consoleRoutes:[]},access:'no-applications'});await retry;assert.equal(p.loadAction.value,null);assert.equal(p.error.value,'');
 const cancelled=p.refresh();p.unmount();assert.equal(p.requests[2].signal.aborted,true);p.requests[2].resolve({tenant:{consoleRoutes:[{group:'workbench',path:'/tenant/example'}]}});await cancelled;assert.deepEqual(navigations,[]);
});

test('background entry refresh cannot redirect a later navigation',async t=>{
 let resolveEntry;const site={id:'site',consoleRoutes:[{path:'/tenant/example',applicationKey:'old'}]},context={current:vue.ref({accountId:'fixture',site}),tenantId:vue.ref('site'),refresh:()=>new Promise(resolve=>{resolveEntry=resolve})},navigations=[];
 const p=await page(t,'components/tenant/TenantConsoleShell.vue',{tenantContext:context,path:'/tenant/example',navigations});const pending=p.refreshEntry();p.routeState.path='/tenant/site';resolveEntry({tenant:{...site,consoleRoutes:[]},access:'no-applications'});await pending;assert.deepEqual(navigations,[]);
 p.routeState.path='/tenant/example';const revoked=p.refreshEntry();resolveEntry({tenant:{...site,consoleRoutes:[]},access:'no-applications'});await revoked;assert.deepEqual(navigations,['/tenant/workbench']);
});

test('tenant creation leaves its ID to the server and retains request identity after an unknown response',async t=>{
 const p=await page(t,'pages/admin/tenants.vue');p.open();assert.equal(p.form.id,'');
 p.requests.find(request=>request.name.startsWith('/admin/tenant-admins?')).resolve({items:[{id:'owner',username:'owner',nickname:'Owner',enabled:true}]});
 p.requests.find(request=>request.name==='/admin/tenants/application-options').resolve({items:[{key:'fixture',name:'Fixture',selectable:true}]});await setImmediate();
 Object.assign(p.form,{name:'新租户',applicationKey:'fixture',ownerAdminId:'owner'});
 const saving=p.save(),first=p.requests.find(request=>request.method==='POST');assert.equal(first.name,'/admin/tenants');assert.equal(Object.hasOwn(first.body,'id'),false);assert.ok(first.body.requestId);
 first.reject(Error('结果未知'));await saving;const retry=p.save(),last=p.requests.at(-1);assert.deepEqual(last.body,first.body);last.reject(Error('仍待确认'));await retry;
 assert.match(p.template,/创建时自动生成 5 位随机字母数字/);assert.doesNotMatch(p.template,/自动生成，可在创建前修改/);
});

test('tenant application can be cancelled or changed with independent lookup, retry and save indicators',async t=>{
 const p=await page(t,'pages/admin/tenants.vue');
 p.open({id:'site1',name:'Site',version:4,application:{key:'old',name:'旧应用'},ownerAdminId:'owner'});
 assert.equal(p.applicationBusy.value,true);assert.equal(p.userBusy.value,true);assert.equal(p.saving.value,false);assert.equal(p.busy.value,false);
 p.requests.find(r=>r.name.startsWith('/admin/tenant-admins?')).resolve({items:[{id:'owner',nickname:'Owner',username:'owner',enabled:true}]});
 p.requests.find(r=>r.name==='/admin/tenants/application-options').reject(Error('读取失败'));await setImmediate();assert.equal(p.applicationBusy.value,false);assert.equal(p.applicationError.value,'读取失败');
 const retry=p.loadApplications('retry');assert.equal(p.applicationLoadSource.value,'retry');assert.equal(p.userBusy.value,false);assert.equal(p.saving.value,false);
 p.requests.at(-1).resolve({items:[{key:'old',name:'旧应用',selectable:false},{key:'next',name:'新应用',selectable:true}]});await retry;
 p.form.applicationKey='__none__';const cancel=p.save();assert.equal(p.saving.value,true);assert.equal(p.applicationBusy.value,false);assert.equal(p.busy.value,false);assert.equal(p.requests.at(-1).body.applicationKey,null);assert.equal(p.requests.at(-1).body.version,4);
 p.requests.at(-1).reject(Error('有待完成任务'));await cancel;assert.equal(p.saving.value,false);assert.equal(p.modal.value,true);assert.equal(p.form.applicationKey,'__none__');assert.equal(p.formError.value,'有待完成任务');
 p.form.applicationKey='next';const change=p.save();assert.equal(p.requests.at(-1).body.applicationKey,'next');p.requests.at(-1).resolve({});await setImmediate();assert.equal(p.loadAction.value,'mutation');assert.equal(p.saving.value,true);assert.equal(p.busy.value,true);p.requests.at(-1).resolve({items:[],total:0});await change;assert.equal(p.saving.value,false);assert.equal(p.busy.value,false);
 assert.doesNotMatch(p.template,/已绑定应用不能直接更换/);assert.match(p.template,/可以取消或更换/);
});

test('both admin login forms prevent pre-hydration submits and preserve independent login/logout loading',async t=>{
 for(const portal of ['admin','tenant']){
  const p=await page(t,'components/console/AdminLogin.vue',{props:{portal}});assert.equal(p.ready.value,false);
  p.username.value='fixture';p.password.value='test-only';await p.submit();await p.logout();assert.equal(p.requests.length,0);assert.equal(p.busy.value,false);
  assert.match(p.template,/<form method="post"/);assert.equal((p.template.match(/:disabled="busy\|\|!ready"/g)||[]).length,3);assert.equal((p.template.match(/:disabled="!ready" :readonly="busy"/g)||[]).length,2);
  p.ready.value=true;const login=p.submit();assert.equal(p.busy.value,true);assert.equal(p.busyAction.value,'login');await p.logout();assert.equal(p.requests.length,1);p.requests[0].reject(Error('登录失败'));await login;assert.equal(p.busy.value,false);assert.equal(p.error.value,'登录失败');
  const retry=p.submit();assert.equal(p.error.value,'登录失败','retry keeps the existing error until the response arrives');p.requests[1].resolve({});await retry;assert.equal(p.password.value,'');assert.equal(p.error.value,'');assert.equal(p.busy.value,false);
  const logout=p.logout();assert.equal(p.busyAction.value,'logout');p.requests[2].resolve({});await logout;assert.equal(p.busy.value,false);
 }
});

const miniProject={projectId:'project',templateId:'template',version:'0.1.2',name:'测试应用',artifactSha256:'a'.repeat(64)};
const miniProps={endpoint:'/mini-fixture',settingsVersion:3,canWrite:true,dirty:false,ready:true};
async function miniPage(t){
 const p=await page(t,'components/tenant/TenantMiniProgramUpload.vue',{props:miniProps});
 const recovery=p.recover();assert.equal(p.blocked.value,true);p.requests.at(-1).resolve({items:[]});await recovery;
 const catalogue=p.catalog();assert.equal(p.catalogBusy.value,true);assert.equal(p.runningAction.value,null);p.requests.at(-1).resolve({projects:[miniProject],ready:true});await catalogue;
 return p;
}
test('mini preview opens immediately, polls into QR and isolates action loading',async t=>{
 const p=await miniPage(t),start=p.submit('preview'),request=p.requests.at(-1);
 assert.equal(p.dialogOpen.value,true);assert.equal(p.current.value,null);assert.equal(p.runningAction.value,'preview');assert.equal(p.catalogBusy.value,false);
 await p.submit('preview');await p.submit('upload_trial');assert.equal(p.requests.length,3);
 const row={...request.body,status:'RUNNING',progress:35,message:'正在处理',qrCode:null};request.resolve(row);await start;
 assert.equal(p.submitBusy.value,null);assert.equal(p.runningAction.value,'preview');assert.equal(p.pending.value,null);
 const poll=p.refreshTask();await p.refreshTask();assert.equal(p.requests.length,4);assert.equal(p.catalogBusy.value,false);
 p.requests.at(-1).reject(Error('进度暂时不可用'));await poll;assert.equal(p.runningAction.value,'preview');assert.match(p.taskError.value,/暂时/);
 const retry=p.refreshTask();p.requests.at(-1).resolve({...row,status:'SUCCEEDED',progress:100,qrCode:'data:image/png;base64,fixture'});await retry;
 assert.equal(p.current.value.qrCode,'data:image/png;base64,fixture');assert.equal(p.runningAction.value,null);assert.equal(p.taskError.value,'');assert.equal(p.dialogOpen.value,true);
 assert.doesNotMatch(p.template,/ConsoleDataTable|上传记录|批量删除|查看二维码/);
 const upload=p.submit('upload_trial');assert.equal(p.runningAction.value,'upload_trial');assert.equal(p.current.value,null);p.requests.at(-1).resolve({...row,operationId:p.requests.at(-1).body.operationId,action:'upload_trial',status:'FAILED',message:'上传失败'});await upload;
 assert.equal(p.runningAction.value,null);assert.equal(p.current.value.message,'上传失败');assert.equal(p.blocked.value,false);
});
test('mini unknown submission retries exact identity and aborts late updates after unmount',async t=>{
 const p=await miniPage(t),first=p.submit('preview'),selection=structuredClone(vue.toRaw(p.requests.at(-1).body));
 p.requests.at(-1).reject(Error('响应中断'));await first;assert.deepEqual(p.pending.value,selection);assert.equal(p.submitBusy.value,null);
 p.selected.value='another-template';const retry=p.submit('upload_trial');assert.deepEqual(p.requests.at(-1).body,selection);assert.equal(p.runningAction.value,'preview');
 p.unmount();assert.equal(p.requests.at(-1).signal.aborted,true);p.requests.at(-1).resolve({...selection,status:'SUCCEEDED',qrCode:'late'});await retry;assert.equal(p.current.value,null);
});
test('mini reload recovers the exact accepted task even if it completed while the page reloaded',async t=>{
 const stored={operationId:'accepted-task',action:'preview'},storage=new Map([['qicore:mini-upload:fixture:/mini-fixture',JSON.stringify(stored)]]);
 const p=await page(t,'components/tenant/TenantMiniProgramUpload.vue',{props:miniProps,mounted:true,storage});
 assert.equal(p.pending.value,null);assert.equal(p.blocked.value,true);
 p.requests[0].resolve({items:[{...stored,status:'SUCCEEDED',progress:100,qrCode:'saved-qr'}]});await setImmediate();
 assert.equal(p.dialogOpen.value,true);assert.equal(p.current.value.qrCode,'saved-qr');assert.equal(p.requests.length,1);assert.equal(storage.size,0);
});
test('mini failed recovery blocks new tasks until a successful retry',async t=>{
 const p=await page(t,'components/tenant/TenantMiniProgramUpload.vue',{props:miniProps});
 const first=p.recover();p.requests[0].reject(Error('读取失败'));await first;assert.equal(p.blocked.value,true);await p.submit('preview');assert.equal(p.requests.length,1);
 const retry=p.recover();p.requests[1].resolve({items:[{operationId:'running',action:'upload_trial',status:'RUNNING',progress:20}]});await retry;
 assert.equal(p.runningAction.value,'upload_trial');assert.equal(p.dialogOpen.value,true);const poll=p.refreshTask();p.unmount();assert.equal(p.requests[2].signal.aborted,true);p.requests[2].resolve({operationId:'running',action:'upload_trial',status:'SUCCEEDED'});await poll;assert.equal(p.current.value.status,'RUNNING');
});
test('mini recovery reads an exact older task and reports a deleted task without an empty dialog',async t=>{
 const hint={operationId:'old-task',action:'preview'},key='qicore:mini-upload:fixture:/mini-fixture';
 for(const missing of [false,true]){
  const storage=new Map([[key,JSON.stringify(hint)]]),p=await page(t,'components/tenant/TenantMiniProgramUpload.vue',{props:miniProps,mounted:true,storage});
  p.requests[0].resolve({items:Array.from({length:10},(_,i)=>({operationId:'new-'+i,status:'SUCCEEDED'}))});await setImmediate();
  assert.equal(p.requests[1].name,'/mini-fixture/upload-tasks/old-task');assert.equal(p.requests[1].method,'GET');
  if(missing)p.requests[1].reject(Object.assign(Error('不存在'),{status:404}));else p.requests[1].resolve({...hint,status:'SUCCEEDED',qrCode:'restored-qr'});
  await setImmediate();assert.equal(p.dialogOpen.value,true);assert.equal(storage.size,0);assert.equal(p.initialized.value,true);
  if(missing)assert.match(p.taskError.value,/已不存在/);else assert.equal(p.current.value.qrCode,'restored-qr');
 }
});


test('merged WeChat controls preserve old policy until save and keep failed drafts',async t=>{
 const value={applicationKey:'app',canWrite:true,version:1,updatedAt:null,config:{mini:[{provider:'wechat',enabled:false},{provider:'balance',enabled:true},{provider:'wechat-virtual',enabled:true}],official:[],h5:[]},clients:[]};
 const p=await page(t,'pages/tenant/payments.vue',{tenantId:'site',asyncData:()=>({data:vue.ref(structuredClone(value)),error:vue.ref(null)})});
 assert.deepEqual(p.methods('mini').map(row=>row.provider),['wechat-virtual','balance']);assert.equal(p.needsSync.value,true);assert.equal(p.dirty.value,false);assert.equal(p.data.value.config.mini[0].enabled,false);
 p.toggle('mini','wechat-virtual',false);assert.equal(p.form.value.mini.find(row=>row.provider==='wechat').enabled,false);assert.equal(p.form.value.mini.find(row=>row.provider==='wechat-virtual').enabled,false);
 const save=p.save();assert.equal(p.saving.value,true);assert.equal(p.busy.value,'');assert.equal(p.requests.length,1);assert.equal(p.requests[0].body.config.mini.find(row=>row.provider==='wechat-virtual').enabled,false);
 p.requests[0].reject(Error('保存失败'));await save;assert.equal(p.saving.value,false);assert.equal(p.error.value,'保存失败');assert.equal(p.dirty.value,true);assert.equal(p.form.value.mini.find(row=>row.provider==='wechat-virtual').enabled,false);
});

test('recharge image selection blocks save and saving never spins refresh',async t=>{
 const value={applicationKey:'app',canWrite:true,version:1,config:{points:[],balance:{tiers:[],customEnabled:false,minCents:1,maxCents:10000}}};
 const p=await page(t,'pages/tenant/recharge.vue',{tenantId:'site',asyncData:()=>({data:vue.ref(structuredClone(value)),error:vue.ref(null)})});p.edit();Object.assign(p.form,{name:'基础套餐',price:'1.99',points:'20',gift:'0',image:'https://assets.example/cover.webp'});
 p.imageBusy.value=true;await p.save();assert.equal(p.requests.length,0);p.imageBusy.value=false;const save=p.save();assert.equal(p.mutation.value,'save');assert.equal(p.action.value,'');assert.equal(p.requests[0].body.config.points[0].image,p.form.image);
 p.requests[0].reject(Error('暂不可用'));await save;assert.equal(p.mutation.value,'');assert.equal(p.form.image,'https://assets.example/cover.webp');assert.equal(p.editorOpen.value,true);assert.equal(p.formError.value,'暂不可用');
});

test('recharge tab and history changes keep the original draft until discard and cannot carry it into another asset',async t=>{
 const row={id:'11111111-1111-4111-8111-111111111111',name:'原积分套餐',priceCents:199,points:20,giftPoints:0,image:'https://assets.example/original.webp',sort:0,enabled:true};
 const value={applicationKey:'app',canWrite:true,version:1,config:{points:[row],balance:{tiers:[],customEnabled:false,minCents:1,maxCents:10000}}};
 const p=await page(t,'pages/tenant/recharge.vue',{tenantId:'site',asyncData:()=>({data:vue.ref(structuredClone(value)),error:vue.ref(null)})});
 p.edit(row);p.form.image='https://assets.example/draft.webp';p.custom.min='2.00';
 const keep=p.canUpdate();assert.equal(keep.length,1,'query updates must register the same page guard');assert.equal(p.discard.open.value,true);assert.equal(p.kind.value,'points');assert.equal(p.editorOpen.value,true);
 p.discard.keep();assert.equal(await keep[0],false);assert.equal(p.form.image,'https://assets.example/draft.webp');assert.equal(p.custom.min,'2.00');
 for(const field of [p.mutation,p.imageBusy]){field.value=field===p.mutation?'save':true;assert.equal(p.canUpdate()[0],false);assert.equal(p.discard.open.value,false);field.value=field===p.mutation?'':false}
 const discard=p.canUpdate()[0];p.discard.confirm();assert.equal(await discard,true);assert.equal(p.editorOpen.value,false);assert.equal(p.editing.value,null);assert.equal(p.form.image,null);assert.equal(p.form.price,'');assert.equal(p.custom.min,'0.01');assert.equal(p.dirty.value,false);
 // The router applies the accepted query/history change only after the guard resolves.
 p.routeState.query={tab:'balance'};assert.equal(p.kind.value,'balance');p.edit();Object.assign(p.form,{price:'5.00',gift:'0.00'});
 const save=p.save();assert.equal(p.requests.length,1);const saved=p.requests[0].body.config;assert.deepEqual(saved.points,[row]);assert.equal(saved.balance.tiers.length,1);assert.notEqual(saved.balance.tiers[0].id,row.id);assert.equal(saved.balance.tiers[0].image,null);
 p.requests[0].resolve({...value,version:2,config:saved});await save;
 p.routeState.query={};p.edit(row);const unchanged=p.canUpdate()[0];assert.equal(unchanged,undefined);assert.equal(p.editorOpen.value,false,'an unchanged editor also closes before its asset tab changes');
});


test('关闭内置充值后微信支付仍有配置与历史订单，但不进入充值商品管理',async t=>{
 const access={key:'demo',features:['payments'],permissions:['settings.read'],builtInRecharge:false};
 const tenantContext={tenantId:vue.ref('site'),current:vue.ref({site:{id:'site',clientAccess:access}})};
 const view={applicationKey:'demo',applications:[],canReadVirtualOrders:true,canWrite:false,channels:[]};
 const p=await page(t,'components/tenant/TenantPaymentSettings.vue',{tenantContext,props:{initialProvider:'wechat'},query:{tab:'goods'},asyncData:()=>({data:vue.ref(view),error:vue.ref(null)})});
 assert.equal(p.virtualTab.value,'virtual');assert.deepEqual(p.virtualTabs.value.map(item=>item.value),['ordinary','virtual','orders']);
 p.selectVirtualTab('goods');assert.equal(p.virtualTab.value,'virtual');
 delete tenantContext.current.value.site.clientAccess.builtInRecharge;assert.equal(p.virtualTab.value,'goods');
});

test('WeChat tabs keep unsaved drafts and allow resaving a changed mini-program subject',async t=>{
 const ordinary={provider:'wechat',label:'微信支付',version:1,config:{enabled:true,apiVersion:'V3',mchId:'123456',appId:'wx1234567890abcdef'},hasSecrets:{},execution:{implemented:true,enabled:false}},virtual={provider:'wechat-virtual',label:'虚拟支付',version:1,config:{enabled:true,appId:'wx1234567890abcdef',offerId:'123',subjectType:'business',env:1},hasSecrets:{},execution:{implemented:true,enabled:false}},value={applicationKey:'app',applications:[],canWrite:true,canReadVirtualOrders:true,miniProgramAppId:'wx1234567890abcdef',miniProgramSubjectType:'personal',channels:[ordinary,virtual]};
 const p=await page(t,'components/tenant/TenantPaymentSettings.vue',{tenantId:'site',props:{initialProvider:'wechat'},query:{tab:'virtual'},asyncData:()=>({data:vue.ref(structuredClone(value)),error:vue.ref(null)})});
 assert.equal(p.provider.value,'wechat-virtual');assert.equal(p.form.value.subjectType,'personal');assert.equal(p.form.value.env,0);assert.equal(p.dirty.value,true);assert.equal(p.needsDiscard.value,false);
 const save=p.save();assert.equal(p.busy.value,'save');assert.equal(p.requests[0].body.config.subjectType,'personal');assert.equal(p.requests[0].body.config.env,0);p.selectVirtualTab('ordinary');assert.equal(p.virtualTab.value,'virtual');
 const updated=structuredClone(value);updated.channels[1].config.subjectType='personal';updated.channels[1].config.env=0;updated.channels[1].version=2;p.requests[0].resolve(updated);await save;assert.equal(p.dirty.value,false);
 p.selectVirtualTab('ordinary');assert.equal(p.provider.value,'wechat');p.form.value.mchId='unsaved';p.selectVirtualTab('virtual');assert.equal(p.discard.open.value,true);assert.equal(p.provider.value,'wechat');p.discard.keep();assert.equal(p.form.value.mchId,'unsaved');
 p.selectVirtualTab('virtual');p.discard.confirm();assert.equal(p.provider.value,'wechat-virtual');assert.equal(p.form.value.subjectType,'personal');assert.equal(p.discard.open.value,false);
});
