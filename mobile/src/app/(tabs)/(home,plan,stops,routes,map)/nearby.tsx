import { RANGES, WIDTHS, type Range, type Width } from '@gone/shared/aimRange'
import { formatDistance } from '@gone/shared/geo'
import { useT } from '@gone/shared/i18n'
import { NEARBY_LINGER_S, NEARBY_ROWS } from '@gone/shared/lookAhead'
import { useNearbyDepartures } from '@gone/shared/nearbyDepartures'
import { useQueryClient } from '@tanstack/react-query'
import { useState, type ComponentType } from 'react'
import { Pressable, View } from 'react-native'
import { Text } from '../../../components/Text'
import AimMap from '../../../components/AimMap'
import Departures from '../../../components/Departures'
import { CompassIcon, LocationIcon, RangeIcon, SnowIcon, type IconProps } from '../../../components/Icons'
import PickerSheet from '../../../components/PickerSheet'
import { Message, Screen, Section } from '../../../components/Screen'
import { useCompass, useHasCompass } from '../../../lib/useCompass'
import { markFresh } from '../../../platform'
import { ICON, RADIUS, SPACE, TYPE, useColors } from '../../../theme'

/**
 * Nearby (from the Stops page): the platforms right around you and what leaves from them next, soonest first (web's NearbyDeparturesPage).
 * With the compass on, the platforms are those you point the phone at, nearest first. Stops come from the stored stops
 * snapshot, departures from the offline schedule.
 */
export default function Nearby() {
  const t = useT()
  const c = useColors()
  const qc = useQueryClient()
  const compass = useCompass()
  // No button on a phone that has no compass (as web)
  const hasCompass = useHasCompass()
  const [menu, setMenu] = useState(false)
  // Which platforms, their departures and the cone: shared nearbyDepartures.ts
  const { range, setRange, width, setWidth, angle, location, here, spots, aiming, toggleAim, pointing, heading, frozen, toggleFreeze, departures, listed, pending, message } = useNearbyDepartures(compass)
  const [refreshing, setRefreshing] = useState(false)
  const refresh = async () => {
    setRefreshing(true)
    markFresh()
    location.request()
    await qc.refetchQueries({ type: 'active' })
    setRefreshing(false)
  }
  const iconButton = (Glyph: ComponentType<IconProps>, label: string, onPress: () => void, on = false) => (
    <Pressable onPress={onPress} hitSlop={6} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: on }} style={({ pressed }) => ({ padding: SPACE.s, opacity: pressed ? 0.5 : 1 })}>
      <Glyph size={ICON.l} color={on ? c.accent : c.label} />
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
            {(hasCompass || aiming) && iconButton(CompassIcon, t(aiming ? 'nearbyDep.stopAim' : 'nearbyDep.aim'), toggleAim, aiming)}
          </View>
        }
      >
        {aiming && compass.failure && (
          <Section>
            <Message>{t(compass.failure === 'denied' ? 'nearbyDep.compassDenied' : 'nearbyDep.noCompass')}</Message>
          </Section>
        )}
        {pointing && here && (
          <View style={{ gap: SPACE.gutter }}>
            <AimMap here={here} spots={spots} heading={heading} range={range} angle={angle} />
            <Pressable
              onPress={toggleFreeze}
              accessibilityRole="button"
              accessibilityState={{ selected: frozen }}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: SPACE.s,
                paddingVertical: SPACE.m,
                borderRadius: RADIUS.pill,
                backgroundColor: frozen ? c.accent : c.fill,
                opacity: pressed ? 0.6 : 1,
              })}
            >
              <SnowIcon size={ICON.m} color={frozen ? '#fff' : c.label} style={{ transform: [{ rotate: frozen ? '90deg' : '0deg' }, { scale: frozen ? 1.1 : 1 }] }} />
              <Text style={{ color: frozen ? '#fff' : c.label, ...TYPE.body, fontWeight: '600' }}>{t(frozen ? 'nearbyDep.unfreeze' : 'nearbyDep.freeze')}</Text>
            </Pressable>
          </View>
        )}
        <Section
          title={t('nearbyDep.title')}
          trailing={
            <Pressable onPress={location.request} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('nearby.update')} style={({ pressed }) => ({ padding: SPACE.xs, opacity: pressed ? 0.5 : 1 })}>
              <LocationIcon filled={!!here} size={ICON.m} color={c.accent} style={{ opacity: location.loading ? 0.5 : 1 }} />
            </Pressable>
          }
        >
          {message ? <Message>{message}</Message> : <Departures departures={listed} isPending={pending} error={departures.isError} onRetry={() => departures.refetch()} show={NEARBY_ROWS} linger={NEARBY_LINGER_S} />}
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
