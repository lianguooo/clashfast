import {
  DirectionsRounded,
  LanguageRounded,
  MultipleStopRounded,
  AltRouteRounded,
} from '@mui/icons-material'
import {
  Box,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { CLASH_MODES, type ClashMode } from '@/hooks/clash-mode'
import { useClashModeController } from '@/hooks/use-clash-mode-controller'
import type { TranslationKey } from '@/types/generated/i18n-keys'

import { DashboardIcon } from './enhanced-card'

const MODE_META: Record<
  ClashMode,
  { label: TranslationKey; description: TranslationKey }
> = {
  rule: {
    label: 'home.components.clashMode.labels.rule',
    description: 'home.components.clashMode.descriptions.rule',
  },
  global: {
    label: 'home.components.clashMode.labels.global',
    description: 'home.components.clashMode.descriptions.global',
  },
  direct: {
    label: 'home.components.clashMode.labels.direct',
    description: 'home.components.clashMode.descriptions.direct',
  },
}

const MODE_ICONS: Record<ClashMode, ReactNode> = {
  rule: <MultipleStopRounded fontSize="small" />,
  global: <LanguageRounded fontSize="small" />,
  direct: <DirectionsRounded fontSize="small" />,
}

export const ClashModeCard = () => {
  const { t } = useTranslation()
  const { currentMode, isPending, onChangeMode } = useClashModeController()

  const modeDescription = currentMode
    ? t(MODE_META[currentMode].description)
    : isPending
      ? '\u00A0'
      : t('home.components.clashMode.errors.communication')

  return (
    <Box
      className="dashboard-surface"
      sx={{
        display: 'flex',
        alignItems: 'center',
        flexWrap: 'wrap',
        columnGap: 1,
        rowGap: 0.75,
        px: 1.75,
        py: 1,
      }}
    >
      <Tooltip title={modeDescription} arrow>
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 1,
          }}
        >
          <DashboardIcon color="secondary">
            <AltRouteRounded />
          </DashboardIcon>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            {t('home.page.cards.proxyMode')}
          </Typography>
        </Box>
      </Tooltip>
      <ToggleButtonGroup
        exclusive
        value={currentMode}
        aria-label={t('home.page.cards.proxyMode')}
        onChange={async (_, mode: ClashMode | null) => {
          if (mode) await onChangeMode(mode)
        }}
        sx={{ flex: '1 1 228px' }}
      >
        {CLASH_MODES.map((mode) => (
          <Tooltip key={mode} title={t(MODE_META[mode].description)} arrow>
            <ToggleButton
              value={mode}
              sx={{ flex: 1, gap: 0.5, '& svg': { fontSize: 15 } }}
            >
              {MODE_ICONS[mode]}
              <span>{t(MODE_META[mode].label)}</span>
            </ToggleButton>
          </Tooltip>
        ))}
      </ToggleButtonGroup>
      {!currentMode && !isPending && (
        <Typography variant="caption" color="error">
          {modeDescription}
        </Typography>
      )}
    </Box>
  )
}
