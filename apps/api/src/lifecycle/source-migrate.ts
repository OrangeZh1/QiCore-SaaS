import {readFile} from 'node:fs/promises';
import {configureSourceComponents} from '../applications/source-catalog.js';

if(!process.env.QICORE_SOURCE_CATALOG)throw Error('QICORE_SOURCE_CATALOG_REQUIRED');
const {version}=JSON.parse(await readFile(new URL('../../package.json',import.meta.url),'utf8'));
const components=await configureSourceComponents(version,true);
console.log(`已核验 ${Object.keys(components).length} 个本地组件的增量迁移。`);
