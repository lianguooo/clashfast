import {
  VerticalAlignBottomRounded,
  VerticalAlignTopRounded,
} from '@mui/icons-material'
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  LinearProgress,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import { useLockFn } from 'ahooks'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { MonacoEditor, Switch } from '@/components/base'
import { useAppRefreshers } from '@/providers/app-data-context'
import { saveRuleFile } from '@/services/cmds'
import { mutate } from '@/services/mutate'
import { errorDetail, showNotice } from '@/services/notice-service'
import { useThemeMode } from '@/services/states'
import type { TranslationKey } from '@/types/generated/i18n-keys'
import { MONACO_FONT_FAMILY } from '@/utils/font-family'
import getSystem from '@/utils/get-system'
import { isValidIpCidr } from '@/utils/network'

import {
  addMembers,
  addressLines,
  addressTypes,
  assignPolicy,
  indexRules,
  initialPolicy,
  readRuleDraft,
  ruleKey,
  safePolicy,
  validGroupName,
  writeRuleDraft,
  type RuleInput,
  type RuleDraft,
} from './rule-groups'
import { RuleSelection } from './rule-selection'
import { loadRuleSource } from './rule-source'

interface Props {
  groupsUid: string
  mergeUid: string
  profileUid: string
  property: string
  open: boolean
  onClose: () => void
  initialRules?: readonly RuleInput[]
  requireCurrent?: boolean
}

const portValidator = (value: string): boolean => {
  return new RegExp(
    '^(?:[1-9]\\d{0,3}|[1-5]\\d{4}|6[0-4]\\d{3}|65[0-4]\\d{2}|655[0-2]\\d|6553[0-5])$',
  ).test(value)
}

const rules: {
  name: string
  required?: boolean
  example?: string
  noResolve?: boolean
  validator?: (value: string) => boolean
}[] = [
  {
    name: 'DOMAIN',
    example: 'example.com',
  },
  {
    name: 'DOMAIN-SUFFIX',
    example: 'example.com',
  },
  {
    name: 'DOMAIN-KEYWORD',
    example: 'example',
  },
  {
    name: 'DOMAIN-REGEX',
    example: 'example.*',
  },
  {
    name: 'GEOSITE',
    example: 'youtube',
  },
  {
    name: 'GEOIP',
    example: 'CN',
    noResolve: true,
  },
  {
    name: 'SRC-GEOIP',
    example: 'CN',
  },
  {
    name: 'IP-ASN',
    example: '13335',
    noResolve: true,
    validator: (value) => (+value ? true : false),
  },
  {
    name: 'SRC-IP-ASN',
    example: '9808',
    validator: (value) => (+value ? true : false),
  },
  {
    name: 'IP-CIDR',
    example: '127.0.0.0/8',
    noResolve: true,
    validator: isValidIpCidr,
  },
  {
    name: 'IP-CIDR6',
    example: '2620:0:2d0:200::7/32',
    noResolve: true,
    validator: isValidIpCidr,
  },
  {
    name: 'SRC-IP-CIDR',
    example: '192.168.1.201/32',
    validator: isValidIpCidr,
  },
  {
    name: 'IP-SUFFIX',
    example: '8.8.8.8/24',
    noResolve: true,
    validator: isValidIpCidr,
  },
  {
    name: 'SRC-IP-SUFFIX',
    example: '192.168.1.201/8',
    validator: isValidIpCidr,
  },
  {
    name: 'SRC-PORT',
    example: '7777',
    validator: (value) => portValidator(value),
  },
  {
    name: 'DST-PORT',
    example: '80',
    validator: (value) => portValidator(value),
  },
  {
    name: 'IN-PORT',
    example: '7897',
    validator: (value) => portValidator(value),
  },
  {
    name: 'DSCP',
    example: '4',
  },
  {
    name: 'PROCESS-NAME',
    example: getSystem() === 'windows' ? 'chrome.exe' : 'curl',
  },
  {
    name: 'PROCESS-PATH',
    example:
      getSystem() === 'windows'
        ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
        : '/usr/bin/wget',
  },
  {
    name: 'PROCESS-NAME-REGEX',
    example: '.*telegram.*',
  },
  {
    name: 'PROCESS-PATH-REGEX',
    example:
      getSystem() === 'windows' ? '(?i).*Application\\chrome.*' : '.*bin/wget',
  },
  {
    name: 'NETWORK',
    example: 'udp',
    validator: (value) => ['tcp', 'udp'].includes(value),
  },
  {
    name: 'UID',
    example: '1001',
    validator: (value) => (+value ? true : false),
  },
  {
    name: 'IN-TYPE',
    example: 'SOCKS/HTTP',
  },
  {
    name: 'IN-USER',
    example: 'mihomo',
  },
  {
    name: 'IN-NAME',
    example: 'ss',
  },
  {
    name: 'SUB-RULE',
    example: '(NETWORK,tcp)',
  },
  {
    name: 'RULE-SET',
    example: 'providername',
    noResolve: true,
  },
  {
    name: 'AND',
    example: '((DOMAIN,baidu.com),(NETWORK,UDP))',
  },
  {
    name: 'OR',
    example: '((NETWORK,UDP),(DOMAIN,baidu.com))',
  },
  {
    name: 'NOT',
    example: '((DOMAIN,baidu.com))',
  },
  {
    name: 'MATCH',
    required: false,
  },
]

