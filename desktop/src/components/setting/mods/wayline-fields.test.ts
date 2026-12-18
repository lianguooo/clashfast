import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

import { editSettings } from './wayline-draft'
import { AppFields, BrowserSetup, WarmFields } from './wayline-fields'

vi.mock('@/services/cmds', () => ({ openClashfastPlugin: vi.fn() }))
vi.mock('@/services/mutate', () => ({ mutate: vi.fn() }))
vi.mock('@/services/notice-service', () => ({ showNotice: { error: vi.fn() } }))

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
