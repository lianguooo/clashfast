import {
  DirectionsRounded,
  LanguageRounded,
  MultipleStopRounded,
  AltRouteRounded,
} from '@mui/icons-material'
import { Box, ButtonBase, Tooltip, Typography } from '@mui/material'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { CLASH_MODES, type ClashMode } from '@/hooks/clash-mode'
import { useClashModeController } from '@/hooks/use-clash-mode-controller'
import type { TranslationKey } from '@/types/generated/i18n-keys'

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
        p: 1.25,
      }}
    >
      <Tooltip title={modeDescription} arrow>
        <Box
          sx={{
            display: 'flex',
            px: 0.75,
            alignItems: 'center',
            gap: 0.75,
            color: 'text.secondary',
          }}
        >
          <AltRouteRounded fontSize="small" />
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            {t('home.page.cards.proxyMode')}
          </Typography>
        </Box>
      </Tooltip>
      <Box
        role="group"
        aria-label={t('home.page.cards.proxyMode')}
        sx={{ display: 'flex', gap: 0.5, flex: '1 1 225px', minWidth: 0 }}
      >
        {CLASH_MODES.map((mode) => {
          const active = mode === currentMode
          return (
            <Tooltip key={mode} title={t(MODE_META[mode].description)} arrow>
              <ButtonBase
                aria-pressed={active}
                onClick={() => onChangeMode(mode)}
                sx={{
                  minWidth: 0,
                  flex: 1,
                  gap: 0.5,
                  minHeight: 38,
                  px: 0.6,
                  py: 0.75,
                  color: active ? 'primary.contrastText' : 'text.secondary',
                  bgcolor: active ? 'primary.main' : 'var(--inset-color)',
                  borderRadius: active ? '22px' : '12px',
                  fontSize: 13,
                  fontWeight: active ? 650 : 550,
                  overflowWrap: 'anywhere',
                  transition: 'background-color .2s, border-radius .2s',
                  '&:hover': {
                    bgcolor: active ? 'primary.main' : 'action.selected',
                  },
                  '& svg': { fontSize: 17 },
                }}
              >
                {MODE_ICONS[mode]}
                <span>{t(MODE_META[mode].label)}</span>
              </ButtonBase>
            </Tooltip>
          )
        })}
      </Box>
      {!currentMode && !isPending && (
        <Typography variant="caption" color="error">
          {modeDescription}
        </Typography>
      )}
    </Box>
  )
}
