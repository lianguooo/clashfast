import {
  bypassList,
  lease,
  nodePage,
  profile,
  request,
  type Binding,
  type Directory,
  type Profile,
  type Request,
  type View,
} from '../../packages/wayline.ts';
import guard from './public/guard.json';
import { HOST } from '../../packages/contracts.ts';
const proxy = chrome.proxy.settings,
  rtc = chrome.privacy.network.webRTCIPHandlingPolicy;
type Setting<T> = chrome.types.ChromeSetting<T>;
type Snapshot<T = unknown> = chrome.types.ChromeSettingGetResult<T>;
const scope = 'regular_only' as const;
const owns = (s: Snapshot) => s.levelOfControl === 'controlled_by_this_extension';
const writable = (s: Snapshot) => owns(s) || s.levelOfControl === 'controllable_by_this_extension';
const read = <T>(s: Setting<T>) => s.get({ incognito: false });
const write = <T>(s: Setting<T>, value: T) => s.set({ scope, value });
const target = (port: number): chrome.proxy.ProxyConfig => ({
  mode: 'fixed_servers',
  rules: { fallbackProxy: { scheme: 'socks5', host: '127.0.0.1', port }, bypassList },
});
const points = (s: Snapshot<chrome.proxy.ProxyConfig>, port: number) => {
  const p = s.value?.rules?.fallbackProxy;
  return (
    owns(s) &&
    s.value?.mode === 'fixed_servers' &&
    !s.value.rules?.singleProxy &&
    !s.value.rules?.proxyForHttp &&
    !s.value.rules?.proxyForHttps &&
    !s.value.rules?.proxyForFtp &&
    p?.host === '127.0.0.1' &&
    p.scheme === 'socks5' &&
    p.port === port &&
    JSON.stringify(s.value.rules?.bypassList) === JSON.stringify(bypassList)
  );
};
const protectedRtc = (s: Snapshot) => owns(s) && s.value === 'disable_non_proxied_udp';
const key = 'clashfastplugin.profile.v3';
const alarm = 'clashfastplugin.lease.v3';
const conflict = '代理或 WebRTC 设置由其他扩展或管理策略控制。';
const unavailable = '无法读取节点，请启动 clashfast 并检查本机服务。';
const prefs = () => Promise.all([read(proxy), read(rtc)]);
const dnr = chrome.declarativeNetRequest;
type Rule = chrome.declarativeNetRequest.Rule;

// Dynamic blocks survive a browser restart, but only exist for a profile
// explicitly connected by its user. The exception expires with the session.
const blocks = guard.map((r) => ({ ...r, id: r.id + 300 })) as Rule[];
const blockIds = blocks.map((r) => r.id);
const permit: Rule = {
  id: 131,
  priority: 3,
  action: { type: 'allow' as chrome.declarativeNetRequest.RuleActionType },
  condition: {
    regexFilter: guard[0].condition.regexFilter,
    resourceTypes: guard[0].condition.resourceTypes.filter(
      (t) => t !== 'webtransport',
    ) as chrome.declarativeNetRequest.ResourceType[],
  },
};
function matches(a: Rule | undefined, b: Rule) {
  return (
    a?.id === b.id &&
    a.priority === b.priority &&
    a.action.type === b.action.type &&
    a.condition.regexFilter === b.condition.regexFilter &&
    [...(a.condition.resourceTypes ?? [])].sort().join() ===
      [...(b.condition.resourceTypes ?? [])].sort().join()
  );
}
async function guarded() {
  const active = await dnr.getDynamicRules();
  return blocks.every((r) =>
    matches(
      active.find((item) => item.id === r.id),
      r,
    ),
  );
}
const exception = async () => (await dnr.getSessionRules()).find((r) => r.id === permit.id);
async function revoke() {
  if (await exception()) await dnr.updateSessionRules({ removeRuleIds: [permit.id] });
}
async function seal() {
  await revoke();
  if (!(await guarded()))
    await dnr.updateDynamicRules({ removeRuleIds: blockIds, addRules: blocks });
  if (!(await guarded()) || (await exception())) throw Error('guard');
}
async function unseal() {
  await revoke();
  if ((await dnr.getDynamicRules()).some((r) => blockIds.includes(r.id)))
    await dnr.updateDynamicRules({ removeRuleIds: blockIds });
  if ((await dnr.getEnabledRulesets()).includes('guard'))
    await dnr.updateEnabledRulesets({ disableRulesetIds: ['guard'] });
  if (
    (await exception()) ||
    (await dnr.getDynamicRules()).some((r) => blockIds.includes(r.id)) ||
    (await dnr.getEnabledRulesets()).includes('guard')
  )
    throw Error('guard');
}

