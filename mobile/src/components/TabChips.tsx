import type { FavoriteTab } from '@gone/shared/favorites'
import { useT } from '@gone/shared/i18n'
import { Pressable, ScrollView } from 'react-native'
import { Text } from './Text'
import { useColors } from '../theme'
import { PlusIcon } from './Icons'

/** Home's tabs as a row of chips, the selected one filled; `onAdd` puts a "+" chip at the end (the editor) */
export default function TabChips({ tabs, tab, onSelect, onAdd }: { tabs: FavoriteTab[]; tab: string; onSelect: (id: string) => void; onAdd?: () => void }) {
  const t = useT()
  const c = useColors()
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8, paddingHorizontal: 4 }}>
      {tabs.map((x) => {
        const on = x.id === tab
        return (
          <Pressable
            key={x.id}
            onPress={() => onSelect(x.id)}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            style={({ pressed }) => ({ borderRadius: 999, paddingHorizontal: 14, paddingVertical: 7, backgroundColor: on ? c.accent : c.surface, opacity: pressed ? 0.6 : 1 })}
          >
            <Text numberOfLines={1} style={{ color: on ? '#ffffff' : c.label, fontSize: 15, fontWeight: '600', maxWidth: 200 }}>
              {x.name || t('home.tab.main')}
            </Text>
          </Pressable>
        )
      })}
      {onAdd && (
        <Pressable
          onPress={onAdd}
          accessibilityRole="button"
          accessibilityLabel={t('home.tab.new')}
          style={({ pressed }) => ({ borderRadius: 999, paddingHorizontal: 12, justifyContent: 'center', backgroundColor: c.surface, opacity: pressed ? 0.6 : 1 })}
        >
          <PlusIcon size={18} color={c.accent} />
        </Pressable>
      )}
    </ScrollView>
  )
}
