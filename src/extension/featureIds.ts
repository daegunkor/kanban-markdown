import { promises as fs } from 'fs'
import * as path from 'path'

/**
 * The form two card IDs are compared in. Case is ignored because default macOS and Windows
 * file systems ignore it. Unicode is normalized to NFC because the same Hangul or kana name
 * can reach us decomposed (NFD) from a file name and composed from the frontmatter.
 */
export const idKey = (id: string): string => id.normalize('NFC').toLowerCase()
const key = idKey

/**
 * Every ID in use under the features directory, in every subfolder (done/, archived/, legacy
 * status folders): both file names and frontmatter `id` values, which can differ on cards
 * edited by hand.
 */
export async function collectFeatureIds(featuresDir: string): Promise<Set<string>> {
  const taken = new Set<string>()
  const walk = async (dir: string): Promise<void> => {
    let entries
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const entryPath = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(entryPath)
      } else if (entry.isFile() && entry.name.endsWith('.md')) {
        taken.add(key(path.basename(entry.name, '.md')))
        try {
          const text = (await fs.readFile(entryPath, 'utf8')).replace(/\r\n/g, '\n')
          const frontmatter = text.match(/^---\n([\s\S]*?)\n---/)
          const id = frontmatter?.[1].match(/^id:\s*(.*)$/m)?.[1].trim().replace(/^["']|["']$/g, '')
          if (id && id !== 'null') taken.add(key(id))
        } catch {
          // Unreadable file: its name is still reserved.
        }
      }
    }
  }
  await walk(featuresDir)
  return taken
}

/** `base`, or `base-2`, `base-3`, ... : the first one not in `taken`. */
export function nextFreeId(base: string, taken: ReadonlySet<string>): string {
  let id = base
  for (let n = 2; taken.has(key(id)); n++) id = `${base}-${n}`
  return id
}

// Creations in this process run one at a time, so two cards created together cannot both
// pick the same ID for different folders (where the exclusive write would not collide).
let creationQueue: Promise<unknown> = Promise.resolve()

/**
 * Creates a card file whose ID is unique across the whole features directory.
 * `locate` maps an ID to its file path and `render` to the file text, so the frontmatter
 * `id` and the file name always agree. The file is written with the `wx` flag: if another
 * writer got there first the write fails and the next suffix is tried; nothing is overwritten.
 */
export function createFeatureFile(
  featuresDir: string,
  baseId: string,
  locate: (id: string) => string,
  render: (id: string, filePath: string) => string
): Promise<{ id: string; filePath: string }> {
  const run = async (): Promise<{ id: string; filePath: string }> => {
    const taken = await collectFeatureIds(featuresDir)
    for (;;) {
      const id = nextFreeId(baseId, taken)
      const filePath = locate(id)
      await fs.mkdir(path.dirname(filePath), { recursive: true })
      try {
        await fs.writeFile(filePath, render(id, filePath), { encoding: 'utf8', flag: 'wx' })
        return { id, filePath }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        taken.add(key(id))
      }
    }
  }
  const result = creationQueue.then(run, run)
  creationQueue = result.catch(() => undefined)
  return result
}

export interface DuplicateId {
  /** The ID written in more than one card file. */
  id: string
  /** Files carrying it; the first keeps the ID. */
  filePaths: string[]
}

/**
 * Gives cards that share an ID distinct in-memory IDs so each stays visible and can be opened,
 * moved and deleted on its own. Files are not touched here. The card whose file name matches
 * the ID keeps it (else the first by path); the others take their file name, or the next free
 * suffix. Returns the duplicates found.
 */
export function disambiguateFeatureIds<T extends { id: string; filePath: string }>(features: T[]): DuplicateId[] {
  const groups = new Map<string, T[]>()
  for (const feature of features) {
    const group = groups.get(key(feature.id))
    if (group) group.push(feature)
    else groups.set(key(feature.id), [feature])
  }
  const taken = new Set(groups.keys())
  const duplicates: DuplicateId[] = []
  for (const group of groups.values()) {
    if (group.length < 2) continue
    const id = group[0].id
    const matchesFile = (f: T): boolean => key(path.basename(f.filePath, '.md')) === key(id)
    group.sort((a, b) => Number(matchesFile(b)) - Number(matchesFile(a)) || (a.filePath < b.filePath ? -1 : 1))
    duplicates.push({ id, filePaths: group.map(f => f.filePath) })
    for (const feature of group.slice(1)) {
      feature.id = nextFreeId(path.basename(feature.filePath, '.md'), taken)
      taken.add(key(feature.id))
    }
  }
  return duplicates
}
