import data from './hungarian.json' with { type: 'json' }

// Hungarian endings on stop names and line numbers (T-86): "Nem éred el az 56-ost a Batthyány térnél". Regular words follow the
// rules here; which names take which set, and the irregular ones, are in hungarian.json. Mirrored in the iOS app
// (Models/Hungarian.swift): after changing either run app/parity/hungarian/run.sh.

/** Where (Albertfalván), to (Albertfalvára), from (Albertfalváról); reach: walking to the stop, not the place (az Albertfalva, a Batthyány tér megállóhoz) */
export type Case = 'at' | 'to' | 'from' | 'reach'
type Harmony = 'back' | 'front' | 'round'

const lower = (list: string[]) => new Set(list.map((s) => s.toLowerCase()))
const NEAR = lower(data.near), ON = lower(data.onWords), BACK = lower(data.back), FRONT = lower(data.front)
const NAMES = { near: new Set(data.names.near), on: new Set(data.names.on), stop: new Set<string>(data.names.stop), in: new Set(data.names.in) }
const ARTICLE = { yes: new Set<string>(data.article.yes), no: new Set<string>(data.article.no), noWords: lower(data.article.noWords) }
const STEMS: Record<string, string> = data.stems
/** Stops with a landmark added to their name, without it (T-87), where no other stop on the same lines could be meant: Szent Gellért tér - Műegyetem */
const SHORT: Record<string, string> = data.short
const STREETS = lower(data.streets)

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

/** Without the landmark added to it, in any language */
export const shortened = (name: string) => SHORT[spoken(name)] ?? name

/** By its last word, unless the name itself is listed */
const byWord = (s: string, words: Set<string>) => !NAMES.near.has(s) && !NAMES.stop.has(s) && !NAMES.in.has(s) && !/[/,]/.test(s) && words.has(s.toLowerCase().split(/[\s-]/).at(-1)!)
const lastOf = (s: string) => s.toLowerCase().split(/[\s-]/).at(-1)!
/** A corner of two streets: Baross utca / Fóti út */
const corner = (s: string) => {
  const two = s.split(/\s*\/\s*/)
  return two.length === 2 && two.every((p) => !p.includes(',') && STREETS.has(lastOf(p))) ? two : null
}
const nearly = (s: string) => NAMES.near.has(s) || byWord(s, NEAR)

/** Places that take -on or -ban have no article (Csillaghegyen), the others do (a Batthyány térnél), but for those listed */
const hasArticle = (s: string) => ARTICLE.yes.has(s) || (!ARTICLE.no.has(s) && !NAMES.on.has(s) && !NAMES.in.has(s) && !ARTICLE.noWords.has(s.toLowerCase().split(/[\s-]/).at(-1)!))

/** Only for the review page (web/review.html): puts a name in another set until the page is reloaded */
export function placeWord(word: string, set: 'near' | 'on' | 'stop', withArticle: boolean) {
  for (const s of [NEAR, ON, ARTICLE.noWords]) s.delete(word)
  if (set !== 'stop') (set === 'on' ? ON : NEAR).add(word)
  if (!withArticle) ARTICLE.noWords.add(word)
}
export function place(name: string, set: keyof typeof NAMES, withArticle: boolean) {
  for (const s of [...Object.values(NAMES), ARTICLE.yes, ARTICLE.no]) s.delete(name)
  NAMES[set].add(name)
  ARTICLE[withArticle ? 'yes' : 'no'].add(name)
}

/** What -on goes on when the word changes: Sashalm-on, Irhás árk-on */
function stem(s: string) {
  const word = s.split(/[\s-]/).at(-1)!
  return STEMS[s] ?? (STEMS[word] ? s.slice(0, -word.length) + STEMS[word] : s)
}

/** "a Batthyány térnél", "Csillaghegyre", "a Gyömrői út 105. megállótól" */
export function hungarianStop(name: string, form: Case, short = true) {
  const full = spoken(name), s = short ? (SHORT[full] ?? full) : full, two = corner(s)
  if (two) return `${article(two[0])} ${two[0]} és ${article(two[1])} ${two[1]} ${['sarkán', 'sarkára', 'sarkáról', 'sarkához'][['at', 'to', 'from', 'reach'].indexOf(form)]}`
  const h = harmony(s), back = h === 'back', at = { at: 0, to: 1, from: 2, reach: 1 }[form]
  const the = hasArticle(s) ? `${article(s)} ` : ''
  // (a station is a stop already: a Déli pályaudvarhoz)
  if (form === 'reach' && !/(állomás|megállóhely|pályaudvar)$/i.test(s)) return `${article(s)} ${s} megállóhoz`
  if (NAMES.on.has(s) || byWord(s, ON)) {
    if (form === 'at') return `${the}${/[aáeéiíoóöőuúüű]$/i.test(s) ? `${long(s)}n` : `${stem(s)}${back ? 'on' : h === 'round' ? 'ön' : 'en'}`}`
    return `${the}${long(s)}${at === 1 ? (back ? 'ra' : 're') : back ? 'ról' : 'ről'}`
  }
  if (NAMES.in.has(s)) return the + long(s) + (back ? ['ban', 'ba', 'ból'] : ['ben', 'be', 'ből'])[at]
  if (nearly(s)) return `${the}${letters(s) ? `${s}-` : long(s)}${(back ? ['nál', 'hoz', 'tól'] : ['nél', h === 'round' ? 'höz' : 'hez', 'től'])[at]}`
  return `${the}${s} ${['megállónál', 'megállóhoz', 'megállótól'][at]}`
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
