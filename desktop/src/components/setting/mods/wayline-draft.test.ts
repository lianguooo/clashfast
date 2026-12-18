import { expect, it } from 'vitest'

import type { WaylineSnapshot } from '@/services/cmds'

import { editSettings, toSettings, validateDraft } from './wayline-draft'

const snapshot: WaylineSnapshot = {
  profile: 'local',
  revision: 'before',
  nodes: ['one', 'two'],
  groups: ['group'],
  warmable: ['one'],
  settings: {
    warm: ['one'],
    systemPort: 19640,
    entries: [],
    apps: [
      {
        path: '/Applications/Tools (Dev), Ltd.app',
        target: 'group',
        enabled: true,
      },
      { path: '/Applications/Internal.app', target: 'REJECT', enabled: false },
    ],
  },
}

it('keeps ordered app rules and excludes transient UI keys from the settings payload', () => {
  const draft = editSettings(snapshot.settings)
  expect(validateDraft(draft, snapshot, false)).toBeUndefined()
  expect(toSettings(draft)).toStrictEqual(snapshot.settings)
  draft.apps.reverse()
  expect(toSettings(draft).apps).toStrictEqual(
    [...snapshot.settings.apps].reverse(),
  )
})

it('retains retired settings without using them to validate unrelated app changes', () => {
  const original = {
    ...snapshot.settings,
    warm: ['retired'],
    entries: [{ name: 'retired', port: 19641, smartPort: null }],
  }
  const draft = editSettings(original)
  draft.apps[0].target = 'DIRECT'
  expect(validateDraft(draft, snapshot, false)).toBeUndefined()
  expect(toSettings(draft)).toEqual({
    ...original,
    apps: [{ ...original.apps[0], target: 'DIRECT' }, original.apps[1]],
  })
  expect(original.apps[0].target).toBe('group')
})

it('validates platform-specific executable boundaries', () => {
  const draft = editSettings(snapshot.settings)
  draft.apps = [draft.apps[0]]
  const app = draft.apps[0]
  expect(validateDraft(draft, snapshot, true)?.field).toBe(app.key)
  app.path = String.raw`C:\Program Files (x86)\Apps\Tool.EXE`
  expect(validateDraft(draft, snapshot, true)).toBeUndefined()
  expect(validateDraft(draft, snapshot, false)?.field).toBe(app.key)
  app.path = String.raw`C:\Program Files\..\apps\tool.exe`
  expect(validateDraft(draft, snapshot, true)?.field).toBe(app.key)
  app.path = '/Applications/Internal.app.backup'
  expect(validateDraft(draft, snapshot, false)?.field).toBe(app.key)
})

it('blocks ambiguous application targets and duplicating a Windows rule with a different case', () => {
  const draft = editSettings(snapshot.settings)
  draft.apps[0].path = 'C:/Tools/Tool.exe'
  draft.apps[1].path = 'c:/tools/TOOL.EXE'
  expect(validateDraft(draft, snapshot, true)).toBeUndefined()
  draft.apps[1].enabled = true
  expect(validateDraft(draft, snapshot, true)?.field).toBe(draft.apps[1].key)
  draft.apps[1].enabled = false
  draft.apps[0].target = 'one,DIRECT'
  expect(validateDraft(draft, snapshot, true)?.field).toBe(
    draft.apps[0].key + '-target',
  )
})
