import isFQDN from 'validator/es/lib/isFQDN'

import { getAddressRule } from '@/components/connection/connection-rule'
import { ruleKey, type RuleInput } from '@/components/profile/rule-groups'

export type RouteFilter = 'all' | 'proxy' | 'direct'
export interface LogRoute {
  via?: Exclude<RouteFilter, 'all'>
  rule?: RuleInput
}

const remote = /^(?:\[([^\]]+)\]|([^\s:]+)):(\d{1,5}) (.+)$/u
const dial = /^\[(TCP|UDP)\] /u

// Only the destination in Mihomo's forwarding log is a rule target.
// Addresses in the source, matched rule and diagnostic suffix are unrelated.
export function parseLogRoute(payload: string): LogRoute | undefined {
  if (!dial.test(payload) || /[\r\n]/u.test(payload)) return
  const parts = payload.split(' --> ')
  if (parts.length !== 2) return
  const result = remote.exec(parts[1])
  if (!result || Number(result[3]) > 65535 || !Number(result[3])) return
  const host = (result[1] ?? result[2]).toLowerCase().replace(/\.$/u, '')
  const target =
    getAddressRule(host, false) ??
    (!result[1] &&
    !/^[\d.]+$/u.test(host) &&
    isFQDN(host, { require_tld: false, allow_underscores: true })
      ? { type: 'DOMAIN', value: host }
      : undefined)
  const tail = result[4]
  if (/^\[(TCP|UDP)\] dial /u.test(parts[0]) && tail.startsWith('error: ')) {
    return target ? { rule: target } : undefined
  }
  const match = /^(?:(?:match .+|doesn't match any rule) )?using (.+)$/u.exec(
    tail,
  )
  if (!match) return
  const chain = match[1].trim()
  if (!chain) return
  const expanded = /^(.+)\[([^\][]+)\]$/u.exec(chain)
  const end = expanded?.[2] ?? chain
  const via =
    end === 'DIRECT'
      ? 'direct'
      : /^(?:REJECT(?:-DROP)?|PASS|COMPATIBLE)$/u.test(end)
        ? undefined
        : 'proxy'
  const policy = expanded?.[1] ?? chain
  return { via, rule: target && { ...target, policy } }
}

// Snapshot the filtered rows before the editor opens. Later log events must
// never join an in-progress bulk edit.
export function uniqueLogRules(rows: readonly { route?: LogRoute }[]) {
  const rules = new Map<string, RuleInput>()
  for (const { route } of rows) {
    if (!route?.rule) continue
    const rule = route.rule
    const key = ruleKey(rule)
    const existing = rules.get(key)
    if (!existing) rules.set(key, rule)
    else if (existing.policy !== rule.policy)
      rules.set(key, { type: rule.type, value: rule.value })
  }
  return [...rules.values()]
}
