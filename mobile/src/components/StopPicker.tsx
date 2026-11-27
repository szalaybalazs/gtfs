import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import type { Stop } from '@gone/shared/api'
import { useT } from '@gone/shared/i18n'
import { score } from '@gone/shared/search'
import { useState } from 'react'
import { FlatList, Modal, Pressable, Text, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { SPACE, useColors } from '../theme'

const ROW = 44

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
        android_ripple={{ color: c.fill }}
        accessibilityRole="button"
        accessibilityLabel={`${t('picker.from')} ${value.name ?? ''}`}
        style={({ pressed }) => ({
          flex: 1,
          minWidth: 0,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
          borderRadius: 16,
          paddingHorizontal: SPACE.gutter,
          paddingVertical: SPACE.row,
          backgroundColor: pressed ? c.fill : c.surface,
          overflow: 'hidden',
        })}
      >
        <Text style={{ width: 72, color: c.secondary, fontSize: 17 }}>{t('picker.from')}</Text>
        <Text numberOfLines={1} style={{ flex: 1, color: c.label, fontSize: 17, fontWeight: '500' }}>
          {value.name}
        </Text>
        <MaterialIcons name="unfold-more" size={18} color={c.secondary} />
      </Pressable>

      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)} statusBarTranslucent navigationBarTranslucent>
        <View style={{ flex: 1, justifyContent: 'flex-end' }}>
          <Pressable style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.3)' }} onPress={() => setOpen(false)} accessibilityLabel={t('common.close')} />
          <View style={{ maxHeight: '80%', backgroundColor: c.canvas, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingBottom: insets.bottom }}>
            <View style={{ padding: SPACE.gutter, paddingBottom: 8 }}>
              <View style={{ alignSelf: 'center', width: 40, height: 6, borderRadius: 3, backgroundColor: c.separator, marginBottom: 12 }} />
              <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 12 }}>
                <Text style={{ flex: 1, color: c.label, fontSize: 20, fontWeight: '700' }}>{t('picker.from')}</Text>
                <Pressable onPress={() => setOpen(false)} hitSlop={8}>
                  <Text style={{ color: c.accent, fontSize: 17, fontWeight: '500' }}>{t('common.done')}</Text>
                </Pressable>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: c.fill, borderRadius: 10, paddingHorizontal: 8, gap: 6 }}>
                <MaterialIcons name="search" size={18} color={c.secondary} />
                <TextInput
                  value={q}
                  onChangeText={setQ}
                  placeholder={t('search.stops')}
                  placeholderTextColor={c.secondary}
                  autoCorrect={false}
                  style={{ flex: 1, color: c.label, fontSize: 17, paddingVertical: 6 }}
                />
              </View>
            </View>
            <View style={{ marginHorizontal: SPACE.gutter, marginBottom: 16, borderRadius: 16, overflow: 'hidden', backgroundColor: c.surface, flexShrink: 1 }}>
              <FlatList
                data={shown}
                keyExtractor={(s) => s.stopId}
                keyboardShouldPersistTaps="handled"
                getItemLayout={(_, index) => ({ length: ROW, offset: ROW * index, index })}
                initialScrollIndex={!searching && selectedIndex > 3 ? selectedIndex - 3 : undefined}
                ListEmptyComponent={<Text style={{ padding: 24, textAlign: 'center', color: c.secondary }}>{t('search.noStopMatch', { q })}</Text>}
                renderItem={({ item: s, index: i }) => {
                  const selected = s.stopId === value.stopId
                  return (
                    <Pressable
                      onPress={() => {
                        onChange(s.stopId)
                        setOpen(false)
                      }}
                      style={({ pressed }) => ({ height: ROW, flexDirection: 'row', alignItems: 'center', gap: 12, paddingRight: 16, backgroundColor: selected || pressed ? c.fill : undefined })}
                    >
                      {/* The line drawn through the stops, a ring for each */}
                      <View style={{ width: 40, height: ROW, alignItems: 'center', justifyContent: 'center' }}>
                        {!searching && (
                          <View style={{ position: 'absolute', width: 6, top: i === 0 ? ROW / 2 : 0, bottom: i === shown.length - 1 ? ROW / 2 : 0, backgroundColor: color }} />
                        )}
                        <View style={{ width: 10, height: 10, borderRadius: 5, borderWidth: 2, borderColor: color, backgroundColor: c.surface }} />
                      </View>
                      <Text numberOfLines={1} style={{ flex: 1, color: c.label, fontSize: 17, fontWeight: selected ? '600' : '400' }}>
                        {s.name ?? s.stopId}
                      </Text>
                      {selected && <MaterialIcons name="check" size={20} color={c.accent} />}
                    </Pressable>
                  )
                }}
              />
            </View>
          </View>
        </View>
      </Modal>
    </>
  )
}