const RULE_TYPE_LABEL_KEYS: Record<string, string> = Object.fromEntries(
  rules.map((rule) => [
    rule.name,
    `rules.modals.editor.ruleTypes.${rule.name}`,
  ]),
)

const builtinProxyPolicies = ['DIRECT', 'REJECT', 'REJECT-DROP', 'PASS']

const PROXY_POLICY_LABEL_KEYS: Record<string, TranslationKey> =
  builtinProxyPolicies.reduce(
    (acc, policy) => {
      acc[policy] =
        `proxies.components.enums.policies.${policy}` as TranslationKey
      return acc
    },
    {} as Record<string, TranslationKey>,
  )

type Source = Awaited<ReturnType<typeof loadRuleSource>>

export const RulesEditorViewer = (props: Props) =>
  props.open ? (
    <RuleLoader
      key={JSON.stringify([
        props.profileUid,
        props.property,
        props.groupsUid,
        props.mergeUid,
        props.requireCurrent,
        props.initialRules,
      ])}
      {...props}
    />
  ) : null

function RuleLoader(props: Props) {
  const {
    profileUid,
    property,
    groupsUid,
    mergeUid,
    requireCurrent = false,
    onClose,
  } = props
  const { t } = useTranslation()
  const [source, setSource] = useState<Source>()
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const changed = t('connections.ruleDialog.profileChanged')
  useEffect(() => {
    if (source) return
    let disposed = false
    loadRuleSource(
      profileUid,
      property,
      groupsUid,
      mergeUid,
      requireCurrent,
      changed,
    )
      .then((data) => {
        if (!disposed) setSource(data)
      })
      .catch((reason: unknown) => {
        if (!disposed) setError(errorDetail(reason))
      })
    return () => {
      disposed = true
    }
  }, [
    profileUid,
    property,
    groupsUid,
    mergeUid,
    requireCurrent,
    attempt,
    changed,
    source,
  ])
  if (source) return <RuleEditor {...props} source={source} />
  return (
    <Dialog open fullWidth onClose={onClose}>
      <DialogTitle>{t('rules.modals.editor.title')}</DialogTitle>
      <DialogContent>
        {error ? (
          <Alert
            severity="error"
            action={
              <Button
                onClick={() => {
                  setError('')
                  setAttempt((count) => count + 1)
                }}
              >
                {t('shared.actions.retry')}
              </Button>
            }
          >
            {error}
          </Alert>
        ) : (
          <LinearProgress />
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('shared.actions.cancel')}</Button>
      </DialogActions>
    </Dialog>
  )
}

const noRules: readonly RuleInput[] = []

function RuleEditor({
  source,
  property,
  profileUid,
  requireCurrent = false,
  initialRules = noRules,
  onClose,
}: Props & { source: Source }) {
  const { t } = useTranslation()
  const themeMode = useThemeMode()
  const { refreshRules } = useAppRefreshers()
  const mountedRef = useRef(false)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])
  const [original] = useState(() => {
    try {
      return readRuleDraft(source.text)
    } catch {
      return null
    }
  })
  const [draft, setDraft] = useState(() => original ?? readRuleDraft(''))
  const [advanced, setAdvanced] = useState(!original)
  const [text, setText] = useState(source.text)
  const [error, setError] = useState(() =>
    original ? '' : t('rules.groups.invalidDocument'),
  )
  const [saving, setSaving] = useState(false)
  const [discard, setDiscard] = useState(false)
  const [edited, setEdited] = useState(false)
  const { rows, members } = useMemo(
    () => indexRules(draft, source.original),
    [draft, source.original],
  )
  const policies = useMemo(
    () => [...new Set([...builtinProxyPolicies, ...source.policies])],
    [source],
  )
  const [ruleType, setRuleType] = useState(() => {
    const type = initialRules.every(
      (rule) => rule.type === initialRules[0]?.type,
    )
      ? initialRules[0]?.type
      : 'DOMAIN'
    return rules.find((rule) => rule.name === type) ?? rules[0]
  })
  const [content, setContent] = useState(() =>
    initialRules.map((rule) => rule.value).join('\n'),
  )
  const [policy, setPolicy] = useState(() =>
    initialRules.length
      ? initialPolicy(initialRules, members, policies)
      : builtinProxyPolicies[0],
  )
  const [noResolve, setNoResolve] = useState<boolean>()
  const [groupName, setGroupName] = useState('')
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set())
  const bulk = selected.size > 0
  const address = addressTypes.has(ruleType.name)
  const fieldEnabled = ruleType.required ?? true
  const hasEntry = !!content.trim() || !fieldEnabled
  const pendingBatch = bulk && (!!groupName.trim() || !!policy)
  const pending = bulk ? pendingBatch : hasEntry || !!groupName.trim()
  const activeRule = members.get(
    ruleKey({ type: ruleType.name, value: content.trim() }),
  )?.member
  const noResolveValue = noResolve ?? activeRule?.noResolve ?? false
  const selectionMode = (keys: string[]) => {
    if (!!keys.length !== bulk) {
      setPolicy(keys.length ? null : builtinProxyPolicies[0])
      setGroupName('')
    }
    setSelected(new Set(keys))
    setError('')
  }
  const stage = (next: RuleDraft) => {
    setDraft(next)
    setError('')
    setEdited(true)
  }
  const clearEntry = () => {
    selectionMode([])
    setNoResolve(undefined)
    setContent('')
    setGroupName('')
    if (!fieldEnabled) setRuleType(rules[0])
  }
  const validateDocument = (raw: string) => {
    try {
      return readRuleDraft(raw)
    } catch {
      throw new Error(t('rules.groups.invalidDocument'))
    }
  }
  const compose = (section: 'prepend' | 'append' = 'prepend') => {
    const group = groupName.trim()
    if (group && !validGroupName(group))
      throw new Error(t('rules.groups.invalidGroup'))
    const invalid = t('rules.modals.editor.form.validation.invalidRule')
    if (bulk) {
      const targets = [...selected].map((key) => members.get(key)?.member)
      if (targets.some((target) => !target)) throw new Error(invalid)
      const next = policy
        ? assignPolicy(
            draft,
            members,
            targets.filter((target) => !!target),
            policy,
          )
        : draft
      return addMembers(next, group, [...selected])
    }
    const value = fieldEnabled ? content.trim() : ''
    if (fieldEnabled && !value)
      throw new Error(
        t(
          group
            ? 'rules.groups.noTarget'
            : 'rules.modals.editor.form.validation.conditionRequired',
        ),
      )
    if (!policy || !policies.includes(policy))
      throw new Error(t('rules.groups.choosePolicy'))
    const type = ruleType.name
    if (
      address ||
      ['PROCESS-PATH', 'PROCESS-NAME', 'SRC-IP-CIDR'].includes(type)
    ) {
      if (
        !address &&
        ((ruleType.validator && !ruleType.validator(value)) ||
          !safePolicy(value))
      )
        throw new Error(invalid)
      const { targets, line } = address
        ? addressLines(value, type)
        : { targets: [{ type, value }], line: undefined }
      if (!targets) throw new Error(t('rules.groups.badLine', { line }))
      const next = assignPolicy(draft, members, targets, policy, {
        section,
        noResolve: ruleType.noResolve ? noResolve : undefined,
      })
      return addMembers(next, group, targets.map(ruleKey))
    }
    if (ruleType.validator && !ruleType.validator(value))
      throw new Error(invalid)
    const raw =
      type +
      (value ? ',' + value : '') +
      ',' +
      policy +
      (ruleType.noResolve && noResolve ? ',no-resolve' : '')
    const list = draft[section]
    if (list.includes(raw)) return draft
    return {
      ...draft,
      [section]: section === 'prepend' ? [raw, ...list] : [...list, raw],
    }
  }
  const addToDraft = (section: 'prepend' | 'append') => {
    try {
      stage(compose(section))
      clearEntry()
    } catch (reason) {
      setError(errorDetail(reason))
    }
  }
  const toggleAdvanced = () => {
    try {
      if (advanced) {
        setDraft(validateDocument(text))
      } else {
        const next = pending ? compose() : draft
        setText(next === original ? source.text : writeRuleDraft(next))
      }
      clearEntry()
      setAdvanced(!advanced)
    } catch (reason) {
      setError(errorDetail(reason))
    }
  }
  const close = () => {
    if (saving) return
    if (edited || text !== source.text) setDiscard(true)
    else onClose()
  }
  const save = useLockFn(async () => {
    if (saving) return
    setError('')
    setSaving(true)
    try {
      const next = advanced
        ? validateDocument(text)
        : pending
          ? compose()
          : draft
      const data = advanced ? text : writeRuleDraft(next)
      const result = await mutate(
        () =>
          saveRuleFile(property, data, source.text, profileUid, requireCurrent),
        {
          id: 'save-profile-file:' + property,
          errorNotice: false,
        },
      )
      if (!mountedRef.current) return
      if (!result.ok || !result.value) {
        setError(t('connections.ruleDialog.applyFailed'))
        return
      }
      if (requireCurrent)
        void refreshRules().catch((error) => showNotice.error(error))
      showNotice.success(
        requireCurrent
          ? 'connections.ruleDialog.saved'
          : 'shared.feedback.notifications.saved',
      )
      onClose()
    } catch (reason) {
      if (mountedRef.current) setError(errorDetail(reason))
    } finally {
      if (mountedRef.current) setSaving(false)
    }
  })

  const label = (option: string) =>
    Object.hasOwn(PROXY_POLICY_LABEL_KEYS, option)
      ? t(PROXY_POLICY_LABEL_KEYS[option])
      : option
  const chooser = ruleType.name === 'RULE-SET' || ruleType.name === 'SUB-RULE'
  const hasChanges = advanced
    ? text !== source.text
    : pending || draft !== original
  return (
    <>
      <Dialog
        open
        fullWidth
        maxWidth="lg"
        onClose={close}
        disableEnforceFocus={advanced}
        slotProps={{
          paper: {
            sx: {
              width: 'calc(100% - 32px)',
              maxWidth: 1100,
              m: 2,
              height: 'min(740px, calc(100% - 32px))',
              maxHeight: 'calc(100% - 32px)',
            },
          },
        }}
      >
        <DialogTitle
          sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          {t('rules.modals.editor.title')}
          <Button size="small" disabled={saving} onClick={toggleAdvanced}>
            {t(
              advanced
                ? 'shared.editorModes.visualization'
                : 'shared.editorModes.advanced',
            )}
          </Button>
        </DialogTitle>
        <DialogContent
          inert={saving}
          sx={{
            display: 'flex',
            flexDirection: 'column',
            gap: 1.5,
            pt: 1,
            pb: 1,
          }}
        >
          {advanced ? (
            <MonacoEditor
              height="100%"
              language="yaml"
              value={text}
              theme={themeMode === 'light' ? 'light' : 'vs-dark'}
              options={{
                tabSize: 2,
                minimap: {
                  enabled: document.documentElement.clientWidth >= 1500,
                },
                mouseWheelZoom: true,
                quickSuggestions: {
                  strings: true,
                  comments: true,
                  other: true,
                },
                padding: { top: 24 },
                fontFamily: MONACO_FONT_FAMILY,
                fontLigatures: false,
                smoothScrolling: true,
              }}
              onChange={(value) => setText(value ?? '')}
            />
          ) : (
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: 'minmax(248px, 40%) minmax(0, 1fr)',
                gap: 2.5,
                height: '100%',
                minHeight: 0,
                '@media (max-width: 700px)': {
                  gridTemplateColumns: '1fr',
                  gridTemplateRows: 'auto minmax(300px,1fr)',
                  height: 'auto',
                  minHeight: 'auto',
                },
              }}
            >
              <Stack
                spacing={2}
                sx={{ minWidth: 0, overflowY: 'auto', pt: 1, px: 0.25 }}
                onChange={() => {
                  setEdited(true)
                  setError('')
                }}
              >
                {bulk ? (
                  <Box
                    sx={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                    }}
                  >
                    <Typography variant="subtitle2">
                      {t('rules.groups.selection', { count: selected.size })}
                    </Typography>
                    <Button size="small" onClick={() => selectionMode([])}>
                      {t('rules.groups.cancelSelection')}
                    </Button>
                  </Box>
                ) : (
                  <>
                    <Autocomplete
                      size="small"
                      disableClearable
                      renderInput={(params) => (
                        <TextField
                          {...params}
                          label={t('rules.modals.editor.form.labels.type')}
                        />
                      )}
                      options={rules}
                      value={ruleType}
                      getOptionLabel={(option) =>
                        t(RULE_TYPE_LABEL_KEYS[option.name] ?? option.name)
                      }
                      onChange={(_, value) => {
                        if (!addressTypes.has(value.name)) setGroupName('')
                        setRuleType(value)
                        setNoResolve(undefined)
                        setError('')
                      }}
                    />
                    {fieldEnabled &&
                      (chooser ? (
                        <Autocomplete
                          size="small"
                          options={
                            ruleType.name === 'RULE-SET'
                              ? source.ruleSets
                              : source.subRules
                          }
                          value={content || null}
                          onChange={(_, value) => {
                            setContent(value ?? '')
                            setEdited(true)
                          }}
                          renderInput={(params) => (
                            <TextField
                              {...params}
                              label={t(
                                'rules.modals.editor.form.labels.content',
                              )}
                            />
                          )}
                        />
                      ) : (
                        <TextField
                          size="small"
                          autoComplete="off"
                          autoCorrect="off"
                          autoCapitalize="off"
                          spellCheck={false}
                          label={t('rules.modals.editor.form.labels.content')}
                          placeholder={
                            address
                              ? t('rules.groups.lineHint')
                              : ruleType.example
                          }
                          value={content}
                          multiline={address}
                          maxRows={address ? 6 : undefined}
                          onChange={(event) => setContent(event.target.value)}
                        />
                      ))}
                  </>
                )}
                <Autocomplete
                  size="small"
                  options={policies}
                  value={policy}
                  getOptionLabel={label}
                  onChange={(_, value) => {
                    setPolicy(value)
                    setEdited(true)
                    setError('')
                  }}
                  renderInput={(params) => (
                    <TextField
                      {...params}
                      label={t('rules.modals.editor.form.labels.proxyPolicy')}
                      placeholder={
                        bulk
                          ? t('rules.groups.keepPolicy')
                          : t('rules.groups.choosePolicy')
                      }
                    />
                  )}
                />
                {!bulk && ruleType.noResolve && (
                  <FormControlLabel
                    control={
                      <Switch
                        checked={noResolveValue}
                        onChange={() => setNoResolve(!noResolveValue)}
                      />
                    }
                    label={t('rules.modals.editor.form.toggles.noResolve')}
                  />
                )}
                {(bulk || address) && (
                  <Autocomplete
                    size="small"
                    freeSolo
                    options={draft.groups.map((group) => group.name)}
                    value={groupName || null}
                    inputValue={groupName}
                    onInputChange={(_, value, reason) => {
                      if (reason !== 'reset') {
                        setGroupName(value)
                        setEdited(true)
                        setError('')
                      }
                    }}
                    renderInput={(params) => (
                      <TextField
                        {...params}
                        label={t('rules.groups.groupName')}
                        placeholder={t('rules.groups.groupHint')}
                      />
                    )}
                  />
                )}
                {bulk ? (
                  <Button
                    variant="outlined"
                    disabled={!pendingBatch}
                    onClick={() => addToDraft('prepend')}
                  >
                    {t('rules.groups.applySelection')}
                  </Button>
                ) : (
                  <Stack spacing={1}>
                    <Button
                      variant="outlined"
                      startIcon={<VerticalAlignTopRounded />}
                      onClick={() => addToDraft('prepend')}
                    >
                      {t('rules.modals.editor.form.actions.prependRule')}
                    </Button>
                    <Button
                      startIcon={<VerticalAlignBottomRounded />}
                      onClick={() => addToDraft('append')}
                    >
                      {t('rules.modals.editor.form.actions.appendRule')}
                    </Button>
                  </Stack>
                )}
              </Stack>
              <RuleSelection
                draft={draft}
                rows={rows}
                selected={selected}
                allowSelection={bulk || !hasEntry}
                select={selectionMode}
                change={stage}
              />
            </Box>
          )}
        </DialogContent>
        {error && (
          <Alert
            severity="error"
            sx={{
              mx: 2,
              overflowWrap: 'anywhere',
              maxHeight: 120,
              overflow: 'auto',
            }}
          >
            {error}
          </Alert>
        )}
        <DialogActions>
          <Button onClick={close} disabled={saving}>
            {t('shared.actions.cancel')}
          </Button>
          <Button
            onClick={save}
            variant="contained"
            loading={saving}
            disabled={!hasChanges}
          >
            {t(
              requireCurrent
                ? 'connections.ruleDialog.saveAndApply'
                : 'shared.actions.save',
            )}
          </Button>
        </DialogActions>
      </Dialog>
      <Dialog open={discard} onClose={() => setDiscard(false)}>
        <DialogTitle>{t('rules.groups.discard')}</DialogTitle>
        <DialogActions>
          <Button onClick={() => setDiscard(false)}>
            {t('shared.actions.cancel')}
          </Button>
          <Button color="error" onClick={onClose}>
            {t('shared.actions.confirm')}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  )
}
