import { Select, type SelectProps } from '@mui/material'

export const BaseStyledSelect = (props: SelectProps<string>) => {
  return (
    <Select
      size="small"
      autoComplete="new-password"
      sx={{
        width: 120,
        height: 34,
        bgcolor: 'var(--inset-color)',
        borderRadius: '9px',
        fontSize: 14,
        '&:not(.Mui-focused) .MuiOutlinedInput-notchedOutline': { border: 0 },
      }}
      {...props}
    />
  )
}
