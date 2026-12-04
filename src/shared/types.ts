// Kanban types

export type Priority = 'critical' | 'high' | 'medium' | 'low'
// Status IDs come from the workspace's configurable columns.
export type FeatureStatus = string

export interface Feature {
  id: string
  status: FeatureStatus
  priority: Priority
  epic: string | null
  dueDate: string | null
  created: string
  modified: string
  completedAt: string | null
  labels: string[]
  order: string
  content: string
  filePath: string
  /** Frontmatter lines for keys the extension does not manage; written back unchanged. */
  extraFrontmatter?: string[]
}

// Parse title from the first # heading in markdown content, falling back to the first line
export function getTitleFromContent(content: string): string {
  const match = content.match(/^#\s+(.+)$/m)
  if (match) return match[1].trim()
  const firstLine = content.split('\n').map(l => l.trim()).find(l => l.length > 0)
  return firstLine || 'Untitled'
}

export type FilenamePattern = 'name-date' | 'date-name' | 'name-datetime' | 'datetime-name'

const SLUG_MAX_CHARS = 50
// Hangul, kana and CJK take 3 bytes each in UTF-8. With the date, time, ".md" and a
// uniqueness suffix added, this keeps the whole file name under 100 bytes.
const SLUG_MAX_BYTES = 72

const utf8Length = (char: string): number => {
  const code = char.codePointAt(0) ?? 0
  return code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4
}

/**
 * A file-name-safe slug that keeps letters and digits of every script (Hangul, kana, CJK, ...).
 * Everything else — spaces, punctuation, emoji, characters file systems reject — becomes a
 * hyphen. Returns '' when nothing usable is left.
 */
export function slugifyTitle(title: string): string {
  const cleaned = title
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')

  let slug = ''
  let bytes = 0
  let chars = 0
  for (const char of cleaned) {
    bytes += utf8Length(char)
    chars += 1
    if (bytes > SLUG_MAX_BYTES || chars > SLUG_MAX_CHARS) break
    slug += char
  }
  return slug.replace(/-+$/, '')
}

// Generate a filename from a title
export function generateFeatureFilename(
  title: string,
  pattern: FilenamePattern = 'name-date',
  date: Date = new Date()
): string {
  const timeStr = `${String(date.getHours()).padStart(2, '0')}${String(date.getMinutes()).padStart(2, '0')}${String(date.getSeconds()).padStart(2, '0')}`
  // A title with no letters or digits (only emoji, say) gets the time of creation, so cards
  // made on one day do not all compete for the same name.
  const safeSlug = slugifyTitle(title) || `card-${timeStr}`
  const dateStr = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

  switch (pattern) {
    case 'date-name':     return `${dateStr}-${safeSlug}`
    case 'name-datetime': return `${safeSlug}-${dateStr}-${timeStr}`
    case 'datetime-name': return `${dateStr}-${timeStr}-${safeSlug}`
    case 'name-date':
    default:              return `${safeSlug}-${dateStr}`
  }
}

export interface KanbanColumn {
  id: string
  name: string
  color: string
}

export const DEFAULT_COLUMNS: KanbanColumn[] = [
  { id: 'backlog', name: 'Backlog', color: '#6b7280' },
  { id: 'todo', name: 'To Do', color: '#3b82f6' },
  { id: 'in-progress', name: 'In Progress', color: '#f59e0b' },
  { id: 'review', name: 'Review', color: '#8b5cf6' },
  { id: 'done', name: 'Done', color: '#22c55e' }
]

export interface CardDisplaySettings {
  showPriorityBadges: boolean
  showDueDate: boolean
  showLabels: boolean
  showEpic: boolean
  showFileName: boolean
  compactMode: boolean
  markdownEditorMode: boolean
  hideScrollbar: boolean
  defaultPriority: Priority
  defaultStatus: FeatureStatus
}

// Messages between extension and webview
export type BoardViewMode = 'standard' | 'epic'

/** Stable id for the "no epic" swim lane (persisted collapse state). */
export const NO_EPIC_LANE_ID = '__no_epic__'

export function epicLaneId(epic: string | null | undefined): string {
  const t = epic?.trim()
  return t ? t : NO_EPIC_LANE_ID
}

export type ExtensionMessage =
  | { type: 'updateZoom'; value: number }
  | { type: 'init'; features: Feature[]; columns: KanbanColumn[]; settings: CardDisplaySettings; collapsedColumns: string[]; boardViewMode: BoardViewMode; collapsedEpics: string[]; locale: string; translations: Record<string, string>; resourceBaseUri?: string }
  | { type: 'featuresUpdated'; features: Feature[] }
  | { type: 'triggerCreateDialog' }
  | { type: 'featureContent'; featureId: string; content: string; frontmatter: FeatureFrontmatter; resourceBaseUri?: string }

// Frontmatter for editing
export interface FeatureFrontmatter {
  id: string
  status: FeatureStatus
  priority: Priority
  epic: string | null
  dueDate: string | null
  created: string
  modified: string
  completedAt: string | null
  labels: string[]
  order: string
}

export type WebviewMessage =
  | { type: 'ready' }
  | { type: 'createFeature'; data: { status: FeatureStatus; priority: Priority; content: string; epic: string | null; dueDate: string | null; labels: string[] } }
  | { type: 'moveFeature'; featureId: string; newStatus: string; newOrder: number }
  | { type: 'deleteFeature'; featureId: string }
  | { type: 'updateFeature'; featureId: string; updates: Partial<Feature> }
  | { type: 'openFeature'; featureId: string }
  | { type: 'saveFeatureContent'; featureId: string; content: string; frontmatter: FeatureFrontmatter }
  | { type: 'closeFeature' }
  | { type: 'openFile'; featureId: string }
  | { type: 'openLink'; featureId: string; href: string }
  | { type: 'openSettings' }
  | { type: 'toggleColumnCollapsed'; columnId: string }
  | { type: 'setBoardViewMode'; mode: BoardViewMode }
  | { type: 'toggleEpicCollapsed'; epicKey: string }
  | { type: 'moveAllCards'; sourceColumnId: string; targetColumnId: string; epicLane?: string | null }
  | { type: 'archiveAllCards'; sourceColumnId: string }
  | { type: 'renameLabel'; oldName: string; newName: string }
  | { type: 'deleteLabel'; labelName: string }
