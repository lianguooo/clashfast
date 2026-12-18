import { DragDropProvider, KeyboardSensor, PointerSensor } from '@dnd-kit/react'
import { SearchRounded, ViewSidebarOutlined } from '@mui/icons-material'
import {
  Box,
  IconButton,
  InputBase,
  List,
  Menu,
  MenuItem,
  Tooltip,
  Typography,
} from '@mui/material'
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'

import brand from '@/assets/image/clashfast.svg'
import { useVerge } from '@/hooks/use-verge'
import { useNavMenuOrder } from '@/pages/_layout/hooks'
import { navItems } from '@/pages/_navigation'
import { version } from '@root/package.json'

import { SortableItem } from '../base'

import { LayoutItem } from './layout-item'
import { LayoutTraffic } from './layout-traffic'

type MenuContextPosition = { top: number; left: number }

interface LayoutSidebarProps {
  isCollapsed: boolean
}

const SENSORS = [PointerSensor, KeyboardSensor]

export const LayoutSidebar = (props: LayoutSidebarProps) => {
  const { isCollapsed } = props
  const { t } = useTranslation()
  const { verge, mutateVerge, patchVerge } = useVerge()
  const [query, setQuery] = useState('')
  const [menuUnlocked, setMenuUnlocked] = useState(false)
  const [menuContextPosition, setMenuContextPosition] =
    useState<MenuContextPosition | null>(null)

  const handleMenuOrderOptimisticUpdate = useCallback(
    (order: string[]) => {
      mutateVerge((prev) => (prev ? { ...prev, menu_order: order } : prev))
    },
    [mutateVerge],
  )

  const handleMenuOrderPersist = useCallback(
    (order: string[]) => patchVerge({ menu_order: order }),
    [patchVerge],
  )

  const {
    menuOrder,
    navItemMap,
    handleMenuDragEnd,
    isDefaultOrder,
    resetMenuOrder,
  } = useNavMenuOrder({
    enabled: menuUnlocked,
    items: navItems,
    storedOrder: verge?.menu_order,
    onOptimisticUpdate: handleMenuOrderOptimisticUpdate,
    onPersist: handleMenuOrderPersist,
  })

  const handleMenuContextMenu = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      event.preventDefault()
      event.stopPropagation()
      setMenuContextPosition({ top: event.clientY, left: event.clientX })
    },
    [],
  )

  const handleMenuContextClose = useCallback(() => {
    setMenuContextPosition(null)
  }, [])

  const handleResetMenuOrder = useCallback(() => {
    setMenuContextPosition(null)
    void resetMenuOrder()
  }, [resetMenuOrder])

  const handleUnlockMenu = useCallback(() => {
    setQuery('')
    setMenuUnlocked(true)
    setMenuContextPosition(null)
  }, [])

  const handleLockMenu = useCallback(() => {
    setMenuUnlocked(false)
    setMenuContextPosition(null)
  }, [])

  const handleToggleNavCollapsed = useCallback(() => {
    setMenuContextPosition(null)
    setQuery('')
    void patchVerge({ collapse_navbar: !isCollapsed })
  }, [isCollapsed, patchVerge])

  const filter =
    isCollapsed || menuUnlocked
      ? ''
      : query.toLocaleLowerCase().replace(/\s/g, '')
  const visibleItems = filter
    ? menuOrder.filter((path) => {
        const item = navItemMap.get(path)
        return (
          item &&
          t(item.label).toLocaleLowerCase().replace(/\s/g, '').includes(filter)
        )
      })
    : menuOrder
  const navMenuItems = visibleItems.map((path, index) => {
    const item = navItemMap.get(path)
    if (!item) return null

    // A registered sortable, even a disabled one, gets the drag-and-drop ARIA
    // attributes, so screen readers announce every item as a disabled draggable.
    if (!menuUnlocked) {
      return (
        <LayoutItem
          key={item.path}
          to={item.path}
          icon={item.icon}
          color={item.color}
        >
          {t(item.label)}
        </LayoutItem>
      )
    }

    return (
      <SortableItem key={item.path} id={item.path} index={index}>
        {(sortable) => (
          <LayoutItem
            to={item.path}
            icon={item.icon}
            color={item.color}
            sortable={sortable}
          >
            {t(item.label)}
          </LayoutItem>
        )}
      </SortableItem>
    )
  })

  const toggleTitle = isCollapsed
    ? t('layout.components.navigation.menu.expandNavBar')
    : t('layout.components.navigation.menu.collapseNavBar')
  return (
    <div className="layout-content__left">
      {!isCollapsed && !menuUnlocked && (
        <InputBase
          className="nav-search"
          type="search"
          placeholder={t('layout.components.navigation.menu.search')}
          inputProps={{
            'aria-label': t('layout.components.navigation.menu.search'),
          }}
          startAdornment={
            <SearchRounded sx={{ fontSize: 18, color: 'text.secondary' }} />
          }
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') setQuery('')
          }}
        />
      )}
      <div className="the-logo" data-tauri-drag-region="true">
        {!isCollapsed && (
          <>
            <img src={brand} alt="" />
            <span>
              clashfast<small>v{version}</small>
            </span>
          </>
        )}
        <Tooltip title={toggleTitle}>
          <IconButton
            size="small"
            aria-label={toggleTitle}
            aria-expanded={!isCollapsed}
            onClick={handleToggleNavCollapsed}
          >
            {isCollapsed ? (
              <img src={brand} alt="clashfast" />
            ) : (
              <ViewSidebarOutlined
                sx={{ fontSize: 19, transform: 'scaleX(-1)' }}
              />
            )}
          </IconButton>
        </Tooltip>
      </div>

      {/* Edit navigation menu badge */}
      {menuUnlocked && (
        <Box
          sx={(theme) => ({
            px: 1.5,
            py: 0.75,
            mx: 'auto',
            mb: 1,
            maxWidth: 250,
            borderRadius: 1.5,
            fontSize: 12,
            fontWeight: 600,
            textAlign: 'center',
            color: theme.palette.warning.contrastText,
            bgcolor:
              theme.palette.mode === 'light'
                ? theme.palette.warning.main
                : theme.palette.warning.dark,
          })}
        >
          {t('layout.components.navigation.menu.reorderMode')}
        </Box>
      )}

      {/* Navigation menu */}
      <List
        className="the-menu"
        onContextMenu={handleMenuContextMenu}
        onClick={(event) => {
          if (filter && (event.target as Element).closest('[role="button"]'))
            setQuery('')
        }}
      >
        <DragDropProvider sensors={SENSORS} onDragEnd={handleMenuDragEnd}>
          {visibleItems.length ? (
            navMenuItems
          ) : (
            <Typography
              component="li"
              role="status"
              color="text.secondary"
              sx={{ px: 2, py: 1, fontSize: 13 }}
            >
              {t('shared.statuses.empty')}
            </Typography>
          )}
        </DragDropProvider>
      </List>

      {/* Context menu */}
      <Menu
        open={Boolean(menuContextPosition)}
        onClose={handleMenuContextClose}
        anchorReference="anchorPosition"
        anchorPosition={
          menuContextPosition
            ? {
                top: menuContextPosition.top,
                left: menuContextPosition.left,
              }
            : undefined
        }
        transitionDuration={200}
        slotProps={{
          list: {
            sx: { py: 0.5 },
          },
        }}
      >
        <MenuItem onClick={handleToggleNavCollapsed} dense>
          {toggleTitle}
        </MenuItem>
        <MenuItem
          onClick={menuUnlocked ? handleLockMenu : handleUnlockMenu}
          dense
        >
          {menuUnlocked
            ? t('layout.components.navigation.menu.lock')
            : t('layout.components.navigation.menu.unlock')}
        </MenuItem>
        <MenuItem
          onClick={handleResetMenuOrder}
          dense
          disabled={isDefaultOrder}
        >
          {t('layout.components.navigation.menu.restoreDefaultOrder')}
        </MenuItem>
      </Menu>

      {/* Traffic */}
      <div className="the-traffic">
        <LayoutTraffic />
      </div>
    </div>
  )
}
