import { useT } from '@gone/shared/i18n'
import { useState } from 'react'
import { Modal, Pressable, View } from 'react-native'
import { RADIUS, SPACE, TYPE, useColors } from '../theme'
import { Text, TextInput } from './Text'

/** Asks for a name (a tab's, a place's): a small dialog with one field */
export default function NameDialog({ title, initial, placeholder, onDone, onClose }: { title: string; initial: string; placeholder?: string; onDone: (name: string) => void; onClose: () => void }) {
  const t = useT()
  const c = useColors()
  const [name, setName] = useState(initial)
  const done = () => {
    onDone(name.trim())
    onClose()
  }
  return (
    <Modal transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <Pressable onPress={onClose} style={{ flex: 1, justifyContent: 'center', padding: SPACE.xl, backgroundColor: 'rgba(0,0,0,0.3)' }}>
        <Pressable style={{ borderRadius: RADIUS.sheet, padding: SPACE.gutter, gap: SPACE.m, backgroundColor: c.surface }}>
          <Text style={{ color: c.label, ...TYPE.row, fontWeight: '600' }}>{title}</Text>
          <TextInput
            value={name}
            onChangeText={setName}
            autoFocus
            maxLength={30}
            placeholder={placeholder ?? t('home.tab.name')}
            placeholderTextColor={c.secondary}
            returnKeyType="done"
            onSubmitEditing={done}
            style={{ borderRadius: RADIUS.control, paddingHorizontal: SPACE.m, paddingVertical: SPACE.s, backgroundColor: c.fill, color: c.label, ...TYPE.row }}
          />
          <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: SPACE.xl }}>
            <Pressable onPress={onClose} hitSlop={8}>
              <Text style={{ color: c.accent, ...TYPE.row }}>{t('common.cancel')}</Text>
            </Pressable>
            <Pressable onPress={done} hitSlop={8}>
              <Text style={{ color: c.accent, ...TYPE.row, fontWeight: '600' }}>{t('common.done')}</Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  )
}
