import { useT } from '@gone/shared/i18n'
import { useState } from 'react'
import { Modal, Pressable, View } from 'react-native'
import { SPACE, useColors } from '../theme'
import { Text, TextInput } from './Text'

/** Asks for a name (a tab's): a small dialog with one field */
export default function NameDialog({ title, initial, onDone, onClose }: { title: string; initial: string; onDone: (name: string) => void; onClose: () => void }) {
  const t = useT()
  const c = useColors()
  const [name, setName] = useState(initial)
  const done = () => {
    onDone(name.trim())
    onClose()
  }
  return (
    <Modal transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <Pressable onPress={onClose} style={{ flex: 1, justifyContent: 'center', padding: 32, backgroundColor: 'rgba(0,0,0,0.3)' }}>
        <Pressable style={{ borderRadius: 20, padding: SPACE.gutter, gap: 12, backgroundColor: c.surface }}>
          <Text style={{ color: c.label, fontSize: 17, fontWeight: '600' }}>{title}</Text>
          <TextInput
            value={name}
            onChangeText={setName}
            autoFocus
            maxLength={30}
            placeholder={t('home.tab.name')}
            placeholderTextColor={c.secondary}
            returnKeyType="done"
            onSubmitEditing={done}
            style={{ borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: c.fill, color: c.label, fontSize: 17 }}
          />
          <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 24 }}>
            <Pressable onPress={onClose} hitSlop={8}>
              <Text style={{ color: c.accent, fontSize: 17 }}>{t('common.cancel')}</Text>
            </Pressable>
            <Pressable onPress={done} hitSlop={8}>
              <Text style={{ color: c.accent, fontSize: 17, fontWeight: '600' }}>{t('common.done')}</Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  )
}
