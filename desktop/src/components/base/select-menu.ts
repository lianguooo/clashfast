import type { MenuProps } from '@mui/material'

export const selectListSx = {
  minWidth: 132,
  py: '5px',
  '&& [role="option"]': {
    minHeight: 30,
    pl: 1,
    mx: '5px',
    fontSize: 14,
    borderRadius: '7px',
    whiteSpace: 'normal',
    overflowWrap: 'anywhere',
    '&::before': {
      content: '""',
      width: 6,
      height: 11,
      boxSizing: 'border-box',
      marginInline: '4px 10px',
      flexShrink: 0,
      color: 'primary.main',
    },
    '&[aria-selected="true"]::before': {
      border: 'solid currentColor',
      borderWidth: '0 2px 2px 0',
      transform: 'translateY(-1px) rotate(45deg)',
    },
    '&:hover': {
      bgcolor: 'primary.main',
      color: 'primary.contrastText',
      outline: 'none',
      '&::before': { color: 'inherit' },
    },
  },
} as const

export const selectMenuProps = (label?: string): Partial<MenuProps> => ({
  transitionDuration: { enter: 120, exit: 0 },
  anchorOrigin: { vertical: 'bottom', horizontal: 'right' },
  transformOrigin: { vertical: 'top', horizontal: 'right' },
  slotProps: {
    list: {
      'aria-label': label,
      dense: true,
      sx: selectListSx,
    },
  },
})
