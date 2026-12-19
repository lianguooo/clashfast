import {
  AddRounded,
  ArrowDownwardRounded,
  ArrowUpwardRounded,
  DeleteOutlineRounded,
  FolderOpenRounded,
} from '@mui/icons-material'
import {
  Autocomplete,
  Box,
  Button,
  Divider,
  IconButton,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import { open } from '@tauri-apps/plugin-dialog'
import { useLockFn } from 'ahooks'
import { nanoid } from 'nanoid'
import { useState } from 'react'

import { Switch } from '@/components/base/base-switch'
import { useVisibility } from '@/hooks/use-visibility'
import { openClashfastPlugin, type WaylineSnapshot } from '@/services/cmds'
import { mutate } from '@/services/mutate'
import { showNotice } from '@/services/notice-service'
import getSystem from '@/utils/get-system'

import { PreconnectStatsPanel } from './preconnect-stats-panel'
import type { Draft, FieldIssue } from './wayline-draft'

interface FieldsProps {
  source: WaylineSnapshot
  draft: Draft
  issue?: FieldIssue
  change: (patch: Partial<Draft>) => void
}

function fieldError(issue: FieldIssue | undefined, id: string) {
  return issue?.field === id ? { error: true, helperText: issue.message } : {}
}

export function WarmFields() {
  const visible = useVisibility()
  return (
    <Stack spacing={1.5} sx={{ py: 0.5 }}>
      {visible && <PreconnectStatsPanel />}
      <Typography variant="caption" color="text.secondary">
        选中或使用兼容节点后，目标为每个节点 20 条。闲置 10 分钟后释放。
      </Typography>
    </Stack>
  )
}

const targetLabel = (name: string) =>
  name === 'DIRECT'
    ? '直连 · DIRECT'
    : name === 'REJECT'
      ? '拒绝 · REJECT'
      : name

function Destination({
  id,
  label,
  value,
  options,
  issue,
  onChange,
}: {
  id: string
  label: string
  value: string
  options: string[]
  issue?: FieldIssue
  onChange: (value: string) => void
}) {
  return (
    <Autocomplete
      size="small"
      id={id}
      options={options}
      getOptionLabel={targetLabel}
      value={value || null}
      onChange={(_, next) => onChange(next ?? '')}
      noOptionsText="没有匹配的出口"
      sx={{ minWidth: 0, flexGrow: 1 }}
      renderInput={(params) => (
        <TextField {...params} label={label} {...fieldError(issue, id)} />
      )}
    />
  )
}

export function BrowserSetup() {
  const [opening, setOpening] = useState(false)
  const openDirectory = useLockFn(async () => {
    setOpening(true)
    try {
      await mutate(openClashfastPlugin, {
        id: 'open-clashfast-plugin',
        errorNotice: false,
      })
    } catch (error) {
      showNotice.error(error)
    } finally {
      setOpening(false)
    }
  })
  return (
    <Button
      variant="contained"
      startIcon={<FolderOpenRounded />}
      loading={opening}
      onClick={openDirectory}
    >
      打开扩展目录
    </Button>
  )
}

const windows = getSystem() === 'windows'

export function AppFields({ draft, source, issue, change }: FieldsProps) {
  const { apps } = draft
  const targets = ['DIRECT', 'REJECT', ...source.groups, ...source.nodes]
  const edit = (key: string, patch: Partial<Draft['apps'][number]>) =>
    change({
      apps: apps.map((app) => (app.key === key ? { ...app, ...patch } : app)),
    })
  const move = (index: number, direction: number) => {
    const next = [...apps]
    next.splice(index + direction, 0, ...next.splice(index, 1))
    change({ apps: next })
  }
  const choose = useLockFn(async (key: string) => {
    try {
      const path = await open({
        title: '选择应用',
        multiple: false,
        defaultPath: windows ? undefined : '/Applications/',
        filters: [{ name: '应用程序', extensions: [windows ? 'exe' : 'app'] }],
      })
      if (path) edit(key, { path })
    } catch (error) {
      showNotice.error(error)
    }
  })
  return (
    <Stack spacing={2}>
      {apps.map(({ key, path, enabled, target }, index) => (
        <Stack key={key} spacing={2}>
          {index > 0 && <Divider />}
          <Stack
            direction="row"
            sx={{ gap: 1, alignItems: { xs: 'center', sm: 'flex-start' } }}
          >
            <Switch
              size="small"
              sx={{ mt: { sm: '9px' } }}
              checked={enabled}
              onChange={(_, next) => edit(key, { enabled: next })}
              slotProps={{ input: { 'aria-label': `启用规则 ${index + 1}` } }}
            />
            <Box
              sx={{
                display: 'grid',
                minWidth: 0,
                flex: 1,
                gap: 1.5,
                '& .MuiInputBase-root': { fontSize: 14 },
                gridTemplateColumns: {
                  xs: 'minmax(0, 1fr)',
                  sm: 'minmax(0, 1fr) 44%',
                },
              }}
            >
              <TextField
                size="small"
                id={key}
                label="应用路径"
                value={path}
                placeholder={
                  windows
                    ? 'C:\\Apps\\Example.exe'
                    : '/Applications/Example.app'
                }
                onChange={(event) => edit(key, { path: event.target.value })}
                {...fieldError(issue, key)}
                slotProps={{
                  input: {
                    endAdornment: (
                      <IconButton
                        size="small"
                        title="选择应用"
                        aria-label="选择应用"
                        onClick={() => choose(key)}
                      >
                        <FolderOpenRounded fontSize="small" />
                      </IconButton>
                    ),
                  },
                }}
              />
              <Destination
                id={key + '-target'}
                label="分流策略"
                value={target}
                options={targets}
                issue={issue}
                onChange={(next) => edit(key, { target: next })}
              />
            </Box>
            <Stack direction="row" sx={{ mt: { sm: '5px' } }}>
              <IconButton
                size="small"
                aria-label={`上移规则 ${index + 1}`}
                title="上移"
                disabled={!index}
                onClick={() => move(index, -1)}
              >
                <ArrowUpwardRounded fontSize="small" />
              </IconButton>
              <IconButton
                size="small"
                aria-label={`下移规则 ${index + 1}`}
                title="下移"
                disabled={index === apps.length - 1}
                onClick={() => move(index, 1)}
              >
                <ArrowDownwardRounded fontSize="small" />
              </IconButton>
              <IconButton
                size="small"
                aria-label={`删除规则 ${index + 1}`}
                title="删除"
                onClick={() =>
                  change({ apps: apps.filter((item) => item.key !== key) })
                }
              >
                <DeleteOutlineRounded fontSize="small" />
              </IconButton>
            </Stack>
          </Stack>
        </Stack>
      ))}
      <Box>
        <Button
          variant="outlined"
          startIcon={<AddRounded />}
          disabled={apps.length >= 256}
          onClick={() =>
            change({
              apps: [
                ...apps,
                { key: nanoid(), path: '', target: '', enabled: true },
              ],
            })
          }
        >
          添加应用规则
        </Button>
      </Box>
    </Stack>
  )
}
