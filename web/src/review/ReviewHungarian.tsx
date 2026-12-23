import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { RouteType } from '@gone/shared/api'
import { CATEGORIES, categoryOf, compareLines } from '@gone/shared/categories'
import { hungarianStop, place } from '@gone/shared/hungarian'
import { useT } from '@gone/shared/i18n'
import type { Journey, RideLeg, StopRef, WalkLeg } from '@gone/shared/planner/plan'
import { othersFrom, stopPhrase } from '@gone/shared/planner/usePlanner'
import { TroubleCard } from '../components/JourneyBar'
import JourneySummary from '../components/JourneySummary'
import RouteBadge from '../components/RouteBadge'
import data from '../../review/names.json'

/** Which ending a name takes; `stop`: none, "X megállónál" */
type Set_ = 'near' | 'on' | 'in' | 'stop'
/** `word`: every name that ends in it; `name`: the one drawn */
type Card = { id: string; key: string; word: boolean; name: string; more: string[]; set: Set_; article: boolean; into: boolean; listed: Set_ | null; group: 'list' | 'none' | 'word' }
type Lists = { near: string[]; names: Record<Set_, string[]>; article: { yes: string[]; no: string[]; noWords: string[] }; into: string[] }
type Decisions = Record<string, { set: Set_; article: boolean; into?: boolean; note?: string }>

const LABEL: Record<Set_, string> = { near: '-nál / -nél', on: '-on / -en', in: '-ban / -ben', stop: 'megállónál' }
const GROUPS = { list: 'Kivétellistán', none: 'Rag nélkül', word: 'Utolsó szó' }
const lastWord = (n: string) => n.toLowerCase().split(/[\s-]/).at(-1)!

/** The lines that stop at each name: [route id, label, colour, text colour, type] */
const { routes, names: linesAt } = data as unknown as { routes: [string, string, string, string, string | null][]; names: Record<string, number[]> }
const names = Object.keys(linesAt)
/** What the ending goes with unless told otherwise */
const usual = (set: Set_) => set !== 'on' && set !== 'in'

function cardsOf(l: Lists): Card[] {
  const article = (key: string, set: Set_) => l.article.yes.includes(key) || (!l.article.no.includes(key) && usual(set) && !l.article.noWords.includes(lastWord(key)))
  const listed = (['on', 'in', 'near', 'stop'] as const).flatMap((set) => l.names[set].filter((key) => linesAt[key]).map((key): Card => ({ id: key, key, word: false, name: key, more: [], set, article: article(key, set), into: l.into.includes(key), listed: set, group: 'list' })))
  const seen = new Set(listed.map((c) => c.key)), near = new Set(l.near)
  // (a comma, a slash, a house number or an abbreviation: those always keep "megállónál")
  const plain = names.filter((n) => !seen.has(n) && !/[/,.]|\d$/.test(n))
  const none = plain.filter((n) => !near.has(lastWord(n))).map((key): Card => ({ id: key, key, word: false, name: key, more: [], set: 'stop', article: article(key, 'stop'), into: false, listed: null, group: 'none' }))
  const words = l.near.flatMap((key): Card[] => {
    const of = plain.filter((n) => lastWord(n) === key)
    return of.length ? [{ id: `…${key}`, key, word: true, name: of[0], more: of.slice(1), set: 'near', article: !l.article.noWords.includes(key), into: false, listed: 'near', group: 'word' }] : []
  })
  return [...listed, ...none, ...words]
}

