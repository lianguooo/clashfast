import { useState } from 'react'

import { useProfiles } from '@/hooks/use-profiles'

import type { RuleInput } from './rule-groups'
import { RulesEditorViewer } from './rules-editor-viewer'

interface ActiveEdit {
  profileUid: string
  property: string
  groupsUid: string
  mergeUid: string
  initialRules?: readonly RuleInput[]
}

export function useActiveRulesEditor() {
  const { current } = useProfiles()
  const [editing, setEditing] = useState<ActiveEdit>()
  const canEdit = Boolean(current?.uid && current.option?.rules)
  function open(initialRules?: readonly RuleInput[]) {
    if (!current?.uid || !current.option?.rules) return
    setEditing({
      profileUid: current.uid,
      property: current.option.rules,
      groupsUid: current.option.groups ?? '',
      mergeUid: current.option.merge ?? '',
      initialRules,
    })
  }
  const editor = editing && (
    <RulesEditorViewer
      {...editing}
      open
      requireCurrent
      onClose={() => setEditing(undefined)}
    />
  )
  return { open, canEdit, editor }
}
