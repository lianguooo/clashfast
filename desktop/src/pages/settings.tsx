import {
  BugReportOutlined,
  GitHub,
  HelpOutlineRounded,
} from '@mui/icons-material'
import { Box, ButtonGroup, IconButton, Grid } from '@mui/material'
import { useLockFn } from 'ahooks'
import { useTranslation } from 'react-i18next'

import { BasePage } from '@/components/base'
import SettingClash from '@/components/setting/setting-clash'
import SettingSystem from '@/components/setting/setting-system'
import SettingVergeAdvanced from '@/components/setting/setting-verge-advanced'
import SettingVergeBasic from '@/components/setting/setting-verge-basic'
import { SettingWayline } from '@/components/setting/setting-wayline'
import { SettingsSearch } from '@/components/setting/settings-search'
import { showNotice } from '@/services/notice-service'
import { openExternalUrl } from '@/utils/open-external-url'

const SettingPage = () => {
  const { t } = useTranslation()

  const onError = (err: any) => {
    showNotice.error(err)
  }

  const toGithubRepo = useLockFn(() =>
    openExternalUrl('https://github.com/lianguooo/clashfast').catch(onError),
  )

  const toGithubDoc = useLockFn(() =>
    openExternalUrl('https://github.com/lianguooo/clashfast#readme').catch(
      onError,
    ),
  )

  const toIssues = useLockFn(() =>
    openExternalUrl('https://github.com/lianguooo/clashfast/issues').catch(
      onError,
    ),
  )

  return (
    <SettingsSearch>
      {(searchHeader, results, hidden) => (
        <BasePage
          title={t('settings.page.title')}
          header={
            <Box
              sx={{
                display: 'flex',
                gap: 1,
                flexWrap: 'wrap',
                alignItems: 'center',
              }}
            >
              {searchHeader}
              <ButtonGroup
                variant="contained"
                aria-label={t('settings.page.actionsGroupLabel')}
              >
                <IconButton
                  size="medium"
                  color="inherit"
                  title={t('settings.page.actions.manual')}
                  onClick={toGithubDoc}
                >
                  <HelpOutlineRounded fontSize="inherit" />
                </IconButton>
                <IconButton
                  size="medium"
                  color="inherit"
                  title="GitHub Issues"
                  onClick={toIssues}
                >
                  <BugReportOutlined fontSize="inherit" />
                </IconButton>

                <IconButton
                  size="medium"
                  color="inherit"
                  title={t('settings.page.actions.github')}
                  onClick={toGithubRepo}
                >
                  <GitHub fontSize="inherit" />
                </IconButton>
              </ButtonGroup>
            </Box>
          }
        >
          {results}
          {!hidden && <SettingWayline />}
          <Grid
            container
            spacing={1.5}
            columns={{ xs: 6, sm: 6, md: 12 }}
            sx={{ display: hidden ? 'none' : undefined }}
          >
            <Grid size={6}>
              <Box
                sx={{
                  borderRadius: '20px',
                  boxShadow: 'var(--panel-shadow)',
                  marginBottom: 1.5,
                  bgcolor: 'background.paper',
                }}
              >
                <SettingSystem onError={onError} />
              </Box>
              <Box
                sx={{
                  borderRadius: '20px',
                  boxShadow: 'var(--panel-shadow)',
                  bgcolor: 'background.paper',
                }}
              >
                <SettingClash onError={onError} />
              </Box>
            </Grid>
            <Grid size={6}>
              <Box
                sx={{
                  borderRadius: '20px',
                  boxShadow: 'var(--panel-shadow)',
                  marginBottom: 1.5,
                  bgcolor: 'background.paper',
                }}
              >
                <SettingVergeBasic onError={onError} />
              </Box>
              <Box
                sx={{
                  borderRadius: '20px',
                  boxShadow: 'var(--panel-shadow)',
                  bgcolor: 'background.paper',
                }}
              >
                <SettingVergeAdvanced onError={onError} />
              </Box>
            </Grid>
          </Grid>
        </BasePage>
      )}
    </SettingsSearch>
  )
}

export default SettingPage
