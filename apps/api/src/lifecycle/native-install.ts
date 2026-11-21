import {readFileSync,lstatSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {LicenseClient,normalizeDomain} from '../license/client.js';
import {StateStore} from '../license/store.js';
import {NativeState,nativeConfigSchema} from './native-state.js';
import {NativeHost} from './native-host.js';
import {installNative} from './native-installation.js';
import {noLinks} from './native-files.js';

async function main(){
 if(process.platform!=='linux'||process.env.UPDATER_FLOCK!=='1')throw Error('UPDATER_LOCK_REQUIRED');
 const configPath=process.env.QICORE_NATIVE_CONFIG||'/etc/qicore/native.json',requestPath=process.argv[2];
 if(!requestPath)throw Error('INSTALL_REQUEST_REQUIRED');
 for(const path of [configPath,requestPath]){noLinks(path);const info=lstatSync(path);if(!info.isFile()||(info.mode&0o077)!==0)throw Error('PRIVATE_INSTALL_CONFIG_REQUIRED')}
 const config=nativeConfigSchema.parse(JSON.parse(readFileSync(configPath,'utf8'))),state=new NativeState(config),host=new NativeHost(state);
 const client=new LicenseClient(new StateStore(config.licenseStateRoot),config.product,normalizeDomain(process.env.PRODUCT_DOMAIN||''),fetch,true);
 try{const attempt=await installNative(state,client,host,JSON.parse(readFileSync(requestPath,'utf8')));console.log(JSON.stringify({attemptId:attempt.id,status:attempt.status,phase:attempt.phase,code:attempt.code}));if(attempt.status!=='succeeded')process.exitCode=1}
 finally{await host.stop()}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)void main().catch(error=>{console.error(error instanceof Error&&/^[A-Z_]+$/.test(error.message)?error.message:'NATIVE_INSTALL_FAILED');process.exitCode=1});
