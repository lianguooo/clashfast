import { Select, type SelectProps } from '@mui/material'

import { selectMenuProps } from '@/components/base/select-menu'

type Props = Pick<
  SelectProps,
  'children' | 'disabled' | 'displayEmpty' | 'value' | 'onChange'
> & { label: string }

export const SettingSelect = ({ label, ...props }: Props) => (
  <Select
    {...props}
    variant="standard"
    disableUnderline
    inputProps={{ 'aria-label': label }}
    sx={{
      color: 'text.secondary',
      fontSize: 14,
      minWidth: 72,
      maxWidth: '60%',
      flexShrink: 0,
      borderRadius: '7px',
      '& .MuiSelect-select': {
        py: '6px',
        pl: 1,
        textAlign: 'end',
        borderRadius: 'inherit',
        '&:focus': { borderRadius: 'inherit', bgcolor: 'transparent' },
        '&:focus-visible': {
          outline: '2px solid var(--primary-main)',
        },
      },
      '&:hover:not(.Mui-disabled), &.Mui-focused': {
        bgcolor: 'action.hover',
        color: 'text.primary',
        '& .MuiSelect-icon': { color: 'primary.main' },
      },
    }}
    MenuProps={selectMenuProps(label)}
  />
)
