import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useSearchParams } from 'react-router'
import { afterLabel, afterValue, dayLabel as dayLabel_, earlierKey, findEarlier, nextDays, parseAfter } from '@gone/shared/afterTime'
import { useT } from '@gone/shared/i18n'
import Wheel, { WHEEL_HEIGHT } from './Wheel'
import { localParts } from '@gone/shared/time'
import { ClockIcon } from './Icons'

/**
 * The departures window, kept in the URL so it survives back/forward:
 * ?after=HH:MM  a chosen time (earlier than now = tomorrow)
 * ?after=YYYY-MM-DDTHH:MM  a chosen day and time (the picker's second step)
 * ?at=ISO       arrived from a trip: start at that trip's time here
 * ?earlier=ISO  "⋯ Earlier": start at the departure just before the list (one more row per tap)
 */
export function useAfter() {
  const [params, setParams] = useSearchParams()
  const { after, picked, earlier } = parseAfter({ after: params.get('after'), at: params.get('at'), earlier: params.get('earlier') })

  const update = (changes: Record<string, string | null>) =>
    setParams(
      (p) => {
        for (const [k, v] of Object.entries(changes)) v == null ? p.delete(k) : p.set(k, v)
        return p
      },
      { replace: true },
    )

  return {
    /** Window start for the API; null = now */
    after,
    /** The chosen time (or the trip's time), not counting "earlier" */
    picked,
    earlier,
    setTime: (hhmm: string | null) => update({ after: hhmm, at: null, earlier: null }),
    /** Start the list at this (earlier) departure */
    loadEarlier: (at: Date) => update({ earlier: at.toISOString() }),
  }
}

/** The time control's label: the long form, or the short one when the row is too narrow for it. */
function FitLabel({ at }: { at: Date | null }) {
  const t = useT()
  const ref = useRef<HTMLSpanElement>(null)
  const long = afterLabel(at, t)
  // Measured per label: a new label tries the long form again
  const [shortFor, setShortFor] = useState<string | null>(null)
  const short = shortFor === long
  useLayoutEffect(() => {
    const el = ref.current
    if (el && !short && el.scrollWidth > el.clientWidth) setShortFor(long)
  }, [long, short])
  return (
    <span ref={ref} className="min-w-0 truncate tabular-nums">
      {short ? afterLabel(at, t, true) : long}
    </span>
  )
}

/**
 * Departures-header control: clock icon + "Now" or the chosen time. Opens a bottom sheet with iOS-style hour and
 * minute wheels, then today / tomorrow / the day after (the third reads "Other day" for any later one) and a date
 * field for any day. Changes apply as they're made, so closing the sheet any way keeps them; "Now" goes back to the clock.
 */
