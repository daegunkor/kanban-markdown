import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { promises as fs, writeFileSync } from 'fs'
import * as os from 'os'
import * as path from 'path'
import { collectFeatureIds, createFeatureFile, disambiguateFeatureIds, nextFreeId } from '../../src/extension/featureIds'
import { generateFeatureFilename } from '../../src/shared/types'
import { parseFeatureFile } from '../../src/shared/featureFrontmatter'

const day = new Date(2026, 11, 4)
let dir: string

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kanban-ids-'))
})
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true })
})

const locate = (status: string) => (id: string): string =>
  status === 'done' ? path.join(dir, 'done', `${id}.md`) : path.join(dir, `${id}.md`)

/** Creates a card the way the extension does: default `name-date` pattern, ID from the title. */
function create(title: string, status = 'backlog'): Promise<{ id: string; filePath: string }> {
  return createFeatureFile(dir, generateFeatureFilename(title, 'name-date', day), locate(status), id =>
    `---\nid: "${id}"\nstatus: "${status}"\n---\n# ${title}`
  )
}

async function put(relativePath: string, id: string | null, body = '# existing'): Promise<void> {
  const filePath = path.join(dir, relativePath)
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  await fs.writeFile(filePath, `---\n${id === null ? '' : `id: "${id}"\n`}status: "todo"\n---\n${body}`)
}

/** Every card on disk as [frontmatter id, file name without extension]. */
async function cardsOnDisk(): Promise<[string, string][]> {
  const cards: [string, string][] = []
  const walk = async (current: string): Promise<void> => {
    for (const entry of await fs.readdir(current, { withFileTypes: true })) {
      const entryPath = path.join(current, entry.name)
      if (entry.isDirectory()) await walk(entryPath)
      else cards.push([parseFeatureFile(await fs.readFile(entryPath, 'utf8'), entryPath)!.id, path.basename(entry.name, '.md')])
    }
  }
  await walk(dir)
  return cards
}

async function expectAllUnique(count: number): Promise<void> {
  const cards = await cardsOnDisk()
  expect(cards).toHaveLength(count)
  expect(new Set(cards.map(([id]) => id)).size).toBe(count)
}

