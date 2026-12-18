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
      <Divider />
      <Typography variant="subtitle2">自动按需加速，无需选择节点</Typography>
      <Typography variant="body2">
        兼容节点首次成功连接后，clashfast 会在最近一次使用后的 10 分钟内持续补足
        20 条备用连接。所有节点共享 300 条额度，空闲节点会为繁忙节点让出额度。
      </Typography>
      <Typography variant="body2" color="text.secondary">
        仅支持直连公网 IP 的 VLESS REALITY Vision TCP
        节点，包括动态订阅中的节点。导入订阅、切换节点和测速不会触发预连接。备用连接只使用一次。补建、轮换或额度不足时，就绪数可能暂时低于目标。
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
    <Stack spacing={2} sx={{ py: 0.5 }}>
      <Box>
        <Stack
          direction="row"
          spacing={1}
          sx={{ alignItems: 'center', justifyContent: 'space-between' }}
        >
          <Typography variant="subtitle2">安装 clashfastplugin</Typography>
          <Button
            variant="contained"
            size="small"
            startIcon={<FolderOpenRounded />}
            loading={opening}
            onClick={openDirectory}
            sx={{ flexShrink: 0 }}
          >
            打开扩展目录
          </Button>
        </Stack>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          在 Chrome 打开{' '}
          <Box
            component="code"
            sx={{ userSelect: 'text', color: 'text.primary' }}
          >
            chrome://extensions
          </Box>
          ，开启“开发者模式”，点击“加载已解压的扩展程序”，选择刚打开的目录。
        </Typography>
      </Box>
      <Divider />
      <Box>
        <Typography variant="subtitle2" sx={{ mb: 1 }}>
          在 Chrome 中选择节点
        </Typography>
        <Typography variant="body2" color="text.secondary">
          插件自动列出当前配置中的全部代理节点，包括静态节点和动态订阅节点。安装、查看列表和切换模式时，插件默认不接管浏览器。
        </Typography>
        <Box
          component="ul"
          sx={{
            m: 0,
            mt: 1,
            pl: 2.5,
            typography: 'body2',
            '& li + li': { mt: 0.75 },
          }}
        >
          <li>
            选择“全局代理”或“智能分流”，点击节点后才接管当前 Chrome 个人资料。
          </li>
          <li>选择“跟随系统”后，点击连接才会生效。</li>
          <li>
            点击断开，恢复原有的代理和 WebRTC 设置。其他个人资料不受影响。
          </li>
        </Box>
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
