import { getProfiles, getProxyView, readProfileFile } from '@/services/cmds'
import { parseYamlSafe } from '@/utils/yaml'

import { safePolicy } from './rule-groups'

const names = (items: unknown): string[] => {
  if (!Array.isArray(items)) return []
  return items
    .map((item) => (typeof item === 'string' ? item : item?.name))
    .filter(
      (item): item is string => typeof item === 'string' && safePolicy(item),
    )
}

const read = async (uid?: string | null) =>
  (uid ? (parseYamlSafe(await readProfileFile(uid)) ?? {}) : {}) as Record<
    string,
    unknown
  >

function combineNames(original: unknown, extension: Record<string, unknown>) {
  const deleted = new Set(names(extension.delete))
  return [
    ...names(extension.prepend),
    ...names(original).filter((name) => !deleted.has(name)),
    ...names(extension.append),
  ]
}

export async function loadRuleSource(
  profileUid: string,
  property: string,
  groupsUid: string,
  mergeUid: string,
  requireCurrent: boolean,
  changedMessage: string,
) {
  const profiles = await getProfiles()
  const profile = profiles.items?.find((item) => item.uid === profileUid)
  const active = profiles.current === profileUid
  if (
    !profile ||
    profile.option?.rules !== property ||
    (requireCurrent && !active)
  )
    throw new Error(changedMessage)

  const [text, original, groups, proxies, merge, globalMerge, runtime] =
    await Promise.all([
      readProfileFile(property),
      read(profileUid),
      read(groupsUid),
      read(profile.option.proxies),
      read(mergeUid),
      read('Merge'),
      active ? getProxyView().catch(() => null) : null,
    ])
  const keys = (field: string) => [
    ...new Set(
      [original, merge, globalMerge].flatMap((config) =>
        Object.keys(config[field] ?? {}),
      ),
    ),
  ]
  const policies = new Set([
    ...combineNames(original['proxy-groups'], groups),
    ...combineNames(original.proxies, proxies),
    ...names(runtime?.groups),
    ...names([runtime?.global]),
  ])
  // Mihomo accepts top-level proxies and groups as rule policies, not provider-only records.
  for (const record of Object.values(runtime?.records ?? {})) {
    if (record.source.kind === 'core' && safePolicy(record.name))
      policies.add(record.name)
  }
  const rules = original.rules
  return {
    text,
    policies: [...policies],
    ruleSets: keys('rule-providers'),
    subRules: keys('sub-rules'),
    original: Array.isArray(rules)
      ? rules.filter((item): item is string => typeof item === 'string')
      : [],
  }
}
