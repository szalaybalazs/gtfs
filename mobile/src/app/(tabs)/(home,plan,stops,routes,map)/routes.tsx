import { type RouteSummary } from '@gone/shared/api'
import type { Category } from '@gone/shared/categories'
import { useT } from '@gone/shared/i18n'
import { BEST_MATCHES, linesUrl, useRoutesList } from '@gone/shared/routesList'
import { router } from 'expo-router'
import { useCallback, useMemo, useState } from 'react'
import { FlatList, Pressable, RefreshControl, ScrollView, useWindowDimensions, View } from 'react-native'
import { Text, TextInput } from '../../../components/Text'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import CategoryChips, { type CategoryKey } from '../../../components/CategoryChips'
import CategoryIcon from '../../../components/CategoryIcon'
import { CloseIcon, SearchIcon } from '../../../components/Icons'
import RouteBadge from '../../../components/RouteBadge'
import RouteTile from '../../../components/RouteTile'
import { Message } from '../../../components/Screen'
import { TILE_GAP, tiles } from '../../../lib/tiles'
import { ICON, RADIUS, SPACE, TYPE, useColors } from '../../../theme'

const GAP = TILE_GAP
/** Tiles at least this wide, as many per row as fit (web: minmax(4.5rem, 1fr)) */
const MIN_TILE = 72

type Item =
  | { kind: 'title'; key: string; category?: Category; text: string; count?: number }
  | { kind: 'sub'; key: string; text: string; count: number }
  | { kind: 'row'; key: string; routes: RouteSummary[] }

/**
 * Routes tab (web's RoutesPage): every line in BKK's category order, filter chips, accent-insensitive search with lines you
 * open often first, long-press to pick several and see where they meet.
 */
