import type { RouteRef } from '@gone/shared/api'
import { CATEGORIES, categoryOf, type Category } from '@gone/shared/categories'
import { useT } from '@gone/shared/i18n'
import type { ReactNode } from 'react'
import { View } from 'react-native'
import { Text } from './Text'
import { textOn } from '@gone/shared/lineVariants'
import { useTimetableColours } from '@gone/shared/timetableView'
import { useDark } from '../lib/basemap'
import { SPACE, useColors } from '../theme'
import CategoryIcon from './CategoryIcon'
import LineBadges from './LineBadges'
import { AgeSince } from './VehicleInfoCard'

/** Room the last row leaves for the age. Always kept, so the badges stay put when it comes */
const CORNER = 72

/** A pictogram in its BKK colour; the black ones (metro, night) in the label colour so they show on a dark surface */
export function CategoryPictogram({ category, size = 22 }: { category: Category; size?: number }) {
  const c = useColors()
  return <CategoryIcon category={category} size={size} color={category.color === '#000000' ? c.label : undefined} />
}

/** The kinds of transport among these lines, in BKK's order */
export const categoriesOf = (routes: RouteRef[]) => CATEGORIES.filter((cat) => routes.some((r) => categoryOf(r).key === cat.key))

/**
 * Header card for a stop or stop group: name, direction, lines (web's StopInfoCard).
 * `compact`: a whole group, its kinds of transport as pictograms instead of every badge.
 * While a timetable of its lines is on screen, each badge takes the colour its minutes have there (shared timetableView.ts).
 */
export default function StopInfoCard({
  name,
  headsigns,
  routes,
  note,
  compact,
  updated,
  children,
}: {
  name: string
  headsigns?: string[]
  routes: RouteRef[]
  note?: string
  compact?: boolean
  /** When the real times under it were sent (ms): their age in the corner, as on a trip's card */
  updated?: number | null
  children?: ReactNode
}) {
  const t = useT()
  const c = useColors()
  const variant = useTimetableColours(routes)
  const dark = useDark()
  const painted = (r: RouteRef): RouteRef => {
    const v = variant(r)
    if (!v) return r
    const bg = dark ? v.dark : v.light
    return { ...r, color: bg, textColor: textOn(bg) }
  }
  return (
    <View style={{ backgroundColor: c.surface, borderRadius: 16, padding: SPACE.gutter }}>
      <Text style={{ color: c.label, fontSize: 24, fontWeight: '700', lineHeight: 29 }}>{name}</Text>
      {headsigns && headsigns.length > 0 && (
        <Text style={{ color: c.secondary, fontSize: 15, marginTop: 4 }}>
          {t.rich('common.towards', { to: <Text style={{ color: c.label, fontWeight: '500' }}>{headsigns.join(' / ')}</Text> })}
        </Text>
      )}
      {/* A platform where lines only arrive: say it's a terminus */}
      {headsigns && headsigns.length === 0 && routes.length > 0 && <Text style={{ color: c.secondary, fontSize: 15, marginTop: 4 }}>{t('stop.terminus')}</Text>}
      {note ? <Text style={{ color: c.secondary, fontSize: 13, marginTop: 4 }}>{note}</Text> : null}
      {routes.length > 0 && (
        <View style={{ marginTop: 12 }}>
          {compact ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingRight: CORNER }}>
              {categoriesOf(routes).map((cat) => (
                <CategoryPictogram key={cat.key} category={cat} size={24} />
              ))}
              <Text numberOfLines={1} style={{ flexShrink: 1, color: c.secondary, fontSize: 15, marginLeft: 4 }}>
                {t('stop.lineCount', { n: routes.length })}
              </Text>
            </View>
          ) : (
            // Another stop in the same card (the map's) starts folded again
            <LineBadges key={routes.map((r) => r.routeId).join()} routes={routes.map(painted)} expands corner={CORNER} />
          )}
          {updated != null && (
            <View pointerEvents="none" style={{ position: 'absolute', right: 0, bottom: 0, height: 24, justifyContent: 'center' }}>
              <AgeSince at={updated} />
            </View>
          )}
        </View>
      )}
      {children}
    </View>
  )
}
