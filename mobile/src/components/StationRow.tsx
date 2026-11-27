import type { Station } from '@gone/shared/api'
import { comparePlatforms, isTerminusPlatform } from '@gone/shared/categories'
import { formatDistance } from '@gone/shared/geo'
import { useT } from '@gone/shared/i18n'
import { Text, View } from 'react-native'
import { SPACE, useColors } from '../theme'
import RouteBadge from './RouteBadge'

/** A stop group in a list: name, distance, and its lines (as web's StationRow, without the platforms for now) */
export default function StationRow({ station, distance, last }: { station: Station; distance?: number; last?: boolean }) {
  const t = useT()
  const c = useColors()
  const stops = (station.stops ?? []).filter((s) => (s.routes ?? []).some(Boolean) && !isTerminusPlatform(s)).sort(comparePlatforms)
  if (stops.length === 0) return null
  return (
    <View style={{ paddingHorizontal: SPACE.gutter, paddingVertical: SPACE.row, borderBottomWidth: last ? 0 : 0.5, borderBottomColor: c.separator }}>
      <Text numberOfLines={1} style={{ color: c.label, fontSize: 17, fontWeight: '600' }}>
        {station.name}
        {distance != null && <Text style={{ color: c.secondary, fontWeight: '400' }}>{`  ${formatDistance(distance)}`}</Text>}
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: 6 }}>
        {station.routes.filter(Boolean).map((route) => (
          <RouteBadge key={route.routeId} route={route} />
        ))}
      </View>
      {stops.length > 1 && (
        <Text style={{ color: c.secondary, fontSize: 13, marginTop: 4 }}>{t('stations.summary', { dirs: stops.length, lines: station.routes.filter(Boolean).length })}</Text>
      )}
    </View>
  )
}
