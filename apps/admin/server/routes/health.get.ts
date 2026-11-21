export default defineEventHandler(event=>proxyRequest(event,String(useRuntimeConfig().apiInternalBase).replace(/\/api\/v1\/?$/,'')+'/health'))
