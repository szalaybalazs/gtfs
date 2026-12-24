import { useT } from '@gone/shared/i18n'
import { PICKER_STOPS } from '@gone/shared/lookAhead'
import { PLACE_ROWS, pickerLayout, useHeldRows, usePlaceSearch } from '@gone/shared/planner/placeSearch'
import { addRecentPlace, HOME, savedEnd, useRecentPlaces, useSavedPlaces, type PlanEnd, type PlanPlace, type PlanVehicle } from '@gone/shared/planner/places'
import type { Coords } from '@gone/shared/platform'
import { searchStations, stationsNear, useStopsSnapshot, type SnapshotStation } from '@gone/shared/stopsSnapshot'
import { useDeferredValue, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Keyboard, KeyboardAvoidingView, Pressable, ScrollView, View } from 'react-native'
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated'
import { Text, TextInput } from './Text'
import { ICON, RADIUS, ROW, SPACE, TYPE, useColors } from '../theme'
import BottomSheet from './BottomSheet'
import { BusIcon, ClockIcon, HomeIcon, LocationIcon, MapIcon, PinIcon, SearchIcon } from './Icons'
import LineBadges from './LineBadges'
import PointPicker from './PointPicker'
import VehicleFinder from './VehicleFinder'

/** An address's row, with one line of text or two */
const PLACE_ROW = 62

type Props = { /** The address of a saved place is asked for: only places, not where you are now or another saved one */ saving?: boolean; title: string; here: Coords | null; /** The place this end has now: the map opens there */ chosen: PlanPlace | null; onPick: (end: PlanEnd) => void; /** The start: the vehicle you are on can be one (T-81) */ onVehicle?: (v: PlanVehicle) => void; onClose: () => void }

/**
 * The choice of one end of a journey, in a sheet of the whole height: the device's position, places picked lately, addresses and places
 * (OpenStreetMap's, see shared placeSearch.ts), and stop groups by name under them. Web's PlacePicker.
 */
export default function PlacePicker(props: Props) {
  return (
    <BottomSheet full title={props.title} onClose={props.onClose}>
      {() => <Places {...props} />}
    </BottomSheet>
  )
}