async function load(release = false): Promise<Profile> {
  const raw = (await chrome.storage.local.get(key))[key];
  if (raw === undefined) return { mode: 'global', binding: null, releasing: false };
  const result = profile.safeParse(raw);
  if (result.success) return result.data;
  // An invalid record never authorizes takeover. A manual stop may always
  // clean up this extension's layers, even after a failed storage write.
  if (release) return { mode: 'global', binding: null, releasing: true };
  throw Error('storage');
}
async function save(next: Profile) {
  const value = profile.parse(next);
  await chrome.storage.local.set({ [key]: value });
  if (JSON.stringify(await load()) !== JSON.stringify(value)) throw Error('storage');
}
const empty: Directory = { ready: false, revision: '', nodes: [] };
async function discover(): Promise<Directory> {
  const ids = new Set<string>();
  const result: Directory = { ready: true, revision: '', nodes: [] };
  try {
    // Discard the whole list on reload or malformed/incomplete pagination.
    for (let page = 0; page < 256; page++) {
      const r = nodePage.parse(
        await chrome.runtime.sendNativeMessage(HOST, { op: 'nodesV3', page }),
      );
      if (!r.ready || (page > 0 && (!r.nodes.length || r.revision !== result.revision)))
        return empty;
      result.revision = r.revision;
      for (const n of r.nodes) {
        if (ids.has(n.id)) return empty;
        ids.add(n.id);
        result.nodes.push(n);
      }
      if (!r.more) return result;
    }
  } catch {
    /* Offline, malformed, or the native host is unavailable. */
  }
  return empty;
}
async function renew(b: Binding) {
  try {
    const answer = await chrome.runtime.sendNativeMessage(HOST, {
      op: 'bindV3',
      mode: b.mode,
      id: b.node?.id ?? '',
    });
    return lease.parse(answer).port;
  } catch {
    return null;
  }
}

let monitoring = false;
let ownershipChange = 0;
async function disconnect(state: Profile, checkRules = false) {
  monitoring = false;
  const expected = state.binding !== null || state.releasing;
  const result: Profile = { mode: state.mode, binding: null, releasing: false };
  // Record the user's stop intent before removing protection. If interrupted,
  // the next startup will finish releasing instead of reconnecting the node.
  if (state.binding) await save({ ...result, releasing: true });
  const [p, r] = await prefs();
  // ChromeSetting.clear removes only this extension's layer, including a
  // shadowed layer from an old version. Never copy a previous effective value.
  if (expected || owns(p)) await proxy.clear({ scope });
  if (expected || owns(r)) await rtc.clear({ scope });
  if ((await prefs()).some(owns)) throw Error('release');
  if (expected || checkRules || owns(p) || owns(r)) await unseal();
  if (expected) {
    await chrome.alarms.clear(alarm);
    await save(result);
  }
  return result;
}

async function lock() {
  // Keep one defense even if the other API is unavailable.
  const blocked = await seal().then(
    () => true,
    () => false,
  );
  {
    const [p, r] = await prefs();
    await Promise.allSettled([
      writable(p) && !points(p, 1) ? write(proxy, target(1)) : undefined,
      writable(r) && !protectedRtc(r) ? write(rtc, 'disable_non_proxied_udp') : undefined,
    ]);
  }
  const [p, r] = await prefs();
  return {
    blocked,
    protected: points(p, 1) && protectedRtc(r),
    editable: writable(p) && writable(r),
  };
}
async function confirmed(port: number) {
  const [p, r] = await prefs();
  return (
    points(p, port) && protectedRtc(r) && (await guarded()) && matches(await exception(), permit)
  );
}
type Status = Pick<View, 'active' | 'blocked' | 'editable' | 'issue'>;
async function protect(issue: string): Promise<Status> {
  const result = await lock();
  return {
    active: false,
    blocked: result.blocked,
    editable: result.editable,
    issue: !result.blocked
      ? '无法确认公网拦截，请暂停浏览并检查扩展权限。'
      : !result.editable
        ? conflict
        : !result.protected
          ? '浏览器保护设置未确认，请检查扩展权限。'
          : issue,
  };
}

