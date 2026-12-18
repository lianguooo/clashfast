import {
  BugReportOutlined,
  GitHub,
  HelpOutlineRounded,
} from '@mui/icons-material'
import { Box, IconButton } from '@mui/material'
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
          contentStyle={{ maxWidth: 1024 }}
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
              <Box
                role="group"
                className="settings-tools"
                aria-label={t('settings.page.actionsGroupLabel')}
              >
                <IconButton
                  size="small"
                  color="inherit"
                  title={t('settings.page.actions.manual')}
                  onClick={toGithubDoc}
                >
                  <HelpOutlineRounded fontSize="small" />
                </IconButton>
                <IconButton
                  size="small"
                  color="inherit"
                  title="GitHub Issues"
                  onClick={toIssues}
                >
                  <BugReportOutlined fontSize="small" />
                </IconButton>

                <IconButton
                  size="small"
                  color="inherit"
                  title={t('settings.page.actions.github')}
                  onClick={toGithubRepo}
                >
                  <GitHub fontSize="small" />
                </IconButton>
              </Box>
            </Box>
          }
        >
          {results}
          {!hidden && <SettingWayline />}
          <div className="settings-groups" hidden={hidden}>
            <div>
              <SettingSystem onError={onError} />
              <SettingClash onError={onError} />
            </div>
            <div>
              <SettingVergeBasic onError={onError} />
              <SettingVergeAdvanced onError={onError} />
            </div>
          </div>
        </BasePage>
      )}
    </SettingsSearch>
  )
}

export default SettingPage