const send = async (body: object) => {
  const r = await fetch('/__hungarian', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  if (!r.ok) throw new Error((await r.json()).error)
}

export default function ReviewHungarian() {
  const [cards, setCards] = useState<Card[] | null>(null)
  const [done, setDone] = useState<Decisions>({})
  const [group, setGroup] = useState<Card['group'] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [trail, setTrail] = useState<{ card: Card }[]>([])
  useEffect(() => {
    fetch('/__hungarian').then((r) => r.json()).then(({ lists, decisions }: { lists: Lists; decisions: Decisions }) => {
      setCards(cardsOf(lists))
      setDone(decisions)
    }).catch((e) => setError(String(e)))
  }, [])
  const inGroup = useMemo(() => cards?.filter((c) => !group || c.group === group) ?? [], [cards, group])
  const left = inGroup.filter((c) => !done[c.id]), card = left[0]

  const decide = async (set: Set_, article: boolean, into: boolean, note: string) => {
    try {
      await send({ key: card.key, word: card.word, set, article, into, note })
      setError(null)
      setTrail((t) => [...t, { card }])
      setDone((d) => ({ ...d, [card.id]: { set, article, into, note } }))
    } catch (e) {
      setError(`Nem mentette el: ${e}`)
    }
  }
  const undo = useCallback(async () => {
    const last = trail.at(-1)
    if (!last) return
    try {
      await send({ key: last.card.key, word: last.card.word, set: last.card.listed, article: last.card.article, into: last.card.into, undo: true })
      setTrail((t) => t.slice(0, -1))
      setDone(({ [last.card.id]: _, ...rest }) => rest)
    } catch (e) {
      setError(`Nem vonta vissza: ${e}`)
    }
  }, [trail])

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-3 overflow-x-clip bg-canvas p-4 text-label">
      <header className="flex items-center justify-between gap-3">
        <span className="text-[15px] font-semibold tabular-nums">{inGroup.length - left.length} / {inGroup.length}</span>
        <button type="button" onClick={undo} disabled={!trail.length} className="text-[15px] font-semibold text-accent disabled:opacity-30">Vissza (Z)</button>
      </header>
      <div className="h-1.5 overflow-hidden rounded-full bg-fill"><div className="h-full bg-accent transition-[width]" style={{ width: `${inGroup.length ? (100 * (inGroup.length - left.length)) / inGroup.length : 0}%` }} /></div>
      <nav className="flex flex-wrap gap-2">
        {([null, 'list', 'none', 'word'] as const).map((g) => (
          <button key={g ?? 'all'} type="button" onClick={() => setGroup(g)} className={`rounded-full px-3 py-1 text-[13px] font-medium ${g === group ? 'bg-accent text-white' : 'bg-fill'}`}>
            {g ? GROUPS[g] : 'Mind'} {cards?.filter((c) => (!g || c.group === g) && !done[c.id]).length ?? ''}
          </button>
        ))}
      </nav>
      {error && <p role="alert" className="rounded-xl bg-late/10 px-3 py-2 text-[15px] text-late">{error}</p>}
      {card ? <Swipe key={card.id} card={card} onDecide={decide} onUndo={undo} /> : cards && <p className="py-20 text-center text-[17px] text-secondary">Kész, nincs több.</p>}
    </main>
  )
}

