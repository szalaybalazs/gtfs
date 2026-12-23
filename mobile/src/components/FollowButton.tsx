import type { TripDetails } from '@gone/shared/api'
import { useT } from '@gone/shared/i18n'
import { useState } from 'react'
import { Alert, Linking, Pressable } from 'react-native'
import { canFollow, tripFollow, useFollowed } from '../lib/tripFollow'
import { ICON, RADIUS, SPACE, useColors } from '../theme'
import { FollowIcon } from './Icons'
import PickerSheet from './PickerSheet'

/** Puts the trip in a notification that counts down (iOS: on the lock screen); once there, picks the stop to get off at or stops it */
export default function FollowButton({ trip, from, to }: { trip: NonNullable<TripDetails['trip']>; from: string | null; to: string | null }) {
  const t = useT()
  const c = useColors()
  const followed = useFollowed()
  const [open, setOpen] = useState(false)
  if (!tripFollow.available) return null
  const on = followed?.tripId === trip.tripId && followed.serviceDate === trip.serviceDate
  if (!on && !canFollow(trip, from, to)) return null
  const start = async () => {
    if ((await tripFollow.start(trip, trip.serviceDate, from, to)) !== 'refused') return
    Alert.alert(t('follow.refused'), undefined, [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('nav.settings'), onPress: () => void Linking.openSettings() },
    ])
  }
  const boarding = trip.stops.findIndex((s) => s.stop.stopId === from)
  const ahead = open ? trip.stops.filter((s, i) => i > Math.max(0, boarding) && Date.parse(s.arrival) > Date.now()) : []
  return (
    <>
      <Pressable
        onPress={() => (on ? setOpen(true) : void start().catch(() => {}))}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={t(on ? 'follow.following' : 'follow.start')}
        style={({ pressed }) => ({ padding: SPACE.s, borderRadius: RADIUS.pill, backgroundColor: on ? c.accent : undefined, opacity: pressed ? 0.5 : 1 })}
      >
        <FollowIcon size={ICON.m} color={on ? '#ffffff' : c.label} />
      </Pressable>
      <PickerSheet
        visible={open && on}
        onClose={() => setOpen(false)}
        groups={[
          { value: '', options: [{ value: 'stop', title: t('follow.stop') }], onChange: () => tripFollow.stop() },
          {
            label: t('follow.getOffAt'),
            value: followed?.to ?? trip.stops.at(-1)!.stop.stopId,
            options: ahead.map((s) => ({ value: s.stop.stopId, title: s.stop.name ?? s.stop.stopId })),
            onChange: (id) => tripFollow.getOffAt(id, trip),
          },
        ]}
      />
    </>
  )
}
