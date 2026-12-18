import { nanoid } from 'nanoid'

import type { WaylineSettings, WaylineSnapshot } from '@/services/cmds'

export function editSettings({ apps, ...retained }: WaylineSettings) {
  return {
    retained,
    apps: apps.map((app) => ({ ...app, key: nanoid() })),
  }
}

export type Draft = ReturnType<typeof editSettings>

export function toSettings({ apps, retained }: Draft): WaylineSettings {
  return {
    ...retained,
    apps: apps.map(({ path, target, enabled }) => ({ path, target, enabled })),
  }
}

export interface FieldIssue {
  field: string
  message: string
}

export function validateDraft(
  draft: Draft,
  source: WaylineSnapshot,
  windows: boolean,
): FieldIssue | undefined {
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
        field: key,
        message: windows
          ? '请填写 .exe 文件的绝对路径'
          : '请填写 .app 应用包的绝对路径',
      }
    }
    if (enabled && enabledPaths.has(normalized)) {
      return {
        field: key,
        message: '同一应用只能启用一条分流规则',
      }
    }
    if (enabled) enabledPaths.add(normalized)
    if (target.includes(',') || target.trim() !== target) {
      return {
        field: key + '-target',
        message: '出口名称不能含英文逗号或首尾空格',
      }
    }
    if (!targets.has(target)) {
      return {
        field: key + '-target',
        message: '请选择有效的分流策略',
      }
    }
  }
}
