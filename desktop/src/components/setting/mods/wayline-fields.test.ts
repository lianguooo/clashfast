import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

import { getClashfastPoolStats } from '@/services/cmds'

import { editSettings } from './wayline-draft'
import { AppFields, BrowserSetup, WarmFields } from './wayline-fields'

const { poll, visible } = vi.hoisted(() => ({
  poll: vi.fn(),
  visible: vi.fn(),
}))
vi.mock('ahooks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('ahooks')>()),
  useRequest: poll,
}))
vi.mock('@/hooks/use-visibility', () => ({ useVisibility: visible }))
vi.mock('@/services/cmds', () => ({
  openClashfastPlugin: vi.fn(),
  getClashfastPoolStats: vi.fn(),
}))
vi.mock('@/services/mutate', () => ({ mutate: vi.fn() }))
vi.mock('@/services/notice-service', () => ({ showNotice: { error: vi.fn() } }))

beforeEach(() => {
  visible.mockReturnValue(true)
  poll.mockClear().mockReturnValue({ loading: true })
})

const emptyStats = {
  version: 1,
  capacity: 300,
  ready: 0,
  dialing: 0,
  hits: 0,
  misses: 0,
  nodes: [],
} satisfies Awaited<ReturnType<typeof getClashfastPoolStats>>

it('mounts polling only when visible and distinguishes loading from an empty sample', () => {
  visible.mockReturnValueOnce(false)
  renderToStaticMarkup(createElement(WarmFields))
  expect(poll).not.toHaveBeenCalled()

  const loading = renderToStaticMarkup(createElement(WarmFields))
  expect(poll).toHaveBeenCalledWith(getClashfastPoolStats, {
    pollingInterval: 2500,
    pollingWhenHidden: false,
  })
  expect(loading).toContain('读取预连接统计')
  expect(loading).not.toContain('已占用')

  poll.mockReturnValue({ data: emptyStats })
  const empty = renderToStaticMarkup(createElement(WarmFields))
  expect(empty).toContain('暂无数据')
  expect(empty).toContain('>—<')
  expect(empty).not.toContain('0.0%')
})

it('shows occupancy including pending dials and distinguishes same-name nodes by source', () => {
  const data = {
    ...emptyStats,
    ready: 12,
    dialing: 2,
    hits: 9,
    misses: 3,
    nodes: [
      {
        id: 'a'.repeat(64),
        name: 'Tokyo 01',
        source: '当前配置',
        ready: 9,
        dialing: 2,
        hits: 9,
        misses: 1,
      },
      {
        id: 'b'.repeat(64),
        name: 'Tokyo 01',
        source: '订阅 A',
        ready: 3,
        dialing: 0,
        hits: 0,
        misses: 2,
      },
    ],
  } satisfies Awaited<ReturnType<typeof getClashfastPoolStats>>
  poll.mockReturnValue({ data })
  const html = renderToStaticMarkup(createElement(WarmFields))
  expect(html).toContain('已占用 14 / 300 条')
  expect(html.match(/Tokyo 01/g)).toHaveLength(2)
  expect(html).toContain('当前配置')
  expect(html).toContain('订阅 A')
  expect(html).toContain('>75.0%<')
  expect(html).toContain('>90.0%<')
  expect(html).toContain('>0.0%<')
})

it('reports a failed refresh without presenting cached values as current', () => {
  poll.mockReturnValue({ data: emptyStats, error: '连接池统计暂不可用' })
  const failed = renderToStaticMarkup(createElement(WarmFields))
  expect(failed).toContain('暂时无法读取预连接统计')
  expect(failed).toContain('重试')
  expect(failed).not.toContain('已占用')
  expect(failed).not.toContain('暂无数据')
})

it('keeps automatic warmup read-only and renders app targets without browser configuration', () => {
  const settings = {
    warm: ['Tokyo 01'],
    systemPort: 19640,
    entries: [],
    apps: [
      {
        path: '/Applications/Tools (Private).app',
        target: 'REJECT',
        enabled: true,
      },
    ],
  }
  const source = {
    profile: 'profile',
    revision: 'revision',
    nodes: ['Tokyo 01'],
    groups: [],
    warmable: ['Tokyo 01'],
    settings,
  }
  const props = { source, draft: editSettings(settings), change: vi.fn() }
  const warm = renderToStaticMarkup(createElement(WarmFields))
  const apps = renderToStaticMarkup(createElement(AppFields, props))
  expect(warm).toContain('无需选择节点')
  expect(warm).toContain('clashfast')
  expect(warm).toContain('10 分钟')
  expect(warm).toContain('持续补足 20 条')
  expect(warm).toContain('共享 300 条')
  expect(warm).toContain('让出额度')
  expect(warm).not.toContain('<input')
  expect(warm).not.toContain('Tokyo 01')
  expect(apps).toContain('value="/Applications/Tools (Private).app"')
  expect(apps).toContain('拒绝 · REJECT')
})

it('offers the unpacked extension setup without requiring a profile or choosing an exit', () => {
  const setup = renderToStaticMarkup(createElement(BrowserSetup))
  expect(setup).toContain('打开扩展目录')
  expect(setup).toContain('clashfastplugin')
  expect(setup).toContain('chrome://extensions')
  expect(setup).toContain('开发者模式')
  expect(setup).toContain('加载已解压的扩展程序')
  expect(setup).toContain('静态节点')
  expect(setup).toContain('动态订阅节点')
  expect(setup).toContain('默认不接管')
  expect(setup).toContain('点击节点')
  expect(setup).toContain('跟随系统')
  expect(setup).toContain('断开')
  expect(setup).toContain('恢复原有')
  expect(setup).not.toContain('<input')
  expect(setup).not.toContain('添加入口')
  expect(setup).not.toContain('端口')
})
