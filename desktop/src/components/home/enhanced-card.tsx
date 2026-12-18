import { Box, Stack, Typography } from '@mui/material'
import { forwardRef, type ReactNode } from 'react'

const iconColors = {
  primary: '#087df5',
  secondary: '#6156d9',
  error: '#f44845',
  warning: '#f78e14',
  info: '#0a9dc9',
  success: '#27af59',
  neutral: '#888991',
}

export type DashboardIconColor = keyof typeof iconColors

export function DashboardIcon({
  color = 'primary',
  children,
}: {
  color?: DashboardIconColor
  children: ReactNode
}) {
  return (
    <Box
      component="span"
      className="system-icon"
      sx={{ '--icon-color': iconColors[color] }}
    >
      {children}
    </Box>
  )
}

export function CardDetails({ children }: { children: ReactNode }) {
  return (
    <Stack
      spacing={1}
      sx={{
        '& > .MuiStack-root': {
          justifyContent: 'space-between',
          alignItems: 'center',
          columnGap: 1.5,
          minHeight: 20,
          '& > .MuiTypography-root': {
            minWidth: 0,
            overflowWrap: 'anywhere',
            fontSize: 13,
          },
          '& > .MuiTypography-root:last-of-type': { textAlign: 'right' },
        },
      }}
    >
      {children}
    </Stack>
  )
}

interface EnhancedCardProps {
  title: ReactNode
  icon: ReactNode
  action?: ReactNode
  children: ReactNode
  iconColor?: DashboardIconColor
}

export const EnhancedCard = forwardRef<HTMLElement, EnhancedCardProps>(
  ({ title, icon, action, children, iconColor }, ref) => (
    <Box
      className="dashboard-surface"
      ref={ref}
      sx={{
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        padding: '11px 14px 13px',
        gap: 1.25,
      }}
    >
      <Box
        sx={{ display: 'flex', alignItems: 'center', gap: 1, minHeight: 28 }}
      >
        <DashboardIcon color={iconColor}>{icon}</DashboardIcon>
        <Box sx={{ minWidth: 0, flex: 1, overflow: 'hidden' }}>
          {typeof title === 'string' ? (
            <Typography
              component="h2"
              noWrap
              title={title}
              sx={{ fontWeight: 600, fontSize: 14, color: 'text.primary' }}
            >
              {title}
            </Typography>
          ) : (
            title
          )}
        </Box>
        {action && (
          <Box
            sx={{
              flexShrink: 0,
              display: 'flex',
              alignItems: 'center',
              color: 'text.secondary',
              '& .MuiIconButton-root svg': { fontSize: 18 },
              '& .MuiButton-root': {
                borderRadius: '6px',
                borderColor: 'divider',
                bgcolor: 'var(--inset-color)',
                fontSize: 12,
                lineHeight: 1.5,
                px: 1,
                '&:hover': { bgcolor: 'action.hover' },
              },
            }}
          >
            {action}
          </Box>
        )}
      </Box>
      <Box
        sx={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}
      >
        {children}
      </Box>
    </Box>
  ),
)
