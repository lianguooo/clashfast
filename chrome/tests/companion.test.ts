import test from 'node:test';
import { AsyncLocalStorage } from 'node:async_hooks';
import { setImmediate as settle } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
const payload = resolve('dist');
const rules = JSON.parse(readFileSync(join(payload, 'extension', 'guard.json'), 'utf8'));
const manifest = JSON.parse(readFileSync(join(payload, 'extension', 'manifest.json'), 'utf8'));
test('guard is dormant by default and its activated rules distinguish public and LAN requests', () => {
  assert.ok(manifest.permissions.includes('declarativeNetRequest'));
  assert.deepEqual(manifest.declarative_net_request.rule_resources, [
    { id: 'guard', enabled: false, path: 'guard.json' },
  ]);
  for (const type of [
    'main_frame',
    'sub_frame',
    'websocket',
    'webtransport',
    'xmlhttprequest',
    'image',
    'script',
    'other',
  ]) {
    const match = (url) =>
      rules
        .filter(
          (r) =>
            r.condition.resourceTypes.includes(type) &&
            new RegExp(r.condition.regexFilter, 'i').test(url),
        )
        .sort((a, b) => b.priority - a.priority)[0]?.action.type;
    for (const url of [
      'https://example.com/',
      'wss://example.com/x',
      'https://192.168.1.1.evil.com/',
      'http://192.168.0.1@evil.com/',
      'http://localhost:80@evil.com/',
      'https://[2001:db8::1]/',
      'https://172.32.0.1/',
      'http://8.8.8.8/',
      'https://10.0.0.1.evil/',
    ])
      assert.equal(match(url), 'block', url);
    for (const url of [
      'http://192.168.5.2:90/',
      'http://localhost/',
      'http://nas.local/',
      'http://nas/',
      'http://127.0.0.1/',
      'http://10.0.0.1/',
      'http://[::1]/',
      'http://[fd00::2]/',
      'http://172.31.255.2/',
    ])
      assert.equal(match(url), 'allow', url);
  }
});

// Run the built service worker once per mock profile. AsyncLocalStorage keeps
// Chrome API state isolated when two different profiles await IPC concurrently.
const profile = new AsyncLocalStorage();
Object.defineProperty(globalThis, 'chrome', { get: () => profile.getStore() });
const node = (n) => ({
  id: n.toString(16).padStart(64, '0'),
  name: '共享名称',
  source: 'provider-' + n,
});
const revision = 'a'.repeat(64);
const first = node(1),
  second = node(2);
