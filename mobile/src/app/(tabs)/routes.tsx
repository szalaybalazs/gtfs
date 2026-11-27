import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import { gql, ROUTES_QUERY, type RouteSummary, type RoutesPage as RoutesData } from '@gone/shared/api'
import { CATEGORIES, categoryOf, replacesCategory, type Category } from '@gone/shared/categories'
import { useT } from '@gone/shared/i18n'
import { score } from '@gone/shared/search'
import { rank } from '@gone/shared/usage'
import { useQuery } from '@tanstack/react-query'
import { router } from 'expo-router'
import { useMemo, useState } from 'react'
import { FlatList, Pressable, RefreshControl, ScrollView, Text, TextInput, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import CategoryChips, { type CategoryKey } from '../../components/CategoryChips'
import CategoryIcon from '../../components/CategoryIcon'
import RouteBadge from '../../components/RouteBadge'
import RouteTile from '../../components/RouteTile'
import { Message } from '../../components/Screen'
import { SPACE, useColors } from '../../theme'

const GAP = 8
/** Tiles at least this wide, as many per row as fit (web: minmax(4.5rem, 1fr)) */
const MIN_TILE = 72

type Item =
  | { kind: 'title'; key: string; category?: Category; text: string; count?: number }
  | { kind: 'sub'; key: string; text: string; count: number }
  | { kind: 'row'; key: string; routes: RouteSummary[] }

/** Several lines (long-press) → their shared stops */
const linesUrl = (routeIds: string[]) => `/lines?ids=${routeIds.map(encodeURIComponent).join(',')}`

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
  const category = CATEGORIES.find((x) => x.key === categoryKey) ?? null
  const [selected, setSelected] = useState<RouteSummary[]>([])
  const selecting = selected.length > 0
  const toggle = (route: RouteSummary) =>
    setSelected((list) => (list.some((r) => r.routeId === route.routeId) ? list.filter((r) => r.routeId !== route.routeId) : [...list, route]))

  // Every line in one request (a few hundred small rows), so the page renders once instead of growing page by page
  const query = useQuery({
    queryKey: ['routes', 'all'],
    queryFn: () => gql<RoutesData>(ROUTES_QUERY, { limit: 1000, page: 0 }),
    staleTime: 60 * 60_000,
  })
  const allRoutes = useMemo(() => query.data?.routes.data ?? [], [query.data])

  const routes = useMemo(() => {
    // Replacement buses count as part of the tram / metro they replace
    const inCategory = allRoutes.filter((r) => !category || (replacesCategory(r) ?? categoryOf(r).key) === category.key)
    if (!search.trim()) return inCategory
    return rank(inCategory, search, (r) => [r.shortName ?? '', r.desc ?? '', r.longName ?? ''], (r) => `route:${r.routeId}`, score)
  }, [allRoutes, search, category])

  const inner = width - 2 * SPACE.gutter
  const cols = Math.max(1, Math.floor((inner + GAP) / (MIN_TILE + GAP)))
  const tileWidth = (inner - GAP * (cols - 1)) / cols

  // The grid as rows of tiles, so the list only draws what is on screen
  const items = useMemo(() => {
    const out: Item[] = []
    const rows = (key: string, list: RouteSummary[]) => {
      for (let i = 0; i < list.length; i += cols) out.push({ kind: 'row', key: `${key}-${i}`, routes: list.slice(i, i + cols) })
    }
    if (search.trim()) {
      if (routes.length) out.push({ kind: 'title', key: 'best', text: t('routes.bestMatches') })
      rows('best', routes.slice(0, 40))
      return out
    }
    // Grouped in BKK's order: metro, tram, trolleybus, bus, night, boat, other
    for (const x of CATEGORIES) {
      const list = routes.filter((r) => categoryOf(r).key === x.key && !replacesCategory(r))
      const replacements = routes.filter((r) => replacesCategory(r) === x.key)
      if (list.length + replacements.length === 0) continue
      out.push({ kind: 'title', key: x.key, category: x, text: t(`category.${x.key}`), count: list.length })
      rows(x.key, list)
      if (replacements.length) {
        // Pótlóbuszok: blue bus tiles, under the tram/metro lines they stand in for
        out.push({ kind: 'sub', key: `${x.key}-sub`, text: t('routes.replacements'), count: replacements.length })
        rows(`${x.key}-r`, replacements)
      }
    }
    return out
  }, [routes, search, cols, t])

  const header = (
    <View style={{ paddingTop: insets.top + 8, gap: 12 }}>
      <Text style={{ color: c.label, fontSize: 34, fontWeight: '700', paddingHorizontal: 4 }}>{t('nav.routes')}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: c.fill, borderRadius: 10, paddingHorizontal: 10, gap: 6 }}>
        <MaterialIcons name="search" size={20} color={c.secondary} />
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder={t('search.placeholder')}
          placeholderTextColor={c.secondary}
          style={{ flex: 1, color: c.label, fontSize: 17, paddingVertical: 8 }}
          autoCorrect={false}
          returnKeyType="search"
        />
        {search !== '' && (
          <Pressable onPress={() => setSearch('')} hitSlop={8} accessibilityLabel={t('common.clear')}>
            <MaterialIcons name="cancel" size={18} color={c.secondary} />
          </Pressable>
        )}
      </View>
      <CategoryChips routes={allRoutes} value={categoryKey} keep={categoryKey} onChange={setCategoryKey} />
      {query.isError && (
        <Message>
          {t('routes.loadError')}{' '}
          <Text style={{ color: c.accent }} onPress={() => query.refetch()}>
            {t('common.retry')}
          </Text>
        </Message>
      )}
    </View>
  )

  const footer = query.isPending ? (
    // Tile-shaped placeholder: the grid appears in one go when the lines arrive
    <View style={{ paddingTop: SPACE.section, gap: 12 }}>
      <View style={{ width: 128, height: 28, borderRadius: 6, backgroundColor: c.fill }} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: GAP }}>
        {Array.from({ length: cols * 4 }, (_, i) => (
          <View key={i} style={{ width: tileWidth, height: tileWidth / 2, borderRadius: 10, backgroundColor: c.fill }} />
        ))}
      </View>
    </View>
  ) : routes.length === 0 && !query.isError ? (
    <Message>{t('routes.none')}</Message>
  ) : !selecting && allRoutes.length > 0 ? (
    <Text style={{ paddingTop: 8, paddingBottom: 24, textAlign: 'center', color: c.secondary, fontSize: 13 }}>{t('routes.tip')}</Text>
  ) : undefined

  return (
    <View style={{ flex: 1, backgroundColor: c.canvas }}>
      <FlatList
        data={items}
        keyExtractor={(item) => item.key}
        extraData={selected}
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
                  onSelect={() => toggle(r)}
                />
              ))}
            </View>
          ) : item.kind === 'title' ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: SPACE.section, paddingBottom: 8 }}>
              {item.category && <CategoryIcon category={item.category} size={28} />}
              <Text style={{ color: c.label, fontSize: 20, fontWeight: '700' }}>{item.text}</Text>
              {item.count != null && <Text style={{ color: c.secondary, fontSize: 15 }}>{item.count}</Text>}
            </View>
          ) : (
            <Text style={{ color: c.secondary, fontSize: 15, fontWeight: '600', paddingTop: 8, paddingBottom: 8 }}>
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
            gap: 12,
            paddingHorizontal: SPACE.gutter,
            paddingVertical: 12,
            backgroundColor: c.surface,
            borderTopWidth: 0.5,
            borderTopColor: c.separator,
            elevation: 8,
          }}
        >
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flex: 1 }} contentContainerStyle={{ gap: 6, alignItems: 'center' }}>
            {selected.map((r) => (
              <Pressable key={r.routeId} onPress={() => toggle(r)} accessibilityLabel={t('routes.remove', { line: r.shortName ?? r.routeId })}>
                <RouteBadge route={r} fit />
              </Pressable>
            ))}
          </ScrollView>
          <Pressable onPress={() => setSelected([])} hitSlop={8}>
            <Text style={{ color: c.accent, fontSize: 15, fontWeight: '500' }}>{t('common.clear')}</Text>
          </Pressable>
          <Pressable
            disabled={selected.length < 2}
            onPress={() => router.push(linesUrl(selected.map((r) => r.routeId)))}
            style={({ pressed }) => ({ borderRadius: 999, backgroundColor: c.accent, paddingHorizontal: SPACE.gutter, paddingVertical: 8, opacity: selected.length < 2 ? 0.4 : pressed ? 0.7 : 1 })}
          >
            <Text style={{ color: '#ffffff', fontSize: 15, fontWeight: '600' }}>{selected.length < 2 ? t('routes.pickOneMore') : t('lines.title')}</Text>
          </Pressable>
        </View>
      )}
    </View>
  )
}
