/** Reading Claude Code's TUI from the iTerm2 screen text. */

/** Claude's spinner line: "✳ Moseying… (2m 42s · ↓ 14.0k tokens · thought for 8s)" */
const SPINNER = /^\s*[^\w\s│─╭╰]\s+([\p{L}'’-]+…)\s*(\((.*)\))?/u
/** a numbered choice: "❯ 1. Yes" / "  2. No" */
const OPTION = /^(\s*)(?:[│|]\s*)?([❯›>]\s*)?(\d{1,2})\.\s+(.+?)\s*$/
const FOOTER = /(to navigate|to select|to cancel|esc to interrupt|for shortcuts)/i
const RULE = /^\s*(─{8,}|╭|┌)/
const FREE_TEXT = /type something|something else|tell claude|what to do differently/i

export interface Spinner {
  word: string
  meta: string
}

export function parseSpinner(lines: string[]): Spinner | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = lines[i].match(SPINNER)
    if (m) return { word: m[1], meta: m[3] ?? '' }
  }
  return null
}

export interface DialogOption {
  key: string
  label: string
  description: string
  selected: boolean
  freeText: boolean
}

export interface Dialog {
  title: string
  question: string
  options: DialogOption[]
  footer: string
}

/** The question / permission dialog at the bottom of the screen, if there is one. */
export function parseDialog(lines: string[]): Dialog | null {
  let first = -1
  for (let i = lines.length - 1; i >= 0; i--) {
    if (OPTION.test(lines[i])) first = i
    else if (first !== -1 && RULE.test(lines[i])) break
  }
  if (first === -1) return null
  // the dialog starts after the last rule above its first option
  let start = 0
  for (let i = first; i >= 0; i--) {
    if (RULE.test(lines[i])) {
      start = i + 1
      break
    }
  }
  const block = lines.slice(start)
  const head: string[] = []
  const options: DialogOption[] = []
  let footer = ''
  for (const raw of block) {
    const line = raw.replace(/\s*[│|]\s*$/, '')
    const m = line.match(OPTION)
    if (m) {
      options.push({
        key: m[3],
        label: m[4].trim(),
        description: '',
        selected: !!m[2],
        freeText: FREE_TEXT.test(m[4]),
      })
    } else if (FOOTER.test(line)) {
      footer = line.trim()
    } else if (options.length > 0) {
      const d = line.trim()
      const last = options[options.length - 1]
      last.description = last.description ? `${last.description} ${d}` : d
    } else {
      // "│ " lines are one wrapped paragraph (AskUserQuestion); others keep their own line
      const boxed = /^\s*[│|]/.test(line)
      const text = line.replace(/^\s*[│|]\s?/, '').trim()
      if (boxed && head.length && head[head.length - 1].startsWith('\u0001')) head[head.length - 1] += ' ' + text
      else head.push(boxed ? '\u0001' + text : text)
    }
  }
  if (options.length === 0) return null
  const clean = head.map((h) => h.replace('\u0001', ''))
  const title = clean.length > 1 ? clean[0] : ''
  const question = (clean.length > 1 ? clean.slice(1) : clean).join('\n').trim()
  return { title, question, options, footer }
}