const read = { action: 'read' };
const release = { action: 'release' };
const mode = (value) => ({ action: 'mode', value });
const bind = (item, desired = 'global') => ({
  action: 'bind',
  value: { mode: desired, id: item?.id ?? '' },
});
let workerId = 0;
async function createProfile() {
  const listeners = {};
  const writes = [];
  const calls = [];
  const events = (name) => ({
    addListener(fn) {
      listeners[name] = fn;
    },
  });
  const prefs = (name, base) => {
    const setting = {
      value: base,
      levelOfControl: 'controllable_by_this_extension',
      onChange: events(name),
      async get() {
        return structuredClone({ value: this.value, levelOfControl: this.levelOfControl });
      },
      async set({ scope, value }) {
        assert.equal(scope, 'regular_only');
        assert.notEqual(this.levelOfControl, 'controlled_by_other_extensions');
        assert.equal(
          state.session.length,
          0,
          'revoke the browser-session exception before a proxy change',
        );
        if (name === 'proxy') {
          const target = value.rules.fallbackProxy;
          assert.equal(target.host, '127.0.0.1');
          assert.equal(target.scheme, 'socks5');
          if (state.rejectPort === target.port) throw Error('simulated Chrome write failure');
        }
        this.levelOfControl = 'controlled_by_this_extension';
        this.value = value;
        writes.push(name + ':set');
      },
      async clear({ scope }) {
        assert.equal(scope, 'regular_only');
        writes.push(name + ':clear');
        if (this.levelOfControl === 'controlled_by_this_extension') {
          this.value = base;
          this.levelOfControl = 'controllable_by_this_extension';
        }
      },
    };
    return setting;
  };
  const base = { mode: 'pac_script', pacScript: { url: 'https://local.invalid/company.pac' } };
  const proxy = prefs('proxy', base),
    rtc = prefs('rtc', 'default_public_interface_only');
  const storage = { waylineV1: { name: 'legacy', port: 12345 }, waylineV2: { enabled: true } };
  const state = {
    nodes: [first, second],
    port: 22000,
    online: true,
    session: [],
    dynamic: [],
    legacy: false,
    ask: undefined,
    rejectPort: 0,
    failStorage: false,
    failDNR: false,
    storage,
    writes,
    calls,
    proxy,
    rtc,
    base,
    selectedPort: () => proxy.value?.rules?.fallbackProxy?.port,
  };
  const alarms = new Set();
  const api = {
    runtime: {
      id: 'fixture',
      getURL: (f) => 'chrome-extension://fixture/' + f,
      onInstalled: events('installed'),
      onStartup: events('startup'),
      onMessage: events('message'),
      async sendNativeMessage(host, body) {
        assert.equal(host, 'app.wayline.verge.chrome');
        calls.push(body);
        if (state.ask) return state.ask(body);
        if (!state.online) throw Error('offline');
        if (body.op === 'nodesV3') {
          assert.deepEqual(Object.keys(body).sort(), ['op', 'page']);
          const offset = 128 * body.page;
          return {
            version: 3,
            ready: true,
            revision,
            nodes: state.nodes.slice(offset, offset + 128),
            more: state.nodes.length > offset + 128,
          };
        }
        assert.equal(body.op, 'bindV3');
        assert.deepEqual(Object.keys(body).sort(), ['id', 'mode', 'op']);
        const n =
          body.mode === 'system' && body.id === ''
            ? 0
            : state.nodes.findIndex((item) => item.id === body.id) + 1;
        const ready = n > 0 || (body.mode === 'system' && body.id === '');
        return {
          version: 3,
          ready,
          port: ready ? state.port + n + (body.mode === 'smart' ? 100 : 0) : null,
        };
      },
    },
    privacy: { network: { webRTCIPHandlingPolicy: rtc } },
    proxy: { settings: proxy },
    storage: {
      local: {
        setAccessLevel: async () => {},
        async get(key) {
          assert.equal(key, 'clashfastplugin.profile.v3');
          return structuredClone({ [key]: storage[key] });
        },
        async set(values) {
          assert.deepEqual(Object.keys(values), ['clashfastplugin.profile.v3']);
          if (state.failStorage) throw Error('read only');
          Object.assign(storage, structuredClone(values));
        },
      },
    },
    alarms: {
      onAlarm: events('alarm'),
      async create(name, params) {
        assert.equal(params.periodInMinutes, 0.5);
        alarms.add(name);
      },
      async clear(name) {
        return alarms.delete(name);
      },
    },
    declarativeNetRequest: {
      async getEnabledRulesets() {
        return state.legacy ? ['guard'] : [];
      },
      async updateEnabledRulesets({ disableRulesetIds }) {
        assert.deepEqual(disableRulesetIds, ['guard']);
        state.legacy = false;
        writes.push('legacy');
      },
      async getSessionRules() {
        return structuredClone(state.session);
      },
      async getDynamicRules() {
        return structuredClone(state.dynamic);
      },
      async updateSessionRules({ removeRuleIds, addRules = [] }) {
        writes.push('session');
        state.session = state.session.filter((r) => !removeRuleIds.includes(r.id)).concat(addRules);
      },
      async updateDynamicRules({ removeRuleIds, addRules = [] }) {
        if (state.failDNR) throw Error('no DNR permission');
        writes.push('dynamic');
        state.dynamic = state.dynamic.filter((r) => !removeRuleIds.includes(r.id)).concat(addRules);
      },
    },
  };
  const worker = () =>
    profile.run(
      api,
      () =>
        import(
          pathToFileURL(join(payload, 'extension/worker.js')).href + '?instance=' + ++workerId
        ),
    );
  await worker();
  const sender = { id: 'fixture', url: api.runtime.getURL('popup.html') };
  const send = (msg, from = sender) =>
    profile.run(
      api,
      () =>
        new Promise((resolve) => {
          if (!listeners.message(msg, from, resolve)) resolve(false);
        }),
    );
  const emit = async (k, v = undefined) => {
    profile.run(api, () => listeners[k](v));
    await settle();
  };
  const tick = async () => {
    assert.ok(alarms.has('clashfastplugin.lease.v3'));
    await emit('alarm', { name: 'clashfastplugin.lease.v3' });
  };
  return Object.assign(state, { send, emit, tick, worker, alarms });
}