function Places({ title, here, chosen, onPick, onVehicle, saving }: Props) {
  const saved = useSavedPlaces()
  const [finding, setFinding] = useState(false)
  const t = useT()
  const c = useColors()
  const [text, setText] = useState('')
  const [onMap, setOnMap] = useState(false)
  const query = useDeferredValue(text.trim())
  const recent = useRecentPlaces()
  // From 3 characters, a moment after the typing stops
  const { places, pending, failed, first, osm } = usePlaceSearch(text)
  // Loaded a moment after the app starts: looked up again then, and nothing is "not found" before
  const { stations: allStops, pending: stopsComing } = useStopsSnapshot()
  const stations = useMemo<SnapshotStation[]>(
    () => (query ? searchStations(query) : here ? stationsNear(here.lat, here.lon, 1000).map((x) => x.station) : []).slice(0, PICKER_STOPS),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- searchStations and stationsNear read the snapshot themselves
    [query, here, allStops],
  )
  const layout = pickerLayout(query, query ? places.length || (first ? PLACE_ROWS : 0) : 0)
  const rows = query ? (first ? PLACE_ROWS : Math.min(places.length, layout.addresses)) : 0
  const held = useHeldRows(text, rows, pending)
  // Grows at once, shrinks once the typing has stopped
  const room = useSharedValue(0)
  useEffect(() => {
    const to = held * PLACE_ROW
    room.value = to < room.value && to ? withTiming(to, { duration: 300 }) : to
  }, [held, room])
  const heldRoom = useAnimatedStyle(() => ({ minHeight: room.value }))
  const shownStations = stations.slice(0, layout.stops)
  const pick = (p: PlanPlace) => {
    addRecentPlace(p)
    onPick(p)
  }
  const row = (key: string, i: number, icon: ReactNode, onPress: () => void, children: ReactNode, height: number = ROW.minHeight) => (
    <Pressable
      key={key}
      onPress={onPress}
      android_ripple={{ color: c.fill }}
      accessibilityRole="button"
      style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.m, paddingHorizontal: SPACE.gutter, ...ROW, minHeight: height, borderTopWidth: i ? 0.5 : 0, borderTopColor: c.separator }}
    >
      {icon}
      <View style={{ flex: 1, minWidth: 0 }}>{children}</View>
    </Pressable>
  )
  const name = (s: string, bold = false) => (
    <Text numberOfLines={1} style={{ color: c.label, ...TYPE.row, fontWeight: bold ? '500' : '400' }}>
      {s}
    </Text>
  )
  /** An address's street or a place's name, with where it is (district, town) under it */
  const place = (p: PlanPlace) => (
    <>
      {name(p.name)}
      {!!p.detail && (
        <Text numberOfLines={1} style={{ color: c.secondary, ...TYPE.note }}>
          {p.detail}
        </Text>
      )}
    </>
  )
  const card = { backgroundColor: c.surface, borderRadius: RADIUS.card, overflow: 'hidden' } as const
  const stopList = shownStations.length > 0 && (
    <View style={card}>
      {shownStations.map((s, i) =>
        row(
          s.stationId,
          i,
          <PinIcon size={ICON.m} color={c.secondary} />,
          () => pick({ name: s.name, lat: s.lat, lon: s.lon, stationId: s.stationId }),
          <>
            {name(s.name, true)}
            {/* Its lines tell stops of the same name apart */}
            <View style={{ marginTop: SPACE.xs }}>
              <LineBadges routes={s.routes.filter(Boolean)} />
            </View>
          </>,
        ),
      )}
    </View>
  )
  const addresses = !!query && held > 0 && (
    <View>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', paddingHorizontal: SPACE.xs, paddingBottom: SPACE.xs }}>
        <Text style={{ color: c.secondary, ...TYPE.note, fontWeight: '600', textTransform: 'uppercase' }}>{t('plan.addresses')}</Text>
        {osm && <Text style={{ color: c.secondary, ...TYPE.note }}>© OpenStreetMap</Text>}
      </View>
      <Animated.View style={[card, heldRoom]}>
        {first &&
          Array.from({ length: PLACE_ROWS }, (_, i) => (
            <View key={i} style={{ height: PLACE_ROW, justifyContent: 'center', paddingHorizontal: SPACE.gutter }}>
              <View style={{ width: '65%', height: 16, borderRadius: RADIUS.small, backgroundColor: c.fill }} />
            </View>
          ))}
        {/* By position, all as tall as the empty ones: rows stay where they are and their texts change as you type */ places.slice(0, layout.addresses).map((p, i) => row(`${i}`, i, <PinIcon size={ICON.m} color={c.accent} />, () => pick(p), place(p), PLACE_ROW))}
      </Animated.View>
    </View>
  )
  if (finding && onVehicle) return <VehicleFinder onPick={onVehicle} />
  return (
    <>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: SPACE.gutter, paddingBottom: SPACE.s }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: c.fill, borderRadius: RADIUS.control, paddingHorizontal: SPACE.s, gap: SPACE.xs }}>
            <SearchIcon size={ICON.s} color={c.secondary} />
            <TextInput
              autoFocus
              value={text}
              onChangeText={setText}
              placeholder={t('plan.search')}
              placeholderTextColor={c.secondary}
              autoCorrect={false}
              returnKeyType="search"
              style={{ flex: 1, color: c.label, ...TYPE.row, paddingVertical: SPACE.s }}
            />
          </View>
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: SPACE.gutter, paddingTop: SPACE.s, paddingBottom: SPACE.l, gap: SPACE.gutter }}>
          {!query && (
            <View style={card}>
              {!saving && row('here', 0, <LocationIcon size={ICON.m} color={c.accent} />, () => onPick('here'), name(t('plan.myLocation'), true))}
              {!saving &&
                saved.map((s) => {
                  const end = savedEnd(s, t('place.home')), Glyph = s.id === HOME ? HomeIcon : PinIcon
                  return row(s.id, 1, <Glyph size={ICON.m} color={c.accent} />, () => onPick(end), place(end))
                })}
              {row(
                'map',
                saving ? 0 : 1,
                <MapIcon size={ICON.m} color={c.accent} />,
                () => {
                  Keyboard.dismiss()
                  setOnMap(true)
                },
                name(t('plan.onMap'), true),
              )}
              {onVehicle &&
                row(
                  'vehicle',
                  2,
                  <BusIcon size={ICON.m} color={c.accent} />,
                  () => {
                    Keyboard.dismiss()
                    setFinding(true)
                  },
                  <>
                    {name(t('aboard.vehicle'), true)}
                    <Text style={{ color: c.secondary, ...TYPE.note }}>{t('aboard.byPosition')}</Text>
                  </>,
                )}
              {recent.map((p, i) => row(`${p.stationId ?? ''}|${p.name}|${p.lat}|${p.lon}`, i + 2, <ClockIcon size={ICON.m} color={c.secondary} label={t('plan.recent')} />, () => pick(p), place(p)))}
            </View>
          )}
          {addresses}
          {stopList}
          {!!query && failed && <Text style={{ textAlign: 'center', color: c.secondary, ...TYPE.note }}>{t('plan.addressesFailed')}</Text>}
          {/* Not while the places are still being asked for: they may yet match */}
          {!!query && stations.length === 0 && places.length === 0 && !pending && !stopsComing && !held && !failed && (
            <Text style={{ padding: SPACE.xl, textAlign: 'center', color: c.secondary, ...TYPE.body }}>{t('plan.noMatch', { q: query })}</Text>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
      {onMap && <PointPicker title={title} start={chosen ?? here} onPick={pick} onClose={() => setOnMap(false)} />}
    </>
  )
}
