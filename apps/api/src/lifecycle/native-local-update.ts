// Explicit server-operator entry point for signed internal acceptance packages; no HTTP route or License publication.
import {readFileSync,existsSync,renameSync,statSync} from 'node:fs';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {parseEnv} from 'node:util';
import {LicenseClient} from '../license/client.js';
import {StateStore} from '../license/store.js';
import {verifyNativeLocalRelease,type NativeLocalRelease} from '../license/native-updates.js';
import {NativeState,nativeConfigSchema} from './native-state.js';
import {NativeEffects} from './native-effects.js';
import {NativeHost} from './native-host.js';
import {UpdateEngine,type UpdateTarget,type VersionSlot} from './update-engine.js';
import {extractNativeArchive,noLinks,syncDirectory,fileHash} from './native-files.js';
import {createMaintenanceServer} from './maintenance-server.js';
import {canonicalJson} from '../license/contracts.js';

export function localUpdateReplay(state:Pick<NativeState,'tasks'>,id:string,request:{packageKey:string;targetVersion:string;manifestSha256:string}){
 const old=state.tasks().find(task=>task.id===id);
 if(old&&(old.packageKey!==request.packageKey||canonicalJson(old.request??null)!==canonicalJson(request)))throw Error('REQUEST_ID_REUSED');
 return old;
}

export class NativeLocalEffects extends NativeEffects {
 private installed='';
 readonly localRelease:NativeLocalRelease;
 constructor(state:NativeState,host:NativeHost,client:LicenseClient,key:string,id:string,release:unknown,readonly archive:string){
  super(state,host,client,key,id);this.localRelease=verifyNativeLocalRelease(state.config.product,release);
  if(this.localRelease.manifest.packageKey!==key)throw Error('RELEASE_IDENTITY_MISMATCH');
 }
 protected assertGrant(){
  const component=this.client.componentStatus(this.key,this.key===this.state.config.frameworkKey?'framework':'app');
  if(component.state!=='active'||!component.updatesEligible)throw Error('UPDATE_NOT_ELIGIBLE');
 }
 async authorize(){
  this.assertGrant();const active=await this.state.verifyCurrent(this.key),release=this.localRelease;
  if(active.current.version!==release.artifact.fromVersion)throw Error('LOCAL_UPDATE_BASE_CHANGED');
  noLinks(this.archive);const info=statSync(this.archive);
  if(!info.isFile()||info.nlink!==1||String(info.size)!==release.artifact.size||await fileHash(this.archive)!==release.artifact.sha256)throw Error('LOCAL_ARCHIVE_CHANGED');
  this.installed=JSON.stringify(this.state.installed());this.store.write(`release-${release.artifact.manifestSha256}.json`,release);
  return{from:active.current,to:this.state.slot(release),planId:'local-'+this.taskId,rollbackCompatible:true,migrations:release.migrations.map(m=>({id:m.id,sha256:m.sha256,reversible:m.reversible})),releaseNotes:release.releaseNotes};
 }
 async pull(target:VersionSlot){
  this.assertGrant();if(target.image!==this.state.slot(this.localRelease).image)throw Error('RELEASE_IDENTITY_MISMATCH');
  const candidate=join(this.state.directory(this.key),'candidate-'+this.taskId),destination=this.state.path(this.key,target);
  if(existsSync(destination))throw Error('RELEASE_SLOT_EXISTS');
  await extractNativeArchive(this.archive,candidate,this.localRelease);
  this.store.write('managed.json',[...(this.store.read<VersionSlot[]>('managed.json')??[]),target]);
  renameSync(candidate,destination);syncDirectory(dirname(destination));syncDirectory(this.state.directory(this.key));
 }
 async compatibility(target:UpdateTarget){
  this.assertGrant();if(this.installed!==JSON.stringify(this.state.installed()))throw Error('INSTALLED_COMPONENTS_CHANGED');
  await this.validateCandidate(target);
 }
}

