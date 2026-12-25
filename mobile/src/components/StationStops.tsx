import type { Station } from '@gone/shared/api'
import { useT } from '@gone/shared/i18n'
import { stationStopsList } from '@gone/shared/stationPage'
import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { useStaged } from '../lib/useStaged'
import { Modal, Pressable, View } from 'react-native'
import { Text } from './Text'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { ROW, SPACE, TYPE, useColors } from '../theme'
import MiniMap from './MiniMap'
import LineBadges from './LineBadges'
import { Section } from './Screen'
import Chevron from './Chevron'
import TransitMap from './TransitMap'

type Platform = NonNullable<Station['stops']>[number]

/** One platform in the list: name (#code), towards …, its lines; tap selects it */
function PlatformRow({ stop, highlighted, onPress, last }: { stop: Platform; highlighted: boolean; onPress: () => void; last: boolean }) {
  const t = useT()
  const c = useColors()
  const routes = (stop.routes ?? []).filter((r) => r != null)
  return (
    <Pressable
      onPress={onPress}
      android_ripple={{ color: c.fill }}
      accessibilityRole="button"
      accessibilityState={{ selected: highlighted }}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: SPACE.m,
        paddingHorizontal: SPACE.gutter,
        ...ROW,
        backgroundColor: highlighted ? c.fill : 'transparent',
        borderBottomWidth: last ? 0 : 0.5,
        borderBottomColor: c.separator,
      }}
    >
      {highlighted && <View style={{ position: 'absolute', left: 0, top: 8, bottom: 8, width: 3, borderRadius: 2, backgroundColor: c.accent }} />}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ color: c.label, ...TYPE.row, fontWeight: '600' }}>
          {stop.name ?? stop.stopId}
          {stop.code && stop.code !== stop.stopId ? <Text style={{ color: c.secondary, ...TYPE.note, fontWeight: '400' }}>{`  #${stop.code}`}</Text> : null}
        </Text>
        {stop.headsigns && stop.headsigns.length > 0 ? (
          <Text numberOfLines={1} style={{ color: c.secondary, ...TYPE.body }}>
            {t('common.towards', { to: stop.headsigns.join(' / ') })}
          </Text>
        ) : (
          routes.length > 0 && <Text style={{ color: c.secondary, ...TYPE.body }}>{t('stop.terminus')}</Text>
        )}
        {routes.length > 0 && (
          <View style={{ marginTop: SPACE.xs }}>
            <LineBadges routes={routes} />
          </View>
        )}
      </View>
      <Chevron />
    </Pressable>
  )
}

/** A platform's own card: the number on its sign (web's StopDetails) */
export function StopDetailsCard({ stop }: { stop: { stopId: string; code?: string | null } }) {
  const t = useT()
  const c = useColors()
  return (
    <Section title={t('stop.details')}>
      <Text style={{ padding: SPACE.gutter, color: c.label, ...TYPE.body, fontWeight: '500', fontFamily: 'monospace' }}>#{stop.code || stop.stopId}</Text>
    </Section>
  )
}

type StopsProps = {
  station: Station
  current?: string | null
  onSelect: (stopId: string | null) => void
  lines?: string[]
  /** Also list arrival-only (terminus) platforms: when you got here on a trip, you may be standing on one */
  showTerminus?: boolean
}

function Stops({ station, current, onSelect, lines, showTerminus = false }: StopsProps) {
  const t = useT()
  const c = useColors()
  // The full-screen map's box while it is open: these stops with some room around them, so a single stop isn't zoomed in to
  // the pavement (as web). Worked out at the tap, so the map gets one box and stays where the user moves it
  const [mapBox, setMapBox] = useState<[[number, number], [number, number]] | null>(null)
  const stops = stationStopsList(station, current, lines, showTerminus)
  const selected = stops.find((s) => s.stopId === current)
  const placed = stops.filter((s) => s.lat != null && s.lon != null).map((s) => ({ stopId: s.stopId, lat: s.lat!, lon: s.lon!, name: s.name }))
  const openMap = () => {
    const lons = placed.map((s) => s.lon)
    const lats = placed.map((s) => s.lat)
    setMapBox([
      [Math.min(...lons) - 0.001, Math.min(...lats) - 0.001],
      [Math.max(...lons) + 0.001, Math.max(...lats) + 0.001],
    ])
  }
  // Down the page: after what is above it, and its map last
  const made = useStaged(stops.length + 1, 0)
  if (stops.length === 0 || !made) return null
  return (
    <>
      <Section
        title={t('stations.stopsHere')}
        trailing={
          current ? (
            <Pressable onPress={() => onSelect(null)} hitSlop={8}>
              <Text style={{ color: c.accent, ...TYPE.body, fontWeight: '500' }}>{t('stations.showAll')}</Text>
            </Pressable>
          ) : undefined
        }
      >
        {stops.slice(0, made).map((stop, i) => (
          <PlatformRow key={stop.stopId} stop={stop} highlighted={stop.stopId === current} onPress={() => onSelect(stop.stopId)} last={i === stops.length - 1} />
        ))}
      </Section>
      {selected && <StopDetailsCard stop={selected} />}
      {placed.length > 0 && made > stops.length && (
        <Section title={t('common.map')}>
          {/* No key: one native map that refits. Making a new one on every change crashed MapLibre (quick direction swaps) */}
          <MiniMap stops={placed} current={current} height={220} onPress={openMap} hint={t('map.tapToExplore')} />
        </Section>
      )}
      {/* Only made when asked for: a second map costs memory. A modal is its own window: the card's drag needs a gesture root */}
      {mapBox && (
        <Modal animationType="slide" onRequestClose={() => setMapBox(null)} statusBarTranslucent navigationBarTranslucent>
          <GestureHandlerRootView style={{ flex: 1 }}>
            <TransitMap bounds={mapBox} onClose={() => setMapBox(null)} />
          </GestureHandlerRootView>
        </Modal>
      )}
    </>
  )
}

/**
 * "Stops here" + map for a stop group (web's StationStops). `current` is highlighted; tapping a platform calls
 * `onSelect` with it (or null for "Show all"). Tapping the map opens the transit map around these stops, full screen.
 */
export default function StationStops(props: StopsProps) {
  // The page around it is drawn again with every answer; this only when its stops change
  const select = useRef(props.onSelect)
  useEffect(() => {
    select.current = props.onSelect
  })
  const onSelect = useCallback((id: string | null) => select.current(id), [])
  return <StopsMemo {...props} onSelect={onSelect} />
}
const StopsMemo = memo(Stops, (a, b) => a.station === b.station && a.current === b.current && a.showTerminus === b.showTerminus && a.onSelect === b.onSelect && a.lines?.join() === b.lines?.join())
