import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { createSSRApp } from 'vue';
import { renderToString } from 'vue/server-renderer';

test('用户详情允许应用省略概况，已有指标和字段仍可独立展示', async () => {
  const source = await readFile(new URL('../app/pages/tenant/users.vue', import.meta.url), 'utf8');
  const heading = source.indexOf('>应用概况<');
  const start = source.lastIndexOf('<section', heading);
  const end = source.indexOf('</section>', heading);
  assert.ok(start >= 0 && heading > start && end > heading);
  const template = source.slice(start, end + '</section>'.length);
  const render = detail => renderToString(createSSRApp({ template, setup: () => ({ detail }) }));

  for (const detail of [{}, { metrics: [], fields: [] }, { metrics: null, fields: null }]) {
    assert.doesNotMatch(await render(detail), /应用概况/);
  }
  const metrics = [{ label: '提交次数', value: '12' }];
  const fields = [{ label: '偏好', value: '原图' }];
  assert.match(await render({ metrics }), /应用概况.*提交次数.*12/s);
  assert.match(await render({ fields }), /应用概况.*偏好.*原图/s);
  assert.match(await render({ metrics, fields }), /提交次数.*偏好/s);
});
