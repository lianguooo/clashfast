import {
  AddRounded,
  ArrowDownwardRounded,
  ArrowUpwardRounded,
  DeleteOutlineRounded,
  FolderOpenRounded,
} from '@mui/icons-material'
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Divider,
  IconButton,
  Stack,
  Switch,
  TextField,
  Typography,
} from '@mui/material'
import { open } from '@tauri-apps/plugin-dialog'
import { useLockFn } from 'ahooks'
import { nanoid } from 'nanoid'
import { useState } from 'react'

import { openClashfastPlugin, type WaylineSnapshot } from '@/services/cmds'
import { mutate } from '@/services/mutate'
import { showNotice } from '@/services/notice-service'
import getSystem from '@/utils/get-system'

import { type Draft, type FieldIssue, suggestPort } from './wayline-draft'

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
  return (
    <Stack spacing={1.5} sx={{ py: 0.5 }}>
      <Typography variant="subtitle2">自动按需加速，无需选择节点</Typography>
      <Typography variant="body2">
        首次通过兼容节点建立 TCP 连接后，clashfast
        会为这个节点准备备用连接。浏览器、应用分流和动态订阅中的节点都适用。
      </Typography>
      <Typography variant="body2" color="text.secondary">
        仅支持直连公网 IP 的 VLESS REALITY Vision TCP
        节点。导入订阅、切换节点和测速不会触发预连接。备用连接只使用一次，空闲后自动回收。
      </Typography>
    </Stack>
  )
}

function Port({
  id,
  label,
  value,
  issue,
  onChange,
}: {
  id: string
  label: string
  value: number | null
  issue?: FieldIssue
  onChange: (value: number | null) => void
}) {
  return (
    <TextField
      size="small"
      id={id}
      value={value || ''}
      label={label}
      slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 5 } }}
      sx={{ minWidth: 0 }}
      onChange={(event) => {
        const raw = event.target.value
        if (/^\d*$/.test(raw)) onChange(raw ? Number(raw) : null)
      }}
      {...fieldError(issue, id)}
    />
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
    <Stack spacing={1.25} sx={{ mb: 2, alignItems: 'flex-start' }}>
      <Button
        variant="outlined"
        startIcon={<FolderOpenRounded />}
        loading={opening}
        onClick={openDirectory}
      >
        打开扩展目录
      </Button>
      <Typography variant="body2" color="text.secondary">
        clashfast 已内置 clashfastplugin
        所需的服务。首次使用时，点击上方按钮，然后在 Chrome 打开{' '}
        <code>chrome://extensions</code>
        ，开启“开发者模式”，点击“加载已解压的扩展程序”，选择刚打开的目录。
      </Typography>
      <Divider flexItem />
    </Stack>
  )
}

