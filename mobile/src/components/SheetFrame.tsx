import type { ReactNode } from 'react'
import { View } from 'react-native'
import { SPACE, useColors } from '../theme'
import Header from './Header'

/** What a sheet over the map starts up with, until its own page is made (`SheetPage`): that page's skeleton, in the same places */
export default function SheetFrame({ children }: { children: ReactNode }) {
  const c = useColors()
  return (
    <View style={{ flex: 1, backgroundColor: c.canvas }}>
      <Header />
      <View style={{ paddingHorizontal: SPACE.gutter, paddingTop: SPACE.s, gap: SPACE.gutter }}>{children}</View>
    </View>
  )
}