test('startup, browsing, offline, search mode and spoofed messages do not change an idle browser', async () => {
  const p = await createProfile();
  await p.emit('installed', { reason: 'install' });
  await p.emit('startup');
  await p.emit('proxy', { levelOfControl: 'controllable_by_this_extension' });
  assert.equal((await p.send(read)).enabled, false);
  for (const m of ['global', 'smart', 'system']) {
    const result = await p.send(mode(m));
    assert.equal(result.mode, m);
    assert.equal(result.enabled, false);
    assert.equal(result.blocked, false);
  }
  assert.equal(
    await p.send(bind(first), { id: 'foreign', url: 'chrome-extension://fixture/popup.html' }),
    false,
  );
  assert.equal(
    await p.send(bind(first), { id: 'fixture', url: 'chrome-extension://fixture/content.html' }),
    false,
  );
  assert.equal(await p.send({ action: 'bind', value: { name: 'legacy', port: 19640 } }), false);
  assert.equal(await p.send(bind(first, 'system')), false);
  assert.equal(await p.send(bind(null)), false);
  assert.equal((await p.send(bind(node(888)))).enabled, false);
  p.online = false;
  assert.equal((await p.send(read)).ready, false);
  assert.equal((await p.send(bind(first))).enabled, false);
  await p.send(release);
  assert.ok(p.calls.every((c) => c.op === 'nodesV3'));
  assert.equal(p.alarms.size, 0);
  assert.deepEqual(p.writes, []);
  assert.deepEqual(p.proxy.value, p.base);
  assert.equal(p.rtc.value, 'default_public_interface_only');
});

test('upgrading only releases obsolete extension-owned overrides, never legacy bindings', async () => {
  const p = await createProfile();
  p.proxy.levelOfControl = p.rtc.levelOfControl = 'controlled_by_this_extension';
  p.proxy.value = { mode: 'fixed_servers' };
  p.rtc.value = 'disable_non_proxied_udp';
  p.legacy = true;
  p.session = [{ id: 131 }];
  await p.emit('installed', { reason: 'update' });
  assert.equal(p.session.length, 0);
  assert.equal(p.legacy, false);
  assert.deepEqual(p.proxy.value, p.base);
  assert.equal(p.rtc.value, 'default_public_interface_only');
  assert.equal(p.calls.length, 0);
  assert.equal((await p.send(read)).enabled, false);
  assert.ok(!p.writes.some((v) => v.endsWith(':set')));
});

test('unpacked replacement without an update event releases stale controls even offline', async () => {
  for (const trigger of ['startup', 'read']) {
    const p = await createProfile();
    p.online = false;
    p.proxy.levelOfControl = p.rtc.levelOfControl = 'controlled_by_this_extension';
    p.proxy.value = { mode: 'fixed_servers' };
    p.rtc.value = 'disable_non_proxied_udp';
    if (trigger === 'startup') await p.emit('startup');
    else assert.equal((await p.send(read)).enabled, false);
    assert.deepEqual(p.proxy.value, p.base);
    assert.equal(p.rtc.value, 'default_public_interface_only');
    assert.deepEqual(p.writes, ['proxy:clear', 'rtc:clear']);
    assert.ok(!p.calls.some((c) => c.op === 'bindV3'));
  }
});

