import type { TripDetails } from '@gone/shared/api'
import { useT } from '@gone/shared/i18n'
import { storedTrip } from '@gone/shared/linesAndTrips'
import { planFrom } from '@gone/shared/planner/places'
import { router } from 'expo-router'
import { useMemo } from 'react'
import { Pressable } from 'react-native'
import { ICON, RADIUS, SPACE, useColors } from '../theme'
import { PlanIcon } from './Icons'

/** In a trip page's top bar while the vehicle is under way: on to the planner with it as the start (T-81; iOS: OnBoardButton) */
export default function OnBoardButton({ trip }: { trip: NonNullable<TripDetails['trip']> }) {
  const t = useT()
  const c = useColors()
  // (a replacement run the timetable doesn't have can't be planned from)
  const known = useMemo(() => !!storedTrip({ tripId: trip.tripId, date: trip.serviceDate, routeId: trip.route?.routeId }), [trip.tripId, trip.serviceDate, trip.route?.routeId])
  if (!known || !trip.route) return null
  return (
    <Pressable
      onPress={() => {
        planFrom({ tripId: trip.tripId, serviceDate: trip.serviceDate, route: trip.route!, headsign: trip.headsign ?? trip.stops.at(-1)?.stop.name ?? null })
        router.navigate('/(plan)/plan')
      }}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={t('aboard.whereTo')}
      style={({ pressed }) => ({ padding: SPACE.s, borderRadius: RADIUS.pill, opacity: pressed ? 0.5 : 1 })}
    >
      <PlanIcon size={ICON.m} color={c.label} />
    </Pressable>
  )
}
