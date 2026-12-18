<script setup lang="ts">
const modes = [
  { id: 'global', name: '全局代理', detail: '点选节点后，公网请求固定走该节点。' },
  { id: 'smart', name: '智能分流', detail: '点选节点后按规则分流，其他请求走该节点。' },
  { id: 'system', name: '跟随系统', detail: '点下方按钮后，按 clashfast 的系统规则分流。' },
] as const;
defineProps<{ value: string; disabled: boolean }>();
defineEmits<{ select: [mode: (typeof modes)[number]['id']] }>();
</script>

<template>
  <div class="modes" role="group" aria-label="当前个人资料的代理模式">
    <button
      v-for="item in modes"
      :key="item.id"
      type="button"
      :aria-pressed="item.id === value"
      :disabled="disabled"
      @click="$emit('select', item.id)"
    >
      {{ item.name }}
    </button>
  </div>
  <small class="detail">{{ modes.find((item) => item.id === value)?.detail }}</small>
</template>

<style scoped>
.modes {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
  padding: 5px;
  background: var(--surface);
  border-radius: 24px;
  box-shadow: var(--shadow);
}
.modes button {
  min-width: 0;
  padding: 7px 2px;
  border-radius: 10px;
  background: var(--canvas);
  color: var(--muted);
}
.modes button:first-child {
  border-start-start-radius: 20px;
  border-end-start-radius: 20px;
}
.modes button:last-child {
  border-start-end-radius: 20px;
  border-end-end-radius: 20px;
}
.modes button[aria-pressed='true'] {
  background: var(--primary);
  color: var(--on-primary);
  font-weight: 650;
  border-radius: 20px;
}
.modes button[aria-pressed='false']:enabled:hover {
  background: var(--tint);
  color: var(--accent);
}
.detail {
  display: block;
  margin: 8px 4px 0;
}
</style>
