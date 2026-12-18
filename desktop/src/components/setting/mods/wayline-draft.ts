import { nanoid } from 'nanoid'

import type { WaylineSettings, WaylineSnapshot } from '@/services/cmds'

export type WaylineTab = 'warm' | 'entries' | 'apps'

export function editSettings({
  warm,
  systemPort,
  entries,
  apps,
}: WaylineSettings) {
  return {
    warm,
    systemPort,
    entries: entries.map((entry) => ({ ...entry, key: nanoid() })),
    apps: apps.map((app) => ({ ...app, key: nanoid() })),
  }
}

export type Draft = ReturnType<typeof editSettings>

export function toSettings({
  warm,
  systemPort,
  entries,
  apps,
}: Draft): WaylineSettings {
  return {
    warm,
    systemPort,
    entries: entries.map(({ name, port, smartPort }) => ({
      name,
      port,
      smartPort,
    })),
    apps: apps.map(({ path, target, enabled }) => ({ path, target, enabled })),
  }
}

export function suggestPort({ entries, systemPort }: Draft) {
  const used = new Set(
    entries.flatMap(({ port, smartPort }) => [port, smartPort]),
  )
  used.add(systemPort)
  let next = 19641
  while (used.has(next)) next++
  return next
}

export interface FieldIssue {
  tab: WaylineTab
  field: string
  message: string
}

export function validateDraft(
  draft: Draft,
  source: WaylineSnapshot,
  windows: boolean,
): FieldIssue | undefined {
  const used = new Set<number>()
  const names = new Set<string>()
  const checkPort = (value: number, field: string): FieldIssue | undefined => {
    if (!Number.isInteger(value) || value < 1024 || value > 65535) {
      return {
        tab: 'entries',
        field,
        message: '端口应为 1024 到 65535 之间的整数',
      }
    }
    if (value === 18643 || value === 18644 || used.has(value)) {
      return {
        tab: 'entries',
        field,
        message: `端口 ${value} 已保留或重复，请换一个端口`,
      }
    }
    used.add(value)
  }
  if (draft.entries.length) {
    const issue = checkPort(draft.systemPort, 'system-port')
    if (issue) return issue
  }
  for (const { key, name, port, smartPort } of draft.entries) {
    let message = ''
    if (!source.nodes.includes(name)) message = '请选择有效的出口节点'
    else if (name.length > 96) message = '节点名称最多 96 个字符，请换一个节点'
    else if (names.has(name)) message = '此出口已有入口，请换一个节点'
    if (message) return { tab: 'entries', field: key, message }
    names.add(name)
    const issue =
      checkPort(port, key + '-fixed') ??
      (smartPort === null ? undefined : checkPort(smartPort, key + '-smart'))
    if (issue) return issue
  }

  const targets = new Set([
    'DIRECT',
    'REJECT',
    ...source.groups,
    ...source.nodes,
  ])
  const enabledPaths = new Set<string>()
  for (const { key, path, target, enabled } of draft.apps) {
    const normalized = windows
      ? path.replaceAll('/', '\\').toLowerCase()
      : path.replace(/\/+$/, '')
    const relative = normalized.slice(windows ? 3 : 1)
    const valid = windows
      ? /^[a-z]:\\.+\.exe$/.test(normalized) && !/[*?:"<>|]/.test(relative)
      : /^\/.+\.app$/.test(normalized)
    const badSegment = relative
      .split(windows ? '\\' : '/')
      .some((segment) => !segment || segment === '.' || segment === '..')
    if (!valid || path !== path.trim() || badSegment) {
      return {
        tab: 'apps',
        field: key,
        message: windows
          ? '请填写 .exe 文件的绝对路径'
          : '请填写 .app 应用包的绝对路径',
      }
    }
    if (enabled && enabledPaths.has(normalized)) {
      return {
        tab: 'apps',
        field: key,
        message: '同一应用只能启用一条分流规则',
      }
    }
    if (enabled) enabledPaths.add(normalized)
    if (target.includes(',') || target.trim() !== target) {
      return {
        tab: 'apps',
        field: key + '-target',
        message: '出口名称不能含英文逗号或首尾空格',
      }
    }
    if (!targets.has(target)) {
      return {
        tab: 'apps',
        field: key + '-target',
        message: '请选择有效的分流策略',
      }
    }
  }
}
