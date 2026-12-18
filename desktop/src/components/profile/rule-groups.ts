import { dump, loadAll } from 'js-yaml'
import isFQDN from 'validator/es/lib/isFQDN'
import isIP from 'validator/es/lib/isIP'

import {
  getAddressRule,
  getConnectionIPRule,
} from '@/components/connection/connection-rule'

const groupsField = 'x-clashfast-rule-groups-v1'

export interface RuleInput {
  type: string
  value: string
  policy?: string
}

interface RuleGroup {
  name: string
  members: string[]
}

export interface RuleDraft {
  extra: Record<string, unknown>
  prepend: string[]
  append: string[]
  delete: string[]
  groups: RuleGroup[]
}

const isStringArray = (list: unknown): list is string[] =>
  Array.isArray(list) && list.every((value) => typeof value === 'string')

export const validGroupName = (name: string) =>
  !!name && name.length <= 64 && name.trim() === name && !/[\n\r\t]/u.test(name)

export function readRuleDraft(text: string): RuleDraft {
  const docs = loadAll(text)
  if (docs.length > 1) throw new Error('Multiple YAML documents')
  const parsed = docs[0] ?? {}
  if (
    typeof parsed !== 'object' ||
    Object.getPrototypeOf(parsed) !== Object.prototype
  )
    throw new Error('Invalid rule document')
  const {
    prepend,
    append,
    delete: deleted,
    [groupsField]: metadata,
    ...extra
  } = parsed as Record<string, unknown>
  const groups = metadata ?? []
  const names = new Set<string>()
  if (!Array.isArray(groups)) throw new Error('Invalid rule groups')
  for (const group of groups) {
    if (
      typeof group?.name !== 'string' ||
      !validGroupName(group.name) ||
      names.has(group.name) ||
      !isStringArray(group.members)
    )
      throw new Error('Invalid rule group')
    names.add(group.name)
  }
  const list = (value: unknown) => {
    if (value == null) return []
    if (!isStringArray(value)) throw new Error('Invalid rule sequence')
    return value
  }
  return {
    extra,
    prepend: list(prepend),
    append: list(append),
    delete: list(deleted),
    groups,
  }
}

export function writeRuleDraft(draft: RuleDraft) {
  const { extra, groups, ...rules } = draft
  return dump(
    { ...extra, ...rules, ...(groups.length ? { [groupsField]: groups } : {}) },
    { forceQuotes: true },
  )
}

export function addMembers(
  draft: RuleDraft,
  name: string,
  keys: string[],
): RuleDraft {
  if (!name) return draft
  if (!validGroupName(name) || keys.length === 0)
    throw new Error('Invalid rule group')
  const found = draft.groups.some((group) => group.name === name)
  const groups = found ? draft.groups : [...draft.groups, { name, members: [] }]
  return {
    ...draft,
    groups: groups.map((group) =>
      group.name !== name
        ? group
        : { ...group, members: [...new Set([...group.members, ...keys])] },
    ),
  }
}

export function removeMembers(
  draft: RuleDraft,
  name: string,
  keys?: ReadonlySet<string>,
): RuleDraft {
  const groups = draft.groups.flatMap((group) => {
    if (group.name !== name) return [group]
    const members = keys ? group.members.filter((key) => !keys.has(key)) : []
    return members.length ? [{ ...group, members }] : []
  })
  return { ...draft, groups }
}

export const addressTypes = new Set([
  'DOMAIN',
  'DOMAIN-SUFFIX',
  'IP-CIDR',
  'IP-CIDR6',
])
const simpleTypes = new Set([
  ...addressTypes,
  'DOMAIN-KEYWORD',
  'GEOIP',
  'GEOSITE',
  'RULE-SET',
  'SRC-IP-CIDR',
  'PROCESS-PATH',
  'PROCESS-NAME',
])
export const safePolicy = (name: string) =>
  !!name && name === name.trim() && !/[,\r\n]/u.test(name)

export function ruleKey({ type, value }: RuleInput) {
  return type + ',' + (type.startsWith('DOMAIN') ? value.toLowerCase() : value)
}

