import StarterKit from '@tiptap/starter-kit'
import Placeholder from '@tiptap/extension-placeholder'
import Image from '@tiptap/extension-image'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { TableKit } from '@tiptap/extension-table'
import { Markdown } from 'tiptap-markdown'
import { Extension, type Editor } from '@tiptap/react'
import { Plugin, type Transaction } from '@tiptap/pm/state'
import { Fragment, Slice, type Node as ProseMirrorNode, type NodeRange } from '@tiptap/pm/model'
import { ReplaceAroundStep, canJoin, liftTarget } from '@tiptap/pm/transform'

export function getMarkdown(editor: { storage: unknown }): string {
  return (editor.storage as { markdown: { getMarkdown(): string } }).markdown.getMarkdown()
}

// Minimal shape of the markdown-it objects the task-list rule touches.
interface MdToken {
  type: string
  level: number
  content: string
  children: MdToken[] | null
  attrSet(name: string, value: string): void
}
interface MdState {
  tokens: MdToken[]
  Token: new (type: string, tag: string, nesting: number) => MdToken
}
interface MarkdownIt {
  core: { ruler: { after(after: string, name: string, rule: (state: MdState) => void): void } }
}

const TASK_MARKER = /^\[([ xX])\](?:\s|$)/

// Replaces markdown-it-task-lists, which drops the checkbox of an item with no text yet
// ("- [ ]") and tags ordered lists as task lists, which the editor schema cannot hold.
function taskListRule(state: MdState): void {
  const tokens = state.tokens
  for (let i = 2; i < tokens.length; i++) {
    const inline = tokens[i]
    const item = tokens[i - 2]
    if (inline.type !== 'inline' || tokens[i - 1].type !== 'paragraph_open' || item.type !== 'list_item_open') continue
    const marker = TASK_MARKER.exec(inline.content)
    const first = inline.children?.[0]
    if (!marker || !first || first.type !== 'text' || !first.content.startsWith(marker[0])) continue
    let list = i - 3
    while (list >= 0 && tokens[list].level !== item.level - 1) list--
    if (list < 0 || tokens[list].type !== 'bullet_list_open') continue

    first.content = first.content.slice(marker[0].length)
    inline.content = inline.content.slice(marker[0].length)
    const checkbox = new state.Token('html_inline', '', 0)
    checkbox.content = `<input class="task-list-item-checkbox"${marker[1] === ' ' ? '' : ' checked=""'} type="checkbox">`
    inline.children?.unshift(checkbox)
    item.attrSet('class', 'task-list-item')
    tokens[list].attrSet('class', 'contains-task-list')
  }
}

// Task lists keep Markdown's tight/loose distinction like ordinary lists do; without it
// every save put a blank line between checklist items.
const MarkdownTaskList = TaskList.extend({
  // Markdown allows ordinary bullets alongside tasks in the same list.
  content: '(taskItem | listItem)+',
  addAttributes() {
    return {
      ...this.parent?.(),
      tight: {
        default: true,
        parseHTML: (element: HTMLElement) =>
          element.getAttribute('data-tight') === 'true' || !element.querySelector(':scope > li > p'),
        renderHTML: (attributes: { tight?: boolean }) => ({ 'data-tight': attributes.tight ? 'true' : null })
      }
    }
  },
  addStorage() {
    return {
      ...this.parent?.(),
      markdown: {
        parse: {
          setup(markdownit: MarkdownIt) {
            markdownit.core.ruler.after('inline', 'kanban-task-lists', taskListRule)
          },
          updateDOM(element: HTMLElement) {
            element.querySelectorAll('.contains-task-list').forEach(list => list.setAttribute('data-type', 'taskList'))
          }
        }
      }
    }
  }
})

const ITEM_TYPES = ['taskItem', 'listItem']
const BULLET_LISTS = ['taskList', 'bulletList']

/** The innermost list item around the cursor, with the list holding it and that list's own parent item. */
function itemAtCursor(editor: Editor) {
  const { $from } = editor.state.selection
  for (let depth = $from.depth; depth > 1; depth--) {
    if (!ITEM_TYPES.includes($from.node(depth).type.name)) continue
    const outerDepth = depth - 3
    return {
      type: $from.node(depth).type.name,
      pos: $from.before(depth),
      listDepth: depth - 1,
      outerList: outerDepth >= 0 ? { node: $from.node(outerDepth), pos: outerDepth > 0 ? $from.before(outerDepth) : -1 } : null
    }
  }
  return null
}