/** Right (or →): good as it is. Left (or ←): wrong, the next ending. */
function Swipe({ card, onDecide, onUndo }: { card: Card; onDecide: (set: Set_, article: boolean, into: boolean, note: string) => Promise<void>; onUndo: () => void }) {
  const options: Set_[] = card.word ? ['near', 'stop'] : ['near', 'on', 'in', 'stop']
  const [set, setSet] = useState(card.set)
  const [article, setArticle] = useState(card.article)
  // "Ha 10 perc alatt Albertfalvához érsz": -ra or -ba there instead
  const [into, setInto] = useState(card.into)
  const place_ = set === 'on' || set === 'in'
  const [note, setNote] = useState('')
  const [dx, setDx] = useState(0)
  const start = useRef<{ x: number; y: number } | null>(null), busy = useRef(false)
  // A new ending comes with its usual article
  const choose = (s: Set_) => {
    if (s === set) return
    setSet(s)
    setArticle(s === card.set ? card.article : usual(s))
  }
  const next = () => choose(options[(options.indexOf(set) + 1) % options.length])
  const accept = async () => {
    if (busy.current) return
    busy.current = true
    setDx(500)
    await onDecide(set, article, place_ && into, note.trim())
    // (still here: it wasn't saved)
    busy.current = false
    setDx(0)
  }
  const keys = useRef({ next, accept, onUndo, setArticle, setInto })
  keys.current = { next, accept, onUndo, setArticle, setInto }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.metaKey || e.ctrlKey || e.repeat) return
      if (e.key === 'ArrowRight') void keys.current.accept()
      else if (e.key === 'ArrowLeft') keys.current.next()
      else if (e.key === 'a') keys.current.setArticle((v) => !v)
      else if (e.key === 'o') keys.current.setInto((v) => !v)
      else if (e.key === 'z') keys.current.onUndo()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])
  const end = () => {
    start.current = null
    if (dx > 110) return void accept()
    if (dx < -110) next()
    setDx(0)
  }
  // What is drawn below follows the choice
  place(card.name, set, article, into)
  const t = useT()
  const kinds = useMemo(() => {
    const lines = (linesAt[card.name] ?? []).map((i) => ({ routeId: routes[i][0], shortName: routes[i][1], color: routes[i][2], textColor: routes[i][3], type: routes[i][4] as RouteType | null })).sort(compareLines)
    return CATEGORIES.map((c) => [c.key, lines.filter((l) => categoryOf(l).key === c.key)] as const).filter(([, of]) => of.length)
  }, [card.name])
  return (
    <>
      <article
        onPointerDown={(e) => {
          if ((e.target as Element).closest('input, [data-choice]')) return
          start.current = { x: e.clientX, y: e.clientY }
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => start.current && setDx(e.clientX - start.current.x)}
        onPointerUp={end}
        onPointerCancel={() => { start.current = null; setDx(0) }}
        style={{ transform: `translateX(${dx}px) rotate(${dx / 40}deg)`, transition: start.current ? 'none' : 'transform .2s' }}
        className="relative touch-pan-y space-y-3 rounded-3xl bg-fill p-3 select-none"
      >
        {Math.abs(dx) > 40 && <span className={`absolute top-3 z-10 rounded-lg px-3 py-1 text-[17px] font-bold text-white ${dx > 0 ? 'left-3 bg-[#16a34a]' : 'right-3 bg-[#dc2626]'}`}>{dx > 0 ? 'Jó' : 'Másik rag'}</span>}
        <div className="px-1">
          <h1 className="text-[22px] leading-tight font-bold">{card.word ? `… ${card.key}` : card.name}</h1>
          <p className="text-[15px] text-secondary">{(['at', 'to', 'from'] as const).map((c) => hungarianStop(card.name, c)).join(' · ')}</p>
          {card.word && <p className="mt-0.5 line-clamp-2 text-[13px] text-secondary">{card.more.length + 1} név: {[card.name, ...card.more.slice(0, 5)].join(', ')}</p>}
        </div>
        {/* Which services stop there: whether it reads as a place or a stop depends on it */}
        <div className="px-1">
          {card.word && <p className="mb-1 text-[13px] text-secondary">Itt áll meg ({card.name}):</p>}
          {kinds.map(([kind, of]) => (
            <div key={kind} className="mt-1 flex flex-wrap items-center gap-1">
              <span className="mr-1 text-[13px] text-secondary">{t(`category.${kind}`)}</span>
              {of.slice(0, 16).map((l) => <RouteBadge key={l.routeId} route={l} />)}
              {of.length > 16 && <span className="text-[13px] text-secondary">+{of.length - 16}</span>}
            </div>
          ))}
        </div>
        {/* The real components; a tap in them must not start anything */}
        <div className="pointer-events-none space-y-3" inert>
          <Uses key={`${set}${article}${into}`} name={card.name} />
        </div>
      </article>
      <div className="sticky bottom-0 z-10 -mx-4 -mb-4 space-y-3 bg-canvas/95 px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+1rem)]">
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <button key={o} type="button" onClick={() => choose(o)} aria-pressed={o === set} className={`rounded-full px-3 py-2 text-[15px] font-medium ${o === set ? 'bg-accent text-white' : 'bg-fill'}`}>{LABEL[o]}</button>
        ))}
      </div>
      <div role="group" aria-label="Névelő" className="flex items-center gap-2">
        <span className="text-[15px] text-secondary">Névelő (A)</span>
        {[true, false].map((v) => (
          <button key={String(v)} type="button" onClick={() => setArticle(v)} aria-pressed={v === article} className={`rounded-full px-3 py-2 text-[15px] font-medium ${v === article ? 'bg-accent text-white' : 'bg-fill'}`}>{v ? 'a / az' : 'nincs'}</button>
        ))}
      </div>
      {place_ && (
        <div role="group" aria-label="Odaérsz" className="flex items-center gap-2">
          <span className="text-[15px] text-secondary">… érsz (O)</span>
          {[false, true].map((v) => (
            <button key={String(v)} type="button" onClick={() => setInto(v)} aria-pressed={v === into} className={`rounded-full px-3 py-2 text-[15px] font-medium ${v === into ? 'bg-accent text-white' : 'bg-fill'}`}>{!v ? '-hoz / -hez' : set === 'on' ? '-ra / -re' : '-ba / -be'}</button>
          ))}
        </div>
      )}
      <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Egyik sem jó? Írd be, hogyan mondanád" className="w-full rounded-xl bg-surface px-3 py-2.5 text-[16px]" />
      <div className="flex gap-3">
        <button type="button" onClick={next} className="flex-1 rounded-2xl bg-fill py-3 text-[17px] font-semibold">← Másik rag</button>
        <button type="button" onClick={() => void accept()} className="flex-1 rounded-2xl bg-accent py-3 text-[17px] font-semibold text-white">Jó →</button>
      </div>
      </div>
    </>
  )
}

