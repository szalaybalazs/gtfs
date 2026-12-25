import type { Station } from '@gone/shared/api'
import { comparePlatforms, isTerminusPlatform } from '@gone/shared/categories'
import { formatDistance } from '@gone/shared/geo'
import { useT } from '@gone/shared/i18n'
import { prefetchStation } from '@gone/shared/prefetch'
import { useQueryClient } from '@tanstack/react-query'
import { memo } from 'react'
import { Pressable, View } from 'react-native'
import { Text } from './Text'
import { ICON, RADIUS, ROW, SPACE, TYPE, useColors } from '../theme'
import LineBadges from './LineBadges'
import CategoryIcon from './CategoryIcon'
import { categoriesOf } from './StopInfoCard'
import Chevron from './Chevron'
import { openPage } from '../lib/openPage'

/**
 * A stop group in a list (web's StationRow): the group itself (opens the whole group's departures), with its
 * platforms in a tinted block under it (each "towards …" with its lines; opens that platform).
 */
function StationRow({ station, distance, last }: { station: Station; distance?: number; last?: boolean }) {
  const t = useT()
  const c = useColors()
  const qc = useQueryClient()
  // Arrival-only (terminus) platforms aren't somewhere you'd board, so they aren't listed here
  const stops = (station.stops ?? []).filter((s) => (s.routes ?? []).some(Boolean) && !isTerminusPlatform(s)).sort(comparePlatforms)
  if (stops.length === 0) return null
  const prefetch = () => void prefetchStation(qc, station.stationId)
  const platforms = stops.length > 1
  const routes = station.routes.filter(Boolean)
  return (
    <View style={{ borderBottomWidth: last ? 0 : 0.5, borderBottomColor: c.separator }}>
      <Pressable
        onPressIn={prefetch}
        onPress={() => openPage(`/station/${encodeURIComponent(station.stationId)}`)}
        android_ripple={{ color: c.fill }}
        accessibilityRole="button"
        style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.m, paddingHorizontal: SPACE.gutter, ...ROW }}
      >
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={{ color: c.label, ...TYPE.row, fontWeight: '600' }}>
            {station.name}
            {distance != null && <Text style={{ color: c.secondary, fontWeight: '400' }}>{`  ${formatDistance(distance)}`}</Text>}
          </Text>
          {platforms ? (
            // The lines are listed once, per platform below; the group shows which kinds run here
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, marginTop: SPACE.xs }}>
              {categoriesOf(routes).map((cat) => (
                <CategoryIcon key={cat.key} category={cat} size={ICON.m} />
              ))}
              <Text style={{ color: c.secondary, ...TYPE.note, marginLeft: 2 }}>{t('stations.summary', { dirs: stops.length, lines: routes.length })}</Text>
            </View>
          ) : (
            <View style={{ marginTop: SPACE.xs }}>
              <LineBadges routes={routes} />
            </View>
          )}
        </View>
        {/* » opens the whole group, › (below) one platform */}
        <Chevron double={platforms} />
      </Pressable>
      {platforms && (
        <View style={{ marginHorizontal: SPACE.s, marginBottom: SPACE.s, borderRadius: RADIUS.control, overflow: 'hidden', backgroundColor: c.fill }}>
          {stops.map((stop, i) => (
            <Pressable
              key={stop.stopId}
              onPressIn={prefetch}
              onPress={() => openPage(`/station/${encodeURIComponent(station.stationId)}?from=${encodeURIComponent(stop.stopId)}`)}
              android_ripple={{ color: c.fill }}
              accessibilityRole="button"
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: SPACE.m,
                paddingHorizontal: SPACE.s,
                paddingVertical: SPACE.s,
                borderTopWidth: i ? 0.5 : 0,
                borderTopColor: c.separator,
              }}
            >
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={{ color: c.label, ...TYPE.body, fontWeight: '500' }}>
                  {(stop.headsigns ?? []).length > 0 ? t('common.towards', { to: stop.headsigns!.join(' / ') }) : t('stop.terminus')}
                </Text>
                <View style={{ marginTop: SPACE.xs }}>
                  <LineBadges routes={(stop.routes ?? []).filter((r) => r != null)} />
                </View>
              </View>
              <Chevron />
            </Pressable>
          ))}
        </View>
      )}
    </View>
  )
}

// Re-rendered only when its own stop group or distance changes, not with the list around it
export default memo(StationRow)
