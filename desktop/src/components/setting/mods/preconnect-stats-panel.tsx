import {
  Alert,
  Button,
  LinearProgress,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material'
import { useRequest } from 'ahooks'

import { getClashfastPoolStats } from '@/services/cmds'

function hitRate(hits: number, misses: number) {
  const samples = hits + misses
  return samples === 0 ? '—' : `${((100 * hits) / samples).toFixed(1)}%`
}

export function PreconnectStatsPanel() {
  // Unmounting cancels both the next poll and the current useRequest generation.
  const { data, error, loading, refresh } = useRequest(getClashfastPoolStats, {
    pollingInterval: 2500,
    pollingWhenHidden: false,
  })

  if (error !== undefined) {
    return (
      <Alert
        severity="warning"
        action={
          <Button color="inherit" disabled={loading} onClick={refresh}>
            重试
          </Button>
        }
      >
        暂时无法读取预连接统计，将自动重试。请确认内核运行正常。
      </Alert>
    )
  }
  if (!data) return <LinearProgress aria-label="读取预连接统计" />

  const { capacity, ready, dialing, hits, misses, nodes } = data
  const used = ready + dialing
  return (
    <Stack spacing={1} sx={{ fontVariantNumeric: 'tabular-nums' }}>
      <Stack
        direction="row"
        sx={{ alignItems: 'baseline', justifyContent: 'space-between' }}
      >
        <Typography variant="subtitle2">预连接统计</Typography>
        <Typography variant="body2" color="primary">
          已占用 {used} / {capacity} 条
        </Typography>
      </Stack>
      <LinearProgress
        aria-label="备用连接额度占用"
        variant="determinate"
        value={(100 * used) / capacity}
        sx={{ borderRadius: 1 }}
      />
      <TableContainer sx={{ maxHeight: 242 }}>
        <Table
          stickyHeader
          size="small"
          aria-label="各节点预连接统计"
          sx={{
            '& .MuiTableCell-root': { px: 1, whiteSpace: 'nowrap' },
            '& .MuiTableCell-alignRight': { width: '1%' },
          }}
        >
          <TableHead>
            <TableRow>
              {[
                ['节点', '合计'],
                ['就绪', ready],
                ['在建', dialing],
                ['命中', hits],
                ['未命中', misses],
                ['命中率', hitRate(hits, misses)],
              ].map(([label, total], index) => (
                <TableCell key={label} align={index === 0 ? 'left' : 'right'}>
                  <Typography
                    component="div"
                    variant="caption"
                    color="text.secondary"
                  >
                    {label}
                  </Typography>
                  <Typography component="div" variant="subtitle2">
                    {total}
                  </Typography>
                </TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {nodes.map((node) => (
              <TableRow key={node.id}>
                <TableCell component="th" scope="row">
                  <Typography
                    component="div"
                    variant="body2"
                    sx={{
                      minWidth: 105,
                      whiteSpace: 'normal',
                      overflowWrap: 'anywhere',
                    }}
                  >
                    {node.name}
                    <Typography
                      component="div"
                      variant="caption"
                      color="text.secondary"
                    >
                      {node.source}
                    </Typography>
                  </Typography>
                </TableCell>
                <TableCell align="right">{node.ready}</TableCell>
                <TableCell align="right">{node.dialing}</TableCell>
                <TableCell align="right">{node.hits}</TableCell>
                <TableCell align="right">{node.misses}</TableCell>
                <TableCell align="right">
                  {hitRate(node.hits, node.misses)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      <Typography variant="caption" color="text.secondary">
        {nodes.length === 0
          ? '暂无数据。首次使用兼容节点后，这里会显示该节点的统计。'
          : '请求直接取到备用连接时记为命中。命中率为“—”表示暂无样本。'}
      </Typography>
    </Stack>
  )
}
