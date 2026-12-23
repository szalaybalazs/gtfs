import LiveIcon from '../../../../components/LiveIcon'
import type { TripStop } from '@gone/shared/api'
import { CATEGORIES, categoryOf, type Category } from '@gone/shared/categories'
import { latestDelay } from '@gone/shared/delay'
import { hex, nearBlack } from '@gone/shared/geo'
import { useT } from '@gone/shared/i18n'
import { useTrip, useTripPath } from '@gone/shared/linesAndTrips'
import { stationQuery } from '@gone/shared/mapData'
import { track } from '@gone/shared/platform'
import type { TripPreview } from '@gone/shared/prefetch'
import { statusLabel, type RealtimeStatus } from '@gone/shared/realtimeStatus'
import { useScheduleVia } from '@gone/shared/schedule/store'
import { formatTime, formatTimeParts } from '@gone/shared/time'
import {
  departingNote,
  foldedRunAt,
  foldEndFor,
  greyTo as greyToAt,
  hasSeconds as hasSecondsIn,
  isFoldedAt,
  relativeMinutes,
  snapToStops,
  steadyPosition,
  stopTimes,
  tripBounds,
  tripMapStops,
  tripProgress,
  tripStats,
  tripStopLink,
  vehicleMark,
} from '@gone/shared/trip'
import { useNow } from '@gone/shared/useTimetable'
import { router, useLocalSearchParams, useNavigation } from 'expo-router'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Modal, Pressable, RefreshControl, ScrollView, View } from 'react-native'
import { Text } from '../../../../components/Text'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { AlertsBanner } from '../../../../components/Alerts'
import EarlierStops, { Arriving, TripLine } from '../../../../components/EarlierStops'
import CategoryIcon from '../../../../components/CategoryIcon'
import FollowButton from '../../../../components/FollowButton'
import Header from '../../../../components/Header'
import { ChevronIcon } from '../../../../components/Icons'
import TransitMap, { type TripOverlay } from '../../../../components/TransitMap'
import VehicleInfoCard, { DelayStatus } from '../../../../components/VehicleInfoCard'
import RouteBadge from '../../../../components/RouteBadge'
import { tripPreview } from '../../../../lib/tripPreview'
import { markFresh } from '../../../../platform'
import { SPACE, useColors, type Colors } from '../../../../theme'
import Struck from '../../../../components/Struck'

/** Each stop row's height; the line and the vehicle's place are worked out in it */
const ROW = 48

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined

