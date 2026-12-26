import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,openSync,rmSync} from 'node:fs';
import {hostname,tmpdir} from 'node:os';
import {join,resolve,sep} from 'node:path';
import {BackupArchive,migrationFingerprint} from '../dist/backups/archive.mjs';
import {Restoration} from '../dist/backups/restoration.mjs';
import {StateStore} from '../dist/license/store.js';

function fixture(t){
  const root=mkdtempSync(join(tmpdir(),'qicore-restore-closeout-'));
  t.after(()=>{
    assert.ok(resolve(root).startsWith(resolve(tmpdir())+sep+'qicore-restore-closeout-'));
    rmSync(root,{recursive:true,force:true});
  });
  const archive=new BackupArchive({root:join(root,'data'),keyRoot:join(root,'keys')});
  archive.store=new StateStore(archive.root);
  archive.protect=()=>{}; // No credentials or database contents in this fixture.
  const dead=2147483646;
  t.mock.method(process,'kill',(pid,signal)=>{
    assert.equal(signal,0);
    if(pid===dead)throw Object.assign(Error('exited'),{code:'ESRCH'});
    return true;
  });
  const exitOwner=()=>archive.store.write('operation.lock',{...archive.operation(),pid:dead});
  return {archive,exitOwner};
}

async function scenario(t,{importFailure=false,rollbackMismatch=false,releaseFailure=false}={}){
  const {archive,exitOwner}=fixture(t),imports=[],audits=[];
  const db={
    $connect:async()=>{},$disconnect:async()=>{},
    $queryRawUnsafe:async sql=>rollbackMismatch&&imports.length===2&&sql.includes('_prisma_migrations')
      ?[{migration_name:'unexpected',checksum:'x',finished_at:new Date()}]:[]
  };
  const restore=new Restoration({db,archive,version:()=> '0.1.10'});
  const state={id:randomUUID(),status:'running',backupId:'backup-'+randomUUID(),sha256:'fixture',migrationHash:await migrationFingerprint(db)};
  archive.acquireOperation('restore',state.id);
  restore.save(state);restore.maintenance=true;restore.assertActor=async()=>{};
  restore.purgeAndAudit=async(_,action)=>{audits.push(action)};
  archive.read=()=>({});
  archive.openVerified=async()=>({sha256:state.sha256,fd:openSync(archive.store.path('restore-state.json'),'r')});
  archive.start=()=>({completion:Promise.resolve({status:'completed',verification:'passed',migrationHash:state.migrationHash})});
  archive.importDatabase=async id=>{
    assert.equal(restore.active,true);
    assert.equal(archive.operation().restorePhase,'importing');
    assert.equal(restore.state().importStarted,true);
    imports.push(id);
    if(importFailure&&imports.length===1)throw Error('BACKUP_IMPORT_FAILED');
  };
  const release=archive.releaseOperation.bind(archive);
  archive.releaseOperation=(kind,id)=>{
    assert.equal(restore.active,true);
    assert.ok(['completed','rolled_back','failed'].includes(restore.state().status));
    if(releaseFailure)throw Error('EACCES');
    return release(kind,id);
  };
  const summary=await restore.run({},state);
  archive.releaseOperation=release;
  return {restore,archive,imports,audits,state,summary,exitOwner};
}

test('a committed restore with an unavailable lock stays in maintenance and only retries closeout on restart',async t=>{
  const {restore,archive,imports,audits,state,summary,exitOwner}=await scenario(t,{releaseFailure:true});
  assert.deepEqual(imports,[state.backupId]);
  assert.deepEqual(audits,['backup.restore']);
  assert.equal(restore.state().status,'completed','committed database outcome remains durable');
  assert.equal(summary.status,'release_pending');assert.equal(summary.stage,'release_pending');
  assert.equal(restore.active,true);
  archive.recover();assert.equal(archive.operation().taskId,state.id,'live owner retains its lock');
  exitOwner();archive.recover();archive.recover();
  assert.equal(archive.operation(),null);
  const restarted=new Restoration({archive});
  assert.equal(restarted.bootGuard(),false);
  assert.equal(restarted.summary().status,'completed');assert.equal(restarted.summary().stage,'complete');
  assert.deepEqual(imports,[state.backupId]);
});

test('successful rollback verifies the protection backup and releases maintenance last',async t=>{
  const {restore,archive,imports,audits,state,summary}=await scenario(t,{importFailure:true});
  assert.deepEqual(imports,[state.backupId,state.protectionId]);
  assert.deepEqual(audits,['backup.restore.rollback']);
  assert.equal(summary.status,'rolled_back');assert.equal(restore.active,false);
  assert.equal(archive.operation(),null);
});

test('a rollback schema mismatch keeps all recovery references and the maintenance lock',async t=>{
  const {restore,archive,imports,audits,state,summary,exitOwner}=await scenario(t,{importFailure:true,rollbackMismatch:true});
  assert.deepEqual(imports,[state.backupId,state.protectionId]);assert.deepEqual(audits,[]);
  assert.equal(summary.status,'recovery_required');assert.equal(restore.active,true);
  exitOwner();archive.recover();
  assert.equal(archive.operation().taskId,state.id);
  assert.equal(new Restoration({archive}).bootGuard(),true);
  assert.ok(archive.protectedReason({id:state.protectionId}));
});

test('startup closes pre-journal locks only with a proven dead local owner and no competing recovery',t=>{
  const {archive,exitOwner}=fixture(t),id=randomUUID();
  archive.acquireOperation('restore',id);exitOwner();
  const deadOwner=archive.operation();
  for(const owner of [{...deadOwner,host:hostname()+'-other'},{...deadOwner,childPid:process.pid},{...deadOwner,restorePhase:'importing'},{...deadOwner,restorePhase:undefined}]){
    archive.store.write('operation.lock',owner);
    archive.recover();assert.equal(archive.operation().taskId,id);
  }
  archive.store.write('operation.lock',deadOwner);
  archive.store.write('restore-state.json',{id:randomUUID(),status:'recovery_required'});
  archive.recover();assert.equal(archive.operation().taskId,id);
  archive.store.write('restore-state.json',{id:randomUUID(),status:'completed'});
  archive.recover();assert.equal(archive.operation(),null);
  archive.store.remove('restore-state.json');
  archive.acquireOperation('restore',randomUUID());exitOwner();archive.recover();
  assert.equal(archive.operation(),null);
});
