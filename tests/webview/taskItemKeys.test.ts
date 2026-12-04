// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { Editor } from '@tiptap/react'
import { getMarkdown, markdownExtensions } from '../../src/webview/lib/markdownEditor'

type Step = (editor: Editor) => unknown

function posOf(editor: Editor, text: string, atEnd = false): number {
  let found = -1
  editor.state.doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text!.includes(text)) found = pos + node.text!.indexOf(text) + (atEnd ? text.length : 0)
  })
  if (found < 0) throw new Error(`"${text}" is not in the document`)
  return found
}

/** Puts the cursor before (or after) the given text. */
const at = (text: string, atEnd = false): Step => editor => editor.commands.setTextSelection(posOf(editor, text, atEnd))

/** Puts the cursor in the n-th empty paragraph (an item with no text). */
const atEmpty = (n = 0): Step => editor => {
  let seen = 0
  let target = -1
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === 'paragraph' && node.content.size === 0 && target < 0 && seen++ === n) target = pos + 1
  })
  return editor.commands.setTextSelection(target)
}

/** Dispatches a real keydown on the editor DOM; returns whether the editor consumed it. */
function press(editor: Editor, key: string, shiftKey = false): boolean {
  const event = new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true })
  editor.view.dom.dispatchEvent(event)
  return event.defaultPrevented
}
const key = (name: string, shiftKey = false): Step => editor => press(editor, name, shiftKey)
const type = (text: string): Step => editor => editor.commands.insertContent(text)

/** Runs the steps on the Markdown and returns what a save writes; asserts the save is stable. */
function edit(markdown: string, ...steps: Step[]): string {
  const editor = new Editor({ extensions: markdownExtensions(''), content: '' })
  try {
    editor.commands.setContent(markdown)
    for (const step of steps) step(editor)
    const saved = getMarkdown(editor).trim()
    editor.commands.setContent(saved)
    expect(getMarkdown(editor).trim(), 'the save after a reload differs').toBe(saved)
    return saved
  } finally {
    editor.destroy()
  }
}

/** Whether the keydown was consumed (so the webview does not move focus). */
function consumed(markdown: string, place: Step, name: string, shiftKey = false): boolean {
  const editor = new Editor({ extensions: markdownExtensions(''), content: '' })
  try {
    editor.commands.setContent(markdown)
    place(editor)
    return press(editor, name, shiftKey)
  } finally {
    editor.destroy()
  }
}

describe('Tab on a checkbox item', () => {
  it('nests it under the item above', () => {
    expect(edit('- [ ] a\n- [ ] b', at('b'), key('Tab'))).toBe('- [ ] a\n  - [ ] b')
  })

  it('keeps the checked state', () => {
    expect(edit('- [ ] a\n- [x] b\n- [ ] c', at('b'), key('Tab'))).toBe('- [ ] a\n  - [x] b\n- [ ] c')
  })

  it('joins the sub-list the item above already has', () => {
    expect(edit('- [ ] a\n  - [ ] b\n- [ ] c', at('c'), key('Tab'))).toBe('- [ ] a\n  - [ ] b\n  - [ ] c')
    expect(edit('- [ ] a\n  - b\n- [ ] c', at('c'), key('Tab'))).toBe('- [ ] a\n  - b\n  - [ ] c')
  })

  it('works next to plain bullets, in every order', () => {
    expect(edit('- a\n- [ ] b', at('b'), key('Tab'))).toBe('- a\n  - [ ] b')
    expect(edit('- [ ] a\n- b', at('b'), key('Tab'))).toBe('- [ ] a\n  - b')
    expect(edit('- [ ] a\n- b\n- [ ] c', at('c'), key('Tab'))).toBe('- [ ] a\n- b\n  - [ ] c')
    expect(edit('- a\n- [ ] b\n- c', at('c'), key('Tab'))).toBe('- a\n- [ ] b\n  - c')
  })

  it('works inside a numbered list', () => {
    expect(edit('1. a\n   - [ ] b\n   - [ ] c', at('c'), key('Tab'))).toBe('1. a\n   - [ ] b\n     - [ ] c')
  })

  it('does nothing, but keeps focus, when there is nothing to nest under', () => {
    expect(edit('- [ ] a\n- [ ] b', at('a'), key('Tab'))).toBe('- [ ] a\n- [ ] b')
    expect(edit('- [ ] a\n- [ ] b\n- [ ] c', at('c'), key('Tab'), key('Tab'))).toBe('- [ ] a\n- [ ] b\n  - [ ] c')
    expect(consumed('- [ ] a\n- [ ] b', at('a'), 'Tab')).toBe(true)
    expect(consumed('- [ ] a\n  - [ ] b', at('b'), 'Tab')).toBe(true)
    expect(consumed('- a\n- b', at('a'), 'Tab')).toBe(true)
  })

  it('is left to the webview outside a list', () => {
    expect(consumed('para', at('para'), 'Tab')).toBe(false)
  })

  it('matches the sinkListItem command where that command applies', () => {
    const viaCommand = edit('- [ ] a\n- [x] b', at('b'), editor => editor.commands.sinkListItem('taskItem'))
    expect(viaCommand).toBe(edit('- [ ] a\n- [x] b', at('b'), key('Tab')))
  })
})

