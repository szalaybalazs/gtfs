import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import { useT } from '@gone/shared/i18n'
import { useEffect, useRef } from 'react'
import { Animated, Pressable, View } from 'react-native'
import { useColors } from '../theme'

export type ViewOption<T extends string> = { value: T; icon: keyof typeof MaterialIcons.glyphMap; label: string }

const SIZE = 36

/**
 * The in-section switch (as on web and iOS): plain icons, the chosen one accent-coloured with a dot under it that
 * slides across.
 */
export default function ViewSwitch<T extends string>({ value, options, onChange }: { value: T; options: ViewOption<T>[]; onChange: (v: T) => void }) {
  const c = useColors()
  const index = Math.max(0, options.findIndex((o) => o.value === value))
  const x = useRef(new Animated.Value(index * SIZE)).current
  useEffect(() => {
    Animated.spring(x, { toValue: index * SIZE, useNativeDriver: true, speed: 18, bounciness: 4 }).start()
  }, [index, x])
  return (
    <View accessibilityRole="radiogroup" style={{ flexDirection: 'row' }}>
      {options.map((o) => (
        <Pressable
          key={o.value}
          onPress={() => onChange(o.value)}
          accessibilityRole="radio"
          accessibilityLabel={o.label}
          accessibilityState={{ selected: o.value === value }}
          style={({ pressed }) => ({ width: SIZE, height: SIZE, alignItems: 'center', justifyContent: 'center', borderRadius: SIZE / 2, backgroundColor: pressed ? c.fill : 'transparent' })}
        >
          <MaterialIcons name={o.icon} size={22} color={o.value === value ? c.accent : c.secondary} />
        </Pressable>
      ))}
      <Animated.View
        pointerEvents="none"
        style={{ position: 'absolute', bottom: 0, left: SIZE / 2 - 2, width: 4, height: 4, borderRadius: 2, backgroundColor: c.accent, transform: [{ translateX: x }] }}
      />
    </View>
  )
}

export type PageView = 'departures' | 'timetable'

/** Timetable vs departures (left to right as on iOS) */
export function TimetableSwitch({ value, onChange }: { value: PageView; onChange: (v: PageView) => void }) {
  const t = useT()
  return (
    <ViewSwitch
      value={value}
      onChange={onChange}
      options={[
        { value: 'timetable', icon: 'grid-on', label: t('view.showTimetable') },
        { value: 'departures', icon: 'format-list-bulleted', label: t('view.showDepartures') },
      ]}
    />
  )
}
