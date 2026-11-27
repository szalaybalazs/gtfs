import type { ReactNode } from 'react'
import { RefreshControl, ScrollView, Text, View, type ViewStyle } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { SPACE, useColors } from '../theme'

/** A tab's page: large title, scrolling content on the grouped background, pull to refresh */
export function Screen({ title, trailing, children, refreshing, onRefresh }: { title: string; trailing?: ReactNode; children: ReactNode; refreshing?: boolean; onRefresh?: () => void }) {
  const c = useColors()
  const insets = useSafeAreaInsets()
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: c.canvas }}
      contentContainerStyle={{ paddingTop: insets.top + 8, paddingBottom: 32, paddingHorizontal: SPACE.gutter, gap: SPACE.section }}
      refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} progressViewOffset={insets.top} /> : undefined}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4 }}>
        <Text style={{ flex: 1, color: c.label, fontSize: 34, fontWeight: '700' }}>{title}</Text>
        {trailing}
      </View>
      {children}
    </ScrollView>
  )
}

/** A titled group of rows on a rounded card */
export function Section({ title, trailing, children, style }: { title?: string; trailing?: ReactNode; children: ReactNode; style?: ViewStyle }) {
  const c = useColors()
  return (
    <View style={style}>
      {(title || trailing) && (
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4, paddingBottom: 8 }}>
          <Text style={{ flex: 1, color: c.label, fontSize: 20, fontWeight: '700' }}>{title}</Text>
          {trailing}
        </View>
      )}
      <View style={{ backgroundColor: c.surface, borderRadius: 16, overflow: 'hidden' }}>{children}</View>
    </View>
  )
}

export function Message({ children }: { children: ReactNode }) {
  const c = useColors()
  return <Text style={{ padding: 24, textAlign: 'center', color: c.secondary, fontSize: 15 }}>{children}</Text>
}