test('verified paginated directory never joins mixed revisions, labels or IDs', async () => {
  const p = await createProfile();
  p.nodes = Array.from({ length: 280 }, (_, i) => node(i + 1));
  const result = await p.send(read);
  assert.equal(result.nodes.length, 280);
  assert.deepEqual(
    p.calls.map((c) => c.page),
    [0, 1, 2],
  );
  const page = { version: 3, ready: true, revision, nodes: p.nodes.slice(0, 128), more: true };
  for (const invalid of [
    { revision: 'b'.repeat(64) },
    { nodes: [first] },
    { nodes: [{ ...second, name: '国'.repeat(171) }] },
    { nodes: [{ ...second, source: 'invalid\n' }] },
    { nodes: [{ ...second, secret: 'private' }] },
    { nodes: [{ ...second, id: '0' }] },
    { nodes: [{ ...second, source: 'x'.repeat(129) }] },
  ]) {
    p.ask = ({ page: index }) =>
      index === 0 ? page : { ...page, more: false, nodes: [node(129)], ...invalid };
    const view = await p.send(read);
    assert.equal(view.ready, false);
    assert.deepEqual(view.nodes, []);
  }
  assert.deepEqual(p.writes, []);
});

test('explicit connection, preview-only mode changes, system confirmation and recovery of original settings', async () => {
  const p = await createProfile();
  const connected = await p.send(bind(first));
  assert.equal(connected.active, true);
  assert.equal(connected.port, 22001);
  assert.equal(p.selectedPort(), 22001);
  assert.equal(p.rtc.value, 'disable_non_proxied_udp');
  assert.equal(p.dynamic.length, rules.length);
  assert.equal(p.session.length, 1);
  assert.ok(!p.session[0].condition.resourceTypes.includes('webtransport'));
  const before = p.writes.length;
  const pending = await p.send(mode('system'));
  assert.equal(pending.mode, 'system');
  assert.equal(pending.activeMode, 'global');
  assert.equal(pending.current.id, first.id);
  assert.equal(p.writes.length, before);
  const system = await p.send(bind(null, 'system'));
  assert.equal(system.activeMode, 'system');
  assert.equal(system.current, null);
  assert.equal(system.port, 22000);
  const released = await p.send(release);
  assert.equal(released.enabled, false);
  assert.equal(released.blocked, false);
  assert.equal(p.session.length + p.dynamic.length, 0);
  assert.deepEqual(p.proxy.value, p.base);
  assert.equal(p.rtc.value, 'default_public_interface_only');
  assert.equal(p.alarms.size, 0);
  const count = p.writes.length;
  await p.emit('startup');
  assert.equal(p.writes.length, count);
});

test('offline or missing node blocks public traffic and only the same ID can renew on a different port', async () => {
  const p = await createProfile();
  const firstView = await p.send(bind(first, 'smart'));
  assert.equal(firstView.port, 22101);
  p.calls.length = 0;
  p.online = false;
  await p.tick();
  assert.deepEqual(p.calls, [{ op: 'bindV3', id: first.id, mode: 'smart' }]);
  assert.equal(p.selectedPort(), 1);
  assert.equal(p.session.length, 0);
  assert.equal(p.dynamic.length, rules.length);
  p.online = true;
  p.nodes = [second];
  const missing = await p.send(read);
  assert.equal(missing.blocked, true);
  assert.equal(missing.active, false);
  assert.equal(missing.current.id, first.id);
  p.nodes = [second, first];
  p.port = 27000;
  await p.tick();
  assert.equal(p.selectedPort(), 27102);
  assert.equal(p.session.length, 1);
  p.session = [];
  await p.worker();
  await p.emit('startup');
  assert.equal(p.session.length, 1);
  assert.equal(p.selectedPort(), 27102);
  p.online = false;
  await p.send(release);
  assert.equal(p.dynamic.length, 0);
  assert.deepEqual(p.proxy.value, p.base);
});

