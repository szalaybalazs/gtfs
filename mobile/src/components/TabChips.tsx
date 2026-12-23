import type { FavoriteTab } from '@gone/shared/favorites'
import { useT } from '@gone/shared/i18n'
import { useState, type ReactNode } from 'react'
import { Pressable, ScrollView, View } from 'react-native'
import { Text } from './Text'
import { ICON, RADIUS, SPACE, TYPE, useColors } from '../theme'
import { ChevronDownIcon, PlusIcon } from './Icons'
import ReorderList from './ReorderList'

/**
 * Home's tabs as a row of chips, the selected one filled. In edit mode (`edit`, as iOS's HomeTabs): the selected chip
 * opens its options (`onOptions`), a hold on a chip and a drag sideways moves it (`onMove`), and "New tab" ends the row.
 */
export default function TabChips({
  tabs,
  tab,
  onSelect,
  edit,
}: {
  tabs: FavoriteTab[]
  tab: string
  onSelect: (id: string) => void
  edit?: { onOptions: () => void; onMove: (id: string, before: string | null) => void; onAdd: () => void }
}) {
  const t = useT()
  const c = useColors()
  const [dragging, setDragging] = useState(false)
  const chip = (x: FavoriteTab): ReactNode => {
    const on = x.id === tab
    const options = on && !!edit
    return (
      <Pressable
        key={x.id}
        onPress={() => (options ? edit.onOptions() : onSelect(x.id))}
        accessibilityRole={options ? 'button' : 'tab'}
        accessibilityState={{ selected: on }}
        accessibilityHint={options ? t('home.tab.options') : undefined}
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, borderRadius: RADIUS.pill, paddingHorizontal: SPACE.m, paddingVertical: SPACE.s, backgroundColor: on ? c.accent : c.surface, opacity: pressed ? 0.6 : 1 })}
      >
        <Text numberOfLines={1} style={{ color: on ? '#ffffff' : c.label, ...TYPE.body, fontWeight: '600', maxWidth: 200 }}>
          {x.name || t('home.tab.main')}
        </Text>
        {options && <ChevronDownIcon size={ICON.s} color="#ffffff" />}
      </Pressable>
    )
  }
  return (
    <ScrollView horizontal scrollEnabled={!dragging} showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: SPACE.s, paddingHorizontal: SPACE.xs, alignItems: 'center' }}>
      {edit && tabs.length > 1 ? <ReorderList horizontal items={tabs} onMove={edit.onMove} onDragging={setDragging} render={chip} /> : tabs.map(chip)}
      {edit && (
        <Pressable
          onPress={edit.onAdd}
          accessibilityRole="button"
          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, borderRadius: RADIUS.pill, paddingHorizontal: SPACE.m, paddingVertical: SPACE.s, backgroundColor: c.surface, opacity: pressed ? 0.6 : 1 })}
        >
          <Text numberOfLines={1} style={{ color: c.label, ...TYPE.body, fontWeight: '600' }}>
            {t('home.tab.new')}
          </Text>
          <PlusIcon size={ICON.s} color={c.label} />
        </Pressable>
      )}
    </ScrollView>
  )
}
