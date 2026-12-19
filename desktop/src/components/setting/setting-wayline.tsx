import {
  AppsRounded,
  BoltRounded,
  ChevronRightRounded,
  LanguageRounded,
  SettingsOutlined,
} from '@mui/icons-material'
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  LinearProgress,
  List,
  ListItemButton,
  Stack,
  Tab,
  Tabs,
  Typography,
} from '@mui/material'
import { useLockFn, useRequest } from 'ahooks'
import { isEqual } from 'lodash-es'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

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
} from './mods/wayline-draft'
import { AppFields, BrowserSetup, WarmFields } from './mods/wayline-fields'

const sections = [
  { id: 'warm', label: '自动预连接', Icon: BoltRounded, color: '#ff9300' },
  {
    id: 'plugin',
    label: 'clashfastplugin',
    Icon: LanguageRounded,
    color: '#087ff9',
  },
  { id: 'apps', label: '应用分流', Icon: AppsRounded, color: '#8059da' },
] as const

type WaylineTab = (typeof sections)[number]['id']

export function SettingWayline() {
  const { t } = useTranslation()
  const [active, setActive] = useState<WaylineTab>()
  return (
    <Stack spacing={1.25} sx={{ mb: 1.5 }}>
      <Box className="settings-intro">
        <Box
          component="span"
          className="system-icon"
          sx={{ '--icon-size': '48px', '--icon-color': '#8D8D94' }}
        >
          <SettingsOutlined />
        </Box>
        <Typography
          component="h2"
          sx={{
            fontSize: 21,
            fontWeight: 700,
            letterSpacing: '-.025em',
            mt: 0.75,
          }}
        >
          clashfast
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {t('settings.page.description')}
        </Typography>
      </Box>
      <List disablePadding className="settings-shortcuts">
        {sections.map(({ id, label, Icon, color }) => (
          <li key={id}>
            <ListItemButton
              className="settings-row"
              onClick={() => setActive(id)}
              aria-haspopup="dialog"
            >
              <Box
                component="span"
                className="system-icon"
                sx={{ '--icon-color': color }}
              >
                <Icon />
              </Box>
              <Typography sx={{ flexGrow: 1, fontSize: 14, fontWeight: 500 }}>
                {label}
              </Typography>
              <ChevronRightRounded
                sx={{ color: 'text.disabled', fontSize: 20 }}
              />
            </ListItemButton>
          </li>
        ))}
      </List>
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
  const editingApps = tab === 'apps'
  const { loading, error, refresh } = useRequest(loadWayline, {
    ready: editingApps && !editor,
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
    if (!editingApps || !dirty || !editor || changedProfile) return
    const { source, draft } = editor
    const invalid = validateDraft(draft, source, getSystem() === 'windows')
    if (invalid) {
      setIssue(invalid)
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

  return (
    <>
      <Dialog
        fullWidth
        maxWidth="sm"
        open
        onClose={requestClose}
        aria-labelledby="wayline-title"
        slotProps={{
          paper: {
            sx: {
              // Keep the tabs anchored while allowing short panels to shrink.
              '--dialog-top': 'clamp(32px, 50vh - 240px, 25vh)',
              alignSelf: 'flex-start',
              mt: 'var(--dialog-top)',
              maxHeight: 'calc(100% - var(--dialog-top) - 32px)',
            },
          },
        }}
      >
        <DialogTitle id="wayline-title" sx={{ pb: 0 }}>
          <Stack direction="row" spacing={1.5} sx={{ alignItems: 'baseline' }}>
            <span>clashfast</span>
            {editingApps && !changedProfile && current?.name && (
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
          sx={{ mx: 3, mt: 1.5 }}
          onChange={(_, next: WaylineTab) => setTab(next)}
          aria-label="clashfast 设置"
        >
          {sections.map(({ id, label }) => (
            <Tab key={id} value={id} label={label} disabled={saving} />
          ))}
        </Tabs>
        {tab !== 'plugin' && (
          <DialogContent key={tab} sx={{ pt: 2 }}>
            {tab === 'warm' && <WarmFields key={profiles?.current} />}
            {editingApps && loading && <LinearProgress aria-label="读取配置" />}
            {editingApps && !loading && !!error && (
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
            {editingApps && changedProfile && (
              <Alert severity="warning">
                当前配置已切换。请关闭并重新打开 clashfast 设置。
              </Alert>
            )}
            {editingApps && editor && !changedProfile && (
              <Box inert={saving} sx={{ pt: 0.5 }}>
                <AppFields {...editor} change={change} issue={issue} />
              </Box>
            )}
          </DialogContent>
        )}
        {editingApps && !changedProfile && failure && (
          <Alert
            severity="error"
            sx={{ maxHeight: 100, overflow: 'auto', overflowWrap: 'anywhere' }}
          >
            {failure}
          </Alert>
        )}
        {editingApps && !changedProfile && saved && (
          <Alert severity="success">应用分流已保存</Alert>
        )}
        <DialogActions sx={{ px: 3, pt: tab === 'plugin' ? 3 : 0, pb: 2 }}>
          <Button onClick={requestClose} disabled={saving}>
            {dirty && editingApps ? '取消' : '关闭'}
          </Button>
          {tab === 'plugin' && <BrowserSetup />}
          {editingApps && (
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
        <DialogTitle id="wayline-discard">
          放弃未保存的应用分流修改？
        </DialogTitle>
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
