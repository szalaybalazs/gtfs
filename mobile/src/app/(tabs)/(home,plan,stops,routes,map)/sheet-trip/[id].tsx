import SheetFrame from '../../../../components/SheetFrame'
import { SheetPage } from '../../../../lib/sheet'
import Trip from '../trip/[id]'

/** A vehicle's trip as a sheet over the map (see _layout.tsx) */
export default function SheetTrip() {
  return (
    <SheetPage frame={<SheetFrame />}>
      <Trip />
    </SheetPage>
  )
}
