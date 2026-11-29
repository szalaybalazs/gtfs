import type { RouteRef } from '@gone/shared/api'
import { CATEGORIES, categoryOf, type Category } from '@gone/shared/categories'
import { useT } from '@gone/shared/i18n'
import { textOn, timetableVariants, variantOf } from '@gone/shared/lineVariants'
import { timetableMixed } from '@gone/shared/timetableGrid'
import type { ReactNode } from 'react'
import { Text, View } from 'react-native'
import { useDark } from '../lib/basemap'
import { SPACE, useColors } from '../theme'
import CategoryIcon from './CategoryIcon'
import RouteBadge from './RouteBadge'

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
 * `recolor`: the timetable view, where each badge takes the colour its minutes have there.
 */
export default function StopInfoCard({
  name,
  headsigns,
  routes,
  note,
  compact,
  recolor,
  children,
}: {
  name: string
  headsigns?: string[]
  routes: RouteRef[]
  note?: string
  compact?: boolean
  recolor?: boolean
  children?: ReactNode
}) {
  const t = useT()
  const c = useColors()
  const dark = useDark()
  const variants = recolor && timetableMixed(routes) ? timetableVariants(routes) : null
  const painted = (r: RouteRef): RouteRef => {
    const v = variants && variantOf(variants, r.shortName)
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
      {compact && routes.length > 0 ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 12 }}>
          {categoriesOf(routes).map((cat) => (
            <CategoryPictogram key={cat.key} category={cat} size={24} />
          ))}
          <Text style={{ color: c.secondary, fontSize: 15, marginLeft: 4 }}>{t('stop.lineCount', { n: routes.length })}</Text>
        </View>
      ) : (
        routes.length > 0 && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 12 }}>
            {routes.map((r) => (
              <RouteBadge key={r.routeId} route={painted(r)} />
            ))}
          </View>
        )
      )}
      {children}
    </View>
  )
}
