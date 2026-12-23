import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import type { Plugin } from 'vite'

// The dev server's side of the Hungarian endings' review page (review.html): each choice goes straight into both copies of the
// exceptions list (shared/src/hungarian.json, app/timetable/hungarian.json), and decisions.json remembers what was looked at.
const at = (path: string) => new URL(path, import.meta.url)
const LISTS = [at('../../shared/src/hungarian.json'), at('../../app/timetable/hungarian.json')]
const DONE = at('./decisions.json')
const SETS = ['near', 'on', 'in', 'stop']
type Lists = { near: string[]; onWords: string[]; names: Record<string, string[]>; article: { yes: string[]; no: string[]; noWords: string[] } } & Record<string, unknown>
type Decision = { set: string; article: boolean; note?: string }

const decisions = (): Record<string, Decision> => (existsSync(DONE) ? JSON.parse(readFileSync(DONE, 'utf8')) : {})
/** One list a line, as the file is */
export const print = (o: Lists) =>
  `{\n${Object.entries(o).map(([k, v]) => `  ${JSON.stringify(k)}: ${k === 'names' || k === 'article' ? `{\n${Object.entries(v as object).map(([a, b]) => `    ${JSON.stringify(a)}: ${line(b)}`).join(',\n')}\n  }` : line(v)}`).join(',\n')}\n}\n`
const line = (v: unknown): string => (Array.isArray(v) ? `[${v.map((x) => JSON.stringify(x)).join(', ')}]` : v && typeof v === 'object' ? `{${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${JSON.stringify(x)}`).join(', ')}}` : JSON.stringify(v))

/** Whole or not at all: a full disk must not leave an empty list behind */
function write(file: URL, text: string) {
  const next = new URL(`${file.href}.new`)
  writeFileSync(next, text)
  renameSync(next, file)
}

function save({ key, word, set, article, note, undo }: { key: string; word: boolean; set: string | null; article: boolean; note?: string; undo?: boolean }) {
  if (typeof key !== 'string' || !key || (set !== null && !SETS.includes(set))) throw new Error('bad choice')
  const lists: Lists = JSON.parse(readFileSync(LISTS[0], 'utf8'))
  const a = lists.article, without = (l: string[]) => l.filter((n) => n !== key)
  if (word) {
    a.noWords = without(a.noWords)
    if (!article) a.noWords.push(key)
    for (const [s, l] of [['near', 'near'], ['on', 'onWords']] as const) {
      if (set !== s) lists[l] = without(lists[l])
      else if (!lists[l].includes(key)) lists[l].push(key)
    }
  } else {
    for (const s of SETS) lists.names[s] = lists.names[s].filter((n) => n !== key)
    a.yes = without(a.yes)
    a.no = without(a.no)
    // Only what differs from the rule: -on and -ban without, the others with, unless their last word says otherwise
    const usual = set !== 'on' && set !== 'in' && !a.noWords.includes(key.toLowerCase().split(/[\s-]/).at(-1)!)
    if (set && article !== usual) a[article ? 'yes' : 'no'].push(key)
    if (set) lists.names[set] = [...lists.names[set], key].sort((a, b) => a.localeCompare(b, 'hu'))
  }
  for (const f of LISTS) write(f, print(lists))
  const done = decisions(), id = word ? `…${key}` : key
  if (undo) delete done[id]
  else done[id] = { set: set ?? 'stop', article, ...(note ? { note } : {}) }
  write(DONE, `${JSON.stringify(done, null, 1)}\n`)
}

export function hungarianReview(): Plugin {
  return {
    name: 'hungarian-review',
    apply: 'serve',
    // A choice must not reload the page in the middle of a review
    handleHotUpdate: ({ file, modules }) => (/hungarian\.json$|decisions\.json$/.test(file) ? [] : modules),
    configureServer(server) {
      server.middlewares.use('/__hungarian', (req, res) => {
        res.setHeader('content-type', 'application/json')
        if (req.method !== 'POST') return void res.end(JSON.stringify({ lists: JSON.parse(readFileSync(LISTS[0], 'utf8')), decisions: decisions() }))
        let body = ''
        req.on('data', (d) => (body += d))
        req.on('end', () => {
          try {
            // (JSON only: a form on another site can't send it)
            if (!req.headers['content-type']?.startsWith('application/json')) throw new Error('not JSON')
            save(JSON.parse(body))
            res.end('{}')
          } catch (e) {
            res.statusCode = 400
            res.end(JSON.stringify({ error: String(e) }))
          }
        })
      })
    },
  }
}
