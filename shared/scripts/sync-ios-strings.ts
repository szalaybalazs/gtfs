// The iPhone app's Hungarian and Portuguese texts from the shared ones (src/i18n.ts, src/i18n.pt.ts): an entry of
// app/timetable/Localizable.xcstrings whose English is also a shared text takes that text's translations, so those are written once.
// What only the iPhone says stays in the xcstrings.
// Usage (from server/): npx tsx ../shared/scripts/sync-ios-strings.ts [--check]
import { readFileSync, writeFileSync } from 'node:fs'
import { catalogue } from '../src/i18n.ts'

const file = new URL('../../app/timetable/Localizable.xcstrings', import.meta.url)
/** The same English for something else, or said otherwise on purpose */
const OWN = new Set(['Home', 'Lines', 'Routes', 'Show all', 'Today', 'Tomorrow', 'updated %lld min ago', 'Use my location'])

const SPEC = /%(?:\d+\$)?(?:lld|@)/g
const PARAM = /\{\w+\}/g
type Message = string | { one: string; other: string }
type Id = keyof typeof catalogue.en
const bare = (s: string) => s.replace(SPEC, '#').replace(PARAM, '#').replace(/’/g, "'").trim()
const other = (m: Message) => (typeof m === 'string' ? m : m.other)

const byEnglish = new Map<string, Id[]>()
for (const id of Object.keys(catalogue.en) as Id[]) {
  const english = bare(other(catalogue.en[id]))
  byEnglish.set(english, [...(byEnglish.get(english) ?? []), id])
}

/** A shared text with the iPhone's placeholders, numbered where they don't come in the English order */
function converted(text: string, english: string, key: string) {
  const names: string[] = english.match(PARAM) ?? []
  const specs: string[] = key.match(SPEC) ?? []
  const used: string[] = text.match(PARAM) ?? []
  const inOrder = used.length === names.length && used.every((n, i) => n === names[i])
  return text.replace(PARAM, (n) => {
    const i = names.indexOf(n)
    const spec = specs[i].replace(/\d+\$/, '')
    return inOrder ? spec : `%${i + 1}$${spec.slice(1)}`
  })
}

let text = readFileSync(file, 'utf8')
let shared = 0
const changed: string[] = []
const unclear: string[] = []
const strings = JSON.parse(text).strings as Record<string, { localizations?: Record<string, { stringUnit?: { value: string } }> }>
for (const [key, entry] of Object.entries(strings)) {
  const ids = byEnglish.get(bare(key))
  if (!ids || OWN.has(key) || !/\p{L}/u.test(key.replace(SPEC, ''))) continue
  shared++
  for (const [lang, code] of [['hu', 'hu'], ['pt', 'pt-PT']] as const) {
    const now = entry.localizations?.[code]?.stringUnit?.value
    if (now == null) continue
    const all = [...new Set(ids.map((id) => converted(other(catalogue[lang][id]), other(catalogue.en[id]), key)))]
    if (all.includes(now)) continue
    if (all.length > 1) {
      unclear.push(`${key} (${code}): ${now} | shared: ${all.join(' / ')}`)
      continue
    }
    // As text: Xcode's layout and order stay
    const start = text.indexOf(`\n    ${JSON.stringify(key)} : {\n`)
    const end = text.indexOf('\n    }', start)
    const at = text.indexOf(`"${code}" : {`, start)
    if (start < 0 || at < 0 || at > end) throw new Error(`not found: ${key}`)
    const value = text.indexOf('"value" : ', at) + '"value" : '.length
    text = text.slice(0, value) + JSON.stringify(all[0]) + text.slice(text.indexOf('\n', value))
    changed.push(`${key} (${code}): ${now} -> ${all[0]}`)
  }
}
JSON.parse(text)
const check = process.argv.includes('--check')
if (!check && changed.length) writeFileSync(file, text)
for (const c of changed) console.log(c)
for (const u of unclear) console.log('unclear, left:', u)
console.log(`${shared} of the iPhone's ${Object.keys(strings).length} texts are shared; ${changed.length} ${check ? 'differ' : 'updated'}`)
if (check && changed.length) process.exit(1)
