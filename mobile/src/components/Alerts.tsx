import type { Alert } from '@gone/shared/api'
import { alertBlocks, alertCardMeta, alertSheetMeta, splitAlerts, useAlerts } from '@gone/shared/alerts'
import { alertPageUrl } from '@gone/shared/alertUrl'
import { useT } from '@gone/shared/i18n'
import { useState } from 'react'
import { Linking, Pressable, ScrollView, View } from 'react-native'
import { Text } from './Text'
import { ICON, RADIUS, ROW, SPACE, TYPE, useColors } from '../theme'
import BottomSheet from './BottomSheet'
import RouteBadge from './RouteBadge'
import Chevron from './Chevron'
import { ChevronIcon, DangerIcon } from './Icons'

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
        gap: SPACE.m,
        borderRadius: RADIUS.card,
        paddingHorizontal: SPACE.gutter,
        ...ROW,
        backgroundColor: c.alert,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      {/* web: a ⚠︎ glyph, text-lg (18 px) */}
      <DangerIcon size={ICON.s} color={c.alertText} style={{ marginTop: 2 }} />
      <View style={{ flex: 1, minWidth: 0 }}>
        {a.routes.length > 0 && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.xs, marginBottom: SPACE.xs }}>
            {a.routes.slice(0, 6).map((r) => (
              <RouteBadge key={r.routeId} route={r} fit />
            ))}
          </View>
        )}
        <Text numberOfLines={2} style={{ color: c.alertText, ...TYPE.body, fontWeight: '600' }}>
          {a.header}
        </Text>
        <Text style={{ color: c.alertText, opacity: 0.7, ...TYPE.note, marginTop: 2 }}>{alertCardMeta(a, t)}</Text>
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
 * The service changes of these lines / stops as one row, right under the card of what the page is about (nothing when there
 * are none), so the stops and times under it stay where they are. A single one is named and opens at once; more are counted
 * and open in place.
 */
export function AlertsBanner({ routeIds, stopIds = [] }: { routeIds: string[]; stopIds?: string[] }) {
  const t = useT()
  const c = useColors()
  const [expanded, setExpanded] = useState(false)
  const query = useAlerts(routeIds, stopIds)
  const { open, sheet } = useAlertSheet()
  const alerts = query.data?.alerts ?? []
  if (alerts.length === 0) return null
  const { ongoing, planned } = splitAlerts(alerts)
  const only = alerts.length === 1 ? alerts[0] : null
  const both = ongoing.length > 0 && planned.length > 0
  // How many of each kind; no sum beside them (owner, 2026-12-25)
  const counts = only
    ? planned.length > 0 && t('alerts.planned')
    : [ongoing.length > 0 && t('alerts.countOngoing', { n: ongoing.length }), planned.length > 0 && t('alerts.morePlanned', { n: planned.length })].filter(Boolean).join(' · ')
  return (
    <View style={{ gap: SPACE.gutter }}>
      <Pressable
        onPress={() => (only ? open(only) : setExpanded((e) => !e))}
        accessibilityRole="button"
        accessibilityState={only ? undefined : { expanded }}
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: SPACE.s, borderRadius: RADIUS.card, paddingHorizontal: SPACE.gutter, ...ROW, backgroundColor: c.alert, opacity: pressed ? 0.8 : 1 })}
      >
        <DangerIcon size={ICON.m} color={c.alertText} />
        <View style={{ flex: 1 }}>
          <Text numberOfLines={1} style={{ color: c.alertText, ...TYPE.body, fontWeight: '600' }}>
            {only ? only.header : t('alerts.title')}
          </Text>
          {/* (both kinds: beside it they cut the title short) */}
          {both && <Text numberOfLines={1} style={{ color: c.alertText, opacity: 0.7, ...TYPE.note }}>{counts}</Text>}
        </View>
        {counts && !both && <Text style={{ color: c.alertText, opacity: 0.7, ...TYPE.note }}>{counts}</Text>}
        {only ? <Chevron color={c.alertText} /> : <ChevronIcon size={ICON.s} color={c.alertText} style={{ opacity: 0.5, transform: [{ rotate: expanded ? '-90deg' : '90deg' }] }} />}
      </Pressable>
      {expanded && [...ongoing, ...planned].map((a) => <AlertCard key={a.id} alert={a} onOpen={() => open(a)} />)}
      {sheet}
    </View>
  )
}

/** An alert's text as a notice: paragraphs with air between them, bullets with a hanging indent (web's AlertDescription) */
export function AlertDescription({ text }: { text: string }) {
  const c = useColors()
  return (
    <View style={{ gap: SPACE.m }}>
      {alertBlocks(text).map((b, i) =>
        b.bullet ? (
          <View key={i} style={{ flexDirection: 'row', gap: SPACE.s, paddingLeft: SPACE.xs }}>
            <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: c.secondary, marginTop: SPACE.s }} />
            <Text style={{ flex: 1, color: c.label, ...TYPE.row }} selectable>
              {b.text}
            </Text>
          </View>
        ) : (
          <Text key={i} style={{ color: c.label, ...TYPE.row }} selectable>
            {b.text}
          </Text>
        ),
      )}
    </View>
  )
}

/** The change itself in a sheet of the whole height, long or short: its lines, title, period and full text, with a link to BKK's page for it */
function AlertSheet({ alert: a, onClose }: { alert: Alert | null; onClose: () => void }) {
  const t = useT()
  const c = useColors()
  if (!a) return null
  const url = alertPageUrl(a.url, t.locale)
  return (
    <BottomSheet
      onClose={onClose}
      full
      title={
        <>
          {a.routes.length > 0 && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.xs, marginBottom: SPACE.s }}>
              {a.routes.slice(0, 10).map((r) => (
                <RouteBadge key={r.routeId} route={r} fit onCanvas />
              ))}
            </View>
          )}
          <Text style={{ color: c.label, ...TYPE.title }}>{a.header}</Text>
          <Text style={{ color: c.secondary, ...TYPE.note, marginTop: SPACE.xs }}>{alertSheetMeta(a, t)}</Text>
        </>
      }
    >
      {() => (
        <ScrollView contentContainerStyle={{ paddingHorizontal: SPACE.xl, paddingTop: SPACE.xs, paddingBottom: SPACE.l }}>
          <AlertDescription text={a.description || t('alerts.noDetails')} />
          {url && (
            <Pressable onPress={() => void Linking.openURL(url)} style={({ pressed }) => ({ marginTop: SPACE.l, alignSelf: 'flex-start', opacity: pressed ? 0.5 : 1 })} accessibilityRole="link">
              <Text style={{ color: c.accent, ...TYPE.row, fontWeight: '600' }}>{t('alerts.openInBrowser')} ↗</Text>
            </Pressable>
          )}
        </ScrollView>
      )}
    </BottomSheet>
  )
}