function mergeableLists(a: ProseMirrorNode | null | undefined, b: ProseMirrorNode | null | undefined): boolean {
  if (!a || !b) return false
  if (a.type.name === 'orderedList') return b.type.name === 'orderedList'
  return BULLET_LISTS.includes(a.type.name) && BULLET_LISTS.includes(b.type.name)
}

/**
 * Markdown cannot express two lists of the same kind back to back: they read as one list.
 * Deleting an item or the paragraph between two lists leaves exactly that in the editor,
 * where the second list's first item could no longer be indented and the next save rewrote
 * the spacing. Joining them keeps the document equal to what the file will say.
 */
function joinAdjacentLists(tr: Transaction): boolean {
  let joined = false
  const joinIn = (node: ProseMirrorNode, start: number): boolean => {
    let offset = start
    for (let i = 0; i + 1 < node.childCount; i++) {
      const before = node.child(i)
      const after = node.child(i + 1)
      const boundary = offset + before.nodeSize
      if (mergeableLists(before, after)) {
        const tight = before.attrs.tight && after.attrs.tight
        const type = before.type === after.type ? before.type : tr.doc.type.schema.nodes.taskList
        tr.setNodeMarkup(boundary, type, { ...after.attrs, tight })
        tr.setNodeMarkup(offset, type, { ...before.attrs, tight })
        tr.join(boundary)
        return true
      }
      offset = boundary
    }
    return false
  }
  for (let again = true; again; ) {
    again = joinIn(tr.doc, 0)
    tr.doc.descendants((node, pos) => {
      if (again || node.isTextblock) return false
      again = joinIn(node, pos + 1)
      return !again
    })
    joined = joined || again
  }
  return joined
}

/** The range covering the selected items of the list at `listDepth`. */
function itemRange(tr: Transaction, listDepth: number): NodeRange | null {
  const { $from, $to } = tr.selection
  const list = $from.node(listDepth)
  return $from.blockRange($to, node => node === list)
}

/**
 * Indents the selected items under the item before them. Unlike ProseMirror's sinkListItem
 * this does not require the neighbours to be of one item type, so it works in a list that
 * mixes checkboxes and plain bullets.
 */
function sinkItems(tr: Transaction, listDepth: number): boolean {
  const range = itemRange(tr, listDepth)
  if (!range || range.startIndex === 0) return false
  const list = range.parent
  const before = list.child(range.startIndex - 1)
  const nested = before.lastChild
  const joinsNested = !!nested && mergeableLists(nested, list)
  if (joinsNested && nested.type !== list.type && nested.type.name === 'bulletList') {
    // The existing sub-list becomes a checklist so it can take checkbox items.
    tr.setNodeMarkup(range.start - 1 - nested.nodeSize, list.type, nested.attrs)
  }
  const inner = Fragment.from(joinsNested ? before.type.create() : null)
  const wrapper = before.type.create(null, Fragment.from(list.type.create(list.attrs, inner)))
  tr.step(new ReplaceAroundStep(
    range.start - (joinsNested ? 3 : 1), range.end, range.start, range.end,
    new Slice(Fragment.from(wrapper), joinsNested ? 3 : 1, 0), 1, true
  ))
  return true
}

/**
 * Moves the selected items of a nested list out to the list around it, whatever mix of
 * checkbox and plain items is involved. Items after them in the nested list follow as
 * children of the last moved item, as in ProseMirror's liftListItem.
 */
function liftItems(tr: Transaction, listDepth: number): boolean {
  let range = itemRange(tr, listDepth)
  if (!range) return false
  const end = range.end
  const endOfList = range.$to.end(range.depth)
  if (end < endOfList) {
    const last = range.parent.child(range.endIndex - 1)
    tr.step(new ReplaceAroundStep(
      end - 1, endOfList, end, endOfList,
      new Slice(Fragment.from(last.type.create(last.attrs, range.parent.copy())), 1, 0), 1, true
    ))
    range = tr.doc.resolve(range.$from.pos).blockRange(tr.doc.resolve(endOfList), node => node.type === range!.parent.type)
    if (!range) return false
  }
  const target = liftTarget(range)
  if (target == null) return false
  tr.lift(range, target)
  const after = tr.doc.resolve(tr.mapping.map(end, -1) - 1)
  if (canJoin(tr.doc, after.pos) && after.nodeBefore?.type === after.nodeAfter?.type) tr.join(after.pos)
  return true
}