/** One vehicle's run (web's TripPage): where it is, when it reaches each stop. Params: id, date (YYYY-MM-DD), from and to (stop ids) */
export default function TripScreen() {
  const t = useT()
  const c = useColors()
  const insets = useSafeAreaInsets()
  const params = useLocalSearchParams<{ id: string; date?: string; from?: string; to?: string }>()
  const tripId = one(params.id) ?? ''
  const date = one(params.date)
  const from = one(params.from) ?? null
  const to = one(params.to) ?? null
  const now = useNow(1_000)
  useEffect(() => track('view_trip', { id: tripId }), [tripId])
  // Stops 0…foldEnd are folded away. Decided once, when the trip first loads; a tap opens them for good (EarlierStops). Kept per trip:
  // another trip shown by this same page (its params changed) decides for itself
  const foldKey = `${tripId}|${date ?? ''}`
  const [fold, setFold] = useState<{ trip: string; end: number | null } | null>(null)
  const foldEnd = fold?.trip === foldKey ? fold.end : undefined
  const setFoldEnd = (end: number | null) => setFold({ trip: foldKey, end })
  const [mapOpen, setMapOpen] = useState(false)
  // T-31: going back destroyed the preview's native map (a TextureView) while it could still be drawing a frame, and
  // libmaplibre crashed (SIGSEGV, maplibre-native#4710). The map is dropped as soon as the page starts to leave: it is idle
  // then and gone ~300 ms before the card's slide-out ends, so its teardown no longer coincides with the screen's detach
  const navigation = useNavigation()
  const [leaving, setLeaving] = useState(false)
  useEffect(() => (navigation as { addListener: (e: string, f: () => void) => () => void }).addListener('beforeRemove', () => setLeaving(true)), [navigation])
  const [refreshing, setRefreshing] = useState(false)

  // The tapped row's line also finds the trip in the stored schedule at once (kept: the preview itself may be dropped later)
  const preview = useMemo(() => tripPreview(tripId), [tripId])
  // From the stored schedule at once (offline too), the API's answer when it comes
  const { query, trip } = useTrip({ tripId, date, routeId: preview?.route?.routeId, stopId: from })
  const { path } = useTripPath(trip, tripId, date)
  const route = trip?.route
  const color = hex(route?.color, '#6b7280')
  const stops = useMemo(() => trip?.stops ?? [], [trip])

  const progress = tripProgress(stops, now.getTime())
  const { nextIndex, started, finished, live } = progress
  const delay = latestDelay(stops, now.getTime())
  const fromIndex = stops.findIndex((x) => x.stop.stopId === from)
  const currentFoldEnd = foldEndFor(progress)
  useEffect(() => {
    if (foldEnd === undefined && stops.length > 0) setFoldEnd(currentFoldEnd)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [foldEnd, stops.length, currentFoldEnd])
  const end = foldEnd === undefined ? currentFoldEnd : foldEnd
  const vehicle = trip?.vehicle
  const via = useScheduleVia(tripId, date, trip?.stops, trip?.route?.routeId)
  // Reference for the relative-minutes column: the stop you came from
  const reference = stops.find((x) => x.stop.stopId === from)
  const referenceTime = reference ? new Date(reference.departure).getTime() : null
  const showSeconds = hasSecondsIn(stops)
  const vehicleAge = vehicle?.timestamp ? (now.getTime() - new Date(vehicle.timestamp).getTime()) / 1000 : null

  // Where the vehicle is, in stop units: a reported position snapped onto the stops (kept until the next fix), else the timetable
  const fixKey = vehicle?.latitude != null && vehicle?.longitude != null ? `${vehicle.latitude},${vehicle.longitude},${vehicle.timestamp}` : null
  const shownPos = useRef<number | null>(null)
  const fixPos = useMemo(() => {
    if (fixKey == null || !vehicle) return null
    const raw = snapToStops(stops, vehicle.latitude!, vehicle.longitude!)
    if (raw == null) return null
    shownPos.current = steadyPosition(shownPos.current, raw)
    return shownPos.current
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fixKey, stops.length])
  const mark = vehicleMark(stops, progress, fixPos, now.getTime())

  // Built once per data change, not on every 1 s tick: the maps re-upload whatever they're given
  const overlay = useMemo<TripOverlay | null>(
    () => (trip ? { tripId, color, headsign: trip.headsign, path, stops: tripMapStops(stops, nextIndex, from) } : null),
    [trip, path, color, nextIndex, from, tripId, stops],
  )
  const bounds = useMemo(() => tripBounds(stops), [stops])
  // (measures the whole path: once per answer, not at every 1 s tick)
  const stats = useMemo(() => (trip ? tripStats(trip, { coordinates: path }, t) : null), [trip, path, t])

  const refresh = () => {
    markFresh()
    setRefreshing(true)
    void query.refetch().finally(() => setRefreshing(false))
  }

  /** `order`: set on a row that was folded away, when it slides in */
  const row = (i: number, order?: number, of?: number) => (
    <TripStopRow
      // (by place: the API numbers the stops otherwise than the stored schedule, and the rows must stay the same ones)
      key={i}
      stop={stops[i]}
      first={i === 0}
      last={i === stops.length - 1}
      passed={finished || (live && i < mark.index)}
      greyTo={greyToAt(i, progress, mark, ROW)}
      vehicleProgress={live && i === mark.index ? mark.progress : null}
      highlighted={stops[i].stop.stopId === from}
      color={color}
      category={route ? categoryOf(route) : CATEGORIES[CATEGORIES.length - 1]}
      referenceTime={referenceTime}
      tripId={tripId}
      showSeconds={showSeconds}
      order={order}
      of={of}
    />
  )

  return (
    <View style={{ flex: 1, backgroundColor: c.canvas }}>
      <Header trailing={trip && !finished && <FollowButton trip={trip} from={from} to={to} />} />
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: SPACE.gutter, paddingTop: 8, paddingBottom: insets.bottom + 32, gap: SPACE.section }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
      >
        {query.isPending && !trip && <TripSkeleton c={c} preview={preview} />}
        {query.isError && !trip && (
          <Pressable onPress={() => query.refetch()} style={{ padding: 24 }}>
            <Text style={{ textAlign: 'center', color: c.secondary, fontSize: 15 }}>
              {t('trip.loadError')} <Text style={{ color: c.accent, fontWeight: '500' }}>{t('common.retry')}</Text>
            </Text>
          </Pressable>
        )}
        {query.data && !trip && <Text style={{ padding: 24, textAlign: 'center', color: c.secondary, fontSize: 15 }}>{t('trip.gone')}</Text>}

        {trip && (
          <>
            {route && <AlertsBanner routeIds={[route.routeId]} stopIds={[]} />}

            <VehicleInfoCard
              route={route}
              headsign={trip.headsign ?? stops.at(-1)?.stop.name}
              model={vehicle?.vehicleModel}
              plate={vehicle?.vehicleLicensePlate}
              wheelchair={vehicle?.vehicleWheelchairAccessible}
              via={via}
              // On time / late / early while it runs; "scheduled" when there is no realtime; a past or future trip gets its own note
              status={
                finished ? (
                  <Text style={{ color: c.secondary, fontSize: 15 }}>{t('trip.past')}</Text>
                ) : !started ? (
                  <Text style={{ color: c.secondary, fontSize: 15 }}>
                    {departingNote(stops, now.getTime(), t, formatTime)}
                  </Text>
                ) : (
                  <DelayStatus delay={delay} />
                )
              }
              age={live && vehicleAge != null ? vehicleAge : null}
            />

            <View>
              <Text style={{ paddingHorizontal: 4, paddingBottom: 8, color: c.label, fontSize: 20, fontWeight: '700' }}>{t('common.stops')}</Text>
              <View style={{ backgroundColor: c.surface, borderRadius: 16, paddingVertical: 8 }}>
                {stops.map((_, i) => {
                  if (!isFoldedAt(end, i, fromIndex)) return row(i)
                  if (isFoldedAt(end, i - 1, fromIndex)) return null
                  const n = foldedRunAt(end, i, fromIndex)
                  return (
                    <EarlierStops key={`fold|${foldKey}|${i}`} count={n} rowHeight={ROW} color={color} indented={referenceTime != null} atTop={i === 0}>
                      {/* The one nearest the vehicle comes first */}
                      {() => Array.from({ length: n }, (_, k) => row(i + k, n - 1 - k, n))}
                    </EarlierStops>
                  )
                })}
              </View>
            </View>

            {stats && (
              <View>
                <Text style={{ paddingHorizontal: 4, paddingBottom: 8, color: c.label, fontSize: 20, fontWeight: '700' }}>{t('trip.details')}</Text>
                <Text style={{ backgroundColor: c.surface, borderRadius: 16, padding: SPACE.gutter, color: c.label, fontSize: 15, fontWeight: '500', fontVariant: ['tabular-nums'] }}>{stats}</Text>
              </View>
            )}

            <View>
              <Text style={{ paddingHorizontal: 4, paddingBottom: 8, color: c.label, fontSize: 20, fontWeight: '700' }}>{t('common.map')}</Text>
              {/* As on web: the trip's map in compact form (its vehicle, heading and stops as on the full map); tapping opens it */}
              <View style={{ height: 260, borderRadius: 16, overflow: 'hidden', backgroundColor: c.surface }}>
                {overlay && !leaving && <TransitMap compact paused={mapOpen} trip={overlay} bounds={bounds} />}
                <Pressable onPress={() => setMapOpen(true)} accessibilityRole="button" accessibilityLabel={t('map.openFullScreen')} style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}>
                  <View style={{ position: 'absolute', right: 8, bottom: 8, borderRadius: 999, backgroundColor: c.surface, opacity: 0.92, paddingHorizontal: 12, paddingVertical: 4, elevation: 2 }}>
                    <Text style={{ color: c.label, fontSize: 13, fontWeight: '600' }}>{t('map.tapToExplore')}</Text>
                  </View>
                </Pressable>
              </View>
            </View>
          </>
        )}
      </ScrollView>

      <Modal visible={mapOpen && !!overlay} animationType="slide" onRequestClose={() => setMapOpen(false)} statusBarTranslucent navigationBarTranslucent>
        {/* A modal is its own window: the card's drag needs a gesture root here */}
        <GestureHandlerRootView style={{ flex: 1 }}>{overlay && <TransitMap trip={overlay} bounds={bounds} onClose={() => setMapOpen(false)} />}</GestureHandlerRootView>
      </Modal>
    </View>
  )
}

