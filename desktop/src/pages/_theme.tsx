import type { ThemeOptions } from '@mui/material'

import getSystem from '@/utils/get-system'

const OS = getSystem()

export const defaultTheme = {
  primary_color: '#0668DC',
  secondary_color: '#336FA8',
  primary_text: '#1C1C1E',
  secondary_text: '#68686D',
  info_color: '#166FC9',
  error_color: '#BF3142',
  warning_color: '#A65408',
  success_color: '#157842',
  background_color: '#FFFFFF',
  font_family: `-apple-system, BlinkMacSystemFont, "Segoe UI Variable", "Segoe UI", "PingFang SC", "Microsoft YaHei UI", Roboto, Arial, sans-serif, "Apple Color Emoji"${
    OS === 'windows' ? ', twemoji mozilla' : ''
  }`,
}

export const defaultDarkTheme = {
  ...defaultTheme,
  primary_color: '#79B9FF',
  secondary_color: '#94ABC8',
  primary_text: '#F5F5F7',
  secondary_text: '#B7B7BE',
  background_color: '#1B1B1D',
  info_color: '#83BCFF',
  error_color: '#FF95A3',
  warning_color: '#FAC17A',
  success_color: '#79DBA5',
}

export const surfaces = {
  light: {
    sidebar: '#F8F8F9',
    paper: '#F6F6F7',
    inset: '#E9E9EC',
    shadow: 'none',
    floating: '0 8px 40px rgba(24,34,62,.15), 0 2px 6px rgba(24,34,62,.07)',
  },
  dark: {
    sidebar: '#242426',
    paper: '#29292C',
    inset: '#38383C',
    shadow: 'none',
    floating: '0 10px 48px rgba(0,0,0,.38)',
  },
}

export const desktopComponents: ThemeOptions['components'] = {
  MuiButtonBase: {
    styleOverrides: {
      root: {
        '&.Mui-focusVisible': {
          outline: '2px solid var(--primary-main)',
          outlineOffset: -2,
        },
      },
    },
  },
  MuiButton: {
    defaultProps: { disableElevation: true },
    styleOverrides: {
      root: {
        borderRadius: 9,
        textTransform: 'none',
        fontWeight: 600,
        letterSpacing: 0,
      },
    },
  },
  MuiChip: {
    styleOverrides: {
      root: { fontWeight: 550, letterSpacing: 0 },
      sizeSmall: { height: 23, fontSize: 12 },
    },
  },
  MuiOutlinedInput: { styleOverrides: { root: { borderRadius: 12 } } },
  MuiPaper: { styleOverrides: { root: { backgroundImage: 'none' } } },
  MuiDialog: {
    styleOverrides: {
      paper: { borderRadius: 18, boxShadow: 'var(--floating-shadow)' },
      paperFullScreen: { borderRadius: 0 },
    },
  },
  MuiPopover: {
    styleOverrides: {
      paper: { borderRadius: 13, boxShadow: 'var(--floating-shadow)' },
    },
  },
  MuiMenuItem: {
    styleOverrides: { root: { marginInline: 5, borderRadius: 9 } },
  },
  MuiAutocomplete: {
    styleOverrides: {
      paper: { borderRadius: 12, boxShadow: 'var(--floating-shadow)' },
    },
  },
  MuiAlert: { styleOverrides: { root: { borderRadius: 11 } } },
}
