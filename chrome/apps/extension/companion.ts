import {
  catalog,
  entry,
  choice,
  mode,
  same,
  bypassList,
  type Choice,
  type Catalog,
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
// Each ordinary Chrome profile owns its own storage.local. Never infer a
// binding from an old node name or from the order of the public catalog.
async function selected(): Promise<Choice> {
  const saved = await chrome.storage.local.get(['waylineV1', 'waylineV2']);
  if (saved.waylineV2 !== undefined) return choice.parse(saved.waylineV2);
  const old = entry.safeParse(saved.waylineV1).data;
  return { mode: 'global', entry: old ?? null, enabled: !!old, port: old?.port ?? null };
}
async function save(intent: Choice) {
  const value = choice.parse(intent);
  await chrome.storage.local.set({ waylineV2: value });
  const saved = await selected();
  if (JSON.stringify(saved) !== JSON.stringify(value)) throw Error('未能确认模式设置');
  await chrome.storage.local.remove('waylineV1');
}
type ViewCatalog = Catalog & { issue: string };
async function discover(): Promise<ViewCatalog> {
  const offline: ViewCatalog = {
    version: 2,
    ready: false,
    entries: [],
    systemPort: null,
    issue: '请启动 clashfast，检查 clashfastplugin 的本机服务',
  };
  try {
    const reply = await chrome.runtime.sendNativeMessage(HOST, { op: 'entriesV2' });
    const result = catalog.parse(reply);
    return { ...result, issue: result.ready ? '' : '请在 clashfast 中启动代理并检查浏览器入口' };
  } catch {
    return offline;
  }
}
function resolvePort(intent: Choice, table: Catalog): number | null {
  if (!table.ready || !intent.enabled) return null;
  if (intent.mode === 'system') return table.systemPort;
  const bound = intent.entry;
  const row = bound && table.entries.find((e) => same(e, bound));
  if (!row) return null;
  return intent.mode === 'smart' ? row.smartPort : row.port;
}
// A static block survives a cold start. Only this browser session may override
// it, and only for requests that can actually use the SOCKS proxy.
const dnr = chrome.declarativeNetRequest;
const permit: chrome.declarativeNetRequest.Rule = {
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
const closedPort = 1;
const allowed = async () => (await dnr.getSessionRules({ ruleIds: [permit.id] })).length === 1;
async function gate(open: boolean) {
  await dnr.updateSessionRules({ removeRuleIds: [permit.id], addRules: open ? [permit] : [] });
  if ((await allowed()) !== open || !(await dnr.getEnabledRulesets()).includes('guard'))
    throw Error('无法确认浏览器拦截规则，请检查扩展权限');
}
const prefs = () => Promise.all([read(proxy), read(rtc)]);
const conflict = '代理或 WebRTC 设置由其他扩展或策略控制';
async function closeGate() {
  // Even if one protection fails, still attempt the other. Never clear proxy.
  const lock = gate(false);
  const protect = async () => {
    const [p, r] = await prefs();
    const writes = await Promise.allSettled([
      writable(p) && !points(p, closedPort) ? write(proxy, target(closedPort)) : undefined,
      writable(r) && !protectedRtc(r) ? write(rtc, 'disable_non_proxied_udp') : undefined,
    ]);
    if (writes.some((x) => x.status === 'rejected')) throw Error('设置未写入');
  };
  const results = await Promise.allSettled([lock, protect()]);
  if (results[0].status === 'rejected') throw Error('未确认公网拦截，请检查扩展权限');
  const [p, r] = await prefs();
  return { editable: writable(p) && writable(r), safe: points(p, closedPort) && protectedRtc(r) };
}
async function handle(action: string, value?: unknown) {
  const previous = await selected();
  const intent = { ...previous };
  const changing = ['mode', 'bind', 'release'].includes(action);
  const [p, r] = await prefs();
  const live =
    !changing &&
    previous.enabled &&
    previous.port !== null &&
    points(p, previous.port) &&
    protectedRtc(r) &&
    (await allowed()) &&
    (await dnr.getEnabledRulesets()).includes('guard');
  let locked = live ? undefined : await closeGate();
  if (action === 'release') {
    intent.enabled = false;
    intent.entry = null;
    intent.port = null;
  } else if (action === 'mode') {
    intent.mode = mode.parse(value);
    intent.enabled = intent.mode === 'system' || !!intent.entry;
    intent.port = null;
  } else if (action === 'bind') {
    if (intent.mode === 'system') throw Error('请先选择全局代理或智能分流');
    intent.entry = entry.parse(value);
    intent.enabled = true;
    intent.port = null;
  }
  if (action === 'watch' && !intent.enabled) return;
  // Persist the stopped state before attempting a new binding. An invalid
  // selection or worker restart must not restore the previous route.
  if (changing)
    await save({
      ...intent,
      entry: action === 'bind' ? null : intent.entry,
      enabled: false,
      port: null,
    });
  const table = await discover();
  const { entries } = table;
  const targetPort = resolvePort(intent, table);
  const changed = targetPort !== null && intent.port !== null && intent.port !== targetPort;
  const current = intent.entry ?? undefined;
  const view = {
    entries,
    current,
    mode: intent.mode,
    enabled: intent.enabled,
    systemPort: table.systemPort,
  };
  if (targetPort === null || changed || (locked && !locked.safe)) {
    locked ??= await closeGate();
    if (action === 'bind' && targetPort === null) throw Error('入口不可用，请刷新后选择');
    if (changing && locked.safe) await save(intent);
    const unavailable =
      intent.mode === 'smart' &&
      current &&
      entries.some((e) => same(e, current) && e.smartPort === null);
    const reason = !intent.enabled
      ? intent.mode === 'system'
        ? '已断开，点击连接恢复系统分流'
        : '请选择独立入口'
      : unavailable
        ? '智能入口不可用，请检查 CN 网段、默认首跳和端口'
        : changed
          ? '入口端口已变化，请重新选择确认'
          : '原入口不可用，等待同名同端口恢复';
    return {
      ...view,
      enabled: changing && !locked.safe ? false : intent.enabled,
      active: false,
      blocked: true,
      editable: locked.editable && locked.safe,
      issue: !locked.editable
        ? conflict
        : !locked.safe
          ? '未确认代理或 WebRTC 限制，请检查权限'
          : table.issue || reason,
    };
  }
  if (!live) {
    const [before, privacy] = await prefs();
    if (!points(before, closedPort) || !protectedRtc(privacy)) throw Error(conflict);
    await write(proxy, target(targetPort));
    if (resolvePort(intent, await discover()) !== targetPort) throw Error('入口状态已变化');
  }
  const [effective, privacy] = await prefs();
  if (!points(effective, targetPort) || !protectedRtc(privacy)) throw Error(conflict);
  if (changing || intent.port === null) await save({ ...intent, port: targetPort });
  if (!live) await gate(true);
  const [confirmed, rtcState] = await prefs();
  if (!points(confirmed, targetPort) || !protectedRtc(rtcState) || !(await allowed()))
    throw Error('保护状态已变化');
  return { ...view, active: true, blocked: false, editable: true, issue: '' };
}

let tail: Promise<unknown> = Promise.resolve();
function queue(action: string, value?: unknown) {
  const task = async () => {
    try {
      return await handle(action, value);
    } catch (e) {
      try {
        await closeGate();
      } catch {
        return { error: '无法确认拦截状态，请暂停浏览并检查扩展权限' };
      }
      return { error: e instanceof Error ? e.message : '设置未确认' };
    }
  };
  const next = tail.then(task, task);
  tail = next.catch(() => {});
  return next;
}
chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (
    sender.id !== chrome.runtime.id ||
    !['popup.html', 'options.html'].some((p) => sender.url === chrome.runtime.getURL(p)) ||
    !['read', 'release', 'bind', 'mode'].includes(msg?.action)
  )
    return false;
  void queue(msg.action, msg.value).then(respond);
  return true;
});
const watch = () => queue('watch');
async function start() {
  await Promise.allSettled([
    watch(),
    chrome.alarms.create('wayline-check', { periodInMinutes: 0.5 }),
    chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }),
  ]);
}
chrome.runtime.onInstalled.addListener(() => void start());
chrome.runtime.onStartup.addListener(() => void start());
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === 'wayline-check') void watch();
});
// Reconcile after external ownership changes. Ignore notifications caused by
// our own writes to avoid reconnecting a just-disconnected profile.
for (const setting of [proxy, rtc]) {
  setting.onChange.addListener((event) => {
    if (event.levelOfControl !== 'controlled_by_this_extension') {
      // Revoke the exception even if a native catalog read is still pending.
      void gate(false)
        .catch(() => {})
        .finally(() => void watch());
    }
  });
}
