import type { Stop } from '@gone/shared/api'
import { useT } from '@gone/shared/i18n'
import { score } from '@gone/shared/search'
import { useState } from 'react'
import { FlatList, Pressable, View } from 'react-native'
import { Text, TextInput } from './Text'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { ICON, RADIUS, ROW, SPACE, TOUCH, TYPE, useColors } from '../theme'
import BottomSheet from './BottomSheet'
import { CheckIcon, SearchIcon, UpDownIcon } from './Icons'

/**
 * The "From" row of a line page (web's StopPicker): opens a sheet listing the direction's stops on the line colour, with
 * search; the chosen one is ticked and scrolled into view.
 */
export default function StopPicker({ stops, value, color, onChange }: { stops: Stop[]; value: Stop; color: string; onChange: (stopId: string) => void }) {
  const t = useT()
  const c = useColors()
  const insets = useSafeAreaInsets()
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const searching = q.trim() !== ''
  const shown = searching ? stops.filter((s) => score(q, s.name ?? '') > 0) : stops
  const selectedIndex = shown.findIndex((s) => s.stopId === value.stopId)

  return (
    <>
      <Pressable
        onPress={() => {
          setQ('')
          setOpen(true)
        }}
        accessibilityRole="button"
        accessibilityLabel={`${t('picker.from')} ${value.name ?? ''}`}
        style={({ pressed }) => ({
          flex: 1,
          minWidth: 0,
          flexDirection: 'row',
          alignItems: 'center',
          gap: SPACE.m,
          borderRadius: RADIUS.card,
          paddingHorizontal: SPACE.gutter,
          ...ROW,
          backgroundColor: pressed ? c.fill : c.surface,
          overflow: 'hidden',
        })}
      >
        <Text style={{ width: 72, color: c.secondary, ...TYPE.row }}>{t('picker.from')}</Text>
        <Text numberOfLines={1} style={{ flex: 1, color: c.label, ...TYPE.row, fontWeight: '500' }}>
          {value.name}
        </Text>
        <UpDownIcon size={ICON.s} color={c.secondary} />
      </Pressable>

      {open && (
        <BottomSheet onClose={() => setOpen(false)} title={t('picker.from')}>
          {(close) => (
            <>
            <View style={{ paddingHorizontal: SPACE.gutter, paddingBottom: SPACE.s }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: c.fill, borderRadius: RADIUS.control, paddingHorizontal: SPACE.s, gap: SPACE.xs }}>
                <SearchIcon size={ICON.s} color={c.secondary} />
                <TextInput
                  value={q}
                  onChangeText={setQ}
                  placeholder={t('search.stops')}
                  placeholderTextColor={c.secondary}
                  autoCorrect={false}
                  style={{ flex: 1, color: c.label, ...TYPE.row, paddingVertical: SPACE.xs }}
                />
              </View>
            </View>
            <View style={{ marginHorizontal: SPACE.gutter, marginBottom: insets.bottom + SPACE.gutter, borderRadius: RADIUS.card, overflow: 'hidden', backgroundColor: c.surface, flexShrink: 1 }}>
              <FlatList
                data={shown}
                // A loop line can call at a stop twice
                keyExtractor={(s, i) => `${s.stopId}-${i}`}
                keyboardShouldPersistTaps="handled"
                getItemLayout={(_, index) => ({ length: TOUCH, offset: TOUCH * index, index })}
                initialScrollIndex={!searching && selectedIndex > 3 ? selectedIndex - 3 : undefined}
                ListEmptyComponent={<Text style={{ padding: SPACE.xl, textAlign: 'center', color: c.secondary }}>{t('search.noStopMatch', { q })}</Text>}
                renderItem={({ item: s, index: i }) => {
                  const selected = s.stopId === value.stopId
                  return (
                    <Pressable
                      onPress={() => {
                        onChange(s.stopId)
                        close()
                      }}
                      style={({ pressed }) => ({ height: TOUCH, flexDirection: 'row', alignItems: 'center', gap: SPACE.m, paddingRight: SPACE.l, backgroundColor: selected || pressed ? c.fill : undefined })}
                    >
                      {/* The line drawn through the stops, a ring for each */}
                      <View style={{ width: 40, height: TOUCH, alignItems: 'center', justifyContent: 'center' }}>
                        {!searching && (
                          <View style={{ position: 'absolute', width: 6, top: i === 0 ? TOUCH / 2 : 0, bottom: i === shown.length - 1 ? TOUCH / 2 : 0, backgroundColor: color }} />
                        )}
                        <View style={{ width: 10, height: 10, borderRadius: 5, borderWidth: 2, borderColor: color, backgroundColor: c.surface }} />
                      </View>
                      <Text numberOfLines={1} style={{ flex: 1, color: c.label, ...TYPE.row, fontWeight: selected ? '600' : '400' }}>
                        {s.name ?? s.stopId}
                      </Text>
                      {selected && <CheckIcon size={ICON.m} color={c.accent} />}
                    </Pressable>
                  )
                }}
              />
            </View>
            </>
          )}
        </BottomSheet>
      )}
    </>
  )
}
