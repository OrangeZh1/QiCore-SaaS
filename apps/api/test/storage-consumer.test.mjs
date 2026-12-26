import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {PlatformStorage} from '../src/storage/service.mjs';
import {StorageProviders,publicObjectUrl} from '../src/storage/providers.mjs';

const scope={tenantId:'a'.repeat(64),userId:'user'},app='b'.repeat(64);
const future=()=>new Date(Date.now()+600000);
function fixture(provider='oss'){
  const revision={id:randomUUID(),provider,config:Object.freeze({access:'public',bucket:'fixture',privateDomain:'https://files.example.com',maxFileMb:50})};
  const objects=new Map(),providers=new StorageProviders('unused');
  const matches=where=>[...objects.values()].find(row=>Object.entries(where).every(([k,v])=>row[k]===v));
  const db={
    storageRevision:{findUnique:async({where})=>where.id===revision.id?revision:null},
    storageObject:{
      create:async({data})=>objects.set(data.id,{...data}),
      findFirst:async({where})=>matches(where),
      update:async({where,data})=>Object.assign(matches(where),data),
      updateMany:async({where,data})=>{Object.assign(matches(where),data);return{count:1}}
    }
  };
  const storage=new PlatformStorage(db,{providers,secrets:{}});
  const client=storage.forApplication(app);
  const put=(bytes=Buffer.from('fixture'))=>client.put(revision,scope,bytes,'png','image/png',future());
  return {revision,objects,providers,storage,client,put};
}

test('new consumer OSS and COS objects use private ACLs and signed reads without changing public or legacy objects',async()=>{
  for(const provider of ['oss','cos']){
    const {revision,objects,providers,storage,client,put}=fixture(provider);
    const writes=[],reads=[],deletes=[];
    providers.oss=()=>({
      put:async(key,_,options)=>writes.push([key,options.headers['x-oss-object-acl']]),
      signatureUrl:key=>'https://signed.example.com/'+key,
      delete:async key=>deletes.push(key)
    });
    providers.cos=()=>({
      putObject:async({Key,ACL})=>writes.push([Key,ACL]),
      getObjectUrl:({Key,Sign},cb)=>{assert.equal(Sign,true);cb(null,{Url:'https://signed.example.com/'+Key})},
      deleteObject:async({Key})=>deletes.push(Key)
    });
    providers.get=async(p,c,k,key,max)=>{reads.push([await providers.url(p,c,k,key),max]);return Buffer.from('fixture')};
    const ref=await put(),key=storage.reference(ref).objectKey;
    assert.ok(key.length<=256);assert.match(key,/\/users\/[a-f0-9]{64}\/private\//);
    assert.equal(publicObjectUrl(provider,revision.config,key),null);
    assert.deepEqual(writes,[[key,'private']]);
    const restarted=new PlatformStorage(storage.db,{providers,secrets:{}}).forApplication(app);
    assert.equal((await restarted.get(ref,scope)).toString(),'fixture');
    assert.deepEqual(reads[0],['https://signed.example.com/'+key,50*1024*1024]);
    const legacy=key.split('/private/')[0]+'/'+randomUUID()+'.png',legacyId=randomUUID();
    objects.set(legacyId,{...objects.values().next().value,id:legacyId,objectKey:legacy});
    const oldRef='storage:'+revision.id+':'+legacy;
    await client.get(oldRef,scope);
    assert.equal(reads[1][0],revision.config.privateDomain+'/'+legacy);
    const material='sites/public/shared/materials/asset.webp';
    await providers.put(provider,revision.config,{},material,Buffer.from('icon'));
    assert.deepEqual(writes[1],[material,'public-read']);
    assert.equal(publicObjectUrl(provider,revision.config,material),revision.config.privateDomain+'/'+material);
    await client.remove(ref,scope);await client.remove(ref,scope);await client.remove(oldRef,scope);
    assert.deepEqual(deletes,[key,legacy]);
    await assert.rejects(client.get(ref,scope),/STORAGE_OBJECT_EXPIRED/);
  }
});

test('consumer files fail closed on public or unverifiable Qiniu buckets before upload, with no delete or local fallback',async()=>{
  const {providers,revision,objects,put}=fixture('qiniu');
  let queries=0,removed=0;
  providers.remove=async()=>{removed++};
  providers.qiniu=()=>({manager:{
    getBucketInfo:async()=>{queries++;if(queries===3)throw Error('timeout');return {ok:()=>queries!==2,data:{private:0}}},
    privateDownloadUrl:(domain,key)=>domain+'/'+key+'?signed=1'
  }});
  for(let n=0;n<3;n++)await assert.rejects(put(),{code:'STORAGE_PRIVATE_REQUIRED'});
  assert.equal(queries,3);assert.equal(removed,0);
  const rows=[...objects.values()];assert.ok(rows.every(row=>row.deletedAt));
  assert.match(await providers.url('qiniu',revision.config,{},rows[0].objectKey),/\?signed=1$/);
});

test('application reads honor the original configured byte limit, including uploads above 20 MiB',async()=>{
  const {providers,put,client}=fixture('local');
  const size=1024*1024,files=new Map(),limits=[];
  providers.put=async(_p,_c,_k,key,bytes)=>files.set(key,bytes);
  providers.get=async(_p,_c,_k,key,max=20*size)=>{
    limits.push(max);if(files.get(key).length>max)throw Error('OBJECT_TOO_LARGE');
    return files.get(key);
  };
  const data=Buffer.alloc(50*size+1);
  for(const length of [20*size+1,50*size]){
    const ref=await put(data.subarray(0,length));
    assert.equal((await client.get(ref,scope)).length,length);
  }
  assert.deepEqual(limits,[50*size,50*size]);
  await assert.rejects(put(data),{code:'STORAGE_FILE_SIZE'});assert.equal(files.size,2);
});
