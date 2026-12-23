import data from './hungarian.json' with { type: 'json' }

// Hungarian endings on stop names and line numbers (T-86): "Nem éred el az 56-ost a Batthyány térnél". Regular words follow the
// rules here; which names take which set, and the irregular ones, are in hungarian.json. Mirrored in the iOS app
// (Models/Hungarian.swift): after changing either run app/parity/hungarian/run.sh.

/** Where (térnél), to (térhez), from (tértől) */
export type Case = 'at' | 'to' | 'from'
type Harmony = 'back' | 'front' | 'round'

const lower = (list: string[]) => new Set(list.map((s) => s.toLowerCase()))
const NEAR = lower(data.near), BACK = lower(data.back), FRONT = lower(data.front)
const NAMES = { near: new Set(data.names.near), on: new Set(data.names.on), theOn: new Set(data.names.theOn), stop: new Set<string>(data.names.stop), in: new Set(data.names.in) }
const STEMS: Record<string, string> = data.stems

/** The last word's: its last vowel decides, but i and í leave it to the one before */
function harmony(name: string): Harmony {
  const word = name.toLowerCase().split(/[\s-]/).at(-1)!
  if (BACK.has(word) || (letters(name) && /[hk]$/.test(word))) return 'back'
  if (FRONT.has(word)) return 'front'
  let last = true
  for (const c of [...word].reverse()) {
    if ('aáoóuú'.includes(c)) return 'back'
    if ('öőüű'.includes(c)) return last ? 'round' : 'front'
    if ('eé'.includes(c)) return 'front'
    if ('ií'.includes(c)) last = false
  }
  return 'front'
}

/** "az" before a vowel as it is read aloud: egy, öt, ezer; the letters of MNB; ötödik for V. */
function article(text: string) {
  const digits = /^\d*/.exec(text)![0]
  if (digits) return digits[0] === '5' || (digits[0] === '1' && (digits.length - 1) % 3 === 0) ? 'az' : 'a'
  const roman = /^([IVX]+)\./.exec(text)
  if (roman) return roman[1] === 'I' || roman[1] === 'V' ? 'az' : 'a'
  if (/^[B-DF-HJ-NP-TV-Z]+(?![A-ZÁÉÍÓÖŐÚÜŰa-záéíóöőúüű])/.test(text)) return /^[FLMNRSXY]/.test(text) ? 'az' : 'a'
  return /^[aáeéiíoóöőuúüű]/i.test(text) ? 'az' : 'a'
}

/** Ends in letters said one by one, all consonants (MNB): the last one's name decides (há, ká) */
const letters = (name: string) => /(^|[\s-])[B-DF-HJ-NP-TV-Z]{2,}$/.test(name)

/** Final a and e grow long before an ending: Astoria, Astoriánál */
const long = (s: string) => (s.endsWith('a') ? `${s.slice(0, -1)}á` : s.endsWith('e') ? `${s.slice(0, -1)}é` : s)

/** The name as it is said: no metro and HÉV letters, no brackets, "vá." in full */
export const spoken = (name: string) => name.replace(/\s*(\([^)]*\)|\[[^\]]*\])/g, '').replace(/\s+[MH](\s*\+\s*[MH])*$/, '').replace(/\s+vá\.$/, ' vasútállomás').trim()

/** Whether the name itself takes an ending; the others say "megállónál" (for the list of names to look at) */
export function inflects(name: string) {
  const s = spoken(name)
  return NAMES.on.has(s) || NAMES.theOn.has(s) || NAMES.in.has(s) || nearly(s)
}
const nearly = (s: string) => NAMES.near.has(s) || (!NAMES.stop.has(s) && !/[/,]/.test(s) && NEAR.has(s.toLowerCase().split(/[\s-]/).at(-1)!))

/** Only for the review page (web/review.html): puts a name in another set until the page is reloaded */
export function place(name: string, set: keyof typeof NAMES) {
  for (const s of Object.values(NAMES)) s.delete(name)
  NAMES[set].add(name)
}

/** "a Batthyány térnél", "Csillaghegyre", "a Gyömrői út 105. megállótól" */
export function hungarianStop(name: string, form: Case) {
  const s = spoken(name), h = harmony(s), back = h === 'back', at = { at: 0, to: 1, from: 2 }[form]
  if (NAMES.on.has(s) || NAMES.theOn.has(s)) {
    const the = NAMES.theOn.has(s) ? `${article(s)} ` : ''
    if (form === 'at') return `${the}${/[aáeéiíoóöőuúüű]$/i.test(s) ? `${long(s)}n` : `${STEMS[s] ?? s}${back ? 'on' : h === 'round' ? 'ön' : 'en'}`}`
    return `${the}${long(s)}${form === 'to' ? (back ? 'ra' : 're') : back ? 'ról' : 'ről'}`
  }
  if (NAMES.in.has(s)) return long(s) + (back ? ['ban', 'ba', 'ból'] : ['ben', 'be', 'ből'])[at]
  if (nearly(s)) return `${article(s)} ${letters(s) ? `${s}-` : long(s)}${(back ? ['nál', 'hoz', 'tól'] : ['nél', h === 'round' ? 'höz' : 'hez', 'től'])[at]}`
  return `${article(s)} ${s} ${['megállónál', 'megállóhoz', 'megállótól'][at]}`
}

/** A line as the object: "az 56-ost", "az M2-est", "a 164B-t"; "a Mátra járatot" for a name */
export function hungarianLine(line: string) {
  if (!/^([A-Z]{1,2}|\d+-)?\d+[A-Z]?$/.test(line)) return `${article(line)} ${line} járatot`
  const [, digit, zeros, letter] = /(\d?)(0*)([A-Z]?)$/.exec(line.replace(/^\d*?(?=\d0*[A-Z]?$)/, ''))!
  const end = letter ? (/[FLMNRSXY]/.test(letter) ? 'et' : 't')
    : zeros.length === 0 ? ['', 'est', 'est', 'ast', 'est', 'öst', 'ost', 'est', 'ast', 'est'][Number(digit)]
    : zeros.length === 1 ? ['', 'est', 'ast', 'ast', 'est', 'est', 'ast', 'est', 'ast', 'est'][Number(digit)]
    : zeros.length === 2 ? 'ast' : 'est'
  return `${article(line)} ${line}-${end}`
}
