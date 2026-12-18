import { AppsRounded, BoltRounded, LanguageRounded } from '@mui/icons-material'
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  LinearProgress,
  Stack,
  Tab,
  Tabs,
  Typography,
} from '@mui/material'
import { useLockFn, useRequest } from 'ahooks'
import { isEqual } from 'lodash-es'
import { useEffect, useState } from 'react'

import { useProfiles } from '@/hooks/use-profiles'
import { loadWayline, saveWayline, type WaylineSnapshot } from '@/services/cmds'
import { mutate } from '@/services/mutate'
import getSystem from '@/utils/get-system'

import {
  type Draft,
  editSettings,
  type FieldIssue,
  toSettings,
  validateDraft,
  type WaylineTab,
} from './mods/wayline-draft'
import {
  AppFields,
  BrowserFields,
  BrowserSetup,
  WarmFields,
} from './mods/wayline-fields'

const sections = [
  { id: 'warm', label: '自动预连接', Icon: BoltRounded, Fields: WarmFields },
  {
    id: 'entries',
    label: 'clashfastplugin',
    Icon: LanguageRounded,
    Fields: BrowserFields,
  },
  { id: 'apps', label: '应用分流', Icon: AppsRounded, Fields: AppFields },
] as const

export function SettingWayline() {
  const [active, setActive] = useState<WaylineTab>()
  return (
    <Stack
      direction={{ xs: 'column', sm: 'row' }}
      spacing={1}
      sx={{
        p: 1.5,
        mb: 1.5,
        borderRadius: 2,
        bgcolor: (theme) =>
          theme.palette.mode === 'light' ? '#ffffff' : '#282a36',
        alignItems: { sm: 'center' },
      }}
    >
      <Typography
        variant="subtitle1"
        sx={{ pl: 0.5, flexGrow: 1, fontWeight: 700 }}
      >
        clashfast
      </Typography>
      {sections.map(({ id, label, Icon }) => (
        <Button
          key={id}
          startIcon={<Icon />}
          sx={{ textTransform: 'none' }}
          onClick={() => setActive(id)}
        >
          {label}
        </Button>
      ))}
      {active && (
        <WaylineDialog initial={active} close={() => setActive(undefined)} />
      )}
    </Stack>
  )
}

