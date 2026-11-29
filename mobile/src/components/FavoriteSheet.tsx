import { favoriteId, useFavorites, type Favorite, type FavoriteDraft } from '@gone/shared/favorites'
import { useT, type MessageKey } from '@gone/shared/i18n'
import * as Haptics from 'expo-haptics'
import { Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { SPACE, useColors } from '../theme'
import BottomSheet from './BottomSheet'
import { FavoriteCard } from './FavoriteCards'
import { StarIcon } from './Icons'
import RouteBadge from './RouteBadge'

const TITLES: Record<FavoriteDraft['kind'], MessageKey> = {
  line: 'fav.kind.line',
  lineStop: 'fav.kind.lineStop',
  stop: 'fav.kind.stop',
  lines: 'fav.kind.lines',
  station: 'fav.kind.stop',
}

/** How a draft will look on Home: its live card (or a badge for a plain line) */
function Preview({ option }: { option: FavoriteDraft }) {
  if (option.kind === 'line')
    return (
      <View style={{ padding: 12 }}>
        <RouteBadge route={option.route} size="lg" />
      </View>
    )
  const fav = { ...option, id: favoriteId(option) } as Exclude<Favorite, { kind: 'line' }>
  return <FavoriteCard fav={fav} last link={false} />
}

/** The star's bottom sheet (web's FavoriteSheet): what to save, each with a live preview; tap toggles */
export default function FavoriteSheet({ options, onClose }: { options: FavoriteDraft[]; onClose: () => void }) {
  const t = useT()
  const c = useColors()
  const insets = useSafeAreaInsets()
  const { height } = useWindowDimensions()
  const { has, toggle } = useFavorites()
  return (
    <BottomSheet onClose={onClose} style={{ maxHeight: height * 0.85, backgroundColor: c.canvas, borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingTop: 18 }}>
      {(close) => (
        <>
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: SPACE.gutter, marginBottom: 12 }}>
            <Text style={{ flex: 1, color: c.label, fontSize: 20, fontWeight: '700' }}>{t('fav.add')}</Text>
            <Pressable onPress={() => close()} hitSlop={8}>
              <Text style={{ color: c.accent, fontSize: 17, fontWeight: '500' }}>{t('common.done')}</Text>
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={{ paddingHorizontal: SPACE.gutter, paddingBottom: insets.bottom + 16, gap: 12 }}>
            {options.map((option) => {
              const saved = has(favoriteId(option))
              return (
                <Pressable
                  key={favoriteId(option)}
                  onPress={() => {
                    void Haptics.selectionAsync()
                    toggle(option)
                  }}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: saved }}
                  style={({ pressed }) => ({
                    backgroundColor: c.surface,
                    borderRadius: 16,
                    overflow: 'hidden',
                    borderWidth: 2,
                    borderColor: saved ? c.accent : 'transparent',
                    opacity: pressed ? 0.8 : 1,
                  })}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: SPACE.gutter, paddingTop: 12 }}>
                    <Text style={{ flex: 1, color: c.secondary, fontSize: 13, fontWeight: '600', textTransform: 'uppercase' }}>{t(TITLES[option.kind])}</Text>
                    <StarIcon filled={saved} size={16} color={saved ? c.accent : c.secondary} />
                    <Text style={{ color: saved ? c.accent : c.secondary, fontSize: 13, fontWeight: '600', marginLeft: 4 }}>{saved ? t('fav.saved') : t('fav.addShort')}</Text>
                  </View>
                  {/* The preview is just a picture here: taps go to the whole option */}
                  <View pointerEvents="none">
                    <Preview option={option} />
                  </View>
                </Pressable>
              )
            })}
          </ScrollView>
        </>
      )}
    </BottomSheet>
  )
}
