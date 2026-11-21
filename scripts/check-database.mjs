import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,dirname,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {developmentDatabase} from './development/database.mjs';
import {command} from './development/processes.mjs';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..'),api=join(root,'apps/api'),admin=join(root,'apps/admin');
const state=await mkdtemp(join(tmpdir(),'qicore-database-check-')),reportPath=process.argv[2]?resolve(process.argv[2]):null;
await mkdir(join(root,'.local'),{recursive:true});
// Nuxt's Windows component scanner requires build output and dependencies on the same drive.
const buildState=await mkdtemp(join(root,'.local/qa-console-'));
const apiRequire=createRequire(join(api,'package.json')),adminRequire=createRequire(join(admin,'package.json'));
const env={...process.env,NODE_ENV:'production',NUXT_TELEMETRY_DISABLED:'1',PAYMENT_EXECUTION_ENABLED:'false',QICORE_FRAMEWORK_CLIENT_DIR:join(buildState,'framework-h5')};
for(const key of ['QICORE_DEV_WORKSPACE','QICORE_SOURCE_CATALOG','QICORE_LOCAL_COMPONENTS','QICORE_PRODUCT','QICORE_COMPONENTS','UPDATER_SOCKET','NATIVE_STATE_PATH','NODE_OPTIONS'])delete env[key];
if(process.env.QICORE_QA_HEAP_MIB){
 const heap=Number(process.env.QICORE_QA_HEAP_MIB);if(!Number.isInteger(heap)||heap<256||heap>4096)throw Error('QICORE_QA_HEAP_MIB must be an integer between 256 and 4096');
 env.NODE_OPTIONS='--max-old-space-size='+heap;
}
const files=['backup-compatibility.test.mjs','framework-runtime.test.mjs','mini-ads-migration.test.mjs','mini-ads.test.mjs','storage-lifecycle.test.mjs','site-storage.test.mjs','native-application-impact.test.mjs','tenant-creation.test.mjs','tenant-application-selection.test.mjs','framework-site.test.mjs','platform-overview.test.mjs','query-performance.test.mjs','database-reliability.test.mjs','financial-reliability.test.mjs','database-upgrade.test.mjs'];
let database,passed=false;
console.log('Isolated database acceptance: '+state);
try{
 await command(process.execPath,[apiRequire.resolve('typescript/bin/tsc'),'--noEmitOnError'],{cwd:api,env});
 await writeFile(join(api,'dist/package.json'),await readFile(join(api,'src/package.json')));
 await command(process.execPath,[join(root,'packages/application-sdk/build.mjs'),'--incremental'],{cwd:root,env});
 await command(process.execPath,[join(root,'apps/client/build.mjs')],{cwd:root,env});
 // Build SSR in a task-owned directory so a running development console keeps its own Nuxt output.
 const nuxt=pathToFileURL(join(dirname(adminRequire.resolve('nuxt/package.json')),'dist/index.mjs')).href;
 const buildScript=join(state,'build-console.mjs'),output=join(buildState,'console');
 const posix=value=>value.replaceAll('\\','/');
 await writeFile(buildScript,`import {loadNuxt,build} from ${JSON.stringify(nuxt)};
const nuxt=await loadNuxt({cwd:${JSON.stringify(posix(admin))},dev:false,overrides:{buildDir:${JSON.stringify(posix(join(buildState,'nuxt')))},nitro:{output:{dir:${JSON.stringify(posix(output))}}}}});
try{await build(nuxt)}finally{await nuxt.close()}`);
 console.log('Building isolated production console...');
 const buildLog=await command(process.execPath,[buildScript],{cwd:admin,env});await writeFile(join(state,'build.log'),buildLog);
 database=await developmentDatabase({root,state,mysqlPort:33820,redisPort:33821,log:()=>{}});
 const url=new URL(database.databaseUrl);url.pathname='/qicore_test';
 const mysql=(await command(process.platform==='win32'?'where.exe':'which',['mysql'])).trim().split(/\r?\n/)[0];
 Object.assign(env,{TEST_DATABASE_URL:url.href,TEST_RESTORE_ROOT_CONFIG:join(state,'mysql/client.ini'),BACKUP_MYSQL_PATH:mysql,TEST_DATABASE_ACCOUNT_HOST:'localhost',REDIS_URL:database.redisUrl,TEST_ADMIN_OUTPUT_DIR:output});
 console.log('Running migration, backup, empty-host API/SSR and scoped advertising checks...');
 const outputText=await command(process.execPath,['--test','--test-reporter=tap','--test-concurrency=1',...files.map(file=>'test/'+file)],{cwd:api,env});
 await writeFile(join(state,'tests.tap'),outputText);
 const count=key=>Number(outputText.match(new RegExp('^# '+key+' (\\d+)$','m'))?.[1]??NaN);
 if(count('fail')!==0||count('skipped')!==0||count('pass')!==32)throw Error('Database acceptance must pass all 32 selected tests without skips');
 const report={date:new Date().toISOString(),scope:'Framework MySQL integration, empty runtime, storage ownership and adjacent unit checks',files,tests:count('tests'),passed:count('pass'),failed:count('fail'),skipped:count('skipped'),isolatedMySql:true,isolatedRedis:true,isolatedProductionConsole:true,existingDevelopmentServicesUntouched:true};
 if(reportPath){await mkdir(dirname(reportPath),{recursive:true});await writeFile(reportPath,JSON.stringify(report,null,2)+'\n')}
 console.log(outputText.split('\n').filter(line=>/^ok |^# (tests|pass|fail|skipped|duration)/.test(line)).join('\n'));
 passed=true;
}catch(error){
 await writeFile(join(state,'failure.log'),[error.message,error.stdout,error.stderr].filter(Boolean).join('\n'));
 console.error('Acceptance failed; diagnostics retained at '+join(state,'failure.log'));process.exitCode=1;
}finally{
 if(database)await database.close();
 if(passed){
  if(!resolve(state).startsWith(resolve(tmpdir())+sep+'qicore-database-check-'))throw Error('Invalid acceptance cleanup path');
  if(!resolve(buildState).startsWith(join(root,'.local')+sep+'qa-console-'))throw Error('Invalid build cleanup path');
  await rm(buildState,{recursive:true,force:true,maxRetries:5,retryDelay:200});
  await rm(state,{recursive:true,force:true,maxRetries:5,retryDelay:200});
  console.log('Acceptance services and temporary state removed.');
 }
}
