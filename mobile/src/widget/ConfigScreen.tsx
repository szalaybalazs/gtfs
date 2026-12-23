import { useFavorites } from '@gone/shared/favorites'
import { useT } from '@gone/shared/i18n'
import { useState } from 'react'
import { Pressable, ScrollView, StatusBar, View } from 'react-native'
import type { WidgetConfigurationScreenProps } from 'react-native-android-widget'
import { CheckIcon } from '../components/Icons'
import { Text } from '../components/Text'
import RouteBadge from '../components/RouteBadge'
import { RADIUS, SPACE, TYPE, useColors } from '../theme'
import { chosenFor, renderWidget, saveChosen, WIDGET_MAX, type WidgetFavorite } from './taskHandler'

/**
 * The widget's configuration screen (Android opens it when the widget is added, and from its long-press menu): which
 * favourites it shows. Runs on its own, outside the app's navigation.
 */
export function WidgetConfigScreen({ widgetInfo, renderWidget: draw, setResult }: WidgetConfigurationScreenProps) {
  const t = useT()
  const c = useColors()
  const { favorites, tabs } = useFavorites()
  const all = favorites.filter((f): f is WidgetFavorite => f.kind !== 'badges')
  const [chosen, setChosen] = useState(() => chosenFor(widgetInfo.widgetId).filter((id) => all.some((f) => f.id === id)))
  const toggle = (id: string) => setChosen((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : ids.length < WIDGET_MAX ? [...ids, id] : ids))
  const done = async () => {
    saveChosen(widgetInfo.widgetId, chosen)
    try {
      draw(await renderWidget(widgetInfo))
    } catch {
      // The choice is saved; the widget draws itself at its next update
    }
    setResult('ok')
  }
  const tabName = (f: WidgetFavorite) => {
    const tab = tabs.find((x) => x.id === f.tab) ?? tabs[0]
    return tabs.length > 1 ? tab.name || t('home.tab.main') : null
  }
  return (
    <View style={{ flex: 1, backgroundColor: c.canvas, paddingTop: (StatusBar.currentHeight ?? 24) + 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: SPACE.gutter, paddingBottom: SPACE.s }}>
        <Pressable onPress={() => setResult('cancel')} hitSlop={10}>
          <Text style={{ color: c.accent, ...TYPE.row }}>{t('common.cancel')}</Text>
        </Pressable>
        <View style={{ flex: 1 }} />
        <Pressable onPress={() => void done()} hitSlop={10}>
          <Text style={{ color: c.accent, ...TYPE.row, fontWeight: '600' }}>{t('common.done')}</Text>
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={{ paddingHorizontal: SPACE.gutter, paddingBottom: 48, gap: SPACE.s }}>
        <Text style={{ color: c.label, ...TYPE.title, paddingHorizontal: SPACE.xs }}>{t('widget.pick')}</Text>
        <Text style={{ color: c.secondary, ...TYPE.note, paddingHorizontal: SPACE.xs }}>{all.length ? t('widget.pickHint', { n: WIDGET_MAX }) : t('home.empty')}</Text>
        <View style={{ backgroundColor: c.surface, borderRadius: RADIUS.card, overflow: 'hidden' }}>
          {all.map((f, i) => {
            const on = chosen.includes(f.id)
            const routes = f.kind === 'lineStop' ? [f.route] : f.routes.slice(0, 3)
            const tab = tabName(f)
            return (
              <Pressable
                key={f.id}
                onPress={() => toggle(f.id)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                android_ripple={{ color: c.fill }}
                style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.s, minHeight: 56, paddingHorizontal: SPACE.gutter, paddingVertical: SPACE.s, borderTopWidth: i ? 0.5 : 0, borderTopColor: c.separator }}
              >
                <View style={{ flex: 1 }}>
                  <Text numberOfLines={1} style={{ color: c.label, ...TYPE.row }}>
                    {f.kind === 'lineStop' ? f.stopName : f.name}
                  </Text>
                  {tab ? <Text style={{ color: c.secondary, ...TYPE.note }}>{tab}</Text> : null}
                </View>
                <View style={{ flexDirection: 'row', gap: SPACE.xs }}>
                  {routes.map((r) => (
                    <RouteBadge key={r.routeId} route={r} fit />
                  ))}
                </View>
                <View style={{ width: 22 }}>{on && <CheckIcon size={22} color={c.accent} />}</View>
              </Pressable>
            )
          })}
        </View>
      </ScrollView>
    </View>
  )
}
