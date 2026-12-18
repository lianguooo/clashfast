import { Box, Typography } from '@mui/material'
import { forwardRef, type ReactNode } from 'react'

interface EnhancedCardProps {
  title: ReactNode
  icon: ReactNode
  action?: ReactNode
  children: ReactNode
  iconColor?: 'primary' | 'secondary' | 'error' | 'warning' | 'info' | 'success'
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
        padding: '14px 17px 16px',
        gap: 1.5,
      }}
    >
      <Box
        sx={{ display: 'flex', alignItems: 'center', gap: 1, minHeight: 28 }}
      >
        <Box
          sx={{
            color: iconColor === 'primary' ? 'primary.main' : 'text.secondary',
            display: 'flex',
            alignItems: 'center',
            '& svg': { fontSize: 19, display: 'block' },
          }}
        >
          {icon}
        </Box>
        <Box sx={{ minWidth: 0, flex: 1, overflow: 'hidden' }}>
          {typeof title === 'string' ? (
            <Typography
              component="h2"
              noWrap
              title={title}
              sx={{ fontWeight: 650, fontSize: 14, color: 'text.secondary' }}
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
                borderRadius: '16px',
                border: 'none',
                bgcolor: 'var(--inset-color)',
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
