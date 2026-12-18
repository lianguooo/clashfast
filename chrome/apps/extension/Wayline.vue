<script setup lang="ts">
import { computed, ref, onMounted } from 'vue';
import ProfileModes from './ProfileModes.vue';
import { same, type Entry, type Endpoint, type Mode, mode } from '../../packages/wayline.ts';
const options = location.pathname.endsWith('options.html');
document.documentElement.classList.toggle('popup', !options);
type View = {
  entries: Endpoint[];
  mode: Mode;
  systemPort: number | null;
  enabled: boolean;
  current?: Entry;
  active: boolean;
  blocked: boolean;
  editable: boolean;
  issue: string;
};
const status = (v?: View) =>
  v?.active ? '已绑定入口' : v?.blocked && v.editable ? '公网已拦截' : '保护待确认';
const data = ref<View>(),
  busy = ref(false),
  error = ref(''),
  query = ref('');
const visibleEntries = computed(() => {
  const entries = data.value?.entries ?? [];
  if (entries.length <= 5 || !query.value) return entries;
  const term = query.value.toLowerCase();
  return entries.filter((item) => (item.name + ' ' + item.port).toLowerCase().includes(term));
});
async function run(action: string, value?: Entry | Mode) {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    const reply = await chrome.runtime.sendMessage({
      action,
      value:
        typeof value === 'string'
          ? value
          : value
            ? { name: value.name, port: value.port }
            : undefined,
    });
    if (reply?.error) {
      error.value =
        typeof reply.error === 'string'
          ? reply.error
          : '扩展后台版本未更新，请在 chrome://extensions 重新加载 clashfastplugin。';
      data.value = undefined;
      return;
    }
    if (!mode.safeParse(reply?.mode).success) {
      error.value = '请在 chrome://extensions 重新加载 clashfastplugin。';
      data.value = undefined;
      return;
    }
    if (!Array.isArray(reply?.entries) || typeof reply.blocked !== 'boolean') throw Error();
    data.value = reply;
  } catch {
    error.value = '未收到后台回执，请重新加载扩展。';
    data.value = undefined;
  } finally {
    busy.value = false;
  }
}
onMounted(() => run('read'));
</script>

<template>
  <main class="companion" :aria-busy="busy">
    <header>
      <img src="/icons/vless-128.png" width="36" height="36" alt="" />
      <h1>clashfastplugin</h1>
      <button class="refresh" :disabled="busy" @click="run('read')" title="刷新入口和保护状态">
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
          :class="{ active: !busy && data?.active, blocked: !busy && data?.blocked && data?.editable }"
        >
          {{ busy ? '正在核对…' : status(data) }}
        </span>
      </div>
      <h2>
        {{ data?.mode === 'system' ? '系统分流' : data?.current?.name || '未选择入口' }}
      </h2>
      <p v-if="error || data?.issue" role="alert">{{ error || data?.issue }}</p>
      <button v-if="data?.enabled" class="release" :disabled="busy" @click="run('release')">
        <svg aria-hidden="true" viewBox="0 0 24 24">
          <path d="M12 3v9M6.3 6.4a8.5 8.5 0 1 0 11.4 0" />
        </svg>
        断开并保持拦截
      </button>
      <button
        v-else-if="data?.mode === 'system'"
        class="connect"
        :disabled="busy || !data.editable"
        @click="run('mode', 'system')"
      >
        连接系统分流
      </button>
    </section>
    <ProfileModes
      :value="data?.mode ?? 'global'"
      :disabled="busy || !data?.editable"
      @select="run('mode', $event)"
    />
    <section v-if="data && data.mode !== 'system'" class="routes" aria-label="浏览器链路">
      <h2>浏览器链路 <small>{{ data.entries.length }}</small></h2>
      <p
        v-if="
          data.mode === 'smart' && data.entries.length && !data.entries.some((e) => e.smartPort)
        "
        role="alert"
      >
        智能入口不可用，请在 clashfast 中检查 CN 网段和端口。
      </p>
      <input
        v-if="data.entries.length > 5"
        type="search"
        v-model="query"
        placeholder="搜索入口或端口"
        aria-label="搜索入口或端口"
      />
      <div v-if="visibleEntries.length" class="choices">
        <button
          v-for="item in visibleEntries"
          :key="item.port"
          :aria-pressed="!!(data.active && data.current && same(data.current, item))"
          :disabled="
            busy ||
            !data.editable ||
            (data.mode === 'smart' && !item.smartPort) ||
            !!(data.active && data.current && same(data.current, item))
          "
          @click="run('bind', item)"
        >
          <span>
            {{ item.name }}
            <small>{{
              data.mode === 'smart' && !item.smartPort
                ? '智能入口不可用'
                : '127.0.0.1 · ' + (data.mode === 'smart' ? item.smartPort : item.port)
            }}</small>
          </span>
          <b v-if="data.active && data.current && same(data.current, item)">
            <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m5 12 4 4L19 6" /></svg>
            已绑定
          </b>
          <b v-else>选择</b>
        </button>
      </div>
      <p v-else class="empty">
        {{ data.entries.length ? '没有匹配的入口。' : '请在 clashfast 的“设置 → clashfastplugin”中添加入口。' }}
      </p>
    </section>
    <footer>
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <path d="m12 3 8 3v6c0 4-4 7.5-8 9-4-1.5-8-5-8-9V6Z" />
        <path d="m8.5 12 2.5 2.5 4.5-5" />
      </svg>
      <small>局域网可直连。clashfast 离线时拦截公网请求，原入口恢复后自动重连。</small>
    </footer>
    <section v-if="options" class="help">
      <h2>如何选择分流模式</h2>
      <p>每个 Chrome 个人资料可独立选择入口，切换只影响新连接。</p>
      <dl>
        <dt>全局代理</dt>
        <dd>公网请求固定走所选入口。</dd>
        <dt>智能分流</dt>
        <dd>保留直连和拒绝规则。未匹配的地址仅在全部解析结果都属于 CN 网段时直连。</dd>
        <dt>跟随系统</dt>
        <dd>通过 clashfast 的系统分流入口选择出口。</dd>
      </dl>
    </section>
  </main>
</template>
