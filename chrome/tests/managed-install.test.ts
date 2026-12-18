import test, { type TestContext } from 'node:test';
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
  renameSync,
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
    assert.ok(setup.includes(suffix === 'ps1' ? 'clashfast-host.exe' : 'clashfast-host'));
    assert.ok(setup.includes('chrome-extension://' + id + '/'));
  }
});

const macUser = { skip: process.platform !== 'darwin' || process.geteuid?.() === 0 };

function isolatedMac(t: TestContext) {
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
  const bin = join(root, 'clashfast-host');
  const native = join(support, 'Google/Chrome/NativeMessagingHosts', host + '.json');
  mkdirSync(home);
  mkdirSync(bundle);
  for (const name of ['install.command', 'uninstall.command']) {
    copyFileSync(join('install', name), join(sandbox, name));
  }
  copyFileSync('/usr/bin/true', join(sandbox, 'clashfast-host'));
  writeFileSync(join(bundle, 'manifest.json'), JSON.stringify(manifest));
  for (const file of ['guard.json', 'popup.html', 'options.html', 'worker.js']) {
    writeFileSync(join(bundle, file), 'first');
  }
  const run = (action = 'install') =>
    promisify(execFile)('/bin/zsh', ['-f', join(sandbox, action + '.command')], {
      env: { HOME: home, PATH: '/usr/bin:/bin' },
    });
  return { sandbox, bundle, root, target, worker, bin, native, run };
}

test(
  'managed Mac integration serializes, reuses, upgrades and removes only owned files',
  macUser,
  async (t) => {
    const { bundle, target, worker, bin, native, run } = isolatedMac(t);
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
  },
);

// Reuse the genuine v1 receipt generated from the signed test host. Only its
// basename and the registered executable path differed in 2.8.0.
async function previousMac(t: TestContext) {
  const fixture = isolatedMac(t);
  const { root, bin, native, run } = fixture;
  await run();
  const previous = join(root, 'wv-host');
  const receipt = join(root, '.clashfastplugin-v1');
  renameSync(bin, previous);
  const registration = { ...JSON.parse(readFileSync(native, 'utf8')), path: previous };
  writeFileSync(native, JSON.stringify(registration));
  return { ...fixture, previous, receipt, registration };
}

test('Mac migrates a v1 host even when the signed binary is unchanged', macUser, async (t) => {
  const { bin, previous, receipt, registration, native, run } = await previousMac(t);
  const before = readFileSync(receipt);
  const original = readFileSync(previous);
  await Promise.all([run(), run()]);
  assert.equal(existsSync(previous), false);
  assert.deepEqual(readFileSync(bin), original);
  assert.deepEqual(readFileSync(receipt), before);
  assert.deepEqual(JSON.parse(readFileSync(native, 'utf8')), { ...registration, path: bin });
  // The receipt now covers only the new name. Never remove an unrelated file
  // subsequently placed under the former basename.
  writeFileSync(previous, 'unrelated');
  await run();
  await run('uninstall');
  assert.equal(readFileSync(previous, 'utf8'), 'unrelated');
  assert.equal(existsSync(bin), false);
});

test(
  'Mac refuses migration over unowned targets and modified or linked legacy binaries',
  macUser,
  async (t) => {
    const { bin, previous, native, run, registration } = await previousMac(t);
    writeFileSync(bin, 'unrelated');
    await assert.rejects(run());
    assert.equal(readFileSync(bin, 'utf8'), 'unrelated');
    unlinkSync(bin);
    symlinkSync(previous, bin);
    await assert.rejects(run());
    unlinkSync(bin);
    writeFileSync(previous, 'changed');
    await assert.rejects(run());
    await assert.rejects(run('uninstall'));
    assert.equal(readFileSync(previous, 'utf8'), 'changed');
    unlinkSync(previous);
    symlinkSync('/usr/bin/true', previous);
    await assert.rejects(run());
    assert.deepEqual(JSON.parse(readFileSync(native, 'utf8')), registration);
    assert.equal(existsSync(bin), false);
  },
);

test(
  'Mac restores the 2.8.0 registration and all owned files when migration fails, then retries',
  macUser,
  async (t) => {
    const { sandbox, bundle, worker, bin, previous, native, receipt, registration, run } =
      await previousMac(t);
    const snapshot = () => [previous, worker, receipt, native].map((f) => readFileSync(f));
    const before = snapshot();
    copyFileSync('/usr/bin/false', join(sandbox, 'clashfast-host'));
    writeFileSync(join(bundle, 'worker.js'), 'new');
    chmodSync(dirname(native), 0o500);
    try {
      await assert.rejects(run());
      assert.deepEqual(snapshot(), before);
      assert.equal(existsSync(bin), false);
    } finally {
      chmodSync(dirname(native), 0o700);
    }
    await run();
    assert.equal(existsSync(previous), false);
    assert.deepEqual(readFileSync(bin), readFileSync('/usr/bin/false'));
    assert.deepEqual(JSON.parse(readFileSync(native, 'utf8')), { ...registration, path: bin });
    assert.equal(readFileSync(worker, 'utf8'), 'new');
    await run('uninstall');
    for (const item of [previous, bin, receipt, native, worker])
      assert.equal(existsSync(item), false);
  },
);