/** Drawn anew only when its own props change: the page ticks every second, and all but a row or two stay as they are */
const TripStopRow = memo(TripStopRowView)

function TripStopRowView({
  stop: s,
  first,
  last,
  passed,
  greyTo,
  vehicleProgress,
  highlighted,
  color,
  category,
  referenceTime,
  tripId,
  showSeconds,
  order,
  of,
}: {
  stop: TripStop
  first: boolean
  last: boolean
  passed: boolean
  /** The line is faded from the top of the row down to here (0…ROW px) */
  greyTo: number
  /** Set on the stop the vehicle is heading for: how far it is from the previous one (0…1) */
  vehicleProgress: number | null
  highlighted: boolean
  color: string
  category: Category
  referenceTime: number | null
  tripId: string
  showSeconds: boolean
  /** The row was folded away: it comes in as its line fills up to it, 0 first, of so many */
  order?: number
  of?: number
}) {
  const t = useT()
  const c = useColors()
  const { arrival, main, status, scheduled, waits } = stopTimes(s, first, last)
  const relative = relativeMinutes(main, referenceTime, highlighted)
  const parts = formatTimeParts(main)
  const lineTop = first ? ROW / 2 : 0
  const lineBottom = last ? ROW / 2 : ROW
  const cut = Math.min(Math.max(greyTo, lineTop), lineBottom)
  const dim = passed ? 0.45 : 1
  const tone = toneOf(c, status)
  const link = tripStopLink(s, tripId)
  return (
    <Pressable
      onPress={() => router.push(`/station/${encodeURIComponent(link.stationId)}${stationQuery(link)}` as never)}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', height: ROW, paddingLeft: referenceTime != null ? 8 : 12, paddingRight: 12, backgroundColor: pressed ? c.fill : undefined })}
    >
      {referenceTime != null && (
        <Arriving order={order} of={of} style={{ width: 30 }}>
          <Text
            style={{ textAlign: 'right', fontFamily: 'monospace', fontSize: 13, color: c.secondary, opacity: dim }}
            accessibilityLabel={relative != null ? t('trip.minutes', { n: relative }) : undefined}
          >
            {relative == null ? '' : `${relative}'`}
          </Text>
        </Arriving>
      )}
      <View style={{ width: 28, height: ROW, marginRight: 6, alignItems: 'center', justifyContent: 'center' }}>
        <TripLine top={lineTop} height={cut - lineTop} color={color} opacity={0.45} />
        <TripLine top={cut} height={lineBottom - cut} color={color} />
        <Arriving order={order} of={of} dot>
          {/* A passed stop's ring is paler, the dot itself stays solid: see-through, the line's end showed inside the first one */}
          <View style={{ width: highlighted ? 16 : 10, height: highlighted ? 16 : 10, borderRadius: 8, backgroundColor: nearBlack(color) ? c.lineInside : c.surface }}>
            <View style={{ flex: 1, borderRadius: 8, borderWidth: 2, borderColor: highlighted && !nearBlack(color) ? c.label : color, opacity: dim }} />
          </View>
        </Arriving>
        {vehicleProgress != null && (
          // The vehicle: its type's pictogram in the line's colour on a white disc, centred on its spot between the two stops
          <View
            accessibilityLabel={t('trip.vehicleHere')}
            style={{
              position: 'absolute',
              zIndex: 10,
              top: ROW * vehicleProgress - 38,
              width: 28,
              height: 28,
              borderRadius: 14,
              backgroundColor: nearBlack(color) ? c.lineInside : c.surface,
              alignItems: 'center',
              justifyContent: 'center',
              elevation: 3,
            }}
          >
            <CategoryIcon category={category} color={color} size={22} />
          </View>
        )}
      </View>
      <Arriving order={order} of={of} style={{ flex: 1, flexDirection: 'row', alignItems: 'center' }}>
        <Text numberOfLines={1} style={{ flex: 1, marginRight: 8, color: c.label, fontSize: 17, fontWeight: highlighted ? '700' : '400', opacity: dim }}>
          {s.stop.name ?? s.stop.stopId}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 4, opacity: dim }} accessibilityLabel={t(statusLabel[status])}>
          {waits && <Text style={{ fontSize: 12, color: tone, opacity: 0.75 }}>{formatTime(arrival)}</Text>}
          {scheduled && <Struck text={formatTime(scheduled)} color={c.secondary} size={12} />}
          <Text style={{ fontSize: 16, color: tone, fontWeight: status !== 'scheduled' ? '600' : '400', fontVariant: ['tabular-nums'] }}>
            {parts.hm}
            {showSeconds && <Text style={{ fontSize: 11, opacity: 0.7 }}>:{parts.s}</Text>}
          </Text>
          {status !== 'scheduled' && <LiveIcon size={14} color={tone} label={t('trip.realtime')} />}
        </View>
        {/* web: h-4 w-4 text-secondary/60, opacity-45 once passed */}
        <ChevronIcon size={16} color={c.secondary} style={{ marginLeft: 2, opacity: passed ? 0.27 : 0.6 }} />
      </Arriving>
    </Pressable>
  )
}