export default function Routes() {
  const t = useT()
  const c = useColors()
  const insets = useSafeAreaInsets()
  const { width } = useWindowDimensions()
  const [search, setSearch] = useState('')
  const [categoryKey, setCategoryKey] = useState<CategoryKey | null>(null)
  const [selected, setSelected] = useState<RouteSummary[]>([])
  const selecting = selected.length > 0
  const toggle = useCallback(
    (route: RouteSummary) => setSelected((list) => (list.some((r) => r.routeId === route.routeId) ? list.filter((r) => r.routeId !== route.routeId) : [...list, route])),
    [],
  )

  // Every line, cut to the chosen type and the search, and grouped in BKK's order: shared routesList.ts
  const { all: allRoutes, query, pending, error, routes, groups, searching } = useRoutesList(search, categoryKey)

  const inner = width - 2 * SPACE.gutter
  const { cols, width: tileWidth } = tiles(inner, MIN_TILE)

  // The grid as rows of tiles, so the list only draws what is on screen
  const items = useMemo(() => {
    const out: Item[] = []
    const rows = (key: string, list: RouteSummary[]) => {
      for (let i = 0; i < list.length; i += cols) out.push({ kind: 'row', key: `${key}-${i}`, routes: list.slice(i, i + cols) })
    }
    if (searching) {
      if (routes.length) out.push({ kind: 'title', key: 'best', text: t('routes.bestMatches') })
      rows('best', routes.slice(0, BEST_MATCHES))
      return out
    }
    for (const { category: x, routes: list, replacements } of groups) {
      out.push({ kind: 'title', key: x.key, category: x, text: t(`category.${x.key}`), count: list.length })
      rows(x.key, list)
      if (replacements.length) {
        // Pótlóbuszok: blue bus tiles, under the tram/metro lines they stand in for
        out.push({ kind: 'sub', key: `${x.key}-sub`, text: t('routes.replacements'), count: replacements.length })
        rows(`${x.key}-r`, replacements)
      }
    }
    return out
  }, [routes, groups, searching, cols, t])

  const header = (
    <View style={{ paddingTop: insets.top + 8, gap: SPACE.m }}>
      <Text style={{ color: c.label, ...TYPE.page, paddingHorizontal: SPACE.xs, marginBottom: SPACE.l - SPACE.m }}>{t('nav.routes')}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: c.fill, borderRadius: RADIUS.control, paddingHorizontal: SPACE.s, gap: SPACE.xs }}>
        <SearchIcon size={ICON.s} color={c.secondary} />
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder={t('search.placeholder')}
          placeholderTextColor={c.secondary}
          style={{ flex: 1, color: c.label, ...TYPE.row, paddingVertical: SPACE.s }}
          autoCorrect={false}
          returnKeyType="search"
        />
        {search !== '' && (
          <Pressable onPress={() => setSearch('')} hitSlop={8} accessibilityLabel={t('common.clear')}>
            <CloseIcon size={ICON.s} color={c.secondary} />
          </Pressable>
        )}
      </View>
      <CategoryChips routes={allRoutes} value={categoryKey} keep={categoryKey} onChange={setCategoryKey} />
      {error && (
        <Message>
          {t('routes.loadError')}{' '}
          <Text style={{ color: c.accent }} onPress={() => query.refetch()}>
            {t('common.retry')}
          </Text>
        </Message>
      )}
    </View>
  )

  const footer = pending ? (
    // Tile-shaped placeholder: the grid appears in one go when the lines arrive
    <View style={{ paddingTop: SPACE.section, gap: SPACE.m }}>
      <View style={{ width: 128, height: 28, borderRadius: RADIUS.small, backgroundColor: c.fill }} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: GAP }}>
        {Array.from({ length: cols * 4 }, (_, i) => (
          <View key={i} style={{ width: tileWidth, height: tileWidth / 2, borderRadius: (tileWidth * 5) / 48, backgroundColor: c.fill }} />
        ))}
      </View>
    </View>
  ) : routes.length === 0 && !error ? (
    <Message>{t('routes.none')}</Message>
  ) : !selecting && allRoutes.length > 0 ? (
    <Text style={{ paddingTop: SPACE.s, paddingBottom: SPACE.xl, textAlign: 'center', color: c.secondary, ...TYPE.note }}>{t('routes.tip')}</Text>
  ) : undefined

  return (
    <View style={{ flex: 1, backgroundColor: c.canvas }}>
      <FlatList
        data={items}
        keyExtractor={(item) => item.key}
        extraData={selected}
        // The first screen; the rest follows in small steps, so a tap gets through
        initialNumToRender={14}
        maxToRenderPerBatch={6}
        windowSize={9}
        ListHeaderComponent={header}
        ListFooterComponent={footer}
        contentContainerStyle={{ paddingHorizontal: SPACE.gutter, paddingBottom: selecting ? 112 : 32 }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} progressViewOffset={insets.top} />}
        renderItem={({ item }) =>
          item.kind === 'row' ? (
            <View style={{ flexDirection: 'row', gap: GAP, paddingBottom: GAP }}>
              {item.routes.map((r) => (
                <RouteTile
                  key={r.routeId}
                  route={r}
                  width={tileWidth}
                  selecting={selecting}
                  selected={selected.some((s) => s.routeId === r.routeId)}
                  onSelect={toggle}
                  onCanvas
                />
              ))}
            </View>
          ) : item.kind === 'title' ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.s, paddingTop: SPACE.section, paddingBottom: SPACE.s }}>
              {item.category && <CategoryIcon category={item.category} size={ICON.l} />}
              <Text style={{ color: c.label, ...TYPE.section }}>{item.text}</Text>
              {item.count != null && <Text style={{ color: c.secondary, ...TYPE.body }}>{item.count}</Text>}
            </View>
          ) : (
            <Text style={{ color: c.secondary, ...TYPE.body, fontWeight: '600', paddingTop: SPACE.s, paddingBottom: SPACE.s }}>
              {item.text} <Text style={{ fontWeight: '400' }}>{item.count}</Text>
            </Text>
          )
        }
      />

      {selecting && (
        <View
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            flexDirection: 'row',
            alignItems: 'center',
            gap: SPACE.m,
            paddingHorizontal: SPACE.gutter,
            paddingVertical: SPACE.m,
            backgroundColor: c.surface,
            borderTopWidth: 0.5,
            borderTopColor: c.separator,
            elevation: 8,
          }}
        >
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flex: 1 }} contentContainerStyle={{ gap: SPACE.xs, alignItems: 'center' }}>
            {selected.map((r) => (
              <Pressable key={r.routeId} onPress={() => toggle(r)} accessibilityLabel={t('routes.remove', { line: r.shortName ?? r.routeId })}>
                <RouteBadge route={r} fit />
              </Pressable>
            ))}
          </ScrollView>
          <Pressable onPress={() => setSelected([])} hitSlop={8}>
            <Text style={{ color: c.accent, ...TYPE.body, fontWeight: '500' }}>{t('common.clear')}</Text>
          </Pressable>
          <Pressable
            disabled={selected.length < 2}
            onPress={() => router.push(linesUrl(selected.map((r) => r.routeId)))}
            style={({ pressed }) => ({ borderRadius: RADIUS.pill, backgroundColor: c.accent, paddingHorizontal: SPACE.gutter, paddingVertical: SPACE.s, opacity: selected.length < 2 ? 0.4 : pressed ? 0.7 : 1 })}
          >
            <Text style={{ color: '#ffffff', ...TYPE.body, fontWeight: '600' }}>{selected.length < 2 ? t('routes.pickOneMore') : t('lines.title')}</Text>
          </Pressable>
        </View>
      )}
    </View>
  )
}
