import type { Alert } from '@gone/shared/api'
import { alertBlocks, alertCardMeta, alertsSummary, alertSheetMeta, useAlerts } from '@gone/shared/alerts'
import { alertPageUrl } from '@gone/shared/alertUrl'
import { useT } from '@gone/shared/i18n'
import { useState } from 'react'
import { Linking, Modal, Pressable, ScrollView, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { SPACE, useColors } from '../theme'
import RouteBadge from './RouteBadge'
import Chevron from './Chevron'
import { ChevronIcon, CloseIcon, DangerIcon } from './Icons'

/** One alert as a yellow card; tap opens it (web's AlertCard) */
export function AlertCard({ alert: a, onOpen }: { alert: Alert; onOpen: () => void }) {
  const t = useT()
  const c = useColors()
  return (
    <Pressable
      onPress={onOpen}
      accessibilityRole="button"
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 12,
        borderRadius: 16,
        paddingHorizontal: SPACE.gutter,
        paddingVertical: SPACE.row,
        backgroundColor: c.alert,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      {/* web: a ⚠︎ glyph, text-lg (18 px) */}
      <DangerIcon size={18} color={c.alertText} style={{ marginTop: 2 }} />
      <View style={{ flex: 1, minWidth: 0 }}>
        {a.routes.length > 0 && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginBottom: 4 }}>
            {a.routes.slice(0, 6).map((r) => (
              <RouteBadge key={r.routeId} route={r} fit />
            ))}
          </View>
        )}
        <Text numberOfLines={2} style={{ color: c.alertText, fontSize: 15, fontWeight: '600', lineHeight: 20 }}>
          {a.header}
        </Text>
        <Text style={{ color: c.alertText, opacity: 0.7, fontSize: 13, marginTop: 2 }}>{alertCardMeta(a, t)}</Text>
      </View>
      <Chevron color={c.alertText} />
    </Pressable>
  )
}

/** Opens an alert in the bottom sheet: `open(alert)`, and render `sheet` somewhere on the page */
export function useAlertSheet() {
  const [open, setOpen] = useState<Alert | null>(null)
  const sheet = <AlertSheet alert={open} onClose={() => setOpen(null)} />
  return { open: setOpen, sheet }
}

/**
 * Banner of the service alerts in effect for these lines / stops (nothing when there are none): the ones `shownAlerts`
 * picks, and a row with how many more are ongoing / planned that opens all of them in place (web's Alerts).
 */
export function AlertsBanner({ routeIds, stopIds = [] }: { routeIds: string[]; stopIds?: string[] }) {
  const t = useT()
  const c = useColors()
  const [expanded, setExpanded] = useState(false)
  const query = useAlerts(routeIds, stopIds)
  const { open, sheet } = useAlertSheet()
  const alerts = query.data?.alerts ?? []
  if (alerts.length === 0) return null
  const { ongoing, planned, shown, moreOngoing, morePlanned } = alertsSummary(alerts)
  return (
    <View style={{ gap: 8 }}>
      {(expanded ? [...ongoing, ...planned] : shown).map((a) => (
        <AlertCard key={a.id} alert={a} onOpen={() => open(a)} />
      ))}
      {moreOngoing + morePlanned > 0 && (
        <Pressable
          onPress={() => setExpanded((e) => !e)}
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            borderRadius: 16,
            paddingHorizontal: SPACE.gutter,
            paddingVertical: SPACE.row,
            backgroundColor: c.alert,
            opacity: pressed ? 0.8 : 1,
          })}
        >
          <Text style={{ flex: 1, color: c.alertText, fontSize: 15, fontWeight: '600' }}>
            {expanded
              ? t('alerts.showLess')
              : [moreOngoing > 0 && t('alerts.moreOngoing', { n: moreOngoing }), morePlanned > 0 && t('alerts.morePlanned', { n: morePlanned })].filter(Boolean).join(' · ')}
          </Text>
          {/* web: ChevronIcon h-4 w-4 opacity-50, turned down (up when open) */}
          <ChevronIcon size={16} color={c.alertText} style={{ opacity: 0.5, transform: [{ rotate: expanded ? '-90deg' : '90deg' }] }} />
        </Pressable>
      )}
      {sheet}
    </View>
  )
}

