import { ChevronRightRounded } from '@mui/icons-material'
import {
  Box,
  List,
  ListItem,
  ListItemButton,
  ListItemText,
  ListSubheader,
} from '@mui/material'
import CircularProgress from '@mui/material/CircularProgress'
import React, { ReactNode, useState } from 'react'

import isAsyncFunction from '@/utils/is-async-function'

interface ItemProps {
  'data-setting-target'?: string
  label: ReactNode
  extra?: ReactNode
  children?: ReactNode
  secondary?: ReactNode
  onClick?: () => void | Promise<any>
}

export const SettingItem: React.FC<ItemProps> = ({
  'data-setting-target': searchTarget,
  label,
  extra,
  children,
  secondary,
  onClick,
}) => {
  const clickable = !!onClick

  const primary = (
    <Box
      component="span"
      sx={{ display: 'flex', alignItems: 'center', fontSize: 14 }}
    >
      <span>{label}</span>
      {extra}
    </Box>
  )

  const [isLoading, setIsLoading] = useState(false)
  const handleClick = () => {
    if (onClick) {
      if (isAsyncFunction(onClick)) {
        setIsLoading(true)
        onClick()!.finally(() => setIsLoading(false))
      } else {
        onClick()
      }
    }
  }

  return clickable ? (
    <ListItem disablePadding>
      <ListItemButton
        data-setting-target={searchTarget}
        className="settings-row"
        onClick={handleClick}
        disabled={isLoading}
      >
        <ListItemText primary={primary} secondary={secondary} />
        {children}
        {isLoading ? (
          <CircularProgress color="inherit" size={20} />
        ) : (
          <ChevronRightRounded sx={{ fontSize: 20, color: 'text.disabled' }} />
        )}
      </ListItemButton>
    </ListItem>
  ) : (
    <ListItem
      data-setting-target={searchTarget}
      className="settings-row"
      disablePadding
    >
      <ListItemText primary={primary} secondary={secondary} />
      {children}
    </ListItem>
  )
}

export const SettingList: React.FC<{
  title: string
  children: ReactNode
}> = ({ title, children }) => (
  <List className="settings-group" disablePadding>
    <ListSubheader
      sx={[
        {
          background: 'transparent',
          fontSize: '14px',
          fontWeight: 650,
          lineHeight: 1.4,
          py: 1.4,
        },
        ({ palette }) => {
          return {
            color: palette.text.primary,
          }
        },
      ]}
      disableSticky
    >
      {title}
    </ListSubheader>

    {children}
  </List>
)
