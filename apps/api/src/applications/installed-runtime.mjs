import {developmentWorkspace} from './development-workspace.mjs';
import {assertSourceDeployment} from './source-environment.mjs';
assertSourceDeployment();
const development=developmentWorkspace();
const native=development?await (await import('./native-catalog.js')).loadDevelopmentApplications(development):process.env.QICORE_LOCAL_COMPONENTS
 ?await (await import('./native-catalog.js')).loadLocalApplications(process.env.QICORE_LOCAL_COMPONENTS)
 :{components:null,applications:[]};
export const nativeComponents=native.components;
export const applicationDefinitions=native.applications.map(app=>app.definition);
setApplicationDefinitions(applicationDefinitions);
export const applicationDatabaseModels=native.applications.flatMap(app=>app.database?[app.database]:[]);
applicationDatabaseModels.push(...(native.plugins||[]).flatMap(app=>app.database?[app.database]:[]));
export const applicationPermissions=applicationDefinitions.flatMap(app=>app.key==='system'?app.pluginPermissions.flatMap(item=>app.permissions.filter(permission=>permission.startsWith(item.prefix)).map(permission=>'tenant:'+permission)):app.permissions.map(permission=>app.key+':'+permission));
export const applicationGrants=[];
export async function createApplicationRuntimes(resources){
 if(!native.applications.length)return [];
 const installedPluginKeys=new Set((native.plugins||[]).map(plugin=>plugin.descriptor.packageKey));
 return (await import('./native-catalog.js')).createNativeRuntimes(native.applications,{...resources,pluginAllowed:key=>installedPluginKeys.has(key)});
}
import {setApplicationDefinitions} from './catalog-state.mjs';
