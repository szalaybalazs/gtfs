import SheetFrame from '../../../../components/SheetFrame'
import { StationSkeleton } from '../../../../components/Skeleton'
import { SheetPage } from '../../../../lib/sheet'
import Station from '../station/[id]'

const FRAME = (
  <SheetFrame>
    <StationSkeleton rows={2} />
  </SheetFrame>
)

/** The stop's page as a sheet over the map (see _layout.tsx): the same page, so nothing is built twice */
export default function SheetStation() {
  return (
    <SheetPage frame={FRAME}>
      <Station />
    </SheetPage>
  )
}
