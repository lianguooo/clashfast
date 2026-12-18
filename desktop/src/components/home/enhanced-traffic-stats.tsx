import {
  ArrowDownwardRounded,
  ArrowUpwardRounded,
  ErrorOutlineRounded,
  LinkRounded,
  MemoryRounded,
} from '@mui/icons-material'
import { Alert, Box, Button, Typography } from '@mui/material'
import { memo, useRef } from 'react'
import { ErrorBoundary, FallbackProps } from 'react-error-boundary'
import { useTranslation } from 'react-i18next'

import { useConnectionSummaryData } from '@/hooks/use-connection-data'
import { useMemoryData } from '@/hooks/use-memory-data'
import { useTrafficData } from '@/hooks/use-traffic-data'
import { useVerge } from '@/hooks/use-verge'
import { useVisibility } from '@/hooks/use-visibility'
import parseTraffic from '@/utils/parse-traffic'

import {
  EnhancedCanvasTrafficGraph,
  type EnhancedCanvasTrafficGraphRef,
} from './enhanced-canvas-traffic-graph'
import { DashboardIcon } from './enhanced-card'

interface SpeedProps {
  up?: boolean
  rate?: number
  total?: number
}

const Speed = memo(({ up, rate, total }: SpeedProps) => {
  const { t } = useTranslation()
  const [value, unit] = parseTraffic(rate ?? 0)
  const [sum, sumUnit] = parseTraffic(total ?? 0)
  const Arrow = up ? ArrowUpwardRounded : ArrowDownwardRounded
  return (
    <Box sx={{ minWidth: 0 }}>
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 0.75,
          color: 'text.primary',
        }}
      >
        <DashboardIcon color={up ? 'secondary' : 'primary'}>
          <Arrow />
        </DashboardIcon>
        <Typography component="h2" sx={{ fontSize: 13, fontWeight: 600 }}>
          {up
            ? t('home.components.traffic.metrics.uploadSpeed')
            : t('home.components.traffic.metrics.downloadSpeed')}
        </Typography>
      </Box>
      <Typography
        component="div"
        sx={{
          fontSize: 'clamp(20px, 2.25vw, 27px)',
          fontWeight: 600,
          lineHeight: 1.2,
          mt: 0.75,
          letterSpacing: '-.02em',
        }}
      >
        {rate == null ? '—' : value}
        {rate != null && (
          <Box
            component="span"
            sx={{
              ml: 0.5,
              fontSize: 12,
              fontWeight: 500,
              color: 'text.secondary',
              letterSpacing: 0,
            }}
          >
            {unit}/s
          </Box>
        )}
      </Typography>
      <Typography component="div" variant="caption" color="text.secondary">
        {up ? t('shared.labels.uploaded') : t('shared.labels.downloaded')}{' '}
        {total == null ? '—' : sum + ' ' + sumUnit}
      </Typography>
    </Box>
  )
})

const fallbackSx = {
  p: 2,
  minHeight: 200,
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  border: '1px dashed',
  borderColor: 'error.main',
  borderRadius: '13px',
  bgcolor: 'var(--panel-color)',
}

const reloadPage = () => window.location.reload()

const TrafficFallback = ({ error, resetErrorBoundary }: FallbackProps) => {
  const { t } = useTranslation()

  return (
    <Box sx={fallbackSx}>
      <ErrorOutlineRounded color="error" sx={{ fontSize: 48, mb: 2 }} />
      <Typography variant="h6" gutterBottom>
        {t('shared.feedback.errors.trafficStats')}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        {t('shared.feedback.errors.trafficStatsDescription')}
      </Typography>
      <Alert severity="error" sx={{ mb: 2, maxWidth: 400 }}>
        {error instanceof Error
          ? error.message
          : t('shared.feedback.errors.unknown')}
      </Alert>
      <Box sx={{ display: 'flex', gap: 1 }}>
        <Button variant="contained" size="small" onClick={resetErrorBoundary}>
          {t('shared.actions.retry')}
        </Button>
        <Button variant="outlined" size="small" onClick={reloadPage}>
          {t('shared.actions.refreshPage')}
        </Button>
      </Box>
    </Box>
  )
}

export const EnhancedTrafficStats = () => {
  const { t } = useTranslation()
  const { verge } = useVerge()
  const trafficRef = useRef<EnhancedCanvasTrafficGraphRef>(null)
  const pageVisible = useVisibility()

  // 是否显示流量图表
  const trafficGraph = verge?.traffic_graph ?? true
  const displayMemory = verge?.enable_memory_usage ?? true

  const {
    response: { data: traffic },
  } = useTrafficData({ enabled: pageVisible })

  const {
    response: { data: memory },
  } = useMemoryData({ enabled: displayMemory && pageVisible })

  const {
    response: { data: connectionSummary },
  } = useConnectionSummaryData({ enabled: pageVisible })

  const [inuse, memoryUnit] = parseTraffic(memory?.inuse ?? 0)
  return (
    <ErrorBoundary
      FallbackComponent={TrafficFallback}
      onError={(error, errorInfo) =>
        console.error('[EnhancedTrafficStats]', error, errorInfo)
      }
    >
      <Box
        className="dashboard-surface"
        role="region"
        aria-label={t('home.page.cards.trafficStats')}
        sx={{
          display: 'flex',
          flexDirection: 'column',
          gap: 1.25,
          justifyContent: 'space-between',
          padding: '14px',
        }}
      >
        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: 'repeat(2, minmax(0,1fr))',
            gap: 1.5,
          }}
        >
          <Speed up rate={traffic?.up} total={traffic?.upTotal} />
          <Speed rate={traffic?.down} total={traffic?.downTotal} />
        </Box>
        {trafficGraph && pageVisible && (
          <Box
            sx={{
              flex: '1 0 120px',
              minHeight: 120,
              position: 'relative',
              borderRadius: '8px',
              overflow: 'hidden',
              cursor: 'pointer',
              '&:focus-visible': { outline: '2px solid var(--primary-main)' },
            }}
            role="button"
            tabIndex={0}
            aria-label={t('home.page.cards.trafficStats')}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                trafficRef.current?.toggleStyle()
              }
            }}
            onClick={() => trafficRef.current?.toggleStyle()}
          >
            <Box sx={{ position: 'absolute', inset: 0 }}>
              <EnhancedCanvasTrafficGraph ref={trafficRef} />
            </Box>
          </Box>
        )}
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 0.75,
            fontSize: 12,
            color: 'text.secondary',
            '& span': {
              display: 'inline-flex',
              alignItems: 'center',
              gap: 0.6,
            },
            '& strong': { color: 'text.primary' },
            '& svg': { fontSize: 16 },
          }}
        >
          <span>
            <LinkRounded />
            {t('home.components.traffic.metrics.activeConnections')}{' '}
            <strong>{connectionSummary?.activeConnectionCount ?? '—'}</strong>
          </span>
          {displayMemory && (
            <span>
              <MemoryRounded />
              {t('home.components.traffic.metrics.memoryUsage')}{' '}
              <strong>
                {memory?.inuse == null ? '—' : inuse + ' ' + memoryUnit}
              </strong>
            </span>
          )}
        </Box>
      </Box>
    </ErrorBoundary>
  )
}