/** An alert's text as a notice: paragraphs with air between them, bullets with a hanging indent (web's AlertDescription) */
export function AlertDescription({ text }: { text: string }) {
  const c = useColors()
  return (
    <View style={{ gap: 14 }}>
      {alertBlocks(text).map((b, i) =>
        b.bullet ? (
          <View key={i} style={{ flexDirection: 'row', gap: 10, paddingLeft: 4 }}>
            <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: c.secondary, marginTop: 11 }} />
            <Text style={{ flex: 1, color: c.label, fontSize: 17, lineHeight: 27 }} selectable>
              {b.text}
            </Text>
          </View>
        ) : (
          <Text key={i} style={{ color: c.label, fontSize: 17, lineHeight: 27 }} selectable>
            {b.text}
          </Text>
        ),
      )}
    </View>
  )
}

/** The change itself in a sheet from the bottom: its lines, title, period and full text, with a link to BKK's page for it */
function AlertSheet({ alert: a, onClose }: { alert: Alert | null; onClose: () => void }) {
  const t = useT()
  const c = useColors()
  const insets = useSafeAreaInsets()
  const url = a ? alertPageUrl(a.url, t.locale) : null
  return (
    <Modal visible={!!a} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <View style={{ flex: 1, justifyContent: 'flex-end' }}>
        <Pressable style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.3)' }} onPress={onClose} accessibilityLabel={t('common.close')} />
        {a && (
          <View style={{ height: '92%', backgroundColor: c.canvas, borderTopLeftRadius: 24, borderTopRightRadius: 24, overflow: 'hidden' }}>
            <View style={{ alignSelf: 'center', width: 40, height: 6, borderRadius: 3, backgroundColor: c.separator, marginTop: 8 }} />
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingHorizontal: SPACE.gutter, paddingTop: 10, paddingBottom: 12, borderBottomWidth: 0.5, borderBottomColor: c.separator }}>
              <View style={{ flex: 1, minWidth: 0 }}>
                {a.routes.length > 0 && (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginBottom: 4 }}>
                    {a.routes.slice(0, 10).map((r) => (
                      <RouteBadge key={r.routeId} route={r} size="lg" fit />
                    ))}
                  </View>
                )}
                <Text style={{ color: c.label, fontSize: 24, fontWeight: '700', lineHeight: 29, marginTop: 8 }}>{a.header}</Text>
                <Text style={{ color: c.secondary, fontSize: 15, marginTop: 4 }}>{alertSheetMeta(a, t)}</Text>
              </View>
              <Pressable
                onPress={onClose}
                accessibilityLabel={t('common.close')}
                hitSlop={8}
                style={({ pressed }) => ({ backgroundColor: c.fill, borderRadius: 999, padding: 8, opacity: pressed ? 0.6 : 1 })}
              >
                <CloseIcon size={20} color={c.label} />
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={{ paddingHorizontal: SPACE.gutter, paddingTop: 16, paddingBottom: insets.bottom + 16 }}>
              <AlertDescription text={a.description || t('alerts.noDetails')} />
              {url && (
                <Pressable onPress={() => void Linking.openURL(url)} style={({ pressed }) => ({ marginTop: 20, alignSelf: 'flex-start', opacity: pressed ? 0.5 : 1 })} accessibilityRole="link">
                  <Text style={{ color: c.accent, fontSize: 17, fontWeight: '600' }}>{t('alerts.openInBrowser')} ↗</Text>
                </Pressable>
              )}
            </ScrollView>
          </View>
        )}
      </View>
    </Modal>
  )
}
