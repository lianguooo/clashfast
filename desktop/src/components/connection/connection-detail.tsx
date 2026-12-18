import {
  Box,
  Button,
  MenuItem,
  Select,
  Snackbar,
  useTheme,
} from '@mui/material'
import { useLockFn } from 'ahooks'
import dayjs from 'dayjs'
import {
  useCallback,
  useImperativeHandle,
  useState,
  useEffect,
  type Ref,
} from 'react'
import { useTranslation } from 'react-i18next'
import { closeConnection } from 'tauri-plugin-mihomo-api'

import { useActiveRulesEditor } from '@/components/profile/active-rules-editor'
import type { RuleInput } from '@/components/profile/rule-groups'
import parseTraffic from '@/utils/parse-traffic'

import {
  getConnectionRuleTargets,
  getConnectionRootDomain,
  type ConnectionRuleKind,
} from './connection-rule'
export interface ConnectionDetailRef {
  open: (
    detail: IConnectionsItem,
    closed: boolean,
    preferredKind?: ConnectionRuleKind,
  ) => void
  close: () => void
}

export function ConnectionDetail({ ref }: { ref?: Ref<ConnectionDetailRef> }) {
  const [open, setOpen] = useState(false)
  const [detail, setDetail] = useState<IConnectionsItem | null>(null)
  const [closed, setClosed] = useState(false)
  const [preferredKind, setPreferredKind] =
    useState<ConnectionRuleKind>('domain')
  const theme = useTheme()
  const rules = useActiveRulesEditor()

  const onClose = useCallback(() => {
    setOpen(false)
    setDetail(null)
    setClosed(false)
  }, [])

  useImperativeHandle(ref, () => ({
    open: (
      detail: IConnectionsItem,
      closed: boolean,
      preferredKind = 'domain',
    ) => {
      if (open) return
      setOpen(true)
      setDetail(detail)
      setClosed(closed)
      setPreferredKind(preferredKind)
    },
    close: onClose,
  }))

  return (
    <>
      <Snackbar
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        open={open}
        onClose={onClose}
        sx={{
          '.MuiSnackbarContent-root': {
            width: '520px',
            maxWidth: 'calc(100vw - 32px)',
            boxSizing: 'border-box',
            maxHeight: '480px',
            overflowY: 'auto',
            backgroundColor: theme.palette.background.paper,
            color: theme.palette.text.primary,
          },
          '.MuiSnackbarContent-message': { width: '100%', minWidth: 0 },
        }}
        message={
          detail ? (
            <InnerConnectionDetail
              data={detail}
              closed={closed}
              preferredKind={preferredKind}
              onClose={onClose}
              canEdit={rules.canEdit}
              onAddRule={(target) => {
                rules.open([target])
                onClose()
              }}
            />
          ) : null
        }
      />
      {rules.editor}
    </>
  )
}

interface InnerProps {
  data: IConnectionsItem
  closed: boolean
  preferredKind: ConnectionRuleKind
  onClose?: () => void
  canEdit: boolean
  onAddRule: (target: RuleInput) => void
}

