import {
  alpha,
  ListItem,
  ListItemButton,
  ListItemIcon,
  ListItemText,
} from '@mui/material'
import type { ReactNode } from 'react'
import { useMatch, useNavigate, useResolvedPath } from 'react-router'

import type { SortableItemRenderProps } from '@/components/base/sortable-item'
import { useVerge } from '@/hooks/use-verge'

interface Props {
  to: string
  children: string
  icon: ReactNode[]
  sortable?: SortableItemRenderProps
}
export const LayoutItem = (props: Props) => {
  const { to, children, icon, sortable } = props
  const { verge } = useVerge()
  const { menu_icon } = verge ?? {}
  const navCollapsed = verge?.collapse_navbar ?? false
  const resolved = useResolvedPath(to)
  const match = useMatch({ path: resolved.pathname, end: true })
  const navigate = useNavigate()

  const effectiveMenuIcon =
    navCollapsed && menu_icon === 'disable' ? 'monochrome' : menu_icon
  return (
    <ListItem
      ref={sortable?.ref}
      style={sortable?.style}
      sx={{ py: 0.25, px: 1.25 }}
    >
      <ListItemButton
        ref={sortable?.handleRef}
        selected={!!match}
        aria-current={match ? 'page' : undefined}
        title={children}
        aria-label={children}
        sx={({ palette }) => ({
          borderRadius: '11px',
          gap: navCollapsed ? 0 : 1.3,
          px: navCollapsed ? 0 : 1.7,
          py: 0.65,
          minHeight: navCollapsed ? 45 : 40,
          justifyContent: navCollapsed ? 'center' : 'flex-start',
          minWidth: 0,
          '& .MuiListItemText-primary': {
            color: 'text.primary',
            fontWeight: match ? 625 : 500,
            lineHeight: 1.4,
            fontSize: 14,
            overflowWrap: 'anywhere',
          },
          '&.Mui-selected': {
            bgcolor: alpha(palette.text.primary, 0.085),
            '&::before': {
              content: '""',
              position: 'absolute',
              left: 0,
              top: '50%',
              transform: 'translateY(-50%)',
              width: 3,
              height: 17,
              borderRadius: 3,
              backgroundColor: palette.primary.main,
            },
            '&:hover': { bgcolor: alpha(palette.text.primary, 0.12) },
          },
        })}
        onClick={() => navigate(to)}
      >
        {effectiveMenuIcon !== 'disable' && (
          <ListItemIcon
            sx={{
              minWidth: 0,
              color: match ? 'text.primary' : 'text.secondary',
              '& svg': { width: 21, height: 21 },
            }}
          >
            {icon[effectiveMenuIcon === 'colorful' ? 1 : 0]}
          </ListItemIcon>
        )}
        {!navCollapsed && <ListItemText primary={children} />}
      </ListItemButton>
    </ListItem>
  )
}