export function BrowserFields({ source, draft, change, issue }: FieldsProps) {
  const { entries } = draft
  const edit = (index: number, patch: Partial<Draft['entries'][number]>) =>
    change({
      entries: entries.map((entry, i) =>
        i === index ? { ...entry, ...patch } : entry,
      ),
    })
  const available = source.nodes.filter(
    (name) => !entries.some((entry) => entry.name === name),
  )
  const add = () =>
    change({
      entries: [
        ...entries,
        {
          key: nanoid(),
          name: '',
          port: suggestPort(draft),
          smartPort: null,
        },
      ],
    })
  return (
    <Stack spacing={2}>
      <Typography variant="body2" color="text.secondary">
        在每个 Chrome
        个人资料中分别选择出口。固定端口使用指定节点，填写智能端口可启用智能分流。
      </Typography>
      {entries.length > 0 && (
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          spacing={1.5}
          sx={{ alignItems: { sm: 'center' } }}
        >
          <Port
            id="system-port"
            label="跟随系统端口"
            value={draft.systemPort}
            onChange={(value) => change({ systemPort: value ?? 0 })}
            issue={issue}
          />
          <Typography variant="caption" color="text.secondary">
            仅监听 127.0.0.1。保存后请在扩展中确认入口可用。
          </Typography>
        </Stack>
      )}
      {entries.length === 0 && source.nodes.length > 0 && (
        <Alert severity="info">
          还没有入口。添加第一个出口节点后即可配置跟随系统的端口。
        </Alert>
      )}
      {!source.nodes.length && (
        <Alert severity="info">请先在当前配置中添加具体的代理节点。</Alert>
      )}
      {entries.map(({ key, name, port, smartPort }, index) => (
        <Box
          key={key}
          sx={{
            display: 'grid',
            alignItems: 'start',
            gap: 1.25,
            gridTemplateColumns: {
              xs: '1fr 1fr auto',
              sm: 'minmax(0, 1fr) 108px 128px auto',
            },
          }}
        >
          <Box sx={{ gridColumn: { xs: '1 / -1', sm: 'auto' } }}>
            <Destination
              id={key}
              label={`出口节点 ${index + 1}`}
              value={name}
              issue={issue}
              options={name ? [name, ...available] : available}
              onChange={(next) => edit(index, { name: next })}
            />
          </Box>
          <Port
            id={key + '-fixed'}
            label="固定端口"
            value={port}
            issue={issue}
            onChange={(value) => edit(index, { port: value ?? 0 })}
          />
          <Port
            id={key + '-smart'}
            label="智能端口（选填）"
            value={smartPort}
            issue={issue}
            onChange={(next) => edit(index, { smartPort: next })}
          />
          <IconButton
            aria-label={`删除入口 ${index + 1}`}
            title="删除入口"
            onClick={() =>
              change({
                entries: entries.filter((item) => item.key !== key),
                ...(entries.length === 1
                  ? { systemPort: source.settings.systemPort }
                  : {}),
              })
            }
          >
            <DeleteOutlineRounded fontSize="small" />
          </IconButton>
        </Box>
      ))}
      <Box>
        <Button
          variant="outlined"
          startIcon={<AddRounded />}
          disabled={
            entries.length >= 32 ||
            !available.length ||
            entries.some((entry) => !entry.name)
          }
          onClick={add}
        >
          添加入口
        </Button>
        <Typography variant="caption" color="text.secondary" sx={{ ml: 1.5 }}>
          {entries.length} / 32
        </Typography>
      </Box>
    </Stack>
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
      <Typography variant="body2" color="text.secondary">
        请启用 TUN 并切换到规则模式。新连接从上到下匹配，未命中时使用普通规则。
        {windows
          ? '填写完整的 .exe 路径。'
          : '选择 .app 应用包时，包内辅助进程也会匹配。'}
      </Typography>
      {apps.length === 0 && (
        <Alert severity="info">
          还没有应用规则。添加后可分别指定节点、策略组、直连或拒绝。
        </Alert>
      )}
      {apps.map(({ key, path, enabled, target }, index) => (
        <Stack key={key} spacing={1.25}>
          {index > 0 && <Divider />}
          <Stack direction="row" sx={{ alignItems: 'center' }}>
            <Switch
              size="small"
              checked={enabled}
              onChange={(_, next) => edit(key, { enabled: next })}
              slotProps={{ input: { 'aria-label': `启用规则 ${index + 1}` } }}
            />
            <Typography
              variant="body2"
              color={enabled ? 'text.primary' : 'text.secondary'}
              sx={{ ml: 0.5, flexGrow: 1 }}
            >
              规则 {index + 1} · {enabled ? '已启用' : '已停用'}
            </Typography>
            <IconButton
              aria-label={`上移规则 ${index + 1}`}
              title="上移"
              disabled={!index}
              onClick={() => move(index, -1)}
            >
              <ArrowUpwardRounded fontSize="small" />
            </IconButton>
            <IconButton
              aria-label={`下移规则 ${index + 1}`}
              title="下移"
              disabled={index === apps.length - 1}
              onClick={() => move(index, 1)}
            >
              <ArrowDownwardRounded fontSize="small" />
            </IconButton>
            <IconButton
              aria-label={`删除规则 ${index + 1}`}
              title="删除"
              onClick={() =>
                change({ apps: apps.filter((item) => item.key !== key) })
              }
            >
              <DeleteOutlineRounded fontSize="small" />
            </IconButton>
          </Stack>
          <Box
            sx={{
              display: 'grid',
              gap: 1.25,
              gridTemplateColumns: {
                xs: 'auto',
                sm: 'minmax(0, 3fr) minmax(0, 2fr)',
              },
            }}
          >
            <TextField
              size="small"
              id={key}
              label="应用路径"
              value={path}
              placeholder={
                windows ? 'C:\\Apps\\Example.exe' : '/Applications/Example.app'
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
