import { useLocalSearchParams } from 'expo-router'
import Station from '../app/(tabs)/(home,plan,stops,routes,map)/station/[id]'
import Trip from '../app/(tabs)/(home,plan,stops,routes,map)/trip/[id]'
import { FrameFirst } from '../lib/sheet'
import { tripPreview } from '../lib/tripPreview'
import SheetFrame from './SheetFrame'
import { StationSkeleton, TripSkeleton } from './Skeleton'

const STATION = (
  <SheetFrame>
    <StationSkeleton rows={2} />
  </SheetFrame>
)

/** The stop's page in a sheet: the same page, so nothing is built twice */
export const SheetStation = () => (
  <FrameFirst frame={STATION}>
    <Station />
  </FrameFirst>
)

/** A trip's */
export function SheetTrip() {
  const { id } = useLocalSearchParams<{ id: string }>()
  return (
    <FrameFirst
      frame={
        <SheetFrame>
          <TripSkeleton preview={tripPreview(id)} rows={3} />
        </SheetFrame>
      }
    >
      <Trip />
    </FrameFirst>
  )
}
