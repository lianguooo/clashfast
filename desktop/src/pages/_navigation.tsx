import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined'
import ForkRightOutlinedIcon from '@mui/icons-material/ForkRightOutlined'
import HomeRoundedIcon from '@mui/icons-material/HomeRounded'
import HubOutlinedIcon from '@mui/icons-material/HubOutlined'
import LockOpenOutlinedIcon from '@mui/icons-material/LockOpenOutlined'
import PublicOutlinedIcon from '@mui/icons-material/PublicOutlined'
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined'
import SubjectOutlinedIcon from '@mui/icons-material/SubjectOutlined'
import { type ComponentType, type ReactNode } from 'react'

import { navigationItems } from './_navigation-meta'
import ConnectionsPage from './connections'
import HomePage from './home'
import LogsPage from './logs'
import ProfilePage from './profiles'
import ProxyPage from './proxies'
import RulesPage from './rules'
import SettingPage from './settings'
import UnlockPage from './unlock'

type NavigationItem = {
  label: (typeof navigationItems)[keyof typeof navigationItems]['label']
  path: string
  icon: ReactNode
  color: string
  Component: ComponentType
}

export const navItems: NavigationItem[] = [
  {
    ...navigationItems.home,
    icon: <HomeRoundedIcon />,
    color: '#087ff9',
    Component: HomePage,
  },
  {
    ...navigationItems.proxies,
    icon: <PublicOutlinedIcon />,
    color: '#14AC65',
    Component: ProxyPage,
  },
  {
    ...navigationItems.profiles,
    icon: <DescriptionOutlinedIcon />,
    color: '#8258E5',
    Component: ProfilePage,
  },
  {
    ...navigationItems.connections,
    icon: <HubOutlinedIcon />,
    color: '#069FCE',
    Component: ConnectionsPage,
  },
  {
    ...navigationItems.rules,
    icon: <ForkRightOutlinedIcon />,
    color: '#F78D0A',
    Component: RulesPage,
  },
  {
    ...navigationItems.logs,
    icon: <SubjectOutlinedIcon />,
    color: '#596476',
    Component: LogsPage,
  },
  {
    ...navigationItems.unlock,
    icon: <LockOpenOutlinedIcon />,
    color: '#E95362',
    Component: UnlockPage,
  },
  {
    ...navigationItems.settings,
    icon: <SettingsOutlinedIcon />,
    color: '#8D8D94',
    Component: SettingPage,
  },
]
