import {application} from '../applications/registry.mjs';

// Public presentation data only. The caller must first verify the tenant's application binding.
export async function applicationDecorationContent(db,identity){
 const app=application(identity.applicationKey),adapter=app.decoration;
 const content=adapter?.publicContent?await adapter.publicContent(db,{tenantId:identity.tenantId,applicationKey:identity.applicationKey}):{components:[],targets:[]};
 // Runtime capabilities apply equally to guests and signed-in users, never to saved drafts.
 return{...content,clientAccess:app.builtInRecharge===false?{builtInRecharge:false}:{}};
}