export function TimeControl() {
  const t = useT()
  const { picked, after, setTime } = useAfter()
  const [open, setOpen] = useState(false)
  const [h, setH] = useState(0)
  const [m, setM] = useState(0)
  const [day, setDay] = useState(() => nextDays(1)[0])
  const days = nextDays(3)
  const custom = !days.includes(day)

  const show = () => {
    const p = localParts(picked ?? new Date())
    setH(+p.hour)
    setM(+p.minute)
    setDay(picked ? p.date : days[0])
    setOpen(true)
  }
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = ''
    }
  }, [open])

  // Always with the day: a bare HH:MM that's already past would roll over to tomorrow
  const apply = (d: string, hh: number, mm: number) => {
    setDay(d)
    setH(hh)
    setM(mm)
    setTime(afterValue(d, hh, mm))
  }
  // The chosen time (what the countdowns run from), not where "Earlier" made the list start
  const at = picked ?? after

  return (
    <>
      <button
        type="button"
        onClick={show}
        aria-haspopup="dialog"
        className={`-ml-1 flex min-w-0 items-center gap-1 rounded-md px-1 py-1 text-[13px] font-medium active:opacity-50 ${after ? 'text-accent' : ''}`}
      >
        <ClockIcon className="h-4 w-4 shrink-0" />
        <FitLabel at={at} />
      </button>
      {open &&
        createPortal(
          <div className="fixed inset-0 z-[1200] flex items-end justify-center bg-black/30" onClick={() => setOpen(false)}>
            <div
              role="dialog"
              aria-modal="true"
              aria-label={t('after.dialog')}
              className="sheet-up w-full max-w-[480px] rounded-t-3xl bg-canvas px-gutter pt-2 pb-[max(16px,env(safe-area-inset-bottom))] shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mx-auto mb-2 h-1.5 w-9 rounded-full bg-fill" />
              <div className="flex items-center justify-between pb-2 text-[17px] text-accent">
                <button type="button" onClick={() => { setTime(null); setOpen(false) }} className="py-1 active:opacity-50">
                  {t('after.now')}
                </button>
                <button type="button" onClick={() => setOpen(false)} className="py-1 active:opacity-50">
                  {t('common.done')}
                </button>
              </div>

              {/* The wheels: a grey band marks the selected row, like iOS. Hours and minutes turn independently. */}
              <div className="relative mx-auto flex w-56" style={{ height: WHEEL_HEIGHT }}>
                <div className="pointer-events-none absolute inset-x-0 top-1/2 h-9 -translate-y-1/2 rounded-lg bg-fill" />
                <div className="flex-1">
                  <Wheel count={24} value={h} onChange={(v) => apply(day, v, m)} label={t('after.hour')} align="right" />
                </div>
                <div className="pointer-events-none z-10 flex items-center px-1 text-[23px] font-medium">:</div>
                <div className="flex-1">
                  <Wheel count={60} value={m} onChange={(v) => apply(day, h, v)} label={t('after.minute')} align="left" />
                </div>
              </div>

              <div className="mt-4 flex gap-2">
                {days.map((d, i) => {
                  // A day picked in the date field takes the third pill's place
                  const other = custom && i === 2
                  const on = other || d === day
                  return (
                    <button
                      key={d}
                      type="button"
                      onClick={() => apply(d, h, m)}
                      className={`flex-1 rounded-full py-2.5 text-[15px] font-semibold ${on ? 'bg-accent text-white' : 'bg-fill'}`}
                    >
                      {other ? t('after.otherDay') : dayLabel_(d, days, t)}
                    </button>
                  )
                })}
              </div>
              <label className="mt-4 flex items-center justify-between rounded-xl bg-surface px-4 py-2.5 text-[17px]">
                <span>{t('after.day')}</span>
                <input
                  type="date"
                  value={day}
                  min={days[0]}
                  onChange={(e) => e.target.value && apply(e.target.value, h, m)}
                  className="rounded-lg bg-fill px-2 py-1 text-accent"
                />
              </label>
            </div>
          </div>,
          document.body,
        )}
    </>
  )
}

/** Header row of a departures card: the time picker (Now / HH:MM) and "Earlier". */
export default function AfterFilter({
  stopIds,
  routeIds = null,
  extra,
  hideEarlier = false,
  arrivals = false,
}: {
  /** The list shows arrivals too: "Earlier" then finds those as well */
  arrivals?: boolean
  /** No "Earlier" (e.g. on the per-line board, which only looks ahead) */
  hideEarlier?: boolean
  stopIds: string[]
  routeIds?: string[] | null
  /** More controls next to "Earlier" (e.g. the arrivals switch) */
  extra?: ReactNode
}) {
  const t = useT()
  const { after, loadEarlier } = useAfter()
  const [busy, setBusy] = useState(false)

  // Reset when the stops or the start change (the button may have something to show again)
  const key = earlierKey(stopIds, routeIds, after)
  const [noneFor, setNoneFor] = useState<string | null>(null)
  const none = noneFor === key

  // Find the last departure before what's on screen and start there: exactly one more row per tap.
  // The list already shows from 60 s before its start, so look before that; try short windows first so
  // a busy stop group can't hit the row limit and skip the real predecessor.
  const earlier = async () => {
    if (busy || stopIds.length === 0) return
    setBusy(true)
    try {
      const found = await findEarlier(stopIds, routeIds, after, arrivals)
      if (found) loadEarlier(found)
      else setNoneFor(key)
    } catch {
      // Network hiccup: leave the list as it is
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex items-center justify-between gap-1.5 border-b border-separator px-gutter py-2.5 text-[13px]">
      <TimeControl />
      <span className="ml-auto" />
      {extra}
      {!none && !hideEarlier && (
        // A one-shot, not a toggle: plain text at rest, a pill that lights up while it loads and then fades back
        <button
          type="button"
          onClick={earlier}
          disabled={busy}
          className={`rounded-full px-2.5 py-0.5 text-[13px] font-medium transition-colors ease-out ${busy ? 'bg-accent text-white duration-0' : 'bg-transparent text-accent duration-500'} active:opacity-60`}
          aria-label={t('after.showEarlier')}
        >
          {t('after.earlier')}
        </button>
      )}
    </div>
  )
}
