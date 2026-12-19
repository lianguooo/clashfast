import { ToggleButton, ToggleButtonGroup } from '@mui/material'
import { useTranslation } from 'react-i18next'

interface Props {
  value?: string
  onChange?: (value: string) => void
}

export const DnsModeSwitch = (props: Props) => {
  const { value, onChange } = props

  const { t } = useTranslation()
  return (
    <ToggleButtonGroup
      exclusive
      aria-label={t('settings.modals.tun.fields.dnsMode')}
      value={value ?? ''}
      onChange={(_, next: string | null) => {
        if (next !== null) onChange?.(next)
      }}
    >
      <ToggleButton value="">Auto</ToggleButton>
      <ToggleButton value="disabled">Disabled</ToggleButton>
      <ToggleButton value="native">Native</ToggleButton>
      <ToggleButton value="hijack">Hijack</ToggleButton>
    </ToggleButtonGroup>
  )
}