const InnerConnectionDetail = ({
  data,
  closed,
  preferredKind,
  onClose,
  canEdit,
  onAddRule,
}: InnerProps) => {
  const { t } = useTranslation()
  const { metadata, rulePayload } = data
  const targets = getConnectionRuleTargets(metadata)
  const domainName = targets.domain?.value
  const [root, setRoot] = useState<string>()
  useEffect(() => {
    if (!domainName) return
    let active = true
    void getConnectionRootDomain(domainName)
      .then((domain) => {
        if (active && domain) setRoot(domain)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [domainName])
  const choices = [
    {
      kind: 'domain',
      label: t('connections.ruleDialog.domain'),
      rule: targets.domain,
    },
    {
      kind: 'destination',
      label: t('connections.ruleDialog.destinationIp'),
      rule: targets.destination,
    },
    {
      kind: 'process',
      label: t('connections.components.fields.process'),
      rule: targets.process,
    },
    {
      kind: 'source',
      label: t('connections.ruleDialog.sourceIp'),
      rule: targets.source,
    },
    {
      kind: 'suffix',
      label: root,
      rule: root ? { type: 'DOMAIN-SUFFIX', value: root } : undefined,
    },
  ].filter((option) => option.rule && !/[,\r\n]/u.test(option.rule.value))
  const [kind, setKind] = useState<string>(preferredKind)
  const selected = choices.find((choice) => choice.kind === kind) ?? choices[0]
  const theme = useTheme()
  const chains = [...data.chains].reverse().join(' / ')
  const rule = rulePayload ? `${data.rule}(${rulePayload})` : data.rule
  const hostAddress =
    metadata.host || metadata.destinationIP || metadata.remoteDestination
  const host = `${hostAddress}:${metadata.destinationPort}`
  const Destination = metadata.destinationIP
    ? metadata.destinationIP
    : metadata.remoteDestination

  const information = [
    { label: t('connections.components.fields.host'), value: host },
    {
      label: t('shared.labels.downloaded'),
      value: parseTraffic(data.download).join(' '),
    },
    {
      label: t('shared.labels.uploaded'),
      value: parseTraffic(data.upload).join(' '),
    },
    {
      label: t('connections.components.fields.dlSpeed'),
      value: parseTraffic(data.curDownload ?? -1).join(' ') + '/s',
    },
    {
      label: t('connections.components.fields.ulSpeed'),
      value: parseTraffic(data.curUpload ?? -1).join(' ') + '/s',
    },
    {
      label: t('connections.components.fields.chains'),
      value: chains,
    },
    { label: t('connections.components.fields.rule'), value: rule },
    {
      label: t('connections.components.fields.process'),
      value: `${metadata.process ?? ''}${metadata.processPath ? `(${metadata.processPath})` : ''}`,
    },
    {
      label: t('connections.components.fields.time'),
      value: dayjs(data.start).fromNow(),
    },
    {
      label: t('connections.components.fields.source'),
      value: `${metadata.sourceIP}:${metadata.sourcePort}`,
    },
    {
      label: t('connections.components.fields.destination'),
      value: Destination,
    },
    {
      label: t('connections.components.fields.destinationPort'),
      value: `${metadata.destinationPort}`,
    },
    {
      label: t('connections.components.fields.type'),
      value: `${metadata.type}(${metadata.network})`,
    },
  ]

  const onDelete = useLockFn(async () => closeConnection(data.id))

  return (
    <Box
      sx={{
        width: '100%',
        minWidth: 0,
        userSelect: 'text',
        color: theme.palette.text.secondary,
      }}
    >
      {information.map((each) => (
        <div key={each.label}>
          <b>{each.label}</b>
          <span
            style={{
              wordBreak: 'break-all',
              color: theme.palette.text.primary,
            }}
          >
            : {each.value}
          </span>
        </div>
      ))}

      <Box
        sx={{
          display: 'flex',
          justifyContent: 'flex-end',
          gap: 1,
          flexWrap: 'wrap',
          mt: 1,
        }}
      >
        {choices.length > 1 && (
          <Select
            size="small"
            value={selected.kind}
            inputProps={{ 'aria-label': t('connections.ruleDialog.entry') }}
            onChange={(e) => setKind(e.target.value)}
            sx={{ maxWidth: 175 }}
          >
            {choices.map(({ kind, label }) => (
              <MenuItem key={kind} value={kind}>
                {label}
              </MenuItem>
            ))}
          </Select>
        )}
        <Button
          variant="outlined"
          disabled={!canEdit || !selected?.rule}
          onClick={() => {
            if (selected?.rule)
              onAddRule({ ...selected.rule, policy: data.chains.at(-1) })
          }}
        >
          {t('connections.ruleDialog.entry')}
        </Button>
        {!closed && (
          <Button
            variant="contained"
            title={t('connections.components.actions.closeConnection')}
            onClick={() => {
              onDelete()
              onClose?.()
            }}
          >
            {t('connections.components.actions.closeConnection')}
          </Button>
        )}
      </Box>
      {(!canEdit || !selected) && (
        <Box sx={{ mt: 1, typography: 'caption' }}>
          {t(
            selected
              ? 'connections.ruleDialog.noProfile'
              : 'connections.ruleDialog.noMetadata',
          )}
        </Box>
      )}
    </Box>
  )
}
