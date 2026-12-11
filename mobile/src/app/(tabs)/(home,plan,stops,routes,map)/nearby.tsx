import { inCone } from '@gone/shared/aim'
import { ANGLES, NEAR, RANGES, WIDTHS, useAimRange, useAimWidth, type Range, type Width } from '@gone/shared/aimRange'
import { distance, formatDistance } from '@gone/shared/geo'
import { useT } from '@gone/shared/i18n'
import { useDepartures } from '@gone/shared/useDepartures'
import { useNearbyStations } from '@gone/shared/useNearbyStops'
import { useQueryClient } from '@tanstack/react-query'
import { useMemo, useState, type ComponentType } from 'react'
import { Pressable, Text, View } from 'react-native'
import AimMap from '../../../components/AimMap'
import Departures from '../../../components/Departures'
import { CompassIcon, LocationIcon, RangeIcon, SnowIcon, type IconProps } from '../../../components/Icons'
import PickerSheet from '../../../components/PickerSheet'
import { Message, Screen, Section } from '../../../components/Screen'
import { useCompass } from '../../../lib/useCompass'
import { markFresh } from '../../../platform'
import { useColors } from '../../../theme'

/**
 * Nearby (from the Stops page): the platforms right around you and what leaves from them next, soonest first (web's NearbyDeparturesPage).
 * With the compass on, the platforms are those you point the phone at, nearest first. Stops come from the stored stops
 * snapshot, departures from the offline schedule.
 */
export default function Nearby() {
  const t = useT()
  const c = useColors()
  const qc = useQueryClient()
  const [range, setRange] = useAimRange()
  const [width, setWidth] = useAimWidth()
  const angle = ANGLES[width]
  const { location, stations } = useNearbyStations(Math.max(range, NEAR) + 100)
  const here = location.coords
  const compass = useCompass()
  const [aiming, setAiming] = useState(false)
  // Frozen: the cone stays where it is, so you can lower the phone and read the list
  const [frozen, setFrozen] = useState<number | null>(null)
  const [menu, setMenu] = useState(false)
  const heading = frozen ?? compass.heading ?? 0
  const pointing = aiming && !compass.failure
  const spots = useMemo(
    () =>
      stations
        .flatMap(({ station }) => station.stops ?? [])
        .flatMap((p) => (p.lat != null && p.lon != null && (p.routes ?? []).some(Boolean) ? [{ stopId: p.stopId, lat: p.lat, lon: p.lon }] : [])),
    [stations],
  )
  const stopIds = useMemo(
    () => (here ? spots.filter((p) => (pointing ? inCone(here, p, heading, range, angle) : distance(here, p) <= NEAR)).map((p) => p.stopId) : []),
    [spots, here, pointing, heading, range, angle],
  )
  const departures = useDepartures(stopIds, { limit: 40, enabled: stopIds.length > 0 })

  // While pointing, the nearest platform first
  const listed = useMemo(() => {
    // Rows kept from the last answer while the next is out may be from stops no longer in range or in the cone
    const wanted = new Set(stopIds)
    const rows = (departures.data?.departures ?? []).filter((d) => wanted.has(d.stopId))
    if (!pointing || !here) return rows
    const far = new Map(spots.map((p) => [p.stopId, distance(here, p)]))
    return [...rows].sort((a, b) => (far.get(a.stopId) ?? Infinity) - (far.get(b.stopId) ?? Infinity) || a.departure.localeCompare(b.departure))
  }, [departures.data, pointing, here, spots, stopIds])

  const toggleAim = () => {
    setFrozen(null)
    setAiming(!aiming)
    if (aiming) compass.stop()
    else void compass.start()
  }
  const [refreshing, setRefreshing] = useState(false)
  const refresh = async () => {
    setRefreshing(true)
    markFresh()
    location.request()
    await qc.refetchQueries({ type: 'active' })
    setRefreshing(false)
  }
  const message = location.error
    ? location.error
    : !here
      ? t('nearby.finding')
      : stopIds.length === 0
        ? pointing
          ? t('nearbyDep.noneAim')
          : t('nearbyDep.none', { n: NEAR })
        : null
  const iconButton = (Glyph: ComponentType<IconProps>, label: string, onPress: () => void, on = false) => (
    <Pressable onPress={onPress} hitSlop={6} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: on }} style={({ pressed }) => ({ padding: 8, opacity: pressed ? 0.5 : 1 })}>
      <Glyph size={24} color={on ? c.accent : c.label} />
    </Pressable>
  )

  return (
    <>
      <Screen
        title={t('tab.nearby')}
        back
        refreshing={refreshing}
        onRefresh={refresh}
        trailing={
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            {/* The cone's settings, only while there is a cone */}
            {pointing && iconButton(RangeIcon, t('nearbyDep.range'), () => setMenu(true))}
            {iconButton(CompassIcon, t(aiming ? 'nearbyDep.stopAim' : 'nearbyDep.aim'), toggleAim, aiming)}
          </View>
        }
      >
        {aiming && compass.failure && (
          <Section>
            <Message>{t(compass.failure === 'denied' ? 'nearbyDep.compassDenied' : 'nearbyDep.noCompass')}</Message>
          </Section>
        )}
        {pointing && here && (
          <View style={{ gap: 10 }}>
            <AimMap here={here} spots={spots} heading={heading} range={range} angle={angle} />
            <Pressable
              onPress={() => setFrozen(frozen == null ? heading : null)}
              accessibilityRole="button"
              accessibilityState={{ selected: frozen != null }}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                paddingVertical: 12,
                borderRadius: 999,
                backgroundColor: frozen != null ? c.accent : c.fill,
                opacity: pressed ? 0.6 : 1,
              })}
            >
              <SnowIcon size={20} color={frozen != null ? '#fff' : c.label} style={{ transform: [{ rotate: frozen != null ? '90deg' : '0deg' }, { scale: frozen != null ? 1.1 : 1 }] }} />
              <Text style={{ color: frozen != null ? '#fff' : c.label, fontSize: 15, fontWeight: '600' }}>{t(frozen != null ? 'nearbyDep.unfreeze' : 'nearbyDep.freeze')}</Text>
            </Pressable>
          </View>
        )}
        <Section
          title={t('nearbyDep.title')}
          trailing={
            <Pressable onPress={location.request} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('nearby.update')} style={({ pressed }) => ({ padding: 4, opacity: pressed ? 0.5 : 1 })}>
              <LocationIcon filled={!!here} size={20} color={c.accent} style={{ opacity: location.loading ? 0.5 : 1 }} />
            </Pressable>
          }
        >
          {message ? <Message>{message}</Message> : <Departures departures={listed} isPending={departures.isPending} error={departures.isError} show={20} />}
        </Section>
      </Screen>
      <PickerSheet
        visible={menu}
        onClose={() => setMenu(false)}
        groups={[
          { label: t('nearbyDep.range'), value: String(range), options: RANGES.map((r) => ({ value: String(r), title: formatDistance(r) })), onChange: (v) => setRange(Number(v) as Range) },
          { label: t('nearbyDep.width'), value: width, options: WIDTHS.map((w) => ({ value: w, title: t(`nearbyDep.width.${w}`) })), onChange: (v) => setWidth(v as Width) },
        ]}
      />
    </>
  )
}
