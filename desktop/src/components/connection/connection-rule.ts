import isFQDN from 'validator/es/lib/isFQDN'
import isIP from 'validator/es/lib/isIP'
import isIPRange from 'validator/es/lib/isIPRange'

export type ConnectionRuleKind = 'domain' | 'process' | 'source' | 'destination'

export function getAddressRule(address: string | undefined, source: boolean) {
  const ip = address?.trim()
  if (!ip || !isIP(ip)) return undefined
  return getConnectionIPRule(`${ip}/${isIP(ip, 4) ? 32 : 128}`, source)
}

export function getConnectionIPRule(value: string, source: boolean) {
  const cidr = value.trim()
  if (cidr.includes('%') || !isIPRange(cidr)) return undefined
  const ipv4 = isIP(cidr.split('/')[0], 4)
  return {
    type: source ? 'SRC-IP-CIDR' : ipv4 ? 'IP-CIDR' : 'IP-CIDR6',
    value: cidr,
  }
}

export function getConnectionRuleTargets(
  metadata: Pick<
    IConnectionsItem['metadata'],
    | 'host'
    | 'process'
    | 'processPath'
    | 'sourceIP'
    | 'destinationIP'
    | 'remoteDestination'
  >,
) {
  const host = metadata.host?.trim() ?? ''
  const path = metadata.processPath
  const name = metadata.process
  const domain =
    host && !isIP(host) && isFQDN(host, { require_tld: false })
      ? { type: 'DOMAIN', value: host }
      : undefined
  const process = path?.trim()
    ? { type: 'PROCESS-PATH', value: path }
    : name?.trim()
      ? { type: 'PROCESS-NAME', value: name }
      : undefined
  const source = getAddressRule(metadata.sourceIP, true)
  const destination =
    getAddressRule(host, false) ??
    getAddressRule(metadata.destinationIP, false) ??
    getAddressRule(metadata.remoteDestination, false)
  return { domain, process, source, destination }
}

export async function getConnectionRootDomain(host: string) {
  const { parse } = await import('tldts')
  const { domain, isIcann, isPrivate } = parse(host, {
    allowPrivateDomains: true,
  })
  return domain && (isIcann || isPrivate) ? domain : undefined
}
