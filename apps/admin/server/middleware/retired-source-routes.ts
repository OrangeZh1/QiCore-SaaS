const retiredPages=new Set(['/admin/updates','/admin/authorization-preview']);

export default defineEventHandler(event=>{
  const path=getRequestURL(event).pathname.replace(/\/+$/,'');
  if(path==='/install'||path.startsWith('/install/')||retiredPages.has(path)){
    throw createError({statusCode:404,statusMessage:'Not Found'});
  }
});