describe('Shift+Tab on a checkbox item', () => {
  it('moves a nested item out one level', () => {
    expect(edit('- [ ] a\n  - [ ] b\n- [ ] c', at('b'), key('Tab', true))).toBe('- [ ] a\n- [ ] b\n- [ ] c')
    expect(edit('- [ ] a\n  - [ ] b\n    - [x] c', at('c'), key('Tab', true))).toBe('- [ ] a\n  - [ ] b\n  - [x] c')
  })

  it('keeps the checkbox when the list around it is a plain bullet list', () => {
    // Was: "- a" followed by a bare paragraph "b"; the checkbox was gone.
    expect(edit('- a\n  - [ ] b', at('b'), key('Tab', true))).toBe('- a\n- [ ] b')
    expect(edit('- a\n  - [x] b\n- c', at('b'), key('Tab', true))).toBe('- a\n- [x] b\n- c')
  })

  it('moves a plain bullet nested under a checkbox without touching that checkbox', () => {
    // Was: the parent lost its checkbox and left the list ("a", then "- b").
    expect(edit('- [ ] a\n  - b', at('b'), key('Tab', true))).toBe('- [ ] a\n- b')
    expect(edit('- [x] a\n  - b\n  - [ ] c', at('b'), key('Tab', true))).toBe('- [x] a\n- b\n  - [ ] c')
  })

  it('turns a checkbox moved out into a numbered list into a numbered item', () => {
    expect(edit('1. a\n   - [ ] b\n2. c', at('b'), key('Tab', true))).toBe('1. a\n2. b\n3. c')
  })

  it('takes the items below it along as its children', () => {
    expect(edit('- [ ] a\n  - [ ] b\n  - [ ] c\n  - [ ] d', at('c'), key('Tab', true))).toBe('- [ ] a\n  - [ ] b\n- [ ] c\n  - [ ] d')
  })

  it('takes a top-level item out of the list', () => {
    expect(edit('- [ ] a\n- [ ] b', at('b'), key('Tab', true))).toBe('- [ ] a\n\nb')
    expect(consumed('- [ ] a', at('a'), 'Tab', true)).toBe(true)
  })

  it('undoes Tab', () => {
    const markdown = '- [ ] a\n- [x] b\n- plain\n- [ ] c'
    for (const item of ['b', 'plain', 'c']) {
      expect(edit(markdown, at(item), key('Tab'), key('Tab', true))).toBe(markdown)
    }
  })

  it('matches the liftListItem command where that command applies', () => {
    const viaCommand = edit('- [ ] a\n  - [x] b', at('b'), editor => editor.commands.liftListItem('taskItem'))
    expect(viaCommand).toBe(edit('- [ ] a\n  - [x] b', at('b'), key('Tab', true)))
  })
})

describe('Backspace on a checkbox item', () => {
  it('turns an empty item into a paragraph', () => {
    expect(edit('- [ ]', atEmpty(), key('Backspace'), type('x'))).toBe('x')
    expect(edit('- [ ] a\n- [ ]', atEmpty(), key('Backspace'), type('x'))).toBe('- [ ] a\n\nx')
  })

  it('at the start of an item with text removes only the checkbox', () => {
    expect(edit('- [ ] abc\n- [ ] d', at('abc'), key('Backspace'))).toBe('abc\n\n- [ ] d')
    expect(edit('- [ ] a\n- [ ] bcd', at('bcd'), key('Backspace'))).toBe('- [ ] a\n\nbcd')
    expect(edit('p\n\n- [x] abc', at('abc'), key('Backspace'))).toBe('p\n\nabc')
    expect(edit('- [ ] a\n- [ ] b\n- [ ] c', at('b'), key('Backspace'))).toBe('- [ ] a\n\nb\n\n- [ ] c')
  })

  it('at the start of a nested item moves it out one level, still a checkbox', () => {
    expect(edit('- [ ] a\n  - [ ] bcd', at('bcd'), key('Backspace'))).toBe('- [ ] a\n- [ ] bcd')
  })

  it('pressed twice merges the text into the item above', () => {
    expect(edit('- [ ] a\n- [ ] bcd', at('bcd'), key('Backspace'), key('Backspace'))).toBe('- [ ] abcd')
  })

  it('does not bring the checkbox back on save', () => {
    const saved = edit('- [ ] a\n- [ ] bcd', at('bcd'), key('Backspace'))
    expect(saved).not.toContain('[ ] bcd')
  })
})