describe('card ID creation', () => {
  it('1. gives the same title on the same day a suffixed ID', async () => {
    expect((await create('Fix bug')).id).toBe('fix-bug-2026-12-04')
    expect((await create('Fix bug')).id).toBe('fix-bug-2026-12-04-2')
    expect((await create('Fix bug')).id).toBe('fix-bug-2026-12-04-3')
    await expectAllUnique(3)
  })

  it('2. separates titles that slug to the same name', async () => {
    expect((await create('A/B')).id).toBe('a-b-2026-12-04')
    expect((await create('A B')).id).toBe('a-b-2026-12-04-2')
    expect((await create('Fix: bug')).id).toBe('fix-bug-2026-12-04')
    expect((await create('Fix bug')).id).toBe('fix-bug-2026-12-04-2')
    await expectAllUnique(4)
  })

  it('2b. names Korean and Japanese cards after their titles', async () => {
    // These all used to be "feature-2026-12-04".
    expect((await create('버그 수정')).id).toBe('버그-수정-2026-12-04')
    expect((await create('로그인 개선')).id).toBe('로그인-개선-2026-12-04')
    expect((await create('請求書の修正')).id).toBe('請求書の修正-2026-12-04')
    expect((await create('버그 수정')).id).toBe('버그-수정-2026-12-04-2')
    await expectAllUnique(4)
    for (const [id, fileName] of await cardsOnDisk()) expect(fileName.normalize('NFC')).toBe(id)
  })

  it('2c. matches a file name stored decomposed (NFD) against a composed ID', async () => {
    // macOS tools can hand back or store Hangul file names decomposed.
    const id = '버그-수정-2026-12-04'
    await put(`${id.normalize('NFD')}.md`, id)
    const taken = await collectFeatureIds(dir)
    expect(taken.size).toBe(1)
    expect((await create('버그 수정')).id).toBe(`${id}-2`)
    // One card whose file name and id differ only by normalization is not a duplicate.
    const cards = [{ id, filePath: path.join(dir, `${id.normalize('NFD')}.md`) }]
    expect(disambiguateFeatureIds(cards)).toEqual([])
    // Two cards with the same id in different normalizations are.
    const pair = [{ id, filePath: '/f/a.md' }, { id: id.normalize('NFD'), filePath: '/f/b.md' }]
    expect(disambiguateFeatureIds(pair)).toHaveLength(1)
    expect(pair[0].id).not.toBe(pair[1].id)
  })

  it('2d. leaves existing feature-<date> cards alone and does not reuse their name', async () => {
    await put('feature-2026-12-04.md', 'feature-2026-12-04', '# 예전 카드')
    const before = await fs.readFile(path.join(dir, 'feature-2026-12-04.md'), 'utf8')
    expect((await create('예전 카드')).id).toBe('예전-카드-2026-12-04')
    expect(await fs.readFile(path.join(dir, 'feature-2026-12-04.md'), 'utf8')).toBe(before)
  })

  it('3. sees IDs in done/, archived/ and any other subfolder', async () => {
    await put('done/fix-bug-2026-12-04.md', 'fix-bug-2026-12-04')
    await put('archived/old-2026-12-04.md', 'old-2026-12-04')
    await put('review/nested/deep-2026-12-04.md', 'deep-2026-12-04')
    expect((await create('Fix bug')).id).toBe('fix-bug-2026-12-04-2')
    expect((await create('Old')).id).toBe('old-2026-12-04-2')
    expect((await create('Deep')).id).toBe('deep-2026-12-04-2')
    // Moving the first card out of done/ later cannot collide either.
    expect((await create('Fix bug', 'done')).id).toBe('fix-bug-2026-12-04-3')
    await expectAllUnique(7)
  })

  it('4. avoids both the file name and the frontmatter id of a card where they differ', async () => {
    await put('renamed.md', 'fix-bug-2026-12-04')
    await put('old-2026-12-04.md', 'something-else')
    await put('no-id-2026-12-04.md', null)
    expect((await create('Fix bug')).id).toBe('fix-bug-2026-12-04-2')
    expect((await create('Old')).id).toBe('old-2026-12-04-2')
    expect((await create('No id')).id).toBe('no-id-2026-12-04-2')
    await expectAllUnique(6)
  })

  it('5. keeps cards created at the same moment apart, in one folder or two', async () => {
    const same = await Promise.all([create('Fix bug'), create('Fix bug'), create('Fix bug')])
    expect(new Set(same.map(card => card.id)).size).toBe(3)
    const split = await Promise.all([create('Other'), create('Other', 'done')])
    expect(new Set(split.map(card => card.id)).size).toBe(2)
    await expectAllUnique(5)
  })

  it('never overwrites a file that appears between the scan and the write', async () => {
    // Another writer (second window, an agent) takes the name after our scan: the wx write
    // fails and the next suffix is used.
    const result = await createFeatureFile(dir, 'race', locate('backlog'), (id, filePath) => {
      if (id === 'race') writeFileSync(filePath, '---\nid: "race"\n---\n# theirs')
      return `---\nid: "${id}"\n---\n# ours`
    })
    expect(result.id).toBe('race-2')
    expect(await fs.readFile(path.join(dir, 'race.md'), 'utf8')).toContain('# theirs')
    await expectAllUnique(2)
  })

  it('always writes the frontmatter id equal to the file name', async () => {
    await put('done/fix-bug-2026-12-04.md', 'fix-bug-2026-12-04')
    await create('Fix bug')
    await create('Fix bug', 'done')
    for (const [id, fileName] of await cardsOnDisk()) expect(id).toBe(fileName)
  })

  it('treats IDs that differ only by case as the same', async () => {
    await put('Fix-Bug-2026-12-04.md', 'Fix-Bug-2026-12-04')
    expect((await create('Fix bug')).id).toBe('fix-bug-2026-12-04-2')
  })

  it('respects the configured filename pattern', async () => {
    for (const pattern of ['date-name', 'name-datetime', 'datetime-name'] as const) {
      const base = generateFeatureFilename('Fix bug', pattern, day)
      const first = await createFeatureFile(dir, base, locate('backlog'), id => `---\nid: "${id}"\n---\n`)
      const second = await createFeatureFile(dir, base, locate('backlog'), id => `---\nid: "${id}"\n---\n`)
      expect(first.id).toBe(base)
      expect(second.id).toBe(`${base}-2`)
    }
  })

  it('collects nothing from a missing directory', async () => {
    expect((await collectFeatureIds(path.join(dir, 'missing'))).size).toBe(0)
    expect(nextFreeId('a', new Set(['a', 'a-2']))).toBe('a-3')
  })
})

describe('existing duplicate IDs', () => {
  const card = (id: string, filePath: string) => ({ id, filePath })

  it('keeps every card, each with its own in-memory ID, and reports the duplicates', () => {
    const cards = [
      card('x', '/f/done/x-1.md'),
      card('x', '/f/done/x.md'),
      card('y', '/f/y.md'),
      card('x', '/f/copy.md')
    ]
    const duplicates = disambiguateFeatureIds(cards)
    expect(cards).toHaveLength(4)
    expect(new Set(cards.map(c => c.id)).size).toBe(4)
    // The card whose file is named after the ID keeps it; the others take their file names.
    expect(cards.find(c => c.filePath === '/f/done/x.md')?.id).toBe('x')
    expect(cards.find(c => c.filePath === '/f/done/x-1.md')?.id).toBe('x-1')
    expect(cards.find(c => c.filePath === '/f/copy.md')?.id).toBe('copy')
    expect(duplicates).toEqual([{ id: 'x', filePaths: ['/f/done/x.md', '/f/copy.md', '/f/done/x-1.md'] }])
  })

  it('handles the same file name in two folders', () => {
    const cards = [card('x', '/f/x.md'), card('x', '/f/done/x.md'), card('x-2', '/f/x-2.md')]
    disambiguateFeatureIds(cards)
    expect(cards.map(c => c.id).sort()).toEqual(['x', 'x-2', 'x-3'])
    expect(cards.find(c => c.filePath === '/f/done/x.md')?.id).toBe('x')
  })

  it('reports nothing and changes nothing when IDs are already unique', () => {
    const cards = [card('a', '/f/a.md'), card('b', '/f/other.md')]
    expect(disambiguateFeatureIds(cards)).toEqual([])
    expect(cards.map(c => c.id)).toEqual(['a', 'b'])
  })
})
