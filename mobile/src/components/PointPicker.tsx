import { useT } from '@gone/shared/i18n'
import { DEFAULT_CENTER } from '@gone/shared/mapData'
import { mapPoint, placeAt } from '@gone/shared/planner/placeSearch'
import type { PlanPlace } from '@gone/shared/planner/places'
import type { Coords } from '@gone/shared/platform'
import { Camera, Map, type CameraRef, type ViewStateChangeEvent } from '@maplibre/maplibre-react-native'
import { useEffect, useRef, useState } from 'react'
import { Modal, Pressable, View, type NativeSyntheticEvent } from 'react-native'
import { Text } from './Text'
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useBasemapStyle, useDark } from '../lib/basemap'
import Credits from './map/Credits'
import { useGeolocation } from '../lib/useGeolocation'
import { ICON, SPACE, TYPE, useColors } from '../theme'
import { LocationIcon } from './Icons'
import You from './map/You'
import { RoundButton } from './TransitMap'

/** The address is asked for once the map has rested this long */
const REST_MS = 350
/** Closer on a known place than on the middle of the city */
const PLACE_ZOOM = 16
const CITY_ZOOM = 13
type Region = NativeSyntheticEvent<ViewStateChangeEvent>

/**
 * An end of a planned journey picked on the map (iOS: PointPicker): the pin stays in the middle, the map moves under it. The
 * map has no padding, so its centre is the middle of its view: exactly where the pin's tip is.
 */
export default function PointPicker({ title, start, onPick, onClose }: { title: string; /** The place chosen so far, else the known position */ start: Coords | null; onPick: (p: PlanPlace) => void; onClose: () => void }) {
  const t = useT()
  const c = useColors()
  const dark = useDark()
  const insets = useSafeAreaInsets()
  const mapStyle = useBasemapStyle()
  const geo = useGeolocation()
  const camera = useRef<CameraRef>(null)
  const [from] = useState<Coords>(() => start ?? { lat: DEFAULT_CENTER[1], lon: DEFAULT_CENTER[0] })
  const [center, setCenter] = useState<Coords>(from)
  const [address, setAddress] = useState<PlanPlace | null>(null)
  const [moving, setMoving] = useState(false)

  const at = (e: Region): Coords => ({ lon: e.nativeEvent.center[0], lat: e.nativeEvent.center[1] })
  const same = (a: Coords, b: Coords) => Math.abs(a.lat - b.lat) + Math.abs(a.lon - b.lon) <= 1e-6
  const onMoving = (e: Region) => {
    if (!same(center, at(e))) setMoving(true)
  }
  const onRest = (e: Region) => {
    const now = at(e)
    setCenter((old) => (same(old, now) ? old : now))
    setMoving(false)
  }

  // The point itself at once (it works offline), then its address
  useEffect(() => {
    setAddress(null)
    const control = new AbortController()
    const timer = setTimeout(() => {
      placeAt(center.lat, center.lon, control.signal).then(
        (p) => !control.signal.aborted && setAddress(p),
        () => {},
      )
    }, REST_MS)
    return () => {
      clearTimeout(timer)
      control.abort()
    }
  }, [center])
  // (an answer for the point before this one is never shown or picked)
  const place = address && address.lat === center.lat && address.lon === center.lon ? address : mapPoint(t('plan.mapPoint'), center.lat, center.lon)

  // ---- Your position: the button goes there, at once or when the position comes
  const wanted = useRef(false)
  const goTo = (p: Coords) => camera.current?.flyTo({ center: [p.lon, p.lat], zoom: PLACE_ZOOM, bearing: 0, duration: 600 })
  useEffect(() => {
    if (!geo.coords || !wanted.current) return
    wanted.current = false
    goTo(geo.coords)
  }, [geo.coords])
  const locate = () => {
    if (geo.coords) goTo(geo.coords)
    else wanted.current = true
    geo.request()
  }

  return (
    <Modal accessibilityLabel={title} animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <View style={{ flex: 1, backgroundColor: c.canvas, paddingTop: insets.top }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.m, minHeight: 52, paddingHorizontal: SPACE.gutter }}>
          <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button">
            <Text style={{ color: c.accent, ...TYPE.row }}>{t('common.cancel')}</Text>
          </Pressable>
          {/* What is under the pin, between the buttons */}
          <View accessible style={{ flex: 1, minWidth: 0, alignItems: 'center' }}>
            <Text numberOfLines={1} style={{ color: c.label, ...TYPE.row, fontWeight: '600' }}>
              {place.name}
            </Text>
            <Text numberOfLines={1} style={{ color: c.secondary, ...TYPE.note }}>
              {place.detail ?? ' '}
            </Text>
          </View>
          <Pressable
            disabled={moving}
            onPress={() => onPick(place)}
            hitSlop={14}
            accessibilityRole="button"
            accessibilityState={{ disabled: moving }}
            style={({ pressed }) => ({ opacity: moving ? 0.4 : pressed ? 0.6 : 1 })}
          >
            <Text style={{ color: c.accent, ...TYPE.row, fontWeight: '600' }}>OK</Text>
          </Pressable>
        </View>
        <View style={{ flex: 1, overflow: 'hidden', backgroundColor: dark ? '#242528' : '#f7f7ef' }}>
          {mapStyle && (
            <Map
              style={{ flex: 1 }}
              mapStyle={mapStyle}
              logo={false}
              compass={false}
              attribution={false}
              touchPitch={false}
              onRegionIsChanging={onMoving}
              onRegionDidChange={onRest}
            >
              <Camera ref={camera} initialViewState={{ center: [from.lon, from.lat], zoom: start ? PLACE_ZOOM : CITY_ZOOM }} />
              <You at={geo.coords} still={false} />
            </Map>
          )}
          <Credits bottom={SPACE.xs + insets.bottom} />
          <Pin lifted={moving} color={c.accent} />
          <RoundButton onPress={locate} label={t('map.showMyLocation')} style={{ position: 'absolute', right: 16, bottom: 16 + insets.bottom }} c={c}>
            <LocationIcon filled={!!geo.coords} size={ICON.m} color={c.accent} style={{ opacity: geo.loading ? 0.5 : 1 }} />
          </RoundButton>
        </View>
      </View>
    </Modal>
  )
}

