import StarterKit from '@tiptap/starter-kit'
import Placeholder from '@tiptap/extension-placeholder'
import Image from '@tiptap/extension-image'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { TableKit } from '@tiptap/extension-table'
import { Markdown } from 'tiptap-markdown'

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
    TaskItem.configure({ nested: true }),
    // Without table nodes a GFM table collapsed into one run of text on the first save.
    TableKit.configure({ table: { resizable: false } }),
    Markdown.configure({ html: false, transformPastedText: true })
  ]
}
