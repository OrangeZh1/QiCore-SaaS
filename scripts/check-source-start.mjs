import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,readFile,writeFile,access,rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {developmentDatabase} from './development/database.mjs';
import {waitHttp} from './development/processes.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const state=await mkdtemp(join(tmpdir(),'qicore-source-start-'));
const freePort=()=>new Promise((resolvePort,reject)=>{
  const server=createServer();
  server.once('error',reject);
  server.listen(0,'127.0.0.1',()=>{const {port}=server.address();server.close(()=>resolvePort(port));});
});
let database,child;
try{
  database=await developmentDatabase({root,state,mysqlPort:await freePort(),redisPort:await freePort(),log:()=>{}});
  const adminPort=await freePort(),apiPort=await freePort(),origin='http://127.0.0.1:'+adminPort;
  const guard=join(state,'only-loopback.mjs'),violations=join(state,'external-requests.log');
  await writeFile(guard,`import {appendFileSync} from 'node:fs';
    const fetchLocal=globalThis.fetch;
    globalThis.fetch=(input,options)=>{
      const host=new URL(input instanceof Request?input.url:input).hostname;
      if(host!=='127.0.0.1'){appendFileSync(${JSON.stringify(violations)},'non-loopback request\\n');throw Error('NON_LOOPBACK_TEST_REQUEST');}
      return fetchLocal(input,options);
    };`);
  const env={...process.env,DATABASE_URL:database.databaseUrl,REDIS_URL:database.redisUrl,
    ADMIN_PORT:String(adminPort),API_PORT:String(apiPort),ADMIN_HOST:'127.0.0.1',ADMIN_ORIGIN:origin,
    ADMIN_STATE_PATH:join(state,'admin'),STORAGE_PATH:join(state,'files'),STORAGE_STATE_PATH:join(state,'storage'),
    BACKUP_PATH:join(state,'backups'),BACKUP_KEY_PATH:join(state,'backup-keys'),
    PAYMENT_EXECUTION_ENABLED:'false',WECHAT_SUBSCRIPTION_SEND_ENABLED:'false',
    NODE_OPTIONS:'--import='+pathToFileURL(guard).href};
  for(const name of ['QICORE_PRODUCT','QICORE_COMPONENTS','QICORE_SOURCE_CATALOG','QICORE_LOCAL_COMPONENTS','UPDATER_SOCKET','NATIVE_STATE_PATH','LICENSE_STATE_PATH','QICORE_DEV_WORKSPACE'])delete env[name];
  child=spawn(process.execPath,['apps/api/dist/lifecycle/production.js'],
    {cwd:root,env,windowsHide:true,stdio:['ignore','inherit','inherit']});
  await waitHttp(origin+'/health',child);
  const health=await (await fetch(origin+'/health')).json();
  assert.equal(health.edition,'open-source');
  assert.equal(health.ready,true);
  assert.equal((await fetch(origin+'/api/v1/admin/tenants')).status,401);
  assert.match(await (await fetch(origin+'/admin/login')).text(),/<title>总后台登录 · QiCore<\/title>/);
  const credentials=JSON.parse(await readFile(join(state,'admin/admin-bootstrap.json'),'utf8'));
  const login=await fetch(origin+'/api/v1/admin/auth/login',{method:'POST',headers:{origin,'content-type':'application/json'},
    body:JSON.stringify({...credentials,portal:'admin'})});
  assert.equal(login.status,200);
  const cookie=login.headers.getSetCookie().find(value=>value.startsWith('qicore_admin_session=')).split(';')[0];
  const auth=await fetch(origin+'/api/v1/admin/overview',{headers:{cookie}});
  assert.equal(auth.status,200);
  assert.equal((await auth.json()).data.system.version,health.version);
  assert.equal((await fetch(origin+'/api/v1/admin/license/status',{headers:{cookie}})).status,404);
  assert.equal((await fetch(origin+'/api/v1/install/authorization')).status,404);
  assert.equal((await fetch(origin+'/install?preview=1')).status,404);
  assert.equal((await fetch(origin+'/admin/updates',{headers:{cookie}})).status,404);
  assert.match(await (await fetch(origin+'/admin',{headers:{cookie}})).text(),/当前系统版本/);
  await assert.rejects(access(violations),{code:'ENOENT'});
  console.log('通过：空库迁移、源码启动、真实管理员登录、权限、SSR 与隔离网络。');
}finally{
  try{
    if(child&&child.exitCode===null&&child.signalCode===null){
      await new Promise((done,reject)=>{
        const deadline=setTimeout(()=>reject(Error('源码启动进程未及时退出')),70000);
        child.once('exit',()=>{clearTimeout(deadline);done();});
        child.kill('SIGTERM');
      });
    }
  }finally{
    if(database)await database.close();
    assert.equal(resolve(state,'..'),resolve(tmpdir()));
    await rm(state,{recursive:true});
  }
}
