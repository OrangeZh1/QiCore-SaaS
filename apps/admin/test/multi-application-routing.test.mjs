import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import ts from 'typescript';
import * as renderContext from '../app/utils/console-render-context.ts';

test('shared application page paths dispatch only through the authenticated tenant binding',async()=>{
 const source=await readFile(new URL('../server/middleware/00-native-applications.ts',import.meta.url),'utf8');
 const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const apps=['alpha-app','beta-app'].map(key=>({key,web:{admin:{routes:[{path:'/tenant/orders'},{path:'/tenant/workbench'}]}}})),rendered=[];
 let path='/tenant/orders';
 let selected='a',session={id:'account',role:'tenant',tenantIds:['a','b']},revoked=false,ambiguous=false,renderFailure=false,systemOnly=false;
 const exports={};
 new Function('require','exports','defineEventHandler','getRequestURL','getRequestHeader','getCookie','useRuntimeConfig','$fetch','createError','sendRedirect','setHeader','proxyRequest',code)(
  name=>name.includes('console-render-context')?renderContext:({installedWebApplications:async()=>apps,applicationRenderer:async app=>request=>{assert.equal(request[renderContext.consoleRenderContext].applicationKey,app.applicationKey==='*'?'system':app.applicationKey||app.key);assert.equal(request[renderContext.consoleRenderContext].session,session);if(renderFailure)throw Error('renderer failed');rendered.push(app.key)}}),exports,fn=>fn,
  (_event,options)=>{assert.equal(options.xForwardedHost,false);assert.equal(options.xForwardedProto,false);return new URL('http://localhost:4100'+path)},()=>'',()=>JSON.stringify({accountId:'account',tenantId:selected}),()=>({apiInternalBase:'http://host/api/v1'}),
  async(url,options)=>{if(url.endsWith('/auth/me'))return{data:session};if(systemOnly)return{data:{applications:[],tenant:{consoleRoutes:revoked?[]:[{path:'/tenant/system-tools',pluginKey:'global-tools',applicationKey:'system'}]}}};const key=options.query.tenantId==='a'?'alpha-app':'beta-app';return{data:{applications:(ambiguous?apps:[{key}]).map(app=>({key:app.key,state:revoked?'expired':'available',consoleRoutes:[{path:'/tenant/orders'},{path:'/tenant/workbench'},...app.key==='alpha-app'?[{path:'/tenant/export',pluginKey:'export-plugin'}]:[]]}))}}},
  value=>Object.assign(Error(value.statusMessage||'request rejected'),value),(_event,path)=>({redirect:path}),()=>{},(_event,target,options)=>({target,headers:options.headers}));
 const event={method:'GET',node:{req:{},res:{}}};
 await exports.default(event);selected='b';await exports.default(event);assert.deepEqual(rendered,['alpha-app','beta-app']);
 apps[1].adminOrigin='http://127.0.0.1:4200';
 const preview=await exports.default({...event,path:path+'?tab=history'});
 assert.deepEqual(preview,{target:'http://127.0.0.1:4200/tenant/orders?tab=history',headers:{'x-forwarded-host':'localhost:4100','x-forwarded-proto':'http'}});
 delete apps[1].adminOrigin;
 assert.equal(event.node.req[renderContext.consoleRenderContext],undefined,'request handoff is removed after rendering');
 renderFailure=true;await assert.rejects(exports.default(event),/renderer failed/);assert.equal(event.node.req[renderContext.consoleRenderContext],undefined);renderFailure=false;
 revoked=true;await assert.rejects(exports.default(event),error=>error.statusCode===403);revoked=false;
 ambiguous=true;await assert.rejects(exports.default(event),error=>error.statusCode===403);ambiguous=false;
 selected='unowned';assert.deepEqual(await exports.default(event),{redirect:'/tenant'});
 session={...session,delegated:true,tenantId:'a'};selected='b';await exports.default(event);assert.equal(rendered.at(-1),'alpha-app');
 await assert.rejects(exports.default({...event,method:'POST'}),error=>error.statusCode===405);
 path='/tenant/workbench';await exports.default(event);assert.equal(rendered.at(-1),'alpha-app');
 revoked=true;const count=rendered.length;assert.equal(await exports.default(event),undefined);assert.equal(rendered.length,count,'unavailable application falls back to the host workbench');
 path='/tenant/orders';await assert.rejects(exports.default(event),error=>error.statusCode===403);
 revoked=false;selected='a';session={id:'account',role:'tenant',tenantIds:['a','b']};path='/tenant/export';
 apps.push({key:'export-plugin',applicationKey:'alpha-app',web:{admin:{routes:[{path}]}}});await exports.default(event);assert.equal(rendered.at(-1),'export-plugin');
 selected='b';await assert.rejects(exports.default(event),error=>error.statusCode===403);
 selected='a';systemOnly=true;path='/tenant/system-tools';apps.push({key:'global-tools',applicationKey:'*',web:{admin:{routes:[{path}]}}});await exports.default(event);assert.equal(rendered.at(-1),'global-tools');
 revoked=true;await assert.rejects(exports.default(event),error=>error.statusCode===403);
});

test('development SSR inventory rejects changed emitted plugin identity before page dispatch',async t=>{
 const root=await mkdtemp(join(tmpdir(),'qicore-development-web-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const descriptor={format:'qicore-plugin-v1',key:'fixture-plugin',packageKey:'plugin_fixture',version:'1.0.0',name:'Plugin',applicationKey:'*',namespace:'reserved',pendingTasks:[],routes:{admin:[],consumer:[]}};
 const source=await readFile(new URL('../server/utils/native-applications.ts',import.meta.url),'utf8'),code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const schema=await import('../../api/dist/applications/native-descriptor.js'),development=await import('../../api/src/applications/development-workspace.mjs'),require=createRequire(import.meta.url),exports={};
 const path=join(root,'plugin');await mkdir(path);
 new Function('require','exports',code)(name=>name.includes('native-descriptor')?schema:name.includes('development-workspace')?{...development,developmentWorkspace:()=>({applications:[{...descriptor,path}]})}:require(name),exports);
 await writeFile(join(path,'application.json'),JSON.stringify({...descriptor,namespace:'otherScope'}));
 await assert.rejects(exports.installedWebApplications(),/DEVELOPMENT_APPLICATION_IDENTITY_CHANGED/);
 await writeFile(join(path,'application.json'),JSON.stringify(descriptor));assert.equal((await exports.installedWebApplications())[0].key,descriptor.key);
});
