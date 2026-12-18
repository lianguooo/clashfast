import { expect, it } from 'vitest'

import {
  addMembers,
  addressLines,
  assignPolicy,
  indexRules,
  initialPolicy,
  readRuleDraft,
  removeMembers,
  ruleKey,
  writeRuleDraft,
} from './rule-groups'

it('deduplicates a mixed log snapshot and keeps IPv4 and IPv6 host masks', () => {
  const { targets } = addressLines(
    'api.openai.com\n192.0.2.1\n2001:db8::1\nAPI.OpenAI.com\n192.0.2.1/32',
    'DOMAIN',
  )
  expect(targets?.map(ruleKey)).toEqual([
    'DOMAIN,api.openai.com',
    'IP-CIDR,192.0.2.1/32',
    'IP-CIDR6,2001:db8::1/128',
  ])
  const draft = readRuleDraft('')
  const next = assignPolicy(draft, new Map(), targets!, 'via')
  expect(next.prepend).toEqual([
    'DOMAIN,api.openai.com,via',
    'IP-CIDR,192.0.2.1/32,via',
    'IP-CIDR6,2001:db8::1/128,via',
  ])
  expect(draft.prepend).toEqual([])
})

it('keeps group identities when changing policy, protects unrelated rules and preserves no-resolve', () => {
  const draft = readRuleDraft(`prepend:
  - DOMAIN-SUFFIX,openai.com,node
  - AND,((DOMAIN,openai.com),(NETWORK,UDP)),DIRECT
  - IP-CIDR,192.0.2.1/32,node,no-resolve
append: ['DOMAIN-SUFFIX,chatgpt.com,node']
delete: ['MATCH,old']
unrelated: {enabled: true}`)
  const original = [
    'DOMAIN-SUFFIX,openai.com,old',
    'DOMAIN-SUFFIX,oaistatic.com,node',
    'MATCH,old',
  ]
  const { members } = indexRules(draft, original)
  expect(members.size).toBe(4)
  const grouped = addMembers(draft, 'OpenAI', [...members.keys()])
  const updated = assignPolicy(
    grouped,
    members,
    [...members.values()].map((row) => row.member!),
    'new',
  )
  const actual = readRuleDraft(writeRuleDraft(updated))
  expect(actual.prepend).toEqual([
    'DOMAIN-SUFFIX,oaistatic.com,new',
    'DOMAIN-SUFFIX,openai.com,new',
    'AND,((DOMAIN,openai.com),(NETWORK,UDP)),DIRECT',
    'IP-CIDR,192.0.2.1/32,new,no-resolve',
  ])
  expect(actual.append).toEqual(['DOMAIN-SUFFIX,chatgpt.com,new'])
  expect(actual.extra).toEqual({ unrelated: { enabled: true } })
  expect(actual.delete).toEqual(draft.delete)
  expect(actual.groups).toEqual([
    { name: 'OpenAI', members: [...members.keys()] },
  ])
  expect(indexRules(actual, original).members.size).toBe(members.size)
  const reduced = removeMembers(
    actual,
    'OpenAI',
    new Set(['DOMAIN-SUFFIX,openai.com']),
  )
  expect(reduced.groups[0].members.length).toBe(3)
  const ungrouped = removeMembers(reduced, 'OpenAI')
  expect(ungrouped.groups).toEqual([])
  expect(ungrouped.prepend).toEqual(actual.prepend)
})

it('requires a deliberate choice for missing, retired or mixed policies', () => {
  const draft = readRuleDraft("prepend: ['DOMAIN,example.com,old']")
  const { members } = indexRules(draft, [])
  const known = { type: 'DOMAIN', value: 'example.com', policy: 'node' }
  const unknown = { type: 'DOMAIN', value: 'other.test' }
  const policies = ['node', 'DIRECT']
  expect(initialPolicy([known], members, policies)).toBe('node')
  expect(initialPolicy([unknown], members, policies)).toBeNull()
  expect(
    initialPolicy([{ ...known, policy: 'retired' }], members, policies),
  ).toBeNull()
  expect(
    initialPolicy([known, { ...unknown, policy: 'DIRECT' }], members, policies),
  ).toBeNull()
  expect(
    initialPolicy([{ ...known, policy: undefined }], members, ['old']),
  ).toBe('old')
})

it('rejects malformed input as one batch and never rewrites an unreadable extension', () => {
  expect(addressLines('example.com\n192.0.2.1/33', 'DOMAIN')).toEqual({
    line: 2,
  })
  expect(addressLines('example.com,DIRECT', 'DOMAIN')).toEqual({ line: 1 })
  expect(addressLines('fe80::1%en0', 'DOMAIN')).toEqual({ line: 1 })
  expect(readRuleDraft('# Empty file')).toEqual(readRuleDraft(''))
  expect(() => readRuleDraft('prepend: [1]')).toThrow()
  expect(() => readRuleDraft('---\n{}\n---\n{}')).toThrow()
  expect(() => readRuleDraft('x-clashfast-rule-groups-v1: [bad]')).toThrow()
  expect(() =>
    assignPolicy(readRuleDraft(''), new Map(), [], 'x,DIRECT'),
  ).toThrow()
})
