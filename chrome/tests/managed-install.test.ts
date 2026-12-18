import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';

const manifest = JSON.parse(readFileSync('apps/extension/public/manifest.json', 'utf8'));
const host = 'app.wayline.verge.chrome';

test('clashfastplugin keeps its signed-in profile identity across upgrades', () => {
  const id = [
    ...createHash('sha256').update(Buffer.from(manifest.key, 'base64')).digest('hex').slice(0, 32),
  ]
    .map((n) => String.fromCharCode(97 + parseInt(n, 16)))
    .join('');
  assert.equal(id, readFileSync('extension-id.txt', 'utf8').trim());
  assert.equal(manifest.name, 'clashfastplugin');
  assert.equal(manifest.action.default_title, manifest.name);
  assert.equal(manifest.version, JSON.parse(readFileSync('package.json', 'utf8')).version);
  for (const suffix of ['command', 'ps1']) {
    const setup = readFileSync('install/install.' + suffix, 'utf8');
    assert.ok(setup.includes(host));
    assert.ok(setup.includes('chrome-extension://' + id + '/'));
  }
});

test('managed Mac integration serializes, reuses, upgrades and removes only owned files', {
  skip: process.platform !== 'darwin' || process.geteuid?.() === 0,
}, async (t) => {
  // The only installed files are in this throwaway HOME. The signed binary
  // stands in for the host and is never executed. Chrome is not started.
  const sandbox = mkdtempSync(join(process.cwd(), '.install-test-'));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  const home = join(sandbox, 'home "user"');
  const bundle = join(sandbox, 'extension');
  const support = join(home, 'Library/Application Support');
  const root = join(support, host);
  const target = join(root, 'clashfastplugin');
  const worker = join(target, 'worker.js');
  const bin = join(root, 'wv-host');
  const native = join(support, 'Google/Chrome/NativeMessagingHosts', host + '.json');
  mkdirSync(home);
  mkdirSync(bundle);
  for (const name of ['install.command', 'uninstall.command']) {
    copyFileSync(join('install', name), join(sandbox, name));
  }
  copyFileSync('/usr/bin/true', join(sandbox, 'wv-host'));
  writeFileSync(join(bundle, 'manifest.json'), JSON.stringify(manifest));
  for (const file of ['guard.json', 'popup.html', 'options.html', 'worker.js']) {
    writeFileSync(join(bundle, file), 'first');
  }
  const run = (action = 'install') =>
    promisify(execFile)('/bin/zsh', ['-f', join(sandbox, action + '.command')], {
      env: { HOME: home, PATH: '/usr/bin:/bin' },
    });
  await Promise.all([run(), run()]);
  const stamps = () => [native, worker, bin].map((f) => statSync(f, { bigint: true }).mtimeNs);
  const before = stamps();
  await run();
  assert.deepEqual(stamps(), before);
  assert.equal(JSON.parse(readFileSync(native, 'utf8')).path, bin);

  // Fail at the final registration move, after changing the extension.
  // The earlier installed tree and receipt must roll back together.
  const current = readFileSync(native, 'utf8');
  const prior = JSON.stringify({ ...JSON.parse(current), description: 'prior release' });
  writeFileSync(native, prior);
  writeFileSync(join(bundle, 'worker.js'), 'second');
  chmodSync(dirname(native), 0o500);
  try {
    await assert.rejects(run());
    assert.equal(readFileSync(native, 'utf8'), prior);
    assert.equal(readFileSync(worker, 'utf8'), 'first');
  } finally {
    chmodSync(dirname(native), 0o700);
  }
  writeFileSync(native, current);
  const priorStamp = stamps()[0];
  await run();
  assert.equal(readFileSync(worker, 'utf8'), 'second');
  assert.equal(stamps()[0], priorStamp);
  assert.equal(stamps()[2], before[2]);

  const unexpected = join(target, 'notes.txt');
  writeFileSync(unexpected, 'preserve');
  await assert.rejects(run());
  await assert.rejects(run('uninstall'));
  assert.equal(readFileSync(unexpected, 'utf8'), 'preserve');
  unlinkSync(unexpected);
  unlinkSync(worker);
  symlinkSync(join(bundle, 'worker.js'), worker);
  await assert.rejects(run());
  unlinkSync(worker);
  writeFileSync(worker, 'modified');
  await assert.rejects(run());
  writeFileSync(worker, 'second');
  unlinkSync(bin);
  await run();
  assert.ok(existsSync(bin));
  await run('uninstall');
  await run('uninstall');
  for (const path of [bin, target, native]) assert.equal(existsSync(path), false);
});