const toneOf = (c: Colors, s: RealtimeStatus) => (s === 'onTime' ? c.live : s === 'late' ? c.late : s === 'early' ? c.early : c.label)

/** Loading state shaped like the real page; with the tapped row's line and destination already filled in (as the card's first row) */
function TripSkeleton({ c, preview }: { c: Colors; preview: TripPreview | null }) {
  const t = useT()
  const bar = (width: number | `${number}%`, height = 16) => <View style={{ width, height, borderRadius: 6, backgroundColor: c.fill }} />
  return (
    <>
      <View style={{ backgroundColor: c.surface, borderRadius: 16, padding: SPACE.gutter, gap: 10 }}>
        {preview ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {preview.route ? <RouteBadge route={preview.route} /> : bar(48, 24)}
            {preview.headsign ? <Text style={{ flex: 1, color: c.label, fontSize: 20, fontWeight: '700', lineHeight: 24 }}>{t('trip.headsign', { to: preview.headsign })}</Text> : bar('50%', 24)}
          </View>
        ) : (
          <>
            {bar(48, 24)}
            {bar('66%', 26)}
          </>
        )}
        {bar('50%')}
        {bar('33%')}
      </View>
      <View style={{ gap: 8 }}>
        {bar(96, 22)}
        <View style={{ backgroundColor: c.surface, borderRadius: 16, paddingVertical: 8 }}>
          {Array.from({ length: 8 }, (_, i) => (
            <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, height: ROW, paddingHorizontal: SPACE.gutter }}>
              <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: c.fill }} />
              <View style={{ flex: 1 }}>{bar(`${55 + ((i * 37) % 35)}%`)}</View>
              {bar(48)}
            </View>
          ))}
        </View>
      </View>
      <ActivityIndicator color={c.secondary} />
    </>
  )
}

