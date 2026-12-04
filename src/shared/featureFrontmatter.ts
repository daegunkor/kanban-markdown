import * as path from 'path'
import type { Feature, FeatureStatus, Priority } from './types'

const KNOWN_KEYS = new Set(['id', 'status', 'priority', 'epic', 'dueDate', 'created', 'modified', 'completedAt', 'labels', 'order'])

/**
 * Frontmatter lines the extension does not manage (keys added by hand or by other tools,
 * or left over from removed features such as `assignee`), with their continuation lines.
 * They are written back unchanged so saving a card never drops them.
 */
export function extraFrontmatterLines(frontmatter: string): string[] {
  const extra: string[] = []
  let keep = true
  for (const line of frontmatter.split('\n')) {
    const key = line.match(/^([A-Za-z_][\w-]*):/)?.[1]
    if (key) keep = !KNOWN_KEYS.has(key)
    else if (line.startsWith('#')) keep = true
    if (keep && (key || line.trim())) extra.push(line)
  }
  return extra
}

export function parseFeatureFile(content: string, filePath: string): Feature | null {
  content = content.replace(/\r\n/g, '\n')
  const frontmatterMatch = content.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/)
  if (!frontmatterMatch) return null

  const frontmatter = frontmatterMatch[1]
  const body = frontmatterMatch[2] || ''

  const getValue = (key: string): string => {
    const match = frontmatter.match(new RegExp(`^${key}:\\s*(.*)$`, 'm'))
    if (!match) return ''
    const value = match[1].trim().replace(/^["']|["']$/g, '')
    return value === 'null' ? '' : value
  }

  const getArrayValue = (key: string): string[] => {
    const match = frontmatter.match(new RegExp(`^${key}:\\s*\\[([^\\]]*)\\]`, 'm'))
    if (!match) return []
    return match[1].split(',').map(s => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean)
  }

  return {
    id: getValue('id') || path.basename(filePath, '.md'),
    status: (getValue('status') as FeatureStatus) || 'backlog',
    priority: (getValue('priority') as Priority) || 'medium',
    epic: getValue('epic') || null,
    dueDate: getValue('dueDate') || null,
    created: getValue('created') || new Date().toISOString(),
    modified: getValue('modified') || new Date().toISOString(),
    completedAt: getValue('completedAt') || null,
    labels: getArrayValue('labels'),
    order: getValue('order') || 'a0',
    content: body.trim(),
    filePath,
    extraFrontmatter: extraFrontmatterLines(frontmatter)
  }
}

export function serializeFeature(feature: Feature): string {
  const frontmatter = [
    '---',
    `id: "${feature.id}"`,
    `status: "${feature.status}"`,
    `priority: "${feature.priority}"`,
    `epic: ${feature.epic ? `"${feature.epic}"` : 'null'}`,
    `dueDate: ${feature.dueDate ? `"${feature.dueDate}"` : 'null'}`,
    `created: "${feature.created}"`,
    `modified: "${feature.modified}"`,
    `completedAt: ${feature.completedAt ? `"${feature.completedAt}"` : 'null'}`,
    `labels: [${feature.labels.map(l => `"${l}"`).join(', ')}]`,
    `order: "${feature.order}"`,
    ...(feature.extraFrontmatter ?? []),
    '---',
    ''
  ].join('\n')

  return frontmatter + feature.content
}

/**
 * The text a card file serializes to after being read back from disk. Parsing trims the
 * body, so this, not the raw written text, is what a reload must be compared against to
 * tell an external edit from our own write.
 */
export function reloadedFeatureFile(fileContent: string, filePath: string): string {
  const feature = parseFeatureFile(fileContent, filePath)
  return feature ? serializeFeature(feature) : fileContent
}
