import { splitAlerts, useAlerts, useAllAlerts } from '@gone/shared/alerts'
import type { Alert } from '@gone/shared/api'
import { useT } from '@gone/shared/i18n'
import { useQueryClient } from '@tanstack/react-query'
import { useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { RefreshControl, ScrollView, View } from 'react-native'
import { Text } from '../../../components/Text'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { AlertCard, useAlertSheet } from '../../../components/Alerts'
import Header from '../../../components/Header'
import { Message } from '../../../components/Screen'
import { RADIUS, SPACE, TYPE, useColors } from '../../../theme'

/**
 * Every service change for some lines / stops (`/alerts?routes=a,b&stops=c`), as web's AlertsPage: what's happening now
 * under "Ongoing", then what's coming under "Planned". From Settings, with no line or stop, it lists them all.
 */
export default function Alerts() {
  const t = useT()
  const c = useColors()
  const insets = useSafeAreaInsets()
  const qc = useQueryClient()
  const params = useLocalSearchParams<{ routes?: string; stops?: string }>()
  const list = (v?: string) => (v ?? '').split(',').filter(Boolean).slice(0, 60)
  const routes = list(params.routes)
  const stops = list(params.stops)
  const everything = routes.length + stops.length === 0
  const some = useAlerts(routes, stops)
  const all = useAllAlerts(everything)
  const query = everything ? all : some
  const { open, sheet } = useAlertSheet()
  const { ongoing, planned } = splitAlerts(query.data?.alerts ?? [])
  const [refreshing, setRefreshing] = useState(false)
  const refresh = async () => {
    setRefreshing(true)
    await qc.refetchQueries({ queryKey: ['alerts'], type: 'active' })
    setRefreshing(false)
  }

  const group = (title: string, alerts: Alert[]) => (
    <View>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: SPACE.s, paddingHorizontal: SPACE.xs, paddingBottom: SPACE.s }}>
        <Text style={{ color: c.label, ...TYPE.section }}>{title}</Text>
        <Text style={{ color: c.secondary, ...TYPE.body }}>{alerts.length}</Text>
      </View>
      <View style={{ gap: SPACE.s }}>
        {alerts.map((a) => (
          <AlertCard key={a.id} alert={a} onOpen={() => open(a)} />
        ))}
      </View>
    </View>
  )

  return (
    <View style={{ flex: 1, backgroundColor: c.canvas }}>
      <Header title={t('alerts.title')} />
      <ScrollView
        contentContainerStyle={{ padding: SPACE.gutter, paddingBottom: insets.bottom + SPACE.xl, gap: SPACE.section }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
      >
        {query.isLoading && (
          <View style={{ gap: SPACE.s }}>
            {[0, 1, 2].map((i) => (
              <View key={i} style={{ height: 80, borderRadius: RADIUS.card, backgroundColor: c.surface }} />
            ))}
          </View>
        )}
        {query.isError && ongoing.length + planned.length === 0 && (
          <Message>
            {t('alerts.loadError')}{' '}
            <Text onPress={() => query.refetch()} style={{ color: c.accent, fontWeight: '500' }}>
              {t('common.retry')}
            </Text>
          </Message>
        )}
        {query.isSuccess && ongoing.length + planned.length === 0 && <Message>{t('alerts.none')}</Message>}
        {ongoing.length > 0 && group(t('alerts.sectionOngoing'), ongoing)}
        {planned.length > 0 && group(t('alerts.sectionPlanned'), planned)}
      </ScrollView>
      {sheet}
    </View>
  )
}
