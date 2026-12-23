import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import type { Plugin } from 'vite'

// The dev server's side of the Hungarian endings' review page (review.html): each choice goes straight into both copies of the
// exceptions list (shared/src/hungarian.json, app/timetable/hungarian.json), and decisions.json remembers what was looked at.
const at = (path: string) => new URL(path, import.meta.url)
const LISTS = [at('../../shared/src/hungarian.json'), at('../../app/timetable/hungarian.json')]
const DONE = at('./decisions.json')
const SETS = ['near', 'on', 'theOn', 'in', 'stop']
type Lists = { near: string[]; names: Record<string, string[]> } & Record<string, unknown>
type Decision = { set: string; note?: string }

const decisions = (): Record<string, Decision> => (existsSync(DONE) ? JSON.parse(readFileSync(DONE, 'utf8')) : {})
/** One list a line, as the file is */
const print = (o: Lists) =>
  `{\n${Object.entries(o).map(([k, v]) => `  ${JSON.stringify(k)}: ${k === 'names' ? `{\n${Object.entries(v as object).map(([a, b]) => `    ${JSON.stringify(a)}: ${line(b)}`).join(',\n')}\n  }` : line(v)}`).join(',\n')}\n}\n`
const line = (v: unknown): string => (Array.isArray(v) ? `[${v.map((x) => JSON.stringify(x)).join(', ')}]` : v && typeof v === 'object' ? `{${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${JSON.stringify(x)}`).join(', ')}}` : JSON.stringify(v))

function save({ key, word, set, note, undo }: { key: string; word: boolean; set: string | null; note?: string; undo?: boolean }) {
  if (typeof key !== 'string' || !key || (set !== null && !SETS.includes(set))) throw new Error('bad choice')
  const lists: Lists = JSON.parse(readFileSync(LISTS[0], 'utf8'))
  if (word) {
    const rest = lists.near.filter((w) => w !== key)
    if (set !== 'near') lists.near = rest
    else if (rest.length === lists.near.length) lists.near.push(key)
  } else {
    for (const s of SETS) lists.names[s] = lists.names[s].filter((n) => n !== key)
    if (set) lists.names[set] = [...lists.names[set], key].sort((a, b) => a.localeCompare(b, 'hu'))
  }
  for (const f of LISTS) writeFileSync(f, print(lists))
  const done = decisions(), id = word ? `…${key}` : key
  if (undo) delete done[id]
  else done[id] = { set: set ?? 'stop', ...(note ? { note } : {}) }
  writeFileSync(DONE, `${JSON.stringify(done, null, 1)}\n`)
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
