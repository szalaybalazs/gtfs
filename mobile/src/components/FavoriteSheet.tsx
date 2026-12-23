import { favoriteId, useFavorites, type FavoriteDraft } from '@gone/shared/favorites'
import { useT, type MessageKey } from '@gone/shared/i18n'
import * as Haptics from 'expo-haptics'
import { Pressable, ScrollView, View } from 'react-native'
import { Text } from './Text'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { ICON, RADIUS, SPACE, TYPE, useColors } from '../theme'
import BottomSheet from './BottomSheet'
import { FavoriteCard } from './FavoriteCards'
import { StarIcon } from './Icons'
import RouteBadge from './RouteBadge'

const TITLES: Record<FavoriteDraft['kind'], MessageKey> = {
  line: 'fav.kind.line',
  lineStop: 'fav.kind.lineStop',
  stop: 'fav.kind.platform',
  lines: 'fav.kind.lines',
  station: 'fav.kind.station',
}

/** How a draft will look on Home: its live card (or a badge for a plain line) */
function Preview({ option }: { option: FavoriteDraft }) {
  if (option.kind === 'line')
    return (
      <View style={{ padding: SPACE.m }}>
        <RouteBadge route={option.route} size="lg" />
      </View>
    )
  return <FavoriteCard fav={option} />
}

/** The star's bottom sheet (web's FavoriteSheet): what to save, each with a live preview; tap toggles */
export default function FavoriteSheet({ options, onClose }: { options: FavoriteDraft[]; onClose: () => void }) {
  const t = useT()
  const c = useColors()
  const insets = useSafeAreaInsets()
  const { has, toggle } = useFavorites()
  return (
    <BottomSheet onClose={onClose} title={t('fav.add')}>
      {() => (
          <ScrollView contentContainerStyle={{ paddingHorizontal: SPACE.gutter, paddingBottom: insets.bottom + SPACE.l, gap: SPACE.m }}>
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
                    borderRadius: RADIUS.card,
                    overflow: 'hidden',
                    borderWidth: 2,
                    borderColor: saved ? c.accent : 'transparent',
                    opacity: pressed ? 0.8 : 1,
                  })}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: SPACE.gutter, paddingTop: SPACE.m }}>
                    <Text style={{ flex: 1, color: c.secondary, ...TYPE.note, fontWeight: '600', textTransform: 'uppercase' }}>{t(TITLES[option.kind])}</Text>
                    <StarIcon filled={saved} size={ICON.s} color={saved ? c.accent : c.secondary} />
                    <Text style={{ color: saved ? c.accent : c.secondary, ...TYPE.note, fontWeight: '600', marginLeft: SPACE.xs }}>{saved ? t('fav.saved') : t('fav.addShort')}</Text>
                  </View>
                  {/* The preview is just a picture here: taps go to the whole option */}
                  <View pointerEvents="none">
                    <Preview option={option} />
                  </View>
                </Pressable>
              )
            })}
          </ScrollView>
      )}
    </BottomSheet>
  )
}
