import {z} from 'zod';
import {fail} from '../core/errors.mjs';

const query=z.strictObject({
  tenantId:z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
  applicationKey:z.string().regex(/^[a-z][a-z0-9-]{1,63}$/)
});

// A single opt-in public projection. Never forward a request or impersonate a consumer.
export async function publicApplicationCatalog(input,applications,resolveRuntime){
  const parsed=query.safeParse(input);
  if(!parsed.success)fail('CATALOG_INPUT_INVALID','目录站点或应用参数不正确');
  const {tenantId,applicationKey}=parsed.data;
  const runtime=resolveRuntime(applicationKey);
  if(runtime?.key!==applicationKey||typeof runtime.publicCatalog!=='function')fail('NOT_FOUND','应用未提供公开目录',404);
  await applications.available(tenantId,applicationKey);
  const catalog=await runtime.publicCatalog({tenantId,applicationKey});
  await applications.available(tenantId,applicationKey);
  return catalog;
}
