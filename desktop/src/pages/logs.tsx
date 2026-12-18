import {
  PlaylistAddRounded,
  PlayCircleOutlineRounded,
  PauseCircleOutlineRounded,
  SwapVertRounded,
} from '@mui/icons-material'
import {
  Box,
  Button,
  IconButton,
  MenuItem,
  ToggleButton,
  ToggleButtonGroup,
} from '@mui/material'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  BaseEmpty,
  BasePage,
  BaseSearchBox,
  BaseStyledSelect,
  VirtualList,
  type VirtualListHandle,
} from '@/components/base'
import LogItem from '@/components/log/log-item'
import {
  parseLogRoute,
  uniqueLogRules,
  type RouteFilter,
  type LogRoute,
} from '@/components/log/log-route'
import { useActiveRulesEditor } from '@/components/profile/active-rules-editor'
import { useClashLog } from '@/hooks/use-clash-log'
import { useLogData } from '@/hooks/use-log-data'
import { usePageSearch } from '@/hooks/use-page-search'
import { useVisibility } from '@/hooks/use-visibility'

const routes = new WeakMap<ILogItem, LogRoute | undefined>()
function routeFor(log: ILogItem) {
  if (!routes.has(log)) routes.set(log, parseLogRoute(log.payload))
  return routes.get(log)
}

