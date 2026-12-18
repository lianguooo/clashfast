<script setup lang="ts">
import { computed, ref, onMounted, watch } from 'vue';
import ProfileModes from './ProfileModes.vue';
import { mode, modeNames, type NodeInfo, type Request, type View } from '../../packages/wayline.ts';

const options = location.pathname.endsWith('options.html');
document.documentElement.classList.toggle('popup', !options);
const data = ref<View>();
const busy = ref(false);
const error = ref('');
const staleWorker = ref(false);
const query = ref('');
const limit = ref(128);
const status = computed(() => {
  if (busy.value) return '正在核对…';
  if (!data.value || error.value) return '状态待确认';
  if (data.value.active) return '已连接';
  if (data.value.blocked && data.value.editable) return '公网已拦截';
  return data.value.enabled ? '保护待确认' : '未接管';
});
const title = computed(() => {
  if (staleWorker.value) return '需要重新加载插件';
  if (!data.value) return busy.value ? '正在读取设置' : '请刷新后重试';
  if (!data.value.enabled) return '沿用浏览器设置';
  return data.value.activeMode === 'system' ? '系统分流' : data.value.current?.name;
});
const visibleNodes = computed(() => {
  const nodes = data.value?.nodes ?? [];
  const term = query.value.trim().toLowerCase();
  if (!term) return nodes;
  return nodes.filter((n) => (n.name + ' ' + n.source).toLowerCase().includes(term));
});
const duplicateLabels = computed(() => {
  const used = new Set<string>(),
    repeated = new Set<string>();
  for (const n of data.value?.nodes ?? []) {
    const label = n.name + '\n' + n.source;
    if (used.has(label)) repeated.add(label);
    used.add(label);
  }
  return repeated;
});
function source(n: NodeInfo) {
  return duplicateLabels.value.has(n.name + '\n' + n.source)
    ? n.source + ' · ' + n.id.slice(0, 6) + '…' + n.id.slice(-6)
    : n.source;
}
const pinned = (n: NodeInfo) =>
  !!(
    data.value?.active &&
    data.value.mode === data.value.activeMode &&
    data.value.current?.id === n.id
  );
watch(query, () => {
  limit.value = 128;
});
async function openExtensions() {
  try {
    await chrome.tabs.create({ url: 'chrome://extensions/' });
  } catch {
    error.value = '请在地址栏输入 chrome://extensions，开启开发者模式，然后重新加载 clashfastplugin。';
  }
}
async function run(msg: Request) {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    const reply = await chrome.runtime.sendMessage(msg);
    staleWorker.value = reply?.version !== 3;
    if (staleWorker.value) {
      error.value = 'Chrome 仍在运行旧版后台。请打开扩展管理，开启开发者模式，点击 clashfastplugin 卡片上的“重新加载”按钮。';
      data.value = undefined;
      return;
    }
    if (typeof reply?.error === 'string') {
      error.value = reply.error;
      data.value = undefined;
      return;
    }
    if (
      !mode.safeParse(reply.mode).success ||
      !Array.isArray(reply.nodes) ||
      typeof reply.blocked !== 'boolean'
    )
      throw Error();
    data.value = reply;
    if (msg.action === 'mode') query.value = '';
  } catch {
    error.value = '未收到确认，请刷新或在 chrome://extensions 重新加载 clashfastplugin。';
    data.value = undefined;
  } finally {
    busy.value = false;
  }
}
onMounted(() => run({ action: 'read' }));
</script>

