import { arrayMove } from '@dnd-kit/helpers'
import { DeleteOutlineRounded } from '@mui/icons-material'
import {
  Box,
  Button,
  Checkbox,
  FormControlLabel,
  IconButton,
  MenuItem,
  TextField,
  Typography,
} from '@mui/material'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { BaseSearchBox } from '@/components/base'

import {
  type GroupedVirtualItem,
  GroupedVirtualList,
} from './grouped-virtual-list'
import { removeMembers, type RuleDraft, type RuleRow } from './rule-groups'
import { RuleItem } from './rule-item'

interface Props {
  draft: RuleDraft
  rows: RuleRow[]
  selected: ReadonlySet<string>
  allowSelection: boolean
  select: (keys: string[]) => void
  change: (draft: RuleDraft) => void
}

const all = () => true

export function RuleSelection({
  draft,
  rows,
  selected,
  allowSelection,
  select,
  change,
}: Props) {
  const { t } = useTranslation()
  const [match, setMatch] = useState<(raw: string) => boolean>(() => all)
  const [groupName, setGroupName] = useState('')
  const group = draft.groups.find((item) => item.name === groupName)
  const items = useMemo(() => {
    const members = group && new Set(group.members)
    const result: GroupedVirtualItem<RuleRow>[] = []
    for (const row of rows) {
      if (members && (!row.member || !members.has(row.member.key))) continue
      if (!match(row.raw)) continue
      result.push({
        id: row.source + '-' + row.index + '-' + row.raw,
        category: row.source,
        item: row,
      })
    }
    return result
  }, [group, match, rows])
  const visible = useMemo(
    () => items.flatMap(({ item }) => (item.member ? [item.member.key] : [])),
    [items],
  )
  const allSelected =
    visible.length > 0 && visible.every((key) => selected.has(key))
  const chooseGroup = (name: string) => {
    setGroupName(name)
    setMatch(() => all)
    const keys = new Set(
      draft.groups.find((item) => item.name === name)?.members,
    )
    select(
      name && allowSelection
        ? rows.flatMap((row) =>
            row.member && keys.has(row.member.key) ? [row.member.key] : [],
          )
        : [],
    )
  }
  const remove = (keys?: ReadonlySet<string>) => {
    const next = removeMembers(draft, groupName, keys)
    if (!next.groups.some((item) => item.name === groupName)) chooseGroup('')
    else select([])
    change(next)
  }
  const move = ({ source, index, raw }: RuleRow) => {
    if (source === 'original') return
    const other = source === 'prepend' ? 'append' : 'prepend'
    change({
      ...draft,
      [source]: draft[source].filter((_, i) => i !== index),
      [other]: draft[other].includes(raw)
        ? draft[other]
        : [...draft[other], raw],
    })
  }
  const erase = ({ source, deleted, index, raw, member }: RuleRow) => {
    let next =
      source === 'original'
        ? {
            ...draft,
            delete: deleted
              ? draft.delete.filter((v) => v !== raw)
              : [...draft.delete, raw],
          }
        : { ...draft, [source]: draft[source].filter((_, i) => i !== index) }
    if (member) {
      for (const item of draft.groups) {
        if (item.members.includes(member.key))
          next = removeMembers(next, item.name, new Set([member.key]))
      }
      if (group && !next.groups.some((item) => item.name === group.name))
        chooseGroup('')
      else if (selected.has(member.key))
        select([...selected].filter((key) => key !== member.key))
    }
    change(next)
  }
  const reorder = (
    category: 'prepend' | 'append',
    from: number,
    to: number,
  ) => {
    const filtered = items.filter((entry) => entry.category === category)
    const start = filtered[from]?.item.index
    const end = filtered[to]?.item.index
    if (start !== undefined && end !== undefined)
      change({ ...draft, [category]: arrayMove(draft[category], start, end) })
  }
  const toggle = (key: string) => {
    const next = new Set(selected)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    select([...next])
  }
  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        minWidth: 0,
        minHeight: 0,
        flex: 1,
      }}
    >
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
        <BaseSearchBox
          key={groupName}
          onSearch={(filter) => {
            setMatch(() => filter)
            if (selected.size) select([])
          }}
        />
        {!!draft.groups.length && (
          <TextField
            size="small"
            select
            value={groupName}
            sx={{ minWidth: 120, maxWidth: '46%' }}
            onChange={(e) => chooseGroup(e.target.value)}
            slotProps={{
              select: {
                displayEmpty: true,
                inputProps: { 'aria-label': t('rules.groups.groupLabel') },
                sx: { '& .MuiSelect-select': { py: 0.65 } },
              },
            }}
          >
            <MenuItem value="">{t('rules.groups.filter')}</MenuItem>
            {draft.groups.map((item) => (
              <MenuItem key={item.name} value={item.name}>
                {item.name} · {item.members.length}
              </MenuItem>
            ))}
          </TextField>
        )}
        {group && (
          <IconButton
            size="small"
            onClick={() => remove()}
            title={t('rules.groups.deleteGroup')}
            aria-label={t('rules.groups.deleteGroup')}
          >
            <DeleteOutlineRounded fontSize="small" />
          </IconButton>
        )}
      </Box>
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          minHeight: 38,
          flexWrap: 'wrap',
        }}
      >
        <FormControlLabel
          sx={{ m: 0 }}
          slotProps={{ typography: { variant: 'caption' } }}
          label={t('rules.groups.selectVisible') + ' · ' + visible.length}
          control={
            <Checkbox
              size="small"
              sx={{ p: 0.75 }}
              disabled={!allowSelection || !visible.length}
              checked={allSelected}
              indeterminate={selected.size > 0 && !allSelected}
              onChange={() => select(allSelected ? [] : visible)}
            />
          }
        />
        {group && selected.size > 0 && (
          <Button size="small" onClick={() => remove(selected)}>
            {t('rules.groups.removeMembers')}
          </Button>
        )}
      </Box>
      {items.length > 0 ? (
        <GroupedVirtualList
          items={items}
          estimateSize={58}
          style={{ flex: 1, minHeight: 0 }}
          onReorder={reorder}
          renderItem={({ item }) => {
            const key = item.member?.key
            return (
              <RuleItem
                type={item.deleted ? 'delete' : item.source}
                ruleRaw={item.raw}
                selected={!!key && selected.has(key)}
                onSelect={key && allowSelection ? () => toggle(key) : undefined}
                onDelete={() => erase(item)}
                onMove={() => move(item)}
              />
            )
          }}
        />
      ) : (
        <Typography
          variant="body2"
          color="text.secondary"
          sx={{ textAlign: 'center', mt: 4 }}
        >
          {t(
            group || match !== all
              ? 'rules.groups.noMatch'
              : 'rules.groups.noRules',
          )}
        </Typography>
      )}
    </Box>
  )
}
