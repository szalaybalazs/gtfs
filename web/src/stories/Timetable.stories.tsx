import type { Meta, StoryObj } from '@storybook/react-vite'
import RouteBadge from '../components/RouteBadge'
import { lineBase } from '@gone/shared/timetableModifier'
import { timetableVariants, variantOf, variantPaint } from '@gone/shared/lineVariants'
import Timetable from '../components/Timetable'
import { ViewSwitch, type View } from '../components/ViewToggle'
import type { RouteRef, TimetableEntry } from '@gone/shared/api'
import { useState } from 'react'
import type { QueryClient } from '@tanstack/react-query'
import { localDay } from '@gone/shared/schedule/timetable'
import { Providers } from './harness'

const meta: Meta = { title: 'Components / Timetable', parameters: { layout: 'padded' } }
export default meta
type Story = StoryObj

const STOP_ID = '061277'
const route = (routeId: string, shortName: string, color: string): RouteRef => ({
  routeId,
  shortName,
  color,
  textColor: 'FFFFFF',
  type: null,
})

/** Departures every `every` minutes from now, headsigns cycling through `headsigns`. */
function entries(headsigns: string[], every: number, count: number): TimetableEntry[] {
  const now = Date.now()
  return Array.from({ length: count }, (_, i) => {
    const at = new Date(now + (3 + i * every) * 60_000).toISOString()
    return {
      arrival: at,
      departure: at,
      serviceId: 'service',
      tripId: `trip-${i}`,
      wheelchairAccessible: i % 4 === 0 ? 'AVAILABLE' : 'UNKNOWN',
      bikesAllowed: 'UNKNOWN',
      arrivalDelay: null,
      departureDelay: i % 3 === 0 ? 60 : null,
      scheduleRelationship: 'SCHEDULED',
      isNext: i === 0,
      isPast: false,
      serviceDate: null,
      headsign: headsigns[i % headsigns.length],
    }
  })
}

/** As useScheduleTimetable keeps them: scheduled times only (the delay taken off), keyed by line, stop, day and schedule version */
const seedTimetable = (qc: QueryClient, r: RouteRef, list: TimetableEntry[]) =>
  qc.setQueryData(
    ['schedule-timetable', r.routeId, STOP_ID, localDay(Date.now()), null],
    list.map((e) => ({ tripId: e.tripId, serviceDate: e.departure.slice(0, 10), departure: new Date(e.departure), headsign: e.headsign, accessible: e.wheelchairAccessible === 'AVAILABLE' })),
  )

/** The stop header that sits above the timetable on the page: stop name, the lines that stop here. */
function StopHeader({ name, routes }: { name: string; routes: RouteRef[] }) {
  return (
    <div className="mb-4 rounded-2xl bg-surface p-4">
      <h2 className="text-2xl font-bold">{name}</h2>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {routes.map((r) => (
          // With several lines, each badge takes its line's colour (the same colour its departures use)
          <RouteBadge key={r.routeId} route={r} paint={new Set(routes.map((x) => lineBase(x.shortName))).size > 1 ? variantPaint(variantOf(timetableVariants(routes), r.shortName)!) : undefined} />
        ))}
      </div>
    </div>
  )
}

const MIXED = ['Déli pu. A', 'Óbuda (E)', 'Batthyány ❄', 'Kelenföld', 'Széll Kálmán tér M', 'Örs vezér tere B']

/** One line: modifiers after the minute, coloured by the modifier only. No modifier, no colour. */
export const SingleLine: Story = {
  name: 'Single line, mixed modifiers',
  render: () => {
    const r = route('22', '22', '0A84FF')
    return (
      <Providers seed={(qc) => seedTimetable(qc, r, entries(MIXED, 7, 24))}>
        <StopHeader name="Széll Kálmán tér" routes={[r]} />
        <Timetable lines={[{ route: r, stopId: STOP_ID }]} />
      </Providers>
    )
  },
}

/** Two lines at one stop: 22 and 22A share the line colour; the letter (A, E) says which variant leaves. Live times carry a superscript mark. */
export const TwoLines: Story = {
  name: 'Two lines, shared modifiers',
  render: () => {
    const a = route('22', '22', '0A84FF')
    const b = route('22A', '22A', '0A84FF')
    return (
      <Providers
        seed={(qc) => {
          seedTimetable(qc, a, entries(['Déli pu. A', 'Óbuda (E)'], 9, 12))
          seedTimetable(qc, b, entries(['Déli pu. A', 'Kelenföld'], 11, 10))
        }}
      >
        <StopHeader name="Széll Kálmán tér" routes={[a, b]} />
        <Timetable lines={[{ route: a, stopId: STOP_ID }, { route: b, stopId: STOP_ID }]} />
      </Providers>
    )
  },
}

/** The switch on the section heading (as on iOS), with the timetable behind it. */
function SwitchedSection({ lines }: { lines: RouteRef[] }) {
  const [view, setView] = useState<View>('timetable')
  return (
    <>
      <div className="mb-2 flex items-center justify-between px-1">
        <h3 className="text-xl font-bold">Departures</h3>
        <ViewSwitch value={view} onChange={setView} />
      </div>
      {view === 'timetable' ? (
        <Timetable lines={lines.map((r) => ({ route: r, stopId: STOP_ID }))} />
      ) : (
        <p className="rounded-2xl bg-surface p-6 text-center text-secondary">Departures list (not in this story)</p>
      )}
    </>
  )
}

/** Four lines at one stop: each line's departures take its colour; the letter follows its line. */
export const FourLines: Story = {
  name: 'Four lines, colour per line',
  render: () => {
    const lines = [route('22', '22', '0A84FF'), route('22A', '22A', '0A84FF'), route('105', '105', 'FF9F0A'), route('905', '905', '30D158')]
    const heads = [['Déli pu. A', 'Óbuda (E)'], ['Déli pu. A', 'Kelenföld'], ['Örs vezér tere B'], ['Batthyány ❄', 'Széll Kálmán tér']]
    return (
      <Providers
        seed={(qc) =>
          lines.forEach((r, i) => seedTimetable(qc, r, entries(heads[i], 6 + i * 2, 10)))
        }
      >
        <StopHeader name="Széll Kálmán tér" routes={lines} />
        <SwitchedSection lines={lines} />
      </Providers>
    )
  },
}

/** Nothing scheduled: the empty state. */
export const Empty: Story = {
  name: 'No departures',
  render: () => {
    const r = route('22', '22', '0A84FF')
    return (
      <Providers seed={(qc) => seedTimetable(qc, r, [])}>
        <Timetable lines={[{ route: r, stopId: STOP_ID }]} />
      </Providers>
    )
  },
}
