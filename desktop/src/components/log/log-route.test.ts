import { expect, it } from 'vitest'

import { parseLogRoute, uniqueLogRules } from './log-route'

it('uses the forwarded address, not a process, source, suffix or port, and separates direct chains', () => {
  const route = parseLogRoute(
    '[TCP] 127.0.0.1:113(Chrome, uid=501) --> Api.OpenAI.com:443 match DomainSuffix(openai.com) using AI 组[gpt-vless]',
  )
  expect(route).toEqual({
    via: 'proxy',
    rule: { type: 'DOMAIN', value: 'api.openai.com', policy: 'AI 组' },
  })
  expect(
    parseLogRoute(
      '[UDP] 10.0.0.2:56 --> 1.1.1.1:53 match Match using 默认[DIRECT]',
    ),
  ).toEqual({
    via: 'direct',
    rule: { type: 'IP-CIDR', value: '1.1.1.1/32', policy: '默认' },
  })
  expect(
    parseLogRoute('[TCP] [::1]:6 --> [2001:db8::2]:443 using DIRECT'),
  ).toEqual({
    via: 'direct',
    rule: { type: 'IP-CIDR6', value: '2001:db8::2/128', policy: 'DIRECT' },
  })
})

it('does not mislabel errors, rejected requests, or unrelated logs as proxied', () => {
  expect(
    parseLogRoute('[TCP] x --> example.org:443 using REJECT')?.via,
  ).toBeUndefined()
  expect(
    parseLogRoute(
      '[TCP] dial p (match Match/) 1.1.1.1:15 --> example.org:443 error: dial tcp 8.8.8.8:80',
    ),
  ).toEqual({ rule: { type: 'DOMAIN', value: 'example.org' } })
  for (const line of [
    '[DNS] x --> foo:80 using DIRECT',
    '[TCP] x --> host:0 using DIRECT',
    '[TCP] x --> host:80 using DIRECT\nusing p',
    '[TCP] x --> x:443 --> y:443 using p',
  ])
    expect(parseLogRoute(line)).toBeUndefined()
  expect(
    parseLogRoute('[TCP] x --> bad,domain:443 using vmiss')?.rule,
  ).toBeUndefined()
})

it('deduplicates the filtered snapshot without guessing between conflicting policies', () => {
  const rows = ['DIRECT', 'DIRECT', 'vmiss'].map((p) => ({
    route: parseLogRoute('[TCP] x --> example.org:443 using ' + p),
  }))
  expect(uniqueLogRules(rows)).toEqual([
    { type: 'DOMAIN', value: 'example.org' },
  ])
  expect(rows[0].route?.rule?.policy).toBe('DIRECT')
})