/**
 * Tab / Shift-Tab for checklist and bullet items. The stock shortcuts of TaskItem and ListItem
 * each only know their own item type, so in a list that mixes them the wrong item was moved
 * or the checkbox was dropped; and when an item could not move, Tab fell through to the
 * webview and took focus out of the editor.
 */
const ListKeys = Extension.create({
  name: 'kanbanListKeys',
  priority: 1000,
  addKeyboardShortcuts() {
    return {
      Tab: () => {
        const item = itemAtCursor(this.editor)
        if (!item) return false
        this.editor.commands.command(({ tr }) => sinkItems(tr, item.listDepth))
        return true
      },
      'Shift-Tab': () => {
        const item = itemAtCursor(this.editor)
        if (!item) return false
        const outer = item.outerList
        // At the top level there is no list to move out to: the item leaves the list.
        if (!outer) return this.editor.commands.liftListItem(item.type) || true
        this.editor.commands.command(({ tr, state }) => {
          // A checkbox moving out into a plain bullet list keeps its checkbox: that list
          // becomes a checklist, which holds plain bullets too. A numbered list cannot
          // hold a checkbox, so there the item becomes a numbered item.
          if (item.type === 'taskItem' && outer.node.type.name === 'bulletList') {
            tr.setNodeMarkup(outer.pos, state.schema.nodes.taskList, outer.node.attrs)
          } else if (outer.node.type.name === 'orderedList') {
            const range = itemRange(tr, item.listDepth)
            if (!range) return false
            let pos = range.start
            for (let i = range.startIndex; i < range.endIndex; i++) {
              tr.setNodeMarkup(pos, state.schema.nodes.listItem)
              pos += range.parent.child(i).nodeSize
            }
          }
          return liftItems(tr, item.listDepth)
        })
        return true
      }
    }
  },
  addProseMirrorPlugins() {
    return [
      new Plugin({
        appendTransaction: (transactions, _oldState, newState) => {
          if (!transactions.some(transaction => transaction.docChanged)) return null
          const tr = newState.tr
          return joinAdjacentLists(tr) ? tr : null
        }
      })
    ]
  }
})

function imageSource(src: string, resourceBaseUri?: string): string | undefined {
  // Local images go through VS Code's resource-root checks. Never load arbitrary schemes.
  if (/^https:\/\//i.test(src)) return src
  // eslint-disable-next-line no-control-regex -- Reject control characters in untrusted image paths.
  if (!resourceBaseUri || /^[a-z][a-z\d+.-]*:|^[\\/]|[\x00-\x1f]/i.test(src)) return undefined
  try {
    return new URL(src, resourceBaseUri).href
  } catch {
    return undefined
  }
}

export function markdownExtensions(
  placeholder: string,
  getResourceBaseUri: () => string | undefined = () => undefined,
  openLinks = true
) {
  const MarkdownImage = Image.extend({
    addNodeView() {
      return ({ node }) => {
        const img = document.createElement('img')
        const src = imageSource(node.attrs.src, getResourceBaseUri())
        if (src) img.src = src
        img.alt = node.attrs.alt || ''
        if (node.attrs.title) img.title = node.attrs.title
        // Only the view uses the webview URI; the document retains the Markdown path.
        return { dom: img }
      }
    }
  })

  return [
    StarterKit.configure({ link: { openOnClick: openLinks } }),
    Placeholder.configure({ placeholder }),
    MarkdownImage.configure({ inline: true }),
    MarkdownTaskList,
    ListKeys,
    TaskItem.configure({ nested: true }),
    // Without table nodes a GFM table collapsed into one run of text on the first save.
    TableKit.configure({ table: { resizable: false } }),
    Markdown.configure({ html: false, transformPastedText: true })
  ]
}
