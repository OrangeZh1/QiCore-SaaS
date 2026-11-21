export function assertSourceDeployment(env=process.env) {
  const commercialKeys=['QICORE_PRODUCT','QICORE_COMPONENTS','NATIVE_STATE_PATH','UPDATER_SOCKET'];
  if(commercialKeys.some(key=>env[key]))throw Error('SOURCE_EDITION_REQUIRES_OWN_DEPLOYMENT');
}