describe('Tab after deleting an item', () => {
  // Deleting leaves two lists back to back. The item after the gap was then "first in its
  // list": Tab did nothing and moved focus away, and the save wrote stray blank lines.
  it('still nests the next item once a middle item is deleted', () => {
    expect(edit('- [ ] a\n- [ ] b\n- [ ] c', at('b'), key('Backspace'), key('Backspace'), at('c'), key('Tab'))).toBe(
      '- [ ] ab\n  - [ ] c'
    )
  })

  it('still nests the next item once an emptied middle item is deleted', () => {
    const selectB: Step = editor => editor.commands.setTextSelection({ from: posOf(editor, 'b'), to: posOf(editor, 'b', true) })
    expect(
      edit('- [ ] a\n- [ ] b\n- [ ] c', selectB, key('Backspace'), key('Backspace'), key('Backspace'), at('c'), key('Tab'))
    ).toBe('- [ ] a\n  - [ ] c')
  })

  it('keeps one list when the paragraph between two lists is deleted', () => {
    const selectParagraph: Step = editor =>
      editor.commands.setTextSelection({ from: posOf(editor, 'para') - 1, to: posOf(editor, 'para', true) + 1 })
    const removeParagraph: Step = editor => editor.commands.deleteSelection()
    expect(edit('- [ ] a\n\npara\n\n- [ ] c', selectParagraph, removeParagraph)).toBe('- [ ] a\n- [ ] c')
    expect(edit('- [ ] a\n\npara\n\n- [ ] c', selectParagraph, removeParagraph, at('c'), key('Tab'))).toBe('- [ ] a\n  - [ ] c')
    expect(edit('- a\n\npara\n\n- [ ] c', selectParagraph, removeParagraph)).toBe('- a\n- [ ] c')
    expect(edit('1. a\n\npara\n\n1. c', selectParagraph, removeParagraph)).toBe('1. a\n2. c')
  })

  it('does not merge a bullet list with a numbered list', () => {
    const selectParagraph: Step = editor =>
      editor.commands.setTextSelection({ from: posOf(editor, 'para') - 1, to: posOf(editor, 'para', true) + 1 })
    const saved = edit('- [ ] a\n\npara\n\n1. c', selectParagraph, editor => editor.commands.deleteSelection())
    expect(saved).toContain('- [ ] a')
    expect(saved).toContain('1. c')
  })

  it('reads two lists written with different markers as one, as Markdown does on the next save', () => {
    expect(edit('* [ ] star\n* [X] upper\n+ [ ] plus')).toBe('- [ ] star\n- [x] upper\n- [ ] plus')
  })
})

describe('Enter on a checkbox item', () => {
  it('at the end starts a new unchecked item', () => {
    expect(edit('- [ ] a', at('a', true), key('Enter'), type('n'))).toBe('- [ ] a\n- [ ] n')
  })

  it('does not inherit the checked state', () => {
    expect(edit('- [x] a', at('a', true), key('Enter'), type('n'))).toBe('- [x] a\n- [ ] n')
    expect(edit('- [x] abcd', at('cd'), key('Enter'))).toBe('- [x] ab\n- [ ] cd')
  })

  it('on an empty item ends the list', () => {
    expect(edit('- [ ] a\n- [ ]', atEmpty(), key('Enter'), type('after'))).toBe('- [ ] a\n\nafter')
  })

  it('on an empty nested item moves out one level', () => {
    expect(edit('- [ ] a\n  - [ ] b\n  - [ ]', atEmpty(), key('Enter'), type('n'))).toBe('- [ ] a\n  - [ ] b\n- [ ] n')
  })

  it('continues with the kind of item it was pressed on in a mixed list', () => {
    expect(edit('- a\n- [ ] b', at('b', true), key('Enter'), type('n'))).toBe('- a\n- [ ] b\n- [ ] n')
    expect(edit('- [ ] a\n- b', at('b', true), key('Enter'), type('n'))).toBe('- [ ] a\n- b\n- n')
  })

  it('matches the splitListItem command', () => {
    const viaCommand = edit('- [x] abcd', at('cd'), editor => editor.commands.splitListItem('taskItem'))
    expect(viaCommand).toBe(edit('- [x] abcd', at('cd'), key('Enter')))
  })
})