// ---- The five sentences where the app has them, on a made-up journey

const HOUR = 3_600_000
const stop = (name: string, id: string): StopRef => ({ stopId: id, name, lat: 47.5, lon: 19.05 })
const ride = (line: string, color: string, from: StopRef, to: StopRef, dep: number, arr: number): RideLeg =>
  ({ kind: 'ride', routeId: line, lineId: line, line, type: line.startsWith('M') ? 'SUBWAY' : 'TRAM', color, headsign: to.name, tripId: `${line}-${dep}`, serviceDate: '2026-01-01', from, to, fromSeq: 0, toSeq: 0, dep, arr, delayS: 0, arrDelayS: 0, live: true, cancelled: false, stopsBetween: 5, via: [], options: [], destinationArrival: null }) as unknown as RideLeg
const walk = (role: WalkLeg['role'], from: WalkLeg['from'], to: WalkLeg['to'], start: number, durationS: number, connection: WalkLeg['connection']): WalkLeg =>
  ({ kind: 'walk', role, from, to, distanceM: durationS * 1.3, durationS, stationS: 0, minS: 0, fromExit: null, toExit: null, start, connection })
const journey = (legs: Journey['legs'], hurry: Journey['hurry']): Journey =>
  ({ kind: hurry ? 'hurry' : 'safe', labels: [], departure: 0, arrival: 2400, rides: 2, walkM: 300, walkS: 240, effortS: 0, fragile: hurry ? 0 : 1, hurry, legs })

function Uses({ name }: { name: string }) {
  const t = useT()
  const [baseMs] = useState(() => Math.floor(Date.now() / 60_000) * 60_000)
  const here = { lat: 47.5, lon: 19.05, name: 'Otthon' }, other = stop('Kezdet utca', 'other'), it = stop(name, 'it'), end = stop('Deák Ferenc tér', 'end')
  const change = { availableS: 200, marginS: 20, hurry: null, fragile: true, missed: false, ifMissedArrival: 3000 }
  const second = ride('56', 'FFD800', it, end, 1200, 2400)
  const risky = journey([ride('M2', 'E41F18', other, it, 0, 900), walk('transfer', it, it, 900, 180, change), second], null)
  const hurried = journey([walk('access', here, it, 0, 720, { availableS: 690, marginS: -30, hurry: { needS: 60, kmh: 5.5 }, fragile: false, missed: false, ifMissedArrival: 3000 }), ride('56', 'FFD800', it, end, 690, 2400)], { gainS: 0, safeArrival: null, needS: 60 })
  return (
    <>
      <TroubleCard trouble={{ kind: 'missed', at: 2, ride: second, id: 'x' }} canCatch={false} onOthers={() => {}} />
      <div className="rounded-2xl bg-surface px-gutter py-row"><JourneySummary planned={{ journey: risky, baseMs: baseMs + HOUR / 12 }} now={null} /></div>
      <div className="rounded-2xl bg-surface px-gutter py-row"><JourneySummary planned={{ journey: hurried, baseMs }} now={Date.now()} /></div>
      <h3 className="px-1 text-xl font-bold">{othersFrom(t, name)}</h3>
      {/* Android's notification, drawn here as it is there */}
      <div className="rounded-2xl bg-surface px-gutter py-row">
        <p className="text-[12px] text-secondary">BudapestGONE · értesítés</p>
        <p className="text-[15px] font-semibold">{t('follow.there', { stop: stopPhrase(t.locale, name, 'to') })}</p>
      </div>
    </>
  )
}
