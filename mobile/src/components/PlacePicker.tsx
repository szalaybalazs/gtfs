import { useT } from '@gone/shared/i18n'
import { PICKER_STOPS } from '@gone/shared/lookAhead'
import { PLACE_ROWS, pickerLayout, usePlaceSearch } from '@gone/shared/planner/placeSearch'
import { addRecentPlace, useRecentPlaces, type PlanEnd, type PlanPlace } from '@gone/shared/planner/places'
import type { Coords } from '@gone/shared/platform'
import { searchStations, stationsNear, type SnapshotStation } from '@gone/shared/stopsSnapshot'
import { useDeferredValue, useMemo, useState, type ReactNode } from 'react'
import { Keyboard, KeyboardAvoidingView, Modal, Pressable, ScrollView, View } from 'react-native'
import { Text, TextInput } from './Text'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { SPACE, useColors } from '../theme'
import { ClockIcon, LocationIcon, MapIcon, PinIcon, SearchIcon } from './Icons'
import LineBadges from './LineBadges'
import PointPicker from './PointPicker'

/**
 * Full-screen choice of one end of a journey: the device's position, places picked lately, addresses and places
 * (OpenStreetMap's, see shared placeSearch.ts), and stop groups by name under them. Web's PlacePicker.
 */
export default function PlacePicker({ title, here, chosen, onPick, onClose }: { title: string; here: Coords | null; /** The place this end has now: the map opens there */ chosen: PlanPlace | null; onPick: (end: PlanEnd) => void; onClose: () => void }) {
  const t = useT()
  const c = useColors()
  const insets = useSafeAreaInsets()
  const [text, setText] = useState('')
  const [onMap, setOnMap] = useState(false)
  const query = useDeferredValue(text.trim())
  const recent = useRecentPlaces()
  // From 3 characters, a moment after the typing stops
  const { places, pending, failed, first, osm } = usePlaceSearch(text)
  const stations = useMemo<SnapshotStation[]>(
    () => (query ? searchStations(query) : here ? stationsNear(here.lat, here.lon, 1000).map((x) => x.station) : []).slice(0, PICKER_STOPS),
    [query, here],
  )
  const layout = pickerLayout(query, query ? places.length || (first ? PLACE_ROWS : 0) : 0)
  const shownStations = stations.slice(0, layout.stops)
  const pick = (p: PlanPlace) => {
    addRecentPlace(p)
    onPick(p)
  }
  const row = (key: string, i: number, icon: ReactNode, onPress: () => void, children: ReactNode) => (
    <Pressable
      key={key}
      onPress={onPress}
      android_ripple={{ color: c.fill }}
      accessibilityRole="button"
      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: SPACE.gutter, paddingVertical: SPACE.row, borderTopWidth: i ? 0.5 : 0, borderTopColor: c.separator }}
    >
      {icon}
      <View style={{ flex: 1, minWidth: 0 }}>{children}</View>
    </Pressable>
  )
  const name = (s: string, bold = false) => (
    <Text numberOfLines={1} style={{ color: c.label, fontSize: 17, fontWeight: bold ? '500' : '400' }}>
      {s}
    </Text>
  )
  /** An address's street or a place's name, with where it is (district, town) under it */
  const place = (p: PlanPlace) => (
    <>
      {name(p.name)}
      {!!p.detail && (
        <Text numberOfLines={1} style={{ color: c.secondary, fontSize: 13 }}>
          {p.detail}
        </Text>
      )}
    </>
  )
  const card = { backgroundColor: c.surface, borderRadius: 16, overflow: 'hidden' } as const
  const stopList = shownStations.length > 0 && (
    <View style={card}>
      {shownStations.map((s, i) =>
        row(
          s.stationId,
          i,
          <PinIcon size={20} color={c.secondary} />,
          () => pick({ name: s.name, lat: s.lat, lon: s.lon, stationId: s.stationId }),
          <>
            {name(s.name, true)}
            {/* Its lines tell stops of the same name apart */}
            <View style={{ marginTop: 4 }}>
              <LineBadges routes={s.routes.filter(Boolean)} />
            </View>
          </>,
        ),
      )}
    </View>
  )
  const addresses = !!query && (places.length > 0 || first) && (
    <View>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', paddingHorizontal: 4, paddingBottom: 6 }}>
        <Text style={{ color: c.secondary, fontSize: 13, fontWeight: '600', textTransform: 'uppercase' }}>{t('plan.addresses')}</Text>
        {osm && <Text style={{ color: c.secondary, fontSize: 13 }}>© OpenStreetMap</Text>}
      </View>
      <View style={card}>
        {first &&
          Array.from({ length: PLACE_ROWS }, (_, i) => (
            <View key={i} style={{ height: 62, justifyContent: 'center', paddingHorizontal: SPACE.gutter }}>
              <View style={{ width: '65%', height: 16, borderRadius: 6, backgroundColor: c.fill }} />
            </View>
          ))}
        {places.slice(0, layout.addresses).map((p, i) => row(`${p.name}|${p.detail ?? ''}`, i, <PinIcon size={20} color={c.accent} />, () => pick(p), place(p)))}
      </View>
    </View>
  )
  return (
    <Modal animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: c.canvas, paddingTop: insets.top }}>
        <View style={{ paddingHorizontal: SPACE.gutter, paddingBottom: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 48 }}>
            <Text style={{ color: c.label, fontSize: 20, fontWeight: '700' }}>{title}</Text>
            <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button">
              <Text style={{ color: c.accent, fontSize: 17 }}>{t('common.cancel')}</Text>
            </Pressable>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: c.fill, borderRadius: 10, paddingHorizontal: 10, gap: 6 }}>
            <SearchIcon size={16} color={c.secondary} />
            <TextInput
              autoFocus
              value={text}
              onChangeText={setText}
              placeholder={t('plan.search')}
              placeholderTextColor={c.secondary}
              autoCorrect={false}
              returnKeyType="search"
              style={{ flex: 1, color: c.label, fontSize: 17, paddingVertical: 8 }}
            />
          </View>
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: SPACE.gutter, paddingTop: 8, paddingBottom: insets.bottom + 16, gap: SPACE.gutter }}>
          {!query && (
            <View style={card}>
              {row('here', 0, <LocationIcon size={20} color={c.accent} />, () => onPick('here'), name(t('plan.myLocation'), true))}
              {row(
                'map',
                1,
                <MapIcon size={20} color={c.accent} />,
                () => {
                  Keyboard.dismiss()
                  setOnMap(true)
                },
                name(t('plan.onMap'), true),
              )}
              {recent.map((p, i) => row(`${p.stationId ?? ''}|${p.name}|${p.lat}|${p.lon}`, i + 2, <ClockIcon size={20} color={c.secondary} label={t('plan.recent')} />, () => pick(p), place(p)))}
            </View>
          )}
          {addresses}
          {stopList}
          {!!query && failed && <Text style={{ textAlign: 'center', color: c.secondary, fontSize: 13 }}>{t('plan.addressesFailed')}</Text>}
          {/* Not while the places are still being asked for: they may yet match */}
          {!!query && stations.length === 0 && places.length === 0 && !pending && !failed && (
            <Text style={{ padding: 24, textAlign: 'center', color: c.secondary, fontSize: 15 }}>{t('plan.noMatch', { q: query })}</Text>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
      {onMap && <PointPicker title={title} start={chosen ?? here} onPick={pick} onClose={() => setOnMap(false)} />}
    </Modal>
  )
}
