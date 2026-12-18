import { Box, Tooltip } from '@mui/material'
import { useTranslation } from 'react-i18next'

import ProxyControlSwitches from '@/components/shared/proxy-control-switches'
import { useSystemProxyState } from '@/hooks/use-system-proxy-state'
import { useSystemState } from '@/hooks/use-system-state'
import { useVerge } from '@/hooks/use-verge'
import { showNotice } from '@/services/notice-service'

export const ProxyTunCard = () => {
  const { t } = useTranslation()
  const { verge } = useVerge()
  const { isTunModeAvailable } = useSystemState()
  const { indicator } = useSystemProxyState()
  const controls = [
    {
      label: t('settings.sections.system.toggles.systemProxy'),
      description: indicator
        ? t('home.components.proxyTun.status.systemProxyEnabled')
        : t('home.components.proxyTun.status.systemProxyDisabled'),
    },
    {
      label: t('settings.sections.system.toggles.tunMode'),
      description: !isTunModeAvailable
        ? t('home.components.proxyTun.status.tunModeServiceRequired')
        : verge?.enable_tun_mode
          ? t('home.components.proxyTun.status.tunModeEnabled')
          : t('home.components.proxyTun.status.tunModeDisabled'),
    },
  ]
  return (
    <Box
      role="group"
      aria-label={t('home.page.cards.networkSettings')}
      sx={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 175px), 1fr))',
        gap: 1.5,
      }}
    >
      {controls.map(({ label, description }) => (
        <Tooltip key={label} title={description} arrow>
          <Box
            className="dashboard-surface"
            sx={{ display: 'flex', alignItems: 'center', px: 1.35, py: 1 }}
          >
            <ProxyControlSwitches
              label={label}
              compact
              onError={showNotice.error}
            />
          </Box>
        </Tooltip>
      ))}
    </Box>
  )
}
