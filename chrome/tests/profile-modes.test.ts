import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSSRApp, h } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { compileScript, parse } from 'vue/compiler-sfc';
import { build } from 'esbuild';

test('each profile mode renders one selected tab and blocks input when busy', async () => {
  const filename = 'apps/extension/ProfileModes.vue';
  const { descriptor, errors } = parse(readFileSync(filename, 'utf8'), { filename });
  assert.deepEqual(errors, []);
  const { content } = compileScript(descriptor, { id: 'profile', inlineTemplate: true });
  const result = await build({
    stdin: { contents: content, loader: 'ts', resolveDir: process.cwd() },
    format: 'esm',
    platform: 'node',
    bundle: true,
    write: false,
    external: ['vue'],
  });
  const js = result.outputFiles[0].text.replaceAll(
    '"vue"',
    JSON.stringify(import.meta.resolve('vue')),
  );
  const { default: modes } = await import(
    'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
  );
  for (const [value, name] of [
    ['global', '全局代理'],
    ['smart', '智能分流'],
    ['system', '跟随系统'],
  ]) {
    for (const disabled of [true, false]) {
      const html = await renderToString(
        createSSRApp({ render: () => h(modes, { value, disabled }) }),
      );
      assert.equal(html.match(/aria-pressed="true"/g)?.length, 1);
      assert.match(html, new RegExp('aria-pressed="true"[^>]*>' + name));
      assert.equal((html.match(/ disabled/g) || []).length, disabled ? 3 : 0);
    }
  }
});
