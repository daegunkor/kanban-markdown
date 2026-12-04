import { useEffect, useCallback, useState, useRef, useMemo } from 'react'
import { useEditor, EditorContent } from '@tiptap/react'
import { getMarkdown, markdownExtensions } from '../lib/markdownEditor'
import {
  X,
  User,
  ChevronDown,
  Tag,
  Plus,
  Check,
  CircleDot,
  Signal,
  Calendar,
  Trash2,
  FileText,
  Layers
} from 'lucide-react'
import type { FeatureFrontmatter, Priority } from '../../shared/types'
import { cn } from '../lib/utils'
import { t } from '../lib/i18n'
import { useStore } from '../store'
import { AssigneeInput } from './AssigneeInput'
import { EpicInput } from './EpicInput'

interface FeatureEditorProps {
  featureId: string
  content: string
  frontmatter: FeatureFrontmatter
  contentVersion?: number
  resourceBaseUri?: string
  onOpenLink: (href: string) => void
  onSave: (content: string, frontmatter: FeatureFrontmatter) => void
  onClose: () => void
  onDelete: () => void
  onOpenFile: () => void
}

function getPriorityLabels(): Record<Priority, string> {
  return {
    critical: t('priority.critical'),
    high: t('priority.high'),
    medium: t('priority.medium'),
    low: t('priority.low')
  }
}

const priorities: Priority[] = ['critical', 'high', 'medium', 'low']

const priorityDots: Record<Priority, string> = {
  critical: 'bg-red-500',
  high: 'bg-orange-500',
  medium: 'bg-yellow-500',
  low: 'bg-green-500'
}

interface DropdownProps {
  value: string
  options: { value: string; label: string; dot?: string; color?: string }[]
  onChange: (value: string) => void
  className?: string
}

