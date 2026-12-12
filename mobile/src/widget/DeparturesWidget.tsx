import type { Departure, RouteRef } from '@gone/shared/api'
import { favoriteRuns } from '@gone/shared/favoriteRuns'
import { hex } from '@gone/shared/geo'
import { hasSnow, SNOW_PATH, withoutSnow } from '@gone/shared/snow'
import { formatTime } from '@gone/shared/time'
import { FlexWidget, SvgWidget, TextWidget } from 'react-native-android-widget'

export type WidgetRow = {
  title: string
  subtitle: string | null
  /** Deep link the row opens */
  uri: string
  departures: Departure[]
  routes: RouteRef[]
}

type Theme = { bg: `#${string}`; label: `#${string}`; secondary: `#${string}`; accent: `#${string}`; live: `#${string}` }
const LIGHT: Theme = { bg: '#ffffff', label: '#000000', secondary: '#8a8a8e', accent: '#b5179e', live: '#16a34a' }
const DARK: Theme = { bg: '#1c1c1e', label: '#ffffff', secondary: '#98989f', accent: '#ec5fd6', live: '#4ade80' }

const asHex = (v: string) => v as `#${string}`

function Badge({ route }: { route: RouteRef }) {
  const name = route.shortName ?? route.routeId
  const fg = asHex(hex(route.textColor, '#ffffff'))
  return (
    <FlexWidget style={{ backgroundColor: asHex(hex(route.color, '#000000')), borderRadius: 4, paddingHorizontal: 5, height: 20, flexDirection: 'row', alignItems: 'center', marginRight: 5 }}>
      <TextWidget text={withoutSnow(name)} style={{ color: fg, fontSize: 13, fontWeight: '700' }} />
      {hasSnow(name) ? <SvgWidget svg={`<svg viewBox="0 0 24 24"><path d="${SNOW_PATH}" fill="${fg}"/></svg>`} style={{ width: 12, height: 12, marginLeft: 1 }} /> : <FlexWidget />}
    </FlexWidget>
  )
}

/**
 * One favourite: title and direction, then its next departures in time order, runs of one line merged:
 * [1] 20:31 20:36  [2] 20:38 … Clock times rather than countdowns: Android redraws a widget at most every 30 minutes,
 * and a clock time stays true until then (iOS ticks its countdown with a timeline instead).
 */
function Row({ row, theme, max, none }: { row: WidgetRow; theme: Theme; max: number; none: string }) {
  const runs = favoriteRuns(row.departures, new Date()).slice(0, max)
  return (
    <FlexWidget clickAction="OPEN_URI" clickActionData={{ uri: row.uri }} style={{ flex: 1, width: 'match_parent', flexDirection: 'column', justifyContent: 'center' }}>
      <FlexWidget style={{ flexDirection: 'row', alignItems: 'center' }}>
        <TextWidget text={row.title} maxLines={1} truncate="END" style={{ color: theme.label, fontSize: 14, fontWeight: '600' }} />
        {row.subtitle ? <TextWidget text={`  ${row.subtitle}`} maxLines={1} truncate="END" style={{ color: theme.secondary, fontSize: 12 }} /> : <FlexWidget />}
      </FlexWidget>
      <FlexWidget style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4 }}>
        {runs.length === 0
          ? // Its lines, and that nothing is coming (as iOS)
            ([...row.routes.slice(0, 3).map((r) => <Badge key={r.routeId} route={r} />), <TextWidget key="none" text={none} maxLines={1} style={{ color: theme.secondary, fontSize: 12 }} />] as never)
          : (runs.map(({ route, times }, i) => (
              <FlexWidget key={`${route.routeId}-${i}`} style={{ flexDirection: 'row', alignItems: 'center', marginRight: 8 }}>
                <Badge route={route} />
                <TextWidget
                  text={times.map((d) => formatTime(new Date(d.departure))).join(' ')}
                  style={{ color: times[0].realtime ? theme.live : theme.label, fontSize: 14, fontWeight: '600' }}
                />
              </FlexWidget>
            )) as never)}
      </FlexWidget>
    </FlexWidget>
  )
}

/** The "Departures" home-screen widget: the favourites it was given, one row each (two, or more when it is tall) */
export function DeparturesWidget({ rows, updated, dark, empty, none }: { rows: WidgetRow[]; updated: Date; dark: boolean; empty: string; /** "No departures" */ none: string }) {
  const theme = dark ? DARK : LIGHT
  return (
    <FlexWidget style={{ height: 'match_parent', width: 'match_parent', backgroundColor: theme.bg, borderRadius: 20, padding: 12, flexDirection: 'column' }}>
      {rows.length === 0 ? (
        <FlexWidget clickAction="OPEN_APP" style={{ flex: 1, width: 'match_parent', justifyContent: 'center', alignItems: 'center' }}>
          <TextWidget text={empty} maxLines={3} style={{ color: theme.secondary, fontSize: 13, textAlign: 'center' }} />
        </FlexWidget>
      ) : (
        (rows.map((row, i) => <Row key={i} row={row} theme={theme} max={3} none={none} />) as never)
      )}
      <FlexWidget clickAction="REFRESH" style={{ width: 'match_parent', flexDirection: 'row', justifyContent: 'flex-end' }}>
        <TextWidget text={`↻ ${formatTime(updated)}`} style={{ color: theme.secondary, fontSize: 11 }} />
      </FlexWidget>
    </FlexWidget>
  )
}
