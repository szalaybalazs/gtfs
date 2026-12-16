import { useEffect, useState } from 'react'
import { useActive } from './platform'
import { lastDeparture } from './schedule/engine'
import { splitStops } from './schedule/departures'
import { KEEP_MS, realtimeNow } from './schedule/realtime'
import { scheduleEngine, useSchedule } from './schedule/store'

/**
 * The day's last departure of these lines (all when null) from these stops, when it leaves within two hours; else null. Looked
 * up in the offline schedule every half minute, so only for stops it has.
 */
export function useLastDeparture(stopIds: string[], routeIds: string[] | null = null, enabled = true): Date | null {
  const [last, setLast] = useState<Date | null>(null)
  const { version } = useSchedule()
  const active = useActive()
  const key = JSON.stringify([stopIds, routeIds])
  useEffect(() => {
    if (!enabled || !active) return
    const look = () => {
      const engine = scheduleEngine()
      const split = engine && splitStops(stopIds)
      // With stops of other operators in the group, the schedule can't tell what comes later
      if (!engine || !split?.covered.length || split.rest.length) return setLast(null)
      const { rt } = realtimeNow(split.covered, false, KEEP_MS)
      const found = lastDeparture(engine.data, engine.book, rt, { stopIds: split.covered, routeIds })
      setLast((old) => (old?.getTime() === found?.getTime() ? old : found))
    }
    look()
    const id = setInterval(look, 30_000)
    return () => clearInterval(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, version, enabled, active])
  return enabled ? last : null
}
