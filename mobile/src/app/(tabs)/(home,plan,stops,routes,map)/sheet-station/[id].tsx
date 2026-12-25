import SheetFrame from '../../../../components/SheetFrame'
import { SheetPage } from '../../../../lib/sheet'
import Station from '../station/[id]'

/** The stop's page as a sheet over the map (see _layout.tsx): the same page, so nothing is built twice */
export default function SheetStation() {
  return (
    <SheetPage frame={<SheetFrame />}>
      <Station />
    </SheetPage>
  )
}