// Only simple rules have an unambiguous policy position. Preserve complex expressions verbatim.
function parseMember(raw: string) {
  const parts = raw.split(',').map((part) => part.trim())
  const [type, value, policy] = parts
  if (
    !simpleTypes.has(type) ||
    !value ||
    !policy ||
    (parts.length !== 3 && !(parts.length === 4 && parts[3] === 'no-resolve'))
  )
    return
  return {
    type,
    value,
    policy,
    key: ruleKey({ type, value }),
    noResolve: parts.length === 4,
  }
}

export interface RuleRow {
  raw: string
  index: number
  deleted: boolean
  source: 'prepend' | 'original' | 'append'
  member?: NonNullable<ReturnType<typeof parseMember>>
}

export function indexRules(draft: RuleDraft, original: string[]) {
  const deleted = new Set(draft.delete)
  const members = new Map<string, RuleRow>()
  const rows: RuleRow[] = []
  const add = (source: RuleRow['source'], lines: string[]) =>
    lines.forEach((raw, index) => {
      const row: RuleRow = {
        raw,
        index,
        source,
        deleted: source === 'original' && deleted.has(raw),
      }
      const member = !row.deleted && parseMember(raw)
      // Only the first active occurrence can determine routing for this condition.
      if (member && !members.has(member.key)) {
        row.member = member
        members.set(member.key, row)
      }
      rows.push(row)
    })
  add('prepend', draft.prepend)
  add('original', original)
  add('append', draft.append)
  return { rows, members }
}

export function addressLines(text: string, type: string) {
  const unique = new Map<string, RuleInput>()
  const lines = text.split(/\r?\n/u)
  for (const [index, line] of lines.entries()) {
    const value = line.trim()
    if (!value) continue
    const target = isIP(value)
      ? getAddressRule(value, false)
      : value.includes('/')
        ? getConnectionIPRule(value, false)
        : isFQDN(value, { require_tld: false, allow_underscores: true }) &&
            type.startsWith('DOMAIN')
          ? { type, value }
          : undefined
    if (!target) return { line: index + 1 }
    const key = ruleKey(target)
    if (!unique.has(key)) unique.set(key, target)
  }
  return { targets: [...unique.values()] }
}

// The subscription is read-only. Overrides of its rules go before it, while extension rules keep their position.
export function assignPolicy(
  draft: RuleDraft,
  members: ReadonlyMap<string, RuleRow>,
  targets: RuleInput[],
  policy: string,
  options: { section?: 'prepend' | 'append'; noResolve?: boolean } = {},
): RuleDraft {
  if (!safePolicy(policy)) throw new Error('Invalid rule policy')
  const next = {
    ...draft,
    prepend: [...draft.prepend],
    append: [...draft.append],
  }
  const added: string[] = []
  const overrides: string[] = []
  for (const target of targets) {
    if (!simpleTypes.has(target.type) || !safePolicy(target.value))
      throw new Error('Invalid rule condition')
    const row = members.get(ruleKey(target))
    const old = row?.member
    const noResolve = options.noResolve ?? old?.noResolve
    const raw = [
      target.type,
      old?.value ?? target.value,
      policy,
      ...(noResolve ? ['no-resolve'] : []),
    ].join(',')
    if (!row) added.push(raw)
    else if (row.source === 'original') overrides.push(raw)
    else next[row.source][row.index] = raw
  }
  next.prepend = [
    ...overrides,
    ...(options.section === 'append' ? [] : added),
    ...next.prepend,
  ]
  if (options.section === 'append') next.append.push(...added)
  return next
}

export function initialPolicy(
  targets: readonly RuleInput[],
  members: ReadonlyMap<string, RuleRow>,
  policies: readonly string[],
) {
  const choices = new Set(
    targets.map((target) => {
      const existing = members.get(ruleKey(target))?.member?.policy
      return target.policy && policies.includes(target.policy)
        ? target.policy
        : existing && policies.includes(existing)
          ? existing
          : null
    }),
  )
  return choices.size === 1 ? [...choices][0] : null
}