const LogPage = () => {
  const { t } = useTranslation()
  const pageVisible = useVisibility()
  const editor = useActiveRulesEditor()
  const [routeFilter, setRouteFilter] = useState<RouteFilter>('all')
  const [clashLog, setClashLog] = useClashLog()
  const enableLog = clashLog.enable
  const logState = clashLog.logFilter
  const logOrder = clashLog.logOrder ?? 'asc'
  const isDescending = logOrder === 'desc'

  const { searchState, match, onSearch } = usePageSearch('logs')
  const {
    response: { data: logData },
    refreshGetClashLog,
  } = useLogData({ enabled: pageVisible })

  const filterLogs = useMemo(() => {
    const rows: { data: ILogItem; route?: LogRoute }[] = []
    for (const data of logData ?? []) {
      if (logState !== 'all' && !data.type.includes(logState)) continue
      if (
        searchState.text &&
        !match([data.time, data.type, data.payload].join(' '))
      )
        continue
      const route = routeFor(data)
      if (routeFilter !== 'all' && route?.via !== routeFilter) continue
      rows.push({ data, route })
    }
    return rows
  }, [logData, logState, match, routeFilter, searchState.text])
  const targets = useMemo(() => uniqueLogRules(filterLogs), [filterLogs])
  const scoped = Boolean(
    searchState.text || routeFilter !== 'all' || logState !== 'all',
  )

  const scrollRef = useRef({ isNearBottom: true })
  const virtuosoRef = useRef<VirtualListHandle>(null)

  const handleScroll = useCallback((event: Event) => {
    const element = event.currentTarget as HTMLDivElement
    scrollRef.current.isNearBottom =
      element.scrollHeight - element.scrollTop - element.clientHeight <= 20
  }, [])

  useEffect(() => {
    if (filterLogs.length && !isDescending && scrollRef.current.isNearBottom) {
      virtuosoRef.current?.scrollToIndex(filterLogs.length - 1, {
        behavior: 'smooth',
      })
    }
  }, [isDescending, filterLogs.length])

  const handleLogLevelChange = (newLevel: LogFilter) => {
    setClashLog((pre) => ({ ...pre!, logFilter: newLevel }))
  }

  const handleToggleLog = async () => {
    setClashLog((pre) => ({ ...pre!, enable: !enableLog }))
  }

  const handleToggleOrder = () => {
    setClashLog((pre) => ({
      ...pre!,
      logOrder: pre!.logOrder === 'desc' ? 'asc' : 'desc',
    }))
  }

  return (
    <BasePage
      full
      title={t('logs.page.title')}
      contentStyle={{
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'auto',
      }}
      header={
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <IconButton
            title={t(
              enableLog ? 'shared.actions.pause' : 'shared.actions.resume',
            )}
            aria-label={t(
              enableLog ? 'shared.actions.pause' : 'shared.actions.resume',
            )}
            size="small"
            color="inherit"
            onClick={handleToggleLog}
          >
            {enableLog ? (
              <PauseCircleOutlineRounded />
            ) : (
              <PlayCircleOutlineRounded />
            )}
          </IconButton>
          <IconButton
            title={t(
              isDescending
                ? 'logs.actions.showAscending'
                : 'logs.actions.showDescending',
            )}
            aria-label={t(
              isDescending
                ? 'logs.actions.showAscending'
                : 'logs.actions.showDescending',
            )}
            size="small"
            color="inherit"
            onClick={handleToggleOrder}
          >
            <SwapVertRounded
              sx={{
                transform: isDescending ? 'scaleY(-1)' : 'none',
                transition: 'transform 0.2s ease',
              }}
            />
          </IconButton>

          <Button
            size="small"
            variant="contained"
            onClick={() => {
              refreshGetClashLog(true)
            }}
          >
            {t('shared.actions.clear')}
          </Button>
        </Box>
      }
    >
      <Box
        sx={{
          pt: 1,
          mb: 0.5,
          mx: '10px',
          flexWrap: 'wrap',
          rowGap: 0.75,
          display: 'flex',
          alignItems: 'center',
        }}
      >
        <ToggleButtonGroup
          exclusive
          size="small"
          color="primary"
          value={routeFilter}
          onChange={(_, value: RouteFilter | null) => {
            if (value) setRouteFilter(value)
          }}
          aria-label={t('logs.routes.filter')}
          sx={{
            mr: 1,
            '& .MuiToggleButton-root': {
              px: 1.35,
              height: 34,
              whiteSpace: 'nowrap',
              textTransform: 'none',
            },
          }}
        >
          {(['all', 'proxy', 'direct'] as const).map((route) => (
            <ToggleButton key={route} value={route}>
              {t(`logs.routes.${route}`)}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
        <BaseStyledSelect
          value={logState}
          onChange={(e) => handleLogLevelChange(e.target.value as LogFilter)}
        >
          <MenuItem value="all">{t('shared.filters.logLevels.all')}</MenuItem>
          <MenuItem value="debug">
            {t('shared.filters.logLevels.debug')}
          </MenuItem>
          <MenuItem value="info">{t('shared.filters.logLevels.info')}</MenuItem>
          <MenuItem value="warn">{t('shared.filters.logLevels.warn')}</MenuItem>
          <MenuItem value="err">{t('shared.filters.logLevels.error')}</MenuItem>
        </BaseStyledSelect>
        <Box sx={{ flex: '1 1 200px', minWidth: 0 }}>
          <BaseSearchBox
            defaultValue={searchState.text}
            {...searchState}
            onSearch={onSearch}
          />
        </Box>
        {scoped && targets.length > 0 && (
          <Button
            size="small"
            variant="outlined"
            sx={{ ml: 1, whiteSpace: 'nowrap' }}
            startIcon={<PlaylistAddRounded />}
            title={
              editor.canEdit ? undefined : t('connections.ruleDialog.noProfile')
            }
            disabled={!editor.canEdit}
            onClick={() => editor.open(targets)}
          >
            {t('logs.routes.addResults', { count: targets.length })}
          </Button>
        )}
      </Box>

      {filterLogs.length > 0 ? (
        <VirtualList
          ref={virtuosoRef}
          count={filterLogs.length}
          estimateSize={50}
          renderItem={(i) => {
            const { data, route } =
              filterLogs[isDescending ? filterLogs.length - 1 - i : i]
            const rule = route?.rule
            return (
              <LogItem
                value={data}
                searchState={searchState}
                action={
                  rule && (
                    <Button
                      size="small"
                      startIcon={<PlaylistAddRounded />}
                      sx={{ whiteSpace: 'nowrap' }}
                      disabled={!editor.canEdit}
                      title={
                        editor.canEdit
                          ? rule.value
                          : t('connections.ruleDialog.noProfile')
                      }
                      onClick={() => editor.open([rule])}
                    >
                      {t('logs.routes.addRule')}
                    </Button>
                  )
                }
              />
            )
          }}
          onScroll={handleScroll}
          style={{ flex: 1 }}
        />
      ) : (
        <BaseEmpty text={scoped ? t('logs.routes.noMatch') : undefined} />
      )}
      {editor.editor}
    </BasePage>
  )
}

export default LogPage