function WaylineDialog({
  initial,
  close,
}: {
  initial: WaylineTab
  close: () => void
}) {
  const { current, profiles } = useProfiles()
  const [tab, setTab] = useState(initial)
  const [editor, setEditor] = useState<{
    source: WaylineSnapshot
    draft: Draft
  }>()
  const [discard, setDiscard] = useState(false)
  const [issue, setIssue] = useState<FieldIssue>()
  const [failure, setFailure] = useState('')
  const [saved, setSaved] = useState(false)
  const [saving, setSaving] = useState(false)
  const automatic = tab === 'warm'
  const { loading, error, refresh } = useRequest(loadWayline, {
    ready: !automatic && !editor,
    onSuccess: (source) =>
      setEditor({ source, draft: editSettings(source.settings) }),
  })

  const changedProfile =
    editor && profiles && editor.source.profile !== profiles.current
  const dirty =
    !!editor && !isEqual(editor.source.settings, toSettings(editor.draft))
  const requestClose = () => {
    if (saving) return
    if (dirty) setDiscard(true)
    else close()
  }
  const change = (patch: Partial<Draft>) => {
    if (!editor || saving || changedProfile) return
    setEditor({ ...editor, draft: { ...editor.draft, ...patch } })
    setIssue(undefined)
    setFailure('')
    setSaved(false)
  }

  useEffect(() => {
    if (issue) document.getElementById(issue.field)?.focus()
  }, [issue])

  const save = useLockFn(async () => {
    if (!dirty || !editor || changedProfile) return
    const { source, draft } = editor
    const invalid = validateDraft(draft, source, getSystem() === 'windows')
    if (invalid) {
      setIssue(invalid)
      setTab(invalid.tab)
      return
    }
    setSaving(true)
    setFailure('')
    try {
      const result = await mutate(
        () => saveWayline(source.profile, source.revision, toSettings(draft)),
        {
          id: 'patch-profiles-config',
          errorNotice: false,
          revalidate: [['getRuntimeConfig']],
        },
      )
      if (!result.ok || result.value.profile !== source.profile) {
        setFailure('当前配置已变化，请重新打开设置核对。')
        return
      }
      setEditor({
        source: result.value,
        draft: editSettings(result.value.settings),
      })
      setSaved(true)
    } catch (reason) {
      setFailure(String(reason))
    } finally {
      setSaving(false)
    }
  })

  const Fields = sections.find((section) => section.id === tab)!.Fields
  return (
    <>
      <Dialog
        fullWidth
        maxWidth="sm"
        open
        onClose={requestClose}
        aria-labelledby="wayline-title"
      >
        <DialogTitle id="wayline-title" sx={{ pb: 0 }}>
          <Stack direction="row" spacing={1.5} sx={{ alignItems: 'baseline' }}>
            <span>clashfast</span>
            {!changedProfile && current?.name && (
              <Typography
                noWrap
                variant="body2"
                color="text.secondary"
                title={current.name}
              >
                {current.name}
              </Typography>
            )}
          </Stack>
        </DialogTitle>
        <Tabs
          value={tab}
          variant="fullWidth"
          onChange={(_, next: WaylineTab) => setTab(next)}
          aria-label="clashfast 设置"
        >
          {sections.map(({ id, label }) => (
            <Tab
              key={id}
              value={id}
              label={label}
              sx={{ textTransform: 'none', minWidth: 0, px: 0.5 }}
            />
          ))}
        </Tabs>
        <DialogContent dividers sx={{ minHeight: 182 }}>
          {automatic && <WarmFields />}
          {tab === 'entries' && <BrowserSetup />}
          {!automatic && loading && <LinearProgress aria-label="读取配置" />}
          {!automatic && !loading && !!error && (
            <Alert
              severity="error"
              action={
                <Button color="inherit" onClick={refresh}>
                  重试
                </Button>
              }
            >
              {String(error)}
            </Alert>
          )}
          {changedProfile && (
            <Alert severity="warning">
              当前配置已切换。请关闭并重新打开 clashfast 设置。
            </Alert>
          )}
          {!automatic && editor && !changedProfile && (
            <Box inert={saving} sx={{ pt: 0.5 }}>
              <Fields {...editor} change={change} issue={issue} />
            </Box>
          )}
        </DialogContent>
        {!automatic && !changedProfile && failure && (
          <Alert
            severity="error"
            sx={{ maxHeight: 100, overflow: 'auto', overflowWrap: 'anywhere' }}
          >
            {failure}
          </Alert>
        )}
        {!automatic && !changedProfile && saved && (
          <Alert severity="success">
            配置已保存。
            {editor?.draft.entries.length
              ? '请在 clashfastplugin 核对入口状态。'
              : '新规则仅适用于新连接。'}
          </Alert>
        )}
        <DialogActions>
          <Button onClick={requestClose} disabled={saving}>
            {dirty ? '取消' : '关闭'}
          </Button>
          {!automatic && (
            <Button
              variant="contained"
              loading={saving}
              disabled={!dirty || !!changedProfile}
              onClick={save}
            >
              保存并应用
            </Button>
          )}
        </DialogActions>
      </Dialog>
      <Dialog
        open={discard}
        onClose={() => setDiscard(false)}
        aria-labelledby="wayline-discard"
      >
        <DialogTitle id="wayline-discard">放弃未保存的修改？</DialogTitle>
        <DialogActions>
          <Button onClick={() => setDiscard(false)}>继续编辑</Button>
          <Button color="error" onClick={close}>
            放弃修改
          </Button>
        </DialogActions>
      </Dialog>
    </>
  )
}