test('no automatic takeover on storage, permissions or initial bind failure; partial writes stay protected', async () => {
  const p = await createProfile();
  p.failStorage = true;
  assert.ok((await p.send(bind(first))).error);
  assert.deepEqual(p.writes, []);
  p.failStorage = false;
  p.proxy.levelOfControl = 'controlled_by_other_extensions';
  assert.equal((await p.send(bind(first))).editable, false);
  assert.deepEqual(p.writes, []);
  p.proxy.levelOfControl = 'controllable_by_this_extension';
  p.ask = (q) =>
    q.op === 'nodesV3'
      ? { version: 3, ready: true, revision, more: false, nodes: [first] }
      : { version: 3, ready: true, port: 18643 };
  assert.equal((await p.send(bind(first))).enabled, false);
  assert.deepEqual(p.writes, []);
  p.ask = undefined;
  p.rejectPort = 22001;
  const failed = await p.send(bind(first));
  assert.equal(failed.blocked, true);
  assert.equal(failed.active, false);
  assert.equal(p.selectedPort(), 1);
  assert.equal(p.session.length, 0);
  p.rejectPort = 0;
  await p.tick();
  assert.equal(p.selectedPort(), 22001);
  p.proxy.levelOfControl = 'controlled_by_other_extensions';
  await p.emit('proxy', { levelOfControl: 'controlled_by_other_extensions' });
  assert.equal(p.session.length, 0);
  assert.equal(p.dynamic.length, rules.length);
});

test('three profiles can bind concurrently; queued stop cannot be undone by an old renew', async () => {
  const a = await createProfile(),
    b = await createProfile(),
    c = await createProfile();
  await Promise.all([
    a.send(bind(first)),
    b.send(bind(second, 'smart')),
    c.send(bind(null, 'system')),
  ]);
  assert.deepEqual([a.selectedPort(), b.selectedPort(), c.selectedPort()], [22001, 22102, 22000]);
  const deferred = Promise.withResolvers();
  a.ask = (q) =>
    q.op === 'bindV3'
      ? deferred.promise
      : { version: 3, ready: true, revision, more: false, nodes: [first] };
  const slow = a.send(read);
  const stopped = a.send(release);
  deferred.resolve({ version: 3, ready: true, port: 22001 });
  await Promise.all([slow, stopped]);
  assert.deepEqual(a.proxy.value, a.base);
  assert.equal(a.dynamic.length, 0);
  assert.equal(b.selectedPort(), 22102);
  assert.equal(c.selectedPort(), 22000);
});

test('DNR failure cannot report success, and a stop interrupted by Chrome resumes without reconnecting', async () => {
  const p = await createProfile();
  p.failDNR = true;
  const failed = await p.send(bind(first));
  assert.equal(failed.active, false);
  assert.equal(failed.blocked, false);
  assert.equal(p.selectedPort(), 1);
  assert.equal(p.session.length, 0);
  p.failDNR = false;
  await p.tick();
  assert.equal(p.selectedPort(), 22001);
  const normalClear = p.rtc.clear;
  p.rtc.clear = async () => {
    throw Error('pending override');
  };
  assert.ok((await p.send(release)).error);
  p.rtc.clear = normalClear;
  p.calls.length = 0;
  await p.worker();
  await p.emit('startup');
  assert.equal(p.calls.length, 0);
  assert.equal(p.rtc.value, 'default_public_interface_only');
  assert.deepEqual(p.proxy.value, p.base);
  assert.equal(p.session.length + p.dynamic.length, 0);
});

test('loss of ownership while the worker was suspended closes the exception before IPC completes', async () => {
  const p = await createProfile();
  await p.send(bind(first));
  await p.worker();
  const deferred = Promise.withResolvers();
  p.ask = () => deferred.promise;
  p.proxy.levelOfControl = 'controlled_by_other_extensions';
  await p.emit('proxy', { levelOfControl: 'controlled_by_other_extensions' });
  assert.equal(p.session.length, 0);
  assert.equal(p.dynamic.length, rules.length);
  deferred.resolve({ version: 3, ready: false, port: null });
  await settle();
  assert.equal(p.session.length, 0);
});

test('malformed storage never authorizes a connection but manual release can recover it', async () => {
  const p = await createProfile();
  await p.send(bind(first));
  p.storage['clashfastplugin.profile.v3'] = { mode: 'global', binding: { port: 9999 } };
  await p.worker();
  p.calls.length = 0;
  const invalid = await p.send(read);
  assert.equal(invalid.version, 3);
  assert.ok(invalid.error);
  assert.equal(p.calls.length, 0);
  const released = await p.send(release);
  assert.equal(released.enabled, false);
  assert.deepEqual(p.proxy.value, p.base);
  assert.equal(p.session.length + p.dynamic.length, 0);
});
