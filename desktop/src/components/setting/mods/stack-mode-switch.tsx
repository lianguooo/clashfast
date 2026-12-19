import { ToggleButton, ToggleButtonGroup } from '@mui/material'
import { useTranslation } from 'react-i18next'

interface Props {
  value?: string
  onChange?: (value: string) => void
}

export const StackModeSwitch = (props: Props) => {
  const { value, onChange } = props

  const { t } = useTranslation()
  return (
    <ToggleButtonGroup
      exclusive
      aria-label={t('settings.modals.tun.fields.stack')}
      value={value?.toLowerCase()}
      onChange={(_, next: string | null) => {
        if (next !== null) onChange?.(next)
      }}
    >
      <ToggleButton value="system">System</ToggleButton>
      <ToggleButton value="gvisor">gVisor</ToggleButton>
      <ToggleButton value="mixed">Mixed</ToggleButton>
      <ToggleButton value="mips">Mips</ToggleButton>
    </ToggleButtonGroup>
  )
}