<template>
  <main class="companion" :aria-busy="busy">
    <header>
      <img src="/icons/vless-128.png" width="36" height="36" alt="" />
      <h1>clashfastplugin</h1>
      <button
        class="refresh"
        :disabled="busy"
        @click="run({ action: 'read' })"
        title="刷新节点和连接状态"
      >
        <svg aria-hidden="true" viewBox="0 0 24 24">
          <path d="M20 10a8 8 0 1 0-1 6M20 4v6h-6" />
        </svg>
        刷新
      </button>
    </header>
    <section class="connection" aria-label="当前 Chrome 个人资料" aria-live="polite">
      <div class="summary">
        <small>当前 Chrome 个人资料</small>
        <span
          class="status"
          :class="{ active: !busy && data?.active, blocked: !busy && data?.blocked }"
        >
          {{ status }}
        </span>
      </div>
      <h2>{{ title }}</h2>
      <small v-if="data?.activeMode" class="source">
        {{ modeNames[data.activeMode] }}{{ data.current ? ' · ' + source(data.current) : '' }}
      </small>
      <p v-if="error || data?.issue" role="alert">{{ error || data?.issue }}</p>
      <button v-if="staleWorker" class="connect" :disabled="busy" @click="openExtensions">
        打开扩展管理
      </button>
      <button
        v-else-if="data?.enabled || error"
        class="release"
        :disabled="busy"
        @click="run({ action: 'release' })"
      >
        <svg aria-hidden="true" viewBox="0 0 24 24">
          <path d="M12 3v9M6.3 6.4a8.5 8.5 0 1 0 11.4 0" />
        </svg>
        断开并恢复原设置
      </button>
    </section>
    <ProfileModes
      v-if="!staleWorker"
      :value="data?.mode ?? 'global'"
      :disabled="busy || !data"
      @select="run({ action: 'mode', value: $event })"
    />
    <button
      v-if="data?.mode === 'system'"
      class="connect"
      :disabled="
        busy || !data.editable || !data.ready || (data.active && data.activeMode === 'system')
      "
      @click="run({ action: 'bind', value: { mode: 'system', id: '' } })"
    >
      {{ data.active && data.activeMode === 'system' ? '已连接系统分流' : '连接系统分流' }}
    </button>
    <section v-else-if="data" class="routes" aria-label="代理节点">
      <h2>
        代理节点
        <small v-if="data.ready"
          >{{ query ? visibleNodes.length + ' / ' : '' }}{{ data.nodes.length }}</small
        >
      </h2>
      <input
        v-if="data.nodes.length > 5 || query"
        type="search"
        v-model="query"
        placeholder="搜索节点名称或来源"
        aria-label="搜索节点名称或来源"
      />
      <div v-if="visibleNodes.length" class="choices">
        <button
          v-for="item in visibleNodes.slice(0, limit)"
          :key="item.id"
          :aria-pressed="pinned(item)"
          :disabled="busy || !data.editable || pinned(item)"
          @click="run({ action: 'bind', value: { mode: data.mode, id: item.id } })"
        >
          <span
            >{{ item.name }}<small>{{ source(item) }}</small></span
          >
          <b v-if="pinned(item)">
            <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m5 12 4 4L19 6" /></svg>
            已连接
          </b>
          <b v-else>连接</b>
        </button>
        <button v-if="visibleNodes.length > limit" class="more" @click="limit += 128">
          显示更多节点
        </button>
      </div>
      <p v-else class="empty">
        {{
          !data.ready
            ? '节点列表暂不可用。'
            : data.nodes.length
              ? '没有匹配的节点。'
              : '当前配置没有可用节点，请在 clashfast 中检查订阅。'
        }}
      </p>
    </section>
    <footer v-if="!staleWorker">
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <path d="m12 3 8 3v6c0 4-4 7.5-8 9-4-1.5-8-5-8-9V6Z" />
        <path d="m8.5 12 2.5 2.5 4.5-5" />
      </svg>
      <small v-if="data?.enabled"
        >切换标签不改变当前连接。掉线时拦截公网请求，原连接恢复后自动重连。</small
      >
      <small v-else>只在你主动连接后接管当前个人资料。断开后恢复原有代理和 WebRTC 设置。</small>
    </footer>
    <section v-if="options" class="help">
      <h2>如何选择分流模式</h2>
      <p>每个 Chrome 个人资料独立设置。切换节点只影响新连接，局域网可直连。</p>
      <dl>
        <dt>全局代理</dt>
        <dd>公网请求固定走所选节点。</dd>
        <dt>智能分流</dt>
        <dd>保留直连和拒绝规则。未匹配的地址仅在全部解析结果都属于 CN 网段时直连。</dd>
        <dt>跟随系统</dt>
        <dd>连接后使用 clashfast 的系统分流规则。</dd>
      </dl>
    </section>
  </main>
</template>