async function main(){
 if(process.platform!=='linux'||process.versions.node.split('.')[0]!=='24')throw Error('LINUX_NODE24_REQUIRED');
 const [bootstrapFile,releaseFile,archive,id,locked]=process.argv.slice(2);
 if(!bootstrapFile||!releaseFile||!archive||!/^[a-f0-9-]{36}$/.test(id||'')||locked&&locked!=='--locked')throw Error('LOCAL_UPDATE_ARGUMENTS_REQUIRED');
 for(const path of [bootstrapFile,releaseFile,archive])noLinks(resolve(path));
 const bootstrap=JSON.parse(readFileSync(bootstrapFile,'utf8'));
 if(!locked){
  noLinks(bootstrap.controlRoot);
  const child=spawn('flock',['--exclusive','--nonblock','--conflict-exit-code','73',join(bootstrap.controlRoot,'controller.lock'),process.execPath,fileURLToPath(import.meta.url),bootstrapFile,releaseFile,archive,id,'--locked'],{stdio:'inherit',env:process.env,detached:true});
  let stopped=false;const stop=()=>{if(stopped)return;stopped=true;try{process.kill(-child.pid!,'SIGTERM')}catch{}};
  for(const signal of ['SIGTERM','SIGINT'])process.on(signal,stop);process.on('exit',stop);
  process.exitCode=await new Promise<number>((ok,fail)=>{child.once('error',fail);child.once('exit',code=>{stopped=true;ok(code??1)})});return;
 }
 const config=nativeConfigSchema.parse(JSON.parse(readFileSync(bootstrap.nativeConfigFile,'utf8'))),state=new NativeState(config);
 if(process.getuid?.()!==0&&process.getuid?.()!==config.runtimeUid)throw Error('INSTALL_RUNTIME_USER_INVALID');
 if(canonicalJson({...config,migrationUrl:''})!==canonicalJson({...bootstrap.native,migrationUrl:''}))throw Error('INSTALL_CONFIG_CHANGED');
 const release=verifyNativeLocalRelease(config.product,JSON.parse(readFileSync(releaseFile,'utf8'))),key=release.manifest.packageKey;
 const request={packageKey:key,targetVersion:release.version,manifestSha256:release.artifact.manifestSha256},old=localUpdateReplay(state,id,request);
 if(old){console.log(JSON.stringify({taskId:id,status:old.status,code:old.code}));if(old.status!=='succeeded')process.exitCode=1;return}
 if(state.tasks().some(task=>['running','recovery_required'].includes(task.status)))throw Error('UPDATE_ALREADY_ACTIVE');
 const env=parseEnv(readFileSync(config.environmentFile,'utf8'));
 if(!env.ADMIN_ORIGIN)throw Error('NATIVE_HEALTH_ORIGIN_INVALID');
 const client=new LicenseClient(new StateStore(config.licenseStateRoot),config.product,new URL(env.ADMIN_ORIGIN).hostname,fetch,true);
 const host=new NativeHost(state),effects=new NativeLocalEffects(state,host,client,key,id,release,resolve(archive));
 for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>{void host.shutdown().catch(()=>{process.exitCode=1})});
 const maintenance=config.maintenancePort?createMaintenanceServer(state,host):undefined;
 try{
  if(maintenance)await new Promise<void>((ok,fail)=>{maintenance.once('error',fail);maintenance.listen(config.maintenancePort,'127.0.0.1',ok)});
  await host.start();await effects.inventory();
  const record={schema:'qicore-local-update-v1',taskId:id,packageKey:key,fromVersion:release.artifact.fromVersion,toVersion:release.version,manifestSha256:release.artifact.manifestSha256,licensePublished:false,startedAt:new Date().toISOString()};
  state.component(key).write('local-update-'+id+'.json',record);
  const task=await new UpdateEngine(state.component(key),effects).execute(id,request);
  state.component(key).write('local-update-'+id+'.json',{...record,status:task.status,step:task.step,backupId:task.backup?.id??null,finishedAt:new Date().toISOString()});
  console.log(JSON.stringify({taskId:id,status:task.status,step:task.step,code:task.code,version:state.active(key)?.current.version}));
  if(task.status!=='succeeded')process.exitCode=1;
 }finally{await host.shutdown();if(maintenance?.listening)await new Promise<void>(ok=>maintenance.close(()=>ok()))}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(error=>{console.error(error instanceof Error&&/^[A-Z][A-Z0-9_]+$/.test(error.message)?error.message:'LOCAL_UPDATE_FAILED');process.exitCode=1});
