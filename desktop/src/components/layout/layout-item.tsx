import {
  Box,
  getContrastRatio,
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
  icon: ReactNode
  color: string
  sortable?: SortableItemRenderProps
}
export const LayoutItem = (props: Props) => {
  const { to, children, icon, color, sortable } = props
  const { verge } = useVerge()
  const { menu_icon = 'colorful' } = verge ?? {}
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
      sx={{ py: 0.125, px: 1 }}
    >
      <ListItemButton
        ref={sortable?.handleRef}
        selected={!!match}
        aria-current={match ? 'page' : undefined}
        title={children}
        aria-label={children}
        sx={({ palette }) => {
          const selection =
            palette.mode === 'dark'
              ? palette.primary.dark
              : palette.primary.main
          const highContrast =
            getContrastRatio(selection, '#fff') >= 4.5 ? '#fff' : '#101012'
          return {
            borderRadius: '9px',
            gap: navCollapsed ? 0 : 1,
            px: navCollapsed ? 0 : 1.1,
            py: 0.35,
            minHeight: navCollapsed ? 40 : 36,
            justifyContent: navCollapsed ? 'center' : 'flex-start',
            minWidth: 0,
            '& .MuiListItemText-primary': {
              fontWeight: match ? 600 : 500,
              lineHeight: 1.35,
              fontSize: 14,
              letterSpacing: 0,
              overflowWrap: 'anywhere',
            },
            '&.Mui-selected': {
              color: highContrast,
              backgroundColor: selection,
              '&:hover': { backgroundColor: selection },
              '&.Mui-focusVisible': {
                outlineColor: highContrast,
                outlineOffset: -3,
              },
            },
          }
        }}
        onClick={() => navigate(to)}
      >
        {effectiveMenuIcon !== 'disable' && (
          <ListItemIcon
            sx={{ minWidth: 0, color: match ? 'inherit' : 'text.secondary' }}
          >
            {effectiveMenuIcon === 'colorful' ? (
              <Box
                component="span"
                className="system-icon"
                sx={{ '--icon-color': color }}
              >
                {icon}
              </Box>
            ) : (
              <Box
                component="span"
                sx={{ display: 'flex', '& svg': { fontSize: 21 } }}
              >
                {icon}
              </Box>
            )}
          </ListItemIcon>
        )}
        {!navCollapsed && <ListItemText primary={children} />}
      </ListItemButton>
    </ListItem>
  )
}
