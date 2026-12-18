import {
  DeleteOutlineRounded,
  UndoRounded,
  VerticalAlignBottomRounded,
  VerticalAlignTopRounded,
} from '@mui/icons-material'
import { Box, Checkbox, IconButton, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'

interface Props {
  type: 'prepend' | 'original' | 'delete' | 'append'
  ruleRaw: string
  onDelete: () => void
  onMove?: () => void
  selected: boolean
  onSelect?: () => void
}

export const RuleItem = ({
  type,
  ruleRaw,
  selected,
  onSelect,
  onDelete,
  onMove,
}: Props) => {
  const { t } = useTranslation()
  const isSortable = type === 'prepend' || type === 'append'
  const parts = ruleRaw.replace(/,\s*no-resolve\s*$/u, '').split(',')
  const ruleType = parts.shift()
  const policy = parts.pop()
  const condition = parts.join(',') || ruleType
  const moveLabel = t(
    type === 'prepend'
      ? 'rules.modals.editor.form.actions.appendRule'
      : 'rules.modals.editor.form.actions.prependRule',
  )
  const deleteLabel = t(
    type === 'delete'
      ? 'shared.actions.resetToDefault'
      : 'shared.actions.delete',
  )
  return (
    <Box
      sx={{
        display: 'flex',
        alignItems: 'center',
        bgcolor: selected ? 'action.selected' : 'action.hover',
        borderRadius: '10px',
        px: 0.5,
        py: 0.65,
        borderInlineStart: '3px solid',
        borderColor:
          type === 'delete'
            ? 'error.main'
            : type === 'prepend'
              ? 'success.main'
              : type === 'append'
                ? 'primary.main'
                : 'transparent',
      }}
    >
      <Checkbox
        size="small"
        checked={selected}
        onChange={onSelect}
        disabled={!onSelect}
        slotProps={{ input: { 'aria-label': ruleRaw } }}
        sx={{ p: 0.75 }}
      />
      <Box
        data-sortable-handle
        title={ruleRaw}
        sx={{
          minWidth: 0,
          flexGrow: 1,
          pr: 1,
          cursor: isSortable ? 'move' : undefined,
        }}
      >
        <Typography
          noWrap
          variant="body2"
          sx={{
            fontWeight: 600,
            textDecoration: type === 'delete' ? 'line-through' : undefined,
          }}
        >
          {condition}
        </Typography>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
          <Typography
            variant="caption"
            sx={{ color: 'primary.main', flexShrink: 0, fontSize: 11 }}
          >
            {ruleType}
          </Typography>
          <Typography noWrap variant="caption" sx={{ color: 'text.secondary' }}>
            {policy}
          </Typography>
        </Box>
      </Box>
      {isSortable && (
        <IconButton
          size="small"
          title={moveLabel}
          aria-label={moveLabel}
          onClick={onMove}
        >
          {type === 'prepend' ? (
            <VerticalAlignBottomRounded fontSize="small" />
          ) : (
            <VerticalAlignTopRounded fontSize="small" />
          )}
        </IconButton>
      )}
      <IconButton
        size="small"
        title={deleteLabel}
        aria-label={deleteLabel}
        onClick={onDelete}
      >
        {type === 'delete' ? (
          <UndoRounded fontSize="small" />
        ) : (
          <DeleteOutlineRounded fontSize="small" />
        )}
      </IconButton>
    </Box>
  )
}