/** Half the box the pin is drawn in: its tip is the box's middle, and the box is centred on the map */
const HALF = 60

/** The app's own round marker on a short stem; it lifts while the map moves */
function Pin({ lifted, color }: { lifted: boolean; color: string }) {
  const up = useSharedValue(0)
  useEffect(() => {
    up.value = withTiming(lifted ? 1 : 0, { duration: 180 })
  }, [lifted, up])
  const marker = useAnimatedStyle(() => ({ transform: [{ translateY: -10 * up.value }] }))
  const shadow = useAnimatedStyle(() => ({ transform: [{ scale: 1 - 0.4 * up.value }] }))
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: 2 * HALF, height: 2 * HALF }}>
        <Animated.View style={[{ position: 'absolute', left: HALF - 5, top: HALF - 2.5, width: 10, height: 5, borderRadius: 5, backgroundColor: 'rgba(0,0,0,0.25)' }, shadow]} />
        <Animated.View style={[{ position: 'absolute', left: 0, right: 0, bottom: HALF, alignItems: 'center' }, marker]}>
          <View style={{ width: 26, height: 26, borderRadius: 13, borderWidth: 3, borderColor: '#ffffff', backgroundColor: color, elevation: 3 }} />
          <View style={{ width: 3, height: 16, marginTop: -1, borderBottomLeftRadius: 1.5, borderBottomRightRadius: 1.5, backgroundColor: color }} />
        </Animated.View>
      </View>
    </View>
  )
}
