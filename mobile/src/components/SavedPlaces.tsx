import { useT } from '@gone/shared/i18n'
import { HOME, planTo, removePlace, renamePlace, savedPlace, savePlace, useSavedPlaces, type PlanPlace, type SavedPlace } from '@gone/shared/planner/places'
import type { Coords } from '@gone/shared/platform'
import * as Haptics from 'expo-haptics'
import { useState } from 'react'
import { Pressable, View } from 'react-native'
import { ICON, RADIUS, SPACE, TYPE, useColors } from '../theme'
import { HomeIcon, PinIcon, PlusIcon } from './Icons'
import NameDialog from './NameDialog'
import PickerSheet from './PickerSheet'
import PlacePicker from './PlacePicker'
import { Text } from './Text'

/**
 * Home and the places you saved, as pills under the planner's form while there is nowhere to go yet (T-94): a tap plans the way there from where you are, a hold changes one,
 * the plus adds another: its address, then its name. Home asks for its address the first time. iOS: SavedPlaces.swift
 */
export default function SavedPlaces({ here }: { here: Coords | null }) {
  const t = useT()
  const c = useColors()
  const saved = useSavedPlaces()
  /** Whose address is being picked (`id` null: a new one's, named after); `go`: then plan the way there */
  const [asking, setAsking] = useState<{ id: string | null; go: boolean } | null>(null)
  /** A new one's address, or the one being renamed */
  const [naming, setNaming] = useState<{ place: PlanPlace } | { rename: SavedPlace } | null>(null)
  const [options, setOptions] = useState<SavedPlace | null>(null)
  const home = saved.find((s) => s.id === HOME)
  const nameOf = (s: SavedPlace) => (s.id === HOME ? t('place.home') : s.name)

  const pill = (key: string, Glyph: typeof PinIcon, label: string | null, onPress: () => void, of?: SavedPlace) => (
    <Pressable
      key={key}
      onPress={onPress}
      onLongPress={
        of
          ? () => {
              void Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Long_Press).catch(() => {})
              setOptions(of)
            }
          : undefined
      }
      hitSlop={{ top: 6, bottom: 6 }}
      accessibilityRole="button"
      accessibilityLabel={label ?? t('place.add')}
      accessibilityActions={of ? [{ name: 'longpress', label: t('place.options') }] : undefined}
      onAccessibilityAction={of ? () => setOptions(of) : undefined}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, height: 36, borderRadius: RADIUS.pill, paddingHorizontal: SPACE.m, backgroundColor: c.surface, opacity: pressed ? 0.6 : 1 })}
    >
      <Glyph size={ICON.s} color={c.accent} />
      {label && (
        <Text numberOfLines={1} style={{ maxWidth: 180, color: c.label, ...TYPE.body, fontWeight: '500' }}>
          {label}
        </Text>
      )}
    </Pressable>
  )
  return (
    <>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.s }}>
        {!home && pill(HOME, HomeIcon, t('place.setHome'), () => setAsking({ id: HOME, go: true }))}
        {saved.map((s) => pill(s.id, s.id === HOME ? HomeIcon : PinIcon, nameOf(s), () => planTo(s, t('place.home')), s))}
        {pill('add', PlusIcon, null, () => setAsking({ id: null, go: true }))}
      </View>
      {naming && (
        <NameDialog
          title={'place' in naming ? naming.place.name : t('home.tab.rename')}
          placeholder={t('place.name')}
          initial={'place' in naming ? '' : naming.rename.name}
          onClose={() => setNaming(null)}
          onDone={(name) => {
            // (left empty, a new one is called as its address)
            if ('place' in naming) planTo(savePlace(null, name || naming.place.name, naming.place), t('place.home'))
            else if (name) renamePlace(naming.rename.id, name)
          }}
        />
      )}
      {asking && (
        <PlacePicker
          saving
          title={asking.id === HOME ? t('place.home') : ((asking.id && savedPlace(asking.id)?.name) || t('place.add'))}
          here={here}
          chosen={(asking.id && savedPlace(asking.id)?.place) || null}
          onClose={() => setAsking(null)}
          onPick={(end) => {
            if (!end || end === 'here') return
            setAsking(null)
            // (the name's dialog once this sheet is gone)
            if (!asking.id) return void setTimeout(() => setNaming({ place: end }), 350)
            const s = savePlace(asking.id, '', end)
            if (asking.go) planTo(s, t('place.home'))
          }}
        />
      )}
      <PickerSheet
        visible={!!options}
        onClose={() => setOptions(null)}
        groups={
          options
            ? [
                {
                  label: nameOf(options),
                  value: '',
                  options: [
                    { value: 'change', title: t('place.change') },
                    ...(options.id === HOME ? [] : [{ value: 'rename', title: t('home.tab.rename') }]),
                    { value: 'remove', title: t('fav.remove') },
                  ],
                  onChange: (what) => {
                    // (once this sheet is gone: two at a time would share one page)
                    if (what === 'remove') removePlace(options.id)
                    else setTimeout(() => (what === 'rename' ? setNaming({ rename: options }) : setAsking({ id: options.id, go: false })), 350)
                  },
                },
              ]
            : []
        }
      />
    </>
  )
}
