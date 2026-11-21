import {createHash} from 'node:crypto';
import {readFile,lstat} from 'node:fs/promises';
import {isAbsolute,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {satisfies} from 'semver';
import {z} from 'zod';
import {nativeArchiveManifestSchema} from '../license/native-release.js';
import {StateStore} from '../license/store.js';
import {noLinks,verifyNativeTree} from '../lifecycle/native-files.js';
import {applicationMigrations} from '../lifecycle/application-migrations.js';
import {readApplicationDescriptor} from './native-descriptor-file.js';
import type {NativeComponents} from './native-catalog.js';
import {assertSourceDeployment} from './source-environment.mjs';
import {reserveDevelopmentApplications} from './development-workspace.mjs';

const absolutePath=z.string().refine(isAbsolute);
const catalogSchema=z.array(z.object({
  directory:absolutePath,
  manifest:absolutePath,
  sha256:z.string().regex(/^[a-f0-9]{64}$/)
}).strict()).max(20);

export async function configureSourceComponents(frameworkVersion:string, applyMigrations=false, env=process.env):Promise<NativeComponents>{
  assertSourceDeployment(env);
  const file=env.QICORE_SOURCE_CATALOG;
  if(!file)return {};
  const readConfig=async(path:string)=>{
    absolutePath.parse(path);
    noLinks(path);
    if(!(await lstat(path)).isFile())throw Error('SOURCE_CATALOG_FILE_INVALID');
    return readFile(path);
  };
  const entries=catalogSchema.parse(JSON.parse((await readConfig(file)).toString()));
  const prepared=[];
  const packages=new Map<string,string>();
  const owners=new Map<string,string>();
  const keys=new Set<string>();
  for(const item of entries){
    const bytes=await readConfig(item.manifest);
    if(createHash('sha256').update(bytes).digest('hex')!==item.sha256)throw Error('SOURCE_COMPONENT_MANIFEST_DIGEST_MISMATCH');
    const manifest=nativeArchiveManifestSchema.parse(JSON.parse(bytes.toString()));
    if(manifest.runtime.platform!==process.platform||manifest.runtime.arch!==process.arch
      ||manifest.package_type==='framework_update'||packages.has(manifest.package_key)
      ||manifest.framework&&!satisfies(frameworkVersion,manifest.framework.range))throw Error('SOURCE_COMPONENT_INCOMPATIBLE');
    await verifyNativeTree(item.directory,manifest);
    const descriptor=readApplicationDescriptor(item.directory,manifest.package_key,manifest.version,manifest);
    if(keys.has(descriptor.key))throw Error('SOURCE_COMPONENT_KEY_CONFLICT');
    keys.add(descriptor.key);
    if(descriptor.format==='qicore-application-v1')owners.set(descriptor.key,descriptor.packageKey);
    packages.set(manifest.package_key,manifest.version);
    prepared.push({item,manifest,descriptor});
  }
  const components:NativeComponents=Object.create(null);
  for(const {item,manifest,descriptor} of prepared){
    for(const dependency of manifest.dependencies){
      const version=dependency.packageKey===manifest.framework?.packageKey?frameworkVersion:packages.get(dependency.packageKey);
      if(!version||!satisfies(version,dependency.range))throw Error('SOURCE_COMPONENT_DEPENDENCY_UNAVAILABLE');
    }
    const plugin=descriptor.format==='qicore-plugin-v1';
    const parentApp=plugin&&descriptor.applicationKey!=='*'?owners.get(descriptor.applicationKey):null;
    if(plugin&&descriptor.applicationKey!=='*'&&!parentApp)throw Error('SOURCE_PLUGIN_OWNER_MISMATCH');
    components[manifest.package_key]={type:plugin?'plugin':'app',path:item.directory,version:manifest.version,
      entrypoint:manifest.entrypoint,manifestSha256:item.sha256,parentApp:parentApp??null};
  }
  const adminState=resolve(fileURLToPath(new URL('../../',import.meta.url)),env.ADMIN_STATE_PATH||'../../.local/admin','source-components');
  noLinks(adminState);
  reserveDevelopmentApplications(new StateStore(adminState),prepared.map(({descriptor})=>descriptor));
  for(const {item,manifest} of prepared){
    if(!env.DATABASE_URL)throw Error('DATABASE_URL_REQUIRED');
    const pending=await applicationMigrations(env.DATABASE_URL,{
      manifest:{packageKey:manifest.package_key},migrations:manifest.migrations
    },item.directory,applyMigrations);
    if(pending&&!applyMigrations)throw Error('SOURCE_COMPONENT_MIGRATIONS_PENDING');
  }
  return components;
}
