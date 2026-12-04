// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { Editor } from '@tiptap/react'
import { getMarkdown, markdownExtensions } from '../../src/webview/lib/markdownEditor'
import { parseFeatureFile, reloadedFeatureFile, serializeFeature } from '../../src/shared/featureFrontmatter'

function withEditor<T>(markdown: string, run: (editor: Editor) => T): T {
  const editor = new Editor({ extensions: markdownExtensions(''), content: '' })
  try {
    editor.commands.setContent(markdown)
    return run(editor)
  } finally {
    editor.destroy()
  }
}

// One save: Markdown -> editor -> Markdown. The card file layer trims the body, so we do too.
const roundtrip = (markdown: string): string => withEditor(markdown, editor => getMarkdown(editor).trim())

/** Unchanged by a save, and by the save after that. */
function expectUnchanged(markdown: string): void {
  const once = roundtrip(markdown)
  expect(once).toBe(markdown)
  expect(roundtrip(once)).toBe(once)
}

/** Rewritten once to an equivalent normal form, then stable. */
function expectNormalized(markdown: string, normalForm: string): void {
  const once = roundtrip(markdown)
  expect(once).toBe(normalForm)
  expect(roundtrip(once)).toBe(once)
}

describe('Markdown round trip', () => {
  it('1. keeps unchecked and checked checkboxes', () => {
    expectUnchanged('- [ ] todo\n- [x] done')
  })

  it('2. keeps a nested checklist', () => {
    expectUnchanged('- [ ] parent\n  - [x] child\n  - [ ] child2\n- [x] done')
    expectNormalized(
      '- [ ] a\n    - [ ] four-space child\n        - [x] eight',
      '- [ ] a\n  - [ ] four-space child\n    - [x] eight'
    )
  })

  it('3. keeps ordinary bullets and checkboxes mixed in one list', () => {
    expectUnchanged('- plain\n- [ ] task\n- [x] done\n- plain2')
    expectUnchanged('- [ ] task\n- plain\n- [x] done')
    expectUnchanged('- plain\n  - [ ] child task\n  - plain child')
    expectUnchanged('- [ ] task\n  - plain child\n    - [x] deep')
    expectUnchanged('- [x] done\n- [ ] 한글 항목 *강조*\n  - 일반\n  - [ ] 하위')
  })

  it('4. keeps checkboxes nested in a numbered list', () => {
    expectUnchanged('1. first\n   - [ ] sub task\n   - [x] sub done\n2. second')
  })

  it('4b. keeps a numbered item that starts with a checkbox marker as a numbered item', () => {
    withEditor('1. [ ] numbered task\n2. [x] done', editor => {
      expect(editor.view.dom.querySelectorAll('ol > li')).toHaveLength(2)
      expect(editor.view.dom.querySelectorAll('ul')).toHaveLength(0)
      expect(editor.getText()).toContain('[ ] numbered task')
    })
    expectNormalized('1. [ ] numbered task\n2. [x] done', '1. \\[ \\] numbered task\n2. \\[x\\] done')
  })

  it('5. keeps paragraphs, code and links inside a checkbox item', () => {
    expectUnchanged('- [ ] with **bold** and [link](https://example.com) and `code`')
    expectUnchanged('- [ ] [link only](https://e.com)\n- [x] `code only`\n- [ ] ![img](a.png)')
    const loose =
      '- [ ] first line\n\n  second paragraph with `code` and [link](https://example.com)\n\n  ```js\n  const a = 1\n  ```\n\n- [x] next'
    expectNormalized(loose.replace('```\n\n- [x]', '```\n- [x]'), loose)
  })

  it('6. keeps a fenced code block with a language, including checkbox-looking lines', () => {
    expectUnchanged('```ts\nconst a: number = 1\n\nif (a) {\n  - [ ] not a task\n}\n```')
  })

  it('7. keeps a GFM table', () => {
    expectUnchanged('| a | b |\n| --- | --- |\n| 1 | 2 |\n| x | **y** |')
    expectUnchanged('Before\n\n| a | b |\n| --- | --- |\n| 1 | [l](https://e.com) |\n\n- [ ] after')
  })

  it('8. keeps a blockquote, with a checklist inside', () => {
    expectUnchanged('> quote line\n>\n> - [ ] task in quote\n> - [x] done in quote')
  })

  it('9. keeps a horizontal rule', () => {
    expectUnchanged('above\n\n---\n\nbelow')
  })

  it('10. collapses repeated blank lines once and then stays put', () => {
    expectNormalized('one\n\n\n\ntwo', 'one\n\ntwo')
    expectNormalized('- [ ] a\n\n\n\npara', '- [ ] a\n\npara')
  })

  it('11. serializes a checkbox toggled by clicking', () => {
    withEditor('- [ ] first\n  - [ ] nested\n- [x] last', editor => {
      const boxes = editor.view.dom.querySelectorAll<HTMLInputElement>('input[type=checkbox]')
      expect(boxes).toHaveLength(3)
      boxes[1].checked = true
      boxes[1].dispatchEvent(new Event('change', { bubbles: true }))
      boxes[2].checked = false
      boxes[2].dispatchEvent(new Event('change', { bubbles: true }))
      const saved = getMarkdown(editor).trim()
      expect(saved).toBe('- [ ] first\n  - [x] nested\n- [ ] last')
      expect(roundtrip(saved)).toBe(saved)
    })
  })

  it('12. gives the same Markdown on the second save for a whole card', () => {
    const card = [
      '# Title',
      '',
      'Intro with **bold**, `code` and a [link](https://example.com).',
      '',
      '- [ ] one',
      '  - [x] one-a',
      '  - plain',
      '- plain top',
      '- [x] two',
      '',
      '1. first',
      '   - [ ] sub',
      '2. second',
      '',
      '| k | v |',
      '| --- | --- |',
      '| a | 1 |',
      '',
      '> quote',
      '',
      '```sh',
      'pnpm test',
      '```',
      '',
      '---',
      '',
      'End.'
    ].join('\n')
    expectUnchanged(card)
  })

  it('keeps a loose checklist loose', () => {
    expectUnchanged('- [ ] a\n\n- [ ] b\n\n- [x] c')
  })

  it('keeps a checklist directly after a paragraph or heading', () => {
    expectNormalized(
      'text\n- [ ] right after paragraph\n\n## H\n- [x] after heading',
      'text\n\n- [ ] right after paragraph\n\n## H\n\n- [x] after heading'
    )
  })

  it('keeps a checkbox that has no text yet', () => {
    // Typing "- [ ] " and pausing saves exactly this; it used to come back as a literal "\[ \]" bullet.
    for (const markdown of ['- [ ]', '- [x] done\n- [ ]', '- [ ]\n- [x] done', '- [ ] parent\n  - [x]']) {
      withEditor(markdown, editor => {
        const items = editor.view.dom.querySelectorAll('li')
        expect(editor.view.dom.querySelectorAll('input[type=checkbox]')).toHaveLength(items.length)
        expect(getMarkdown(editor)).not.toContain('\\[')
      })
      const once = roundtrip(markdown)
      expect(roundtrip(once)).toBe(once)
    }
    expect(roundtrip('- [x] done\n- [ ]')).toBe('- [x] done\n- [ ]')
  })

  it('creates a checkbox from the editor command and saves it as a task', () => {
    withEditor('', editor => {
      editor.chain().toggleTaskList().insertContent('typed').run()
      expect(getMarkdown(editor).trim()).toBe('- [ ] typed')
    })
  })

  it('does not treat bracket text that is not a checkbox as a task', () => {
    withEditor('- [] no space\n- [ ]nospace\n- [x](https://e.com)', editor => {
      expect(editor.view.dom.querySelectorAll('input[type=checkbox]')).toHaveLength(0)
    })
  })
})

describe('autosave echo', () => {
  it('recognises its own save after the file is read back, even when the body ends in whitespace', () => {
    // KanbanPanel compares the reloaded file with its last write to tell an external edit from
    // its own autosave. Comparing the raw write reloaded the editor while typing "- [ ] ".
    const body = withEditor('- [x] done\n- [ ]', editor => getMarkdown(editor))
    expect(body.endsWith('- [ ] ')).toBe(true)
    const filePath = '/features/card.md'
    const written = serializeFeature({
      id: 'card', status: 'todo', priority: 'medium', assignee: null, epic: null, dueDate: null,
      created: '2026-01-01T00:00:00.000Z', modified: '2026-01-01T00:00:00.000Z', completedAt: null,
      labels: [], order: 'a0', content: body, filePath
    })
    const lastWritten = reloadedFeatureFile(written, filePath)
    const afterWatcherReload = serializeFeature(parseFeatureFile(written, filePath)!)
    expect(afterWatcherReload).not.toBe(written)
    expect(afterWatcherReload).toBe(lastWritten)
  })
})
