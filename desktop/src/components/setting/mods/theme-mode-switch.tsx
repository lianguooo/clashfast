import { ToggleButton, ToggleButtonGroup } from '@mui/material'
import { useTranslation } from 'react-i18next'

type ThemeValue = IVergeConfig['theme_mode']

interface Props {
  value?: ThemeValue
  onChange?: (value: ThemeValue) => void
}

export const ThemeModeSwitch = (props: Props) => {
  const { value, onChange } = props
  const { t } = useTranslation()

  const modes = ['light', 'dark', 'system'] as const

  return (
    <ToggleButtonGroup
      exclusive
      aria-label={t('settings.components.verge.basic.fields.themeMode')}
      value={value}
      sx={{ maxWidth: '70%' }}
      onChange={(_, next: ThemeValue | null) => {
        if (next !== null) onChange?.(next)
      }}
    >
      {modes.map((mode) => (
        <ToggleButton key={mode} value={mode}>
          {t(`settings.sections.appearance.${mode}`)}
        </ToggleButton>
      ))}
    </ToggleButtonGroup>
  )
}