function Dropdown({ value, options, onChange, className }: DropdownProps) {
  const [isOpen, setIsOpen] = useState(false)
  const current = options.find((o) => o.value === value)

  return (
    <div className={cn('relative', className)}>
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="flex items-center gap-2 px-2 py-1 text-xs font-medium rounded transition-colors vscode-hover-bg"
        style={{ color: 'var(--vscode-foreground)' }}
      >
        {(current?.dot || current?.color) && <span className={cn('w-2 h-2 rounded-full shrink-0', current.dot)} style={{ backgroundColor: current.color }} />}
        <span>{current?.label ?? value}</span>
        <ChevronDown
          size={12}
          style={{ color: 'var(--vscode-descriptionForeground)' }}
          className="ml-0.5"
        />
      </button>
      {isOpen && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setIsOpen(false)} />
          <div
            className="absolute top-full left-0 mt-1 z-20 rounded-lg shadow-lg py-1 min-w-[140px]"
            style={{
              background: 'var(--vscode-dropdown-background)',
              border: '1px solid var(--vscode-dropdown-border, var(--vscode-panel-border))'
            }}
          >
            {options.map((option) => (
              <button
                key={option.value}
                onClick={() => {
                  onChange(option.value)
                  setIsOpen(false)
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 text-xs transition-colors"
                style={{
                  color: 'var(--vscode-dropdown-foreground)',
                  background:
                    option.value === value
                      ? 'var(--vscode-list-activeSelectionBackground)'
                      : undefined
                }}
                onMouseEnter={(e) => {
                  if (option.value !== value)
                    e.currentTarget.style.background = 'var(--vscode-list-hoverBackground)'
                }}
                onMouseLeave={(e) => {
                  if (option.value !== value) e.currentTarget.style.background = 'transparent'
                }}
              >
                {(option.dot || option.color) && <span className={cn('w-2 h-2 rounded-full shrink-0', option.dot)} style={{ backgroundColor: option.color }} />}
                <span className="flex-1 text-left">{option.label}</span>
                {option.value === value && (
                  <Check
                    size={12}
                    style={{ color: 'var(--vscode-focusBorder)' }}
                    className="shrink-0"
                  />
                )}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

function PropertyRow({
  label,
  icon,
  children
}: {
  label: string
  icon: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <div className="flex items-center gap-3 px-4 py-[5px] transition-colors vscode-hover-bg">
      <div className="flex items-center gap-2 w-[90px] shrink-0">
        <span style={{ color: 'var(--vscode-descriptionForeground)' }}>{icon}</span>
        <span className="text-[11px]" style={{ color: 'var(--vscode-descriptionForeground)' }}>
          {label}
        </span>
      </div>
      <div className="flex-1 min-w-0">{children}</div>
    </div>
  )
}

function LabelEditor({
  labels,
  onChange
}: {
  labels: string[]
  onChange: (labels: string[]) => void
}) {
  const [newLabel, setNewLabel] = useState('')
  const [isFocused, setIsFocused] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const features = useStore((s) => s.features)

  const existingLabels = useMemo(() => {
    const labelSet = new Set<string>()
    features.forEach((f) => f.labels.forEach((l) => labelSet.add(l)))
    return Array.from(labelSet).sort()
  }, [features])

  const suggestions = useMemo(() => {
    const available = existingLabels.filter((l) => !labels.includes(l))
    if (!newLabel.trim()) return available
    return available.filter((l) => l.toLowerCase().includes(newLabel.toLowerCase()))
  }, [newLabel, existingLabels, labels])

  const showSuggestions = isFocused && suggestions.length > 0

  const addLabel = (label?: string) => {
    const l = (label || newLabel).trim()
    if (l && !labels.includes(l)) {
      onChange([...labels, l])
    }
    setNewLabel('')
  }

  const removeLabel = (label: string) => {
    onChange(labels.filter((l) => l !== label))
  }

  return (
    <div className="relative flex items-center gap-1.5 flex-wrap">
      {labels.map((label) => (
        <span
          key={label}
          className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium rounded"
          style={{
            background: 'var(--vscode-badge-background)',
            color: 'var(--vscode-badge-foreground)'
          }}
        >
          {label}
          <button
            onClick={() => removeLabel(label)}
            className="hover:text-red-500 transition-colors"
          >
            <X size={9} />
          </button>
        </span>
      ))}
      <button
        onClick={() => {
          setIsFocused(true)
          setTimeout(() => inputRef.current?.focus(), 0)
        }}
        className="inline-flex items-center gap-0.5 px-1 py-0.5 text-[10px] rounded transition-colors vscode-hover-bg"
        style={{ color: 'var(--vscode-descriptionForeground)' }}
      >
        <Plus size={10} />
      </button>
      <input
        ref={inputRef}
        type="text"
        value={newLabel}
        onChange={(e) => setNewLabel(e.target.value)}
        onFocus={() => setIsFocused(true)}
        onBlur={() => setTimeout(() => setIsFocused(false), 150)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            addLabel()
          }
          if (e.key === 'Backspace' && !newLabel && labels.length > 0) {
            onChange(labels.slice(0, -1))
          }
          if (e.key === 'Escape') {
            setNewLabel('')
            inputRef.current?.blur()
          }
        }}
        placeholder={labels.length === 0 ? t('editor.addLabels') : ''}
        className="flex-1 min-w-[60px] bg-transparent border-none outline-none text-xs"
        style={{
          color: 'var(--vscode-foreground)',
          display: isFocused || newLabel ? 'block' : 'none'
        }}
      />
      {showSuggestions && (
        <div
          className="absolute top-full left-0 mt-1 z-20 rounded-lg shadow-lg py-1 max-h-[160px] overflow-auto min-w-[180px]"
          style={{
            background: 'var(--vscode-dropdown-background)',
            border: '1px solid var(--vscode-dropdown-border, var(--vscode-panel-border))'
          }}
        >
          {suggestions.map((label) => (
            <button
              key={label}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault()
                addLabel(label)
              }}
              className="w-full flex items-center gap-2 px-3 py-1.5 text-xs transition-colors"
              style={{ color: 'var(--vscode-dropdown-foreground)' }}
              onMouseEnter={(e) =>
                (e.currentTarget.style.background = 'var(--vscode-list-hoverBackground)')
              }
              onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
            >
              <span
                className="inline-block px-1.5 py-0.5 text-[10px] font-medium rounded"
                style={{
                  background: 'var(--vscode-badge-background)',
                  color: 'var(--vscode-badge-foreground)'
                }}
              >
                {label}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export function FeatureEditor({
  featureId,
  content,
  frontmatter,
  contentVersion,
  resourceBaseUri,
  onOpenLink,
  onSave,
  onClose,
  onDelete,
  onOpenFile
}: FeatureEditorProps) {
  const { cardSettings, columns } = useStore()
  const [currentFrontmatter, setCurrentFrontmatter] = useState(frontmatter)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const priorityLabels = getPriorityLabels()
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const isInitialLoad = useRef(true)
  const currentFrontmatterRef = useRef(currentFrontmatter)
  currentFrontmatterRef.current = currentFrontmatter

  const resourceBaseRef = useRef(resourceBaseUri)
  resourceBaseRef.current = resourceBaseUri

  const editor = useEditor({
    extensions: markdownExtensions(t('editor.startWriting'), () => resourceBaseRef.current, false),
    content: '',
    editorProps: {
      handleClick: (_view, _pos, event) => {
        const link = (event.target as HTMLElement).closest('a')
        if (!link) return false
        event.preventDefault()
        if (debounceRef.current) {
          clearTimeout(debounceRef.current)
          debounceRef.current = null
          if (editor) onSave(getMarkdown(editor), currentFrontmatterRef.current)
        }
        onOpenLink(link.getAttribute('href') || '')
        return true
      },
      attributes: {
        class: 'prose prose-sm dark:prose-invert max-w-none focus:outline-none min-h-[200px] p-4'
      }
    },
    onUpdate: ({ editor: ed }) => {
      if (isInitialLoad.current) return
      if (debounceRef.current) clearTimeout(debounceRef.current)
      debounceRef.current = setTimeout(() => {
        const markdown = getMarkdown(ed)
        onSave(markdown, currentFrontmatterRef.current)
      }, 800)
    }
  }, [featureId, resourceBaseUri])

  const save = useCallback(() => {
    if (!editor) return
    const markdown = getMarkdown(editor)
    onSave(markdown, currentFrontmatter)
  }, [editor, currentFrontmatter, onSave])

  // Clean up debounce on unmount
  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current)
    }
  }, [])

  // Set content when a new feature is opened (keyed by featureId, not content)
  useEffect(() => {
    if (editor && !editor.isDestroyed) {
      if (debounceRef.current) clearTimeout(debounceRef.current)
      debounceRef.current = null
      // Reloading identical content would only reset the cursor and undo history.
      if (!editor.isEmpty && getMarkdown(editor).trim() === content.trim()) return
      isInitialLoad.current = true
      editor.commands.setContent(content)
      // Allow a tick for the onUpdate from setContent to fire, then re-enable
      requestAnimationFrame(() => {
        isInitialLoad.current = false
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, featureId, contentVersion])

  // Reset frontmatter when prop changes
  useEffect(() => {
    setCurrentFrontmatter(frontmatter)
  }, [frontmatter])

  const handleFrontmatterUpdate = useCallback(
    (updates: Partial<FeatureFrontmatter>) => {
      setCurrentFrontmatter((prev) => {
        const next = { ...prev, ...updates }
        // Schedule a save with the updated frontmatter
        if (debounceRef.current) clearTimeout(debounceRef.current)
        debounceRef.current = setTimeout(() => {
          if (!editor) return
          const markdown = getMarkdown(editor)
          onSave(markdown, next)
        }, 800)
        return next
      })
    },
    [editor, onSave]
  )

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 's') {
        e.preventDefault()
        // Flush any pending debounce and save immediately
        if (debounceRef.current) clearTimeout(debounceRef.current)
        save()
      }
      if (e.key === 'Escape') {
        // Flush any pending save before closing
        if (debounceRef.current) {
          clearTimeout(debounceRef.current)
          save()
        }
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [save, onClose])

  return (
    <div
      className="h-full flex flex-col"
      style={{
        background: 'var(--vscode-editor-background)',
        borderLeft: '1px solid var(--vscode-panel-border)'
      }}
    >
      {/* Header */}
      <div
        className="flex items-center justify-between px-4 py-3"
        style={{ borderBottom: '1px solid var(--vscode-panel-border)' }}
      >
        <div className="flex items-center gap-3">
          {confirmingDelete ? (
            <div className="flex items-center gap-1.5">
              <span className="text-xs" style={{ color: 'var(--vscode-errorForeground)' }}>
                {t('editor.deleteConfirm')}
              </span>
              <button
                onClick={() => {
                  setConfirmingDelete(false)
                  onDelete()
                }}
                className="px-2 py-1 text-xs font-medium rounded transition-colors text-white bg-red-600 hover:bg-red-700"
              >
                {t('editor.deleteYes')}
              </button>
              <button
                onClick={() => setConfirmingDelete(false)}
                className="px-2 py-1 text-xs font-medium rounded transition-colors vscode-hover-bg"
                style={{ color: 'var(--vscode-foreground)' }}
              >
                {t('editor.deleteNo')}
              </button>
            </div>
          ) : (
            <>
              <button
                onClick={() => {
                  onOpenFile()
                  onClose()
                }}
                className="p-1.5 px-2 rounded border transition-colors vscode-hover-bg flex items-center gap-1"
                style={{
                  color: 'var(--vscode-descriptionForeground)',
                  borderColor:
                    'var(--vscode-widget-border, var(--vscode-contrastBorder, rgba(128,128,128,0.35)))'
                }}
                title={t('editor.openMdFile')}
              >
                <FileText size={16} />
                <span className="text-xs">{t('editor.open')}</span>
              </button>
              <button
                onClick={() => setConfirmingDelete(true)}
                className="p-1.5 px-2 rounded border transition-colors vscode-hover-bg flex items-center gap-1"
                style={{
                  color: 'var(--vscode-descriptionForeground)',
                  borderColor:
                    'var(--vscode-widget-border, var(--vscode-contrastBorder, rgba(128,128,128,0.35)))'
                }}
                title={t('editor.deleteTicket')}
              >
                <Trash2 size={16} />
                <span className="text-xs">{t('editor.delete')}</span>
              </button>
            </>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={onClose}
            className="p-1.5 rounded transition-colors vscode-hover-bg"
            style={{ color: 'var(--vscode-descriptionForeground)' }}
          >
            <X size={18} />
          </button>
        </div>
      </div>

      {/* Metadata */}
      <div
        className="flex flex-col py-0.5"
        style={{ borderBottom: '1px solid var(--vscode-panel-border)' }}
      >
        <PropertyRow label={t('property.status')} icon={<CircleDot size={13} />}>
          <Dropdown
            value={currentFrontmatter.status}
            options={columns.map(column => ({
              value: column.id,
              label: column.name,
              color: column.color
            }))}
            onChange={(v) => handleFrontmatterUpdate({ status: v })}
          />
        </PropertyRow>
        {cardSettings.showPriorityBadges && (
          <PropertyRow label={t('property.priority')} icon={<Signal size={13} />}>
            <Dropdown
              value={currentFrontmatter.priority}
              options={priorities.map((p) => ({
                value: p,
                label: priorityLabels[p],
                dot: priorityDots[p]
              }))}
              onChange={(v) => handleFrontmatterUpdate({ priority: v as Priority })}
            />
          </PropertyRow>
        )}
        {cardSettings.showAssignee && (
          <PropertyRow label={t('property.assignee')} icon={<User size={13} />}>
            <AssigneeInput
              value={currentFrontmatter.assignee || ''}
              onChange={(v) => handleFrontmatterUpdate({ assignee: v || null })}
            />
          </PropertyRow>
        )}
        {cardSettings.showEpic && (
          <PropertyRow label={t('property.epic')} icon={<Layers size={13} />}>
            <EpicInput
              value={currentFrontmatter.epic || ''}
              onChange={(v) => handleFrontmatterUpdate({ epic: v.trim() ? v.trim() : null })}
            />
          </PropertyRow>
        )}
        {cardSettings.showDueDate && (
          <PropertyRow label={t('property.dueDate')} icon={<Calendar size={13} />}>
            <input
              type="date"
              value={currentFrontmatter.dueDate || ''}
              onChange={(e) => handleFrontmatterUpdate({ dueDate: e.target.value || null })}
              className="bg-transparent border-none outline-none text-xs"
              style={{
                color: currentFrontmatter.dueDate
                  ? 'var(--vscode-foreground)'
                  : 'var(--vscode-descriptionForeground)'
              }}
            />
          </PropertyRow>
        )}
        {cardSettings.showLabels && (
          <PropertyRow label={t('property.labels')} icon={<Tag size={13} />}>
            <LabelEditor
              labels={currentFrontmatter.labels}
              onChange={(labels) => handleFrontmatterUpdate({ labels })}
            />
          </PropertyRow>
        )}
      </div>

      {/* Editor */}
      <div className="flex-1 overflow-auto">
        <EditorContent editor={editor} className="h-full" />
      </div>
    </div>
  )
}
