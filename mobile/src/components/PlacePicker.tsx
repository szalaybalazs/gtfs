import { useT } from '@gone/shared/i18n'
import { addRecentPlace, useRecentPlaces, type PlanEnd, type PlanPlace } from '@gone/shared/planner/places'
import type { Coords } from '@gone/shared/platform'
import { searchStations, stationsNear, type SnapshotStation } from '@gone/shared/stopsSnapshot'
import { useDeferredValue, useMemo, useState, type ReactNode } from 'react'
import { KeyboardAvoidingView, Modal, Pressable, ScrollView, Text, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { SPACE, useColors } from '../theme'
import { ClockIcon, LocationIcon, PinIcon, SearchIcon } from './Icons'
import RouteBadge from './RouteBadge'

const MAX_RESULTS = 20

/** Full-screen choice of one end of a journey: the device's position, places picked lately, stop groups by name (web's PlacePicker) */
export default function PlacePicker({ title, here, onPick, onClose }: { title: string; here: Coords | null; onPick: (end: PlanEnd) => void; onClose: () => void }) {
  const t = useT()
  const c = useColors()
  const insets = useSafeAreaInsets()
  const [text, setText] = useState('')
  const query = useDeferredValue(text.trim())
  const recent = useRecentPlaces()
  const stations = useMemo<SnapshotStation[]>(
    () => (query ? searchStations(query) : here ? stationsNear(here.lat, here.lon, 1000).map((x) => x.station) : []).slice(0, MAX_RESULTS),
    [query, here],
  )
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
  const card = { backgroundColor: c.surface, borderRadius: 16, overflow: 'hidden' } as const
  return (
    <Modal animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: c.canvas, paddingTop: insets.top }}>
        <View style={{ paddingHorizontal: SPACE.gutter, paddingBottom: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: 48 }}>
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
              placeholder={t('search.stops')}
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
              {recent.map((p, i) => row(`${p.stationId ?? ''}|${p.name}|${p.lat}|${p.lon}`, i + 1, <ClockIcon size={20} color={c.secondary} label={t('plan.recent')} />, () => pick(p), name(p.name)))}
            </View>
          )}
          {stations.length > 0 && (
            <View style={card}>
              {stations.map((s, i) =>
                row(
                  s.stationId,
                  i,
                  <PinIcon size={20} color={c.secondary} />,
                  () => pick({ name: s.name, lat: s.lat, lon: s.lon, stationId: s.stationId }),
                  <>
                    {name(s.name, true)}
                    {/* One row of lines, enough to tell stops of the same name apart */}
                    <View style={{ marginTop: 4, height: 24, flexDirection: 'row', flexWrap: 'wrap', gap: 4, overflow: 'hidden' }}>
                      {s.routes.filter(Boolean).slice(0, 8).map((r) => (
                        <RouteBadge key={r.routeId} route={r} />
                      ))}
                    </View>
                  </>,
                ),
              )}
            </View>
          )}
          {!!query && stations.length === 0 && <Text style={{ padding: 24, textAlign: 'center', color: c.secondary, fontSize: 15 }}>{t('search.noStopMatch', { q: query })}</Text>}
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  )
}
