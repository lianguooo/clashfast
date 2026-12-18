import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
const payload = resolve('dist');
const candidate = { name: 'Profile 1', port: 19641 };
const good = {
  version: 2,
  ready: true,
  systemPort: 19640,
  entries: [{ ...candidate, smartPort: 29641 }],
};
const offline = { ...good, ready: false, systemPort: null, entries: [] };
const rules = JSON.parse(readFileSync(join(payload, 'extension', 'guard.json'), 'utf8'));
const manifest = JSON.parse(readFileSync(join(payload, 'extension', 'manifest.json'), 'utf8'));
test('static cold-start rules cover navigation, sockets and subresources while allowing LAN only', () => {
  assert.ok(manifest.permissions.includes('declarativeNetRequest'));
  assert.deepEqual(manifest.declarative_net_request.rule_resources, [
    { id: 'guard', enabled: true, path: 'guard.json' },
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

test('packaged worker starts protected, restores only a verified binding and never clears proxy', async () => {
  let view = good,
    handle,
    permit = false,
    enabled = true,
    portConflict = false,
    catalogChecks = 0,
    failStorage = false;
  const events = {},
    writes = [];
  const event = (k) => ({
    addListener(f) {
      events[k] = f;
    },
  });
  const pref = (k) => ({
    levelOfControl: 'controllable_by_this_extension',
    value: null,
    onChange: event(k),
    async set({ value, scope }) {
      assert.equal(scope, 'regular_only');
      assert.notEqual(this.levelOfControl, 'controlled_by_other_extensions');
      if (k === 'proxy') {
        assert.ok(!permit, 'close gate before proxy change');
        assert.equal(value.mode, 'fixed_servers');
        assert.equal(value.rules.fallbackProxy.scheme, 'socks5');
        assert.equal(value.rules.fallbackProxy.host, '127.0.0.1');
        writes.push(value.rules.fallbackProxy.port);
        if (portConflict && writes.at(-1) !== 1) throw Error('denied');
      }
      this.levelOfControl = 'controlled_by_this_extension';
      this.value = value;
    },
    async get() {
      return { levelOfControl: this.levelOfControl, value: this.value };
    },
    async clear() {
      throw Error('must never clear');
    },
  });
  const db = { desired: { legacy: 'untouched' } },
    p = pref('proxy'),
    rtc = pref('rtc');
  const port = () => p.value?.rules.fallbackProxy.port;
  globalThis.chrome = {
    runtime: {
      id: 'test',
      getURL: (s) => 'test://' + s,
      onInstalled: event('install'),
      onStartup: event('startup'),
      onMessage: {
        addListener(f) {
          handle = f;
        },
      },
      sendNativeMessage: async () => {
        catalogChecks++;
        return typeof view === 'function' ? view() : view;
      },
    },
    storage: {
      local: {
        setAccessLevel: async () => {},
        get: async () => db,
        set: async (v) => {
          if (failStorage) throw Error('storage');
          Object.assign(db, v);
        },
        remove: async (k) => delete db[k],
      },
    },
    proxy: { settings: p },
    privacy: { network: { webRTCIPHandlingPolicy: rtc } },
    alarms: { onAlarm: event('alarm'), create: async () => {} },
    declarativeNetRequest: {
      getEnabledRulesets: async () => (enabled ? ['guard'] : []),
      getSessionRules: async () => (permit ? [{ id: 131 }] : []),
      async updateSessionRules({ removeRuleIds, addRules }) {
        assert.deepEqual(removeRuleIds, [131]);
        if (addRules.length) {
          assert.equal(addRules[0].action.type, 'allow');
          assert.ok(!addRules[0].condition.resourceTypes.includes('webtransport'));
          assert.ok(addRules[0].condition.resourceTypes.includes('main_frame'));
          const active = db.waylineV2 ?? { mode: 'global', entry: db.waylineV1 };
          assert.equal(port(), { smart: 29641, global: 19641, system: 19640 }[active.mode]);
          assert.equal(rtc.value, 'disable_non_proxied_udp');
          if (active.mode !== 'system') assert.deepEqual(active.entry, candidate);
        }
        permit = !!addRules.length;
      },
    },
  };
  await import(join(payload, 'extension/worker.js'));
  const run = (action = 'read', value) =>
    new Promise((done) =>
      handle({ action, value }, { id: 'test', url: 'test://popup.html' }, done),
    );
  const tick = () => new Promise((r) => setImmediate(r));
  const blocked = () => {
    assert.equal(port(), 1);
    assert.equal(permit, false);
  };
  assert.equal(
    handle({ action: 'release' }, { id: 'other' }, () => {}),
    false,
  );
  events.install();
  await tick();
  blocked();
  assert.equal(catalogChecks, 0);
  assert.ok((await run()).blocked);
  assert.equal(rtc.value, 'disable_non_proxied_udp');
  assert.ok(p.value.rules.bypassList.includes('192.168.0.0/16'));
  db.waylineV1 = candidate;
  assert.ok((await run()).active);
  assert.equal(port(), 19641);
  assert.ok((await run('mode', 'smart')).active);
  assert.equal(port(), 29641);
  assert.ok(!db.waylineV1);
  view = { ...good, entries: [{ ...candidate, smartPort: null }] };
  assert.ok((await run()).blocked);
  blocked();
  view = { ...good, entries: [{ ...candidate, smartPort: 29642 }] };
  assert.ok((await run()).blocked);
  blocked();
  view = good;
  assert.ok((await run()).active);
  assert.equal(port(), 29641);
  assert.ok((await run('mode', 'system')).active);
  assert.equal(port(), 19640);
  view = { ...good, systemPort: 19649 };
  assert.ok((await run()).blocked);
  blocked();
  view = offline;
  assert.ok((await run()).blocked);
  blocked();
  view = { ...good, entries: [] };
  assert.ok((await run()).active);
  assert.equal(port(), 19640);
  view = good;
  assert.ok((await run('mode', 'global')).active);
  assert.equal(port(), 19641);
  assert.ok((await run('bind', { ...candidate, port: 19642 })).error);
  blocked();
  assert.ok((await run('bind', candidate)).active);
  assert.ok(permit);
  const count = writes.length;
  assert.ok((await run()).active);
  assert.equal(writes.length, count);
  view = offline;
  events.alarm({ name: 'wayline-check' });
  await tick();
  blocked();
  view = { ...good, entries: [{ ...candidate, name: 'another' }] };
  assert.ok((await run()).blocked);
  blocked();
  view = { ...good, entries: [{ ...candidate, port: 19642 }] };
  assert.ok((await run()).blocked);
  blocked();
  view = good;
  events.startup();
  await tick();
  assert.ok(permit);
  permit = false;
  p.value = null;
  p.levelOfControl = 'controllable_by_this_extension';
  events.startup();
  await tick();
  assert.ok(permit);
  assert.equal(port(), 19641);
  view = () => {
    throw Error('native offline');
  };
  assert.ok((await run()).blocked);
  blocked();
  view = good;
  assert.ok((await run()).active);
  p.levelOfControl = 'controlled_by_other_extensions';
  events.proxy(p);
  await tick();
  assert.equal(permit, false);
  assert.equal((await run()).editable, false);
  p.levelOfControl = 'controllable_by_this_extension';
  events.proxy(p);
  await tick();
  assert.ok(permit);
  assert.ok((await run('release')).blocked);
  blocked();
  events.startup();
  await tick();
  blocked();
  assert.deepEqual(db.desired, { legacy: 'untouched' });
  assert.equal(db.waylineV2.enabled, false);
  let calls = 0;
  view = () => (++calls === 1 ? good : offline);
  assert.ok((await run('bind', candidate)).error);
  blocked();
  view = good;
  portConflict = true;
  assert.ok((await run('bind', candidate)).error);
  blocked();
  portConflict = false;
  failStorage = true;
  assert.ok((await run('bind', candidate)).error);
  blocked();
  failStorage = false;
  enabled = false;
  assert.ok((await run('bind', candidate)).error);
  blocked();
  enabled = true;
  await Promise.all([run('bind', candidate), run('release')]);
  blocked();
  assert.deepEqual(db.desired, { legacy: 'untouched' });
  assert.equal(db.waylineV2.enabled, false);
});

// Separate extension globals, storage and proxy settings. Use the real packaged
// worker and native message transport, never a live Chrome profile.
import { once } from 'node:events';
import { Worker } from 'node:worker_threads';
test('three independent workers keep their modes across outage, recovery and manual stop', async () => {
  const table = good;
  let state = table;
  const workers = [];
  const fixed = { name: table.entries[0].name, port: table.entries[0].port };
  const code = `
 const {parentPort,workerData:{payload,old}}=require('node:worker_threads');
 let state;
 const event={addListener(){}};
 const db=old?{waylineV1:old}:{};
 const pref=()=>({onChange:event,levelOfControl:'controllable_by_this_extension',
  async get(){return {value:this.value,levelOfControl:this.levelOfControl}},
  async set(v){this.value=v.value;this.levelOfControl='controlled_by_this_extension'}});
 const p=pref(),rtc=pref();let permit=[],handle;
 globalThis.chrome={
  runtime:{id:'self',getURL:x=>'test://'+x,onInstalled:event,onStartup:event,
   onMessage:{addListener:f=>handle=f},sendNativeMessage:async(host,msg)=>{
    if(host!=='app.wayline.verge.chrome'||msg.op!=='entriesV2') throw Error('contract');
    return state;
   }},
  storage:{local:{get:async()=>db,set:async v=>Object.assign(db,v),remove:async k=>delete db[k],setAccessLevel:async()=>{}}},
  proxy:{settings:p},privacy:{network:{webRTCIPHandlingPolicy:rtc}},alarms:{onAlarm:event},
  declarativeNetRequest:{getEnabledRulesets:async()=>['guard'],getSessionRules:async()=>permit,
    updateSessionRules:async v=>{permit=v.addRules}}};
 import(payload+'/extension/worker.js').then(()=>parentPort.on('message',({msg, catalog})=>{
   state=catalog;handle(msg,{id:'self',url:'test://popup.html'},view=>parentPort.postMessage(
    [view.mode,view.active,permit.length,p.value?.rules?.fallbackProxy?.port]));
 }));
 `;
  try {
    for (let i = 0; i < 3; i++)
      workers.push(
        new Worker(code, {
          eval: true,
          workerData: { payload, old: i === 0 ? fixed : null },
        }),
      );
    const ask = async (i, action = 'read', value = undefined) => {
      const reply = once(workers[i], 'message', { signal: AbortSignal.timeout(15000) });
      workers[i].postMessage({msg:{action,value},catalog:state});
      return (await reply)[0];
    };
    const snapshot = () => Promise.all(workers.map((_, i) => ask(i)));
    assert.deepEqual(await ask(1, 'mode', 'smart'), ['smart', false, 0, 1]);
    const expected = [
      ['global', true, 1, 19641],
      ['smart', true, 1, 29641],
      ['system', true, 1, 19640],
    ];
    assert.deepEqual(
      await Promise.all([ask(0), ask(1, 'bind', fixed), ask(2, 'mode', 'system')]),
      expected,
    );
    state = offline;
    assert.deepEqual(
      await snapshot(),
      expected.map(([m]) => [m, false, 0, 1]),
    );
    state = table;
    assert.deepEqual(await snapshot(), expected);
    await ask(2, 'release');
    assert.deepEqual(await snapshot(), [expected[0], expected[1], ['system', false, 0, 1]]);
  } finally {
    await Promise.all(workers.map((w) => w.terminate()));
  }
});
