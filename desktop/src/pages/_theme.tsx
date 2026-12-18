import type { ThemeOptions } from '@mui/material'

import getSystem from '@/utils/get-system'

const OS = getSystem()

export const defaultTheme = {
  primary_color: '#066FE9',
  secondary_color: '#4977AF',
  primary_text: '#181C24',
  secondary_text: '#4D586A',
  info_color: '#166FC9',
  error_color: '#BF3142',
  warning_color: '#A65408',
  success_color: '#157842',
  background_color: '#EFF0F3',
  font_family: `-apple-system, BlinkMacSystemFont, "Segoe UI Variable", "Segoe UI", "PingFang SC", "Microsoft YaHei UI", Roboto, Arial, sans-serif, "Apple Color Emoji"${
    OS === 'windows' ? ', twemoji mozilla' : ''
  }`,
}

export const defaultDarkTheme = {
  ...defaultTheme,
  primary_color: '#87BCFF',
  secondary_color: '#94ABC8',
  primary_text: '#F1F3FA',
  secondary_text: '#BAC2D0',
  background_color: '#171A21',
  info_color: '#83BCFF',
  error_color: '#FF95A3',
  warning_color: '#FAC17A',
  success_color: '#79DBA5',
}

export const surfaces = {
  light: {
    sidebar: '#E6E7EB',
    paper: '#FFFFFF',
    inset: '#F0F1F4',
    shadow: '0 1px 3px rgba(28,35,53,.06), 0 5px 14px rgba(28,35,53,.055)',
    floating: '0 8px 40px rgba(24,34,62,.15), 0 2px 6px rgba(24,34,62,.07)',
  },
  dark: {
    sidebar: '#1E222B',
    paper: '#252A34',
    inset: '#313745',
    shadow: '0 1px 2px rgba(0,0,0,.14), 0 4px 12px rgba(0,0,0,.10)',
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
        borderRadius: 20,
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
      paper: { borderRadius: 24, boxShadow: 'var(--floating-shadow)' },
      paperFullScreen: { borderRadius: 0 },
    },
  },
  MuiPopover: {
    styleOverrides: {
      paper: { borderRadius: 15, boxShadow: 'var(--floating-shadow)' },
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
  MuiAlert: { styleOverrides: { root: { borderRadius: 14 } } },
}