async function reconcile(state: Profile, initial?: number): Promise<Status> {
  const b = state.binding!;
  monitoring = true;
  const epoch = ownershipChange;
  try {
    const port = initial ?? (await renew(b));
    if (!port) return await protect('连接不可用，等待原节点或系统分流恢复。');
    if (b.port !== port || !(await confirmed(port))) {
      const closed = await lock();
      if (!closed.blocked || !closed.protected) throw Error('guard');
      await write(proxy, target(port));
      const [p, r] = await prefs();
      if (!points(p, port) || !protectedRtc(r) || (await renew(b)) !== port) throw Error('stale');
      if (b.port !== port) {
        await save({ ...state, binding: { ...b, port } });
        b.port = port;
      }
      const [effective, privacy] = await prefs();
      if (
        !points(effective, port) ||
        !protectedRtc(privacy) ||
        epoch !== ownershipChange ||
        !(await guarded())
      )
        throw Error('ownership');
      await dnr.updateSessionRules({ removeRuleIds: [permit.id], addRules: [permit] });
    }
    if (!(await confirmed(port)) || epoch !== ownershipChange) throw Error('unconfirmed');
    return { active: true, blocked: false, editable: true, issue: '' };
  } catch {
    return protect('连接状态未确认，请刷新或断开后重新选择。');
  }
}

type Job = Request | { action: 'watch' | 'startup' };
async function handle(job: Job): Promise<View | undefined> {
  let state = await load(job.action === 'release');
  if (state.releasing || job.action === 'release') state = await disconnect(state);
  else if (!state.binding && (job.action === 'startup' || job.action === 'read')) {
    // Chrome can retain this extension's proxy and WebRTC layers across an
    // unpacked directory replacement without reporting an "update" event.
    // No V3 binding means no takeover, even when the desktop is offline.
    await disconnect(state, true);
  }
  if (job.action === 'watch' || job.action === 'startup') {
    if (state.binding) {
      monitoring = true;
      if (job.action !== 'watch') await chrome.alarms.create(alarm, { periodInMinutes: 0.5 });
      await reconcile(state);
    } else if (job.action === 'startup') {
      await chrome.alarms.clear('wayline-check');
    }
    return;
  }
  if (job.action === 'mode' && job.value !== state.mode) {
    state = { ...state, mode: job.value };
    await save(state);
  }
  const directory = await discover();
  const canSet = (await prefs()).every(writable);
  let issue = '';
  let port: number | undefined;
  if (job.action === 'bind') {
    const { id, mode } = job.value;
    const node = directory.nodes.find((n) => n.id === id) ?? null;
    if (!canSet) issue = conflict;
    else if (!directory.ready) issue = unavailable;
    else if (mode !== 'system' && !node) issue = '节点已变化，请重新选择。';
    else {
      const binding = { mode, node, port: null };
      const candidate = await renew(binding);
      if (!candidate) issue = '无法连接所选节点或系统分流，请刷新后重试。';
      else {
        // Only this branch can create a new binding.
        await chrome.alarms.create(alarm, { periodInMinutes: 0.5 });
        state = { mode, binding, releasing: false };
        await save(state);
        port = candidate;
      }
    }
  }
  const status = state.binding
    ? await reconcile(state, port)
    : { active: false, blocked: false, editable: canSet, issue: canSet ? '' : conflict };
  return {
    ...directory,
    ...status,
    version: 3,
    mode: state.mode,
    enabled: !!state.binding,
    activeMode: state.binding?.mode ?? null,
    current: state.binding?.node ?? null,
    port: status.active ? state.binding!.port : null,
    issue: status.issue || issue || (directory.ready ? '' : unavailable),
  };
}

let tail: Promise<unknown> = Promise.resolve();
function queue(job: Job) {
  const task = async () => {
    try {
      return await handle(job);
    } catch {
      // An error on a passive profile must never take control of its network.
      if (monitoring) await lock().catch(() => {});
      return { version: 3, error: '未能确认浏览器设置，请检查扩展权限并刷新。' };
    }
  };
  const next = tail.then(task, task);
  tail = next;
  return next;
}
chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (
    sender.id !== chrome.runtime.id ||
    !['popup.html', 'options.html'].some((p) => sender.url === chrome.runtime.getURL(p))
  )
    return false;
  const parsed = request.safeParse(msg);
  if (!parsed.success) return false;
  void queue(parsed.data).then(respond);
  return true;
});
function start() {
  void chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(() => {});
  void queue({ action: 'startup' });
}
chrome.runtime.onInstalled.addListener(start);
chrome.runtime.onStartup.addListener(start);
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === alarm) void queue({ action: 'watch' });
});
for (const setting of [proxy, rtc]) {
  setting.onChange.addListener((event) => {
    if (event.levelOfControl === 'controlled_by_this_extension' || event.incognitoSpecific) return;
    ownershipChange++;
    // A suspended worker can wake on this very event. Consult the saved
    // binding before waiting for the next native response in that case.
    void (monitoring ? revoke() : load().then((s) => (s.binding ? revoke() : undefined))).catch(
      () => {},
    );
    void queue({ action: 'watch' });
  });
}
