import { alpha, Box, styled } from '@mui/material'

export const ProfileBox = styled(Box)(
  ({ theme, 'aria-selected': selected }) => {
    const { primary, text, background } = theme.palette
    return {
      position: 'relative',
      display: 'block',
      cursor: 'pointer',
      textAlign: 'left',
      padding: '8px 16px',
      boxSizing: 'border-box',
      width: '100%',
      backgroundColor: background.paper,
      borderRadius: '18px',
      color: text.secondary,
      boxShadow: selected
        ? 'inset 0 0 0 2px ' + primary.main + ', var(--panel-shadow)'
        : 'var(--panel-shadow)',
      transition: 'background-color .18s, box-shadow .18s',
      '&:hover': { backgroundColor: alpha(primary.main, 0.06) },
      '& h2': { color: selected ? primary.main : text.primary },
    }
  },
)
