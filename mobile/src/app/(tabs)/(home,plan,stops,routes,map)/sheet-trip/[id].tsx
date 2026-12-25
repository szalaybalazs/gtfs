import { useLocalSearchParams } from 'expo-router'
import SheetFrame from '../../../../components/SheetFrame'
import { TripSkeleton } from '../../../../components/Skeleton'
import { SheetPage } from '../../../../lib/sheet'
import { tripPreview } from '../../../../lib/tripPreview'
import Trip from '../trip/[id]'

/** A vehicle's trip as a sheet over the map (see _layout.tsx) */
export default function SheetTrip() {
  const { id } = useLocalSearchParams<{ id: string }>()
  return (
    <SheetPage
      frame={
        <SheetFrame>
          <TripSkeleton preview={tripPreview(id)} rows={3} />
        </SheetFrame>
      }
    >
      <Trip />
    </SheetPage>
  )
}
