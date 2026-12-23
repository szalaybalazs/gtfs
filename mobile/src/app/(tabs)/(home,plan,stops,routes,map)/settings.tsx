import { requestPinWidget } from 'react-native-android-widget'
import { WIDGET_NAME } from '../../../widget/taskHandler'
import { useAnimateNumbers } from '@gone/shared/animateNumbers'
import { useDeparturesView, type DeparturesView } from '@gone/shared/departuresView'
import { useFavorites } from '@gone/shared/favorites'
import { formatDistance } from '@gone/shared/geo'
import { formatBytes, intlLocale, LANGUAGE_OPTIONS, useLocaleSetting, useT, type LocaleSetting, type MessageKey } from '@gone/shared/i18n'
import { RADII, useNearbyRadius, type Radius } from '@gone/shared/nearbyRadius'
import { useHomeNearby } from '@gone/shared/homeNearby'
import { useShortNames } from '@gone/shared/shortNames'
import { useTabByPlace } from '@gone/shared/tabByPlace'
import { resetSchedule, useSchedule } from '@gone/shared/schedule/store'
import { useShownMarks, type ShownMark } from '@gone/shared/shownMarks'
import { THEME_OPTIONS, useThemeSetting, type Theme } from '@gone/shared/themeSetting'
import * as Clipboard from 'expo-clipboard'
import { router } from 'expo-router'
import { useState, type ComponentType, type ReactNode } from 'react'
import { Alert, Pressable, ScrollView, Switch, View } from 'react-native'
import { Text } from '../../../components/Text'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import Header from '../../../components/Header'
import PickerSheet, { type PickerGroup } from '../../../components/PickerSheet'
import { BUILD, canUseApk } from '../../../lib/apk'
import { checkUpdate, installUpdate } from '../../../lib/update'
import { ICON, RADIUS, SPACE, TYPE, useColors } from '../../../theme'
import Chevron from '../../../components/Chevron'
import { MarkIcon, MoonIcon, SunIcon, SystemThemeIcon, UpDownIcon, type IconProps } from '../../../components/Icons'

// web SettingsPage's theme icons: Mynaui CircleHalf / Sun / Moon, h-5 w-5
const THEME_ICONS: Record<Theme, ComponentType<IconProps>> = { system: SystemThemeIcon, light: SunIcon, dark: MoonIcon }

// BKK's legend markers; Material icons stand in for web's circled glyphs
// web LineMarks Legend: MarkIcon at 1.1em of 20 px (22 px), secondary (secondary/40 when hidden)
const MARKS: { key: ShownMark; label: MessageKey }[] = [
  { key: 'frontDoor', label: 'legend.frontDoor' },
  { key: 'replacement', label: 'legend.replacement' },
  { key: 'lowFloor', label: 'legend.lowFloor' },
  { key: 'demand', label: 'legend.demand' },
  { key: 'circular', label: 'legend.circular' },
  { key: 'bikes', label: 'common.bikes' },
]

/** Settings (web's SettingsPage, plus iOS's default stop group view) */
export default function Settings() {
  const t = useT()
  const c = useColors()
  const insets = useSafeAreaInsets()
  const [theme, setTheme] = useThemeSetting()
  const [language, setLanguage] = useLocaleSetting()
  const [radius, setRadius] = useNearbyRadius()
  const [homeNearby, setHomeNearby] = useHomeNearby()
  const [shortNames, setShortNames] = useShortNames()
  const [tabByPlace, setTabByPlace] = useTabByPlace()
  const [animateNumbers, setAnimateNumbers] = useAnimateNumbers()
  const [view, setView] = useDeparturesView()
  const { shows, toggle } = useShownMarks()
  const { favorites, tabs, clear, exportJson, importJson } = useFavorites()
  const schedule = useSchedule()
  const [update, setUpdate] = useState<'checking' | 'latest' | 'downloading' | 'failed' | null>(null)
  // The newer APK's link, once a check found one
  const [newer, setNewer] = useState<string | null>(null)
  const [picker, setPicker] = useState<PickerGroup | null>(null)
  // Short status under the favourites card ("Copied", "Added 3", …)
  const [favNote, setFavNote] = useState<string | null>(null)

  const copyFavorites = async () => {
    try {
      await Clipboard.setStringAsync(exportJson())
      setFavNote(t('settings.favCopied', { n: favorites.length }))
    } catch {
      // The clipboard refused: nothing was copied, so nothing is claimed
    }
  }
  const askClear = () =>
    Alert.alert(t('common.clear'), t('settings.favouriteCount', { n: favorites.length }), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('common.clear'), style: 'destructive', onPress: clear },
    ])
  const pasteFavorites = async () => {
    const text = await Clipboard.getStringAsync().catch(() => '')
    const added = text.trim() ? importJson(text) : null
    setFavNote(added == null ? t('settings.favInvalid') : added === 0 ? t('settings.favNothing') : t('settings.favAdded', { n: added }))
  }

  const runUpdate = async () => {
    try {
      if (newer) {
        setUpdate('downloading')
        // The link only lasts a few minutes: a fresh one
        const url = await checkUpdate()
        if (url) await installUpdate(url)
        setUpdate(url ? null : 'latest')
        if (!url) setNewer(null)
      } else {
        setUpdate('checking')
        const url = await checkUpdate()
        setNewer(url)
        setUpdate(url ? null : 'latest')
      }
    } catch {
      setUpdate('failed')
    }
  }

  const selectRow = (label: string, value: string, group: Omit<PickerGroup, 'label'>) => (
    <Row label={label} onPress={() => setPicker({ ...group, label })}>
      <Text style={{ color: c.secondary, ...TYPE.row }}>{value}</Text>
      <UpDownIcon size={ICON.s} color={c.secondary} />
    </Row>
  )

  return (
    <View style={{ flex: 1, backgroundColor: c.canvas }}>
      <Header title={t('nav.settings')} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: SPACE.gutter, paddingTop: SPACE.s, paddingBottom: insets.bottom + SPACE.xl, gap: SPACE.section }}>
        <Group title={t('settings.appearance')}>
          <View style={{ flexDirection: 'row', gap: SPACE.xs, padding: SPACE.xs }} accessibilityRole="radiogroup" accessibilityLabel={t('settings.theme')}>
            {THEME_OPTIONS.map((o) => {
              const on = theme === o.value
              const Icon = THEME_ICONS[o.value]
              return (
                <Pressable
                  key={o.value}
                  onPress={() => setTheme(o.value)}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on }}
                  style={({ pressed }) => ({ flex: 1, alignItems: 'center', gap: SPACE.xs, paddingVertical: SPACE.s, borderRadius: RADIUS.control, backgroundColor: on ? c.fill : undefined, opacity: pressed ? 0.6 : 1 })}
                >
                  <Icon size={ICON.m} color={on ? c.accent : c.label} />
                  <Text style={{ color: on ? c.accent : c.label, ...TYPE.body, fontWeight: '500' }}>{t(o.label)}</Text>
                </Pressable>
              )
            })}
          </View>
        </Group>

        <Group title={t('settings.language')}>
          {selectRow(t('settings.language'), t(LANGUAGE_OPTIONS.find((o) => o.value === language)!.label), {
            value: language,
            options: LANGUAGE_OPTIONS.map((o) => ({ value: o.value, title: t(o.label) })),
            onChange: (v) => setLanguage(v as LocaleSetting),
          })}
          <Row label={t('settings.shortNames')} note={t('settings.shortNamesHint')}>
            <Switch value={shortNames} onValueChange={setShortNames} trackColor={{ true: c.accent, false: c.fill }} thumbColor="#ffffff" accessibilityLabel={t('settings.shortNames')} />
          </Row>
        </Group>

        <Group title={t('nav.nearby')}>
          <Row label={t('settings.homeNearby')}>
            <Switch value={homeNearby} onValueChange={setHomeNearby} trackColor={{ true: c.accent, false: c.fill }} thumbColor="#ffffff" accessibilityLabel={t('settings.homeNearby')} />
          </Row>
          {/* Only with tabs to switch between */}
          {tabs.length > 1 && (
            <Row label={t('settings.tabByPlace')} note={t('settings.tabByPlaceHint')}>
              <Switch value={tabByPlace} onValueChange={setTabByPlace} trackColor={{ true: c.accent, false: c.fill }} thumbColor="#ffffff" accessibilityLabel={t('settings.tabByPlace')} />
            </Row>
          )}
          <Row label={t('settings.animateNumbers')}>
            <Switch value={animateNumbers} onValueChange={setAnimateNumbers} trackColor={{ true: c.accent, false: c.fill }} thumbColor="#ffffff" accessibilityLabel={t('settings.animateNumbers')} />
          </Row>
          {/* How far "Nearby stops" looks; wider helps where stops are sparse */}
          {selectRow(t('settings.radius'), formatDistance(radius), {
            value: String(radius),
            options: RADII.map((r) => ({ value: String(r), title: formatDistance(r) })),
            onChange: (v) => setRadius(Number(v) as Radius),
          })}
        </Group>

        {/* iOS's "Stop group view": what a stop group opens with */}
        <Group title={t('card.departures')}>
          {selectRow(t('settings.stopGroupView'), t(view === 'timeline' ? 'departures.viewTime' : 'departures.viewLines'), {
            value: view,
            options: [
              { value: 'lines', title: t('departures.viewLines') },
              { value: 'timeline', title: t('departures.viewTime') },
            ],
            onChange: (v) => setView(v as DeparturesView),
          })}
          {/* Every service change, not only those of the line or stop on screen */}
          <Row label={t('settings.alerts')} onPress={() => router.push('/alerts')}>
            <Chevron />
          </Row>
        </Group>

        <View>
          <Group title={t('settings.favourites')}>
            <Row label={t('settings.favouriteCount', { n: favorites.length })} note={t('settings.storedOnDevice')}>
              <Pressable disabled={favorites.length === 0} onPress={askClear} hitSlop={8}>
                <Text style={{ color: c.late, ...TYPE.row, fontWeight: '500', opacity: favorites.length === 0 ? 0.4 : 1 }}>{t('common.clear')}</Text>
              </Pressable>
            </Row>
            {/* The "Departures" widget (src/widget): Android's own dialog asks where to put it */}
            <Row label={t('fav.addWidget')} onPress={() => void requestPinWidget({ widgetName: WIDGET_NAME }).catch(() => {})}>
              <Chevron />
            </Row>
          </Group>
          {/* Move favourites to another device or browser: copy as JSON there, paste here */}
          <View style={{ flexDirection: 'row', gap: SPACE.s, marginTop: SPACE.s }}>
            <Button label={t('settings.favExport')} onPress={copyFavorites} disabled={favorites.length === 0} />
            <Button label={t('settings.favImport')} onPress={pasteFavorites} />
          </View>
          {favNote && <Text style={{ color: c.secondary, ...TYPE.note, paddingHorizontal: SPACE.xs, paddingTop: SPACE.s }}>{favNote}</Text>}
        </View>

        {/* The offline schedule on this device: its size and when the server built it */}
        <Group title={t('settings.offline')}>
          <Row
            label={schedule.bytes > 0 ? t('settings.offlineSize', { size: formatBytes(schedule.bytes) }) : t(schedule.busy ? 'settings.offlineLoading' : 'settings.offlineNone')}
            note={
              schedule.builtAt
                ? t('settings.offlineUpdated', {
                    date: new Date(schedule.builtAt).toLocaleString(intlLocale(), { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Budapest' }),
                  })
                : undefined
            }
          >
            <Pressable disabled={schedule.busy} onPress={() => void resetSchedule()} hitSlop={8} style={{ flexShrink: 0, maxWidth: '50%' }}>
              <Text style={{ color: c.accent, ...TYPE.row, fontWeight: '500', textAlign: 'right', opacity: schedule.busy ? 0.4 : 1 }}>
                {schedule.busy ? t('settings.offlineLoading') : t('settings.offlineReset')}
              </Text>
            </Pressable>
          </Row>
        </Group>

        {/* Android only: the app updates itself from budapestgone.com/apk (builds made without the password hide it) */}
        {canUseApk && (
          <Group title={t('settings.app')}>
            <Row
              label={t(update === 'checking' ? 'settings.updateChecking' : update === 'downloading' ? 'settings.updateDownloading' : newer ? 'settings.updateInstall' : 'settings.update')}
              note={[BUILD ? t('settings.build', { build: String(BUILD) }) : null, update === 'failed' ? t('settings.updateFailed') : update === 'latest' ? t('settings.updateLatest') : newer ? t('settings.updateAvailable') : null].filter(Boolean).join(' · ') || undefined}
              disabled={update === 'checking' || update === 'downloading'}
              onPress={() => void runUpdate()}
            />
          </Group>
        )}

        <Group title={t('settings.about')}>
          <Text style={{ padding: SPACE.gutter, color: c.secondary, ...TYPE.body }}>{t('settings.aboutText')}</Text>
        </Group>

        <View>
          <Text style={{ color: c.label, ...TYPE.section, paddingHorizontal: SPACE.xs }}>{t('legend.title')}</Text>
          <Text style={{ color: c.secondary, ...TYPE.note, paddingHorizontal: SPACE.xs, paddingVertical: SPACE.s }}>{t('settings.marksHint')}</Text>
          <Card>
            {MARKS.map((m, i) => {
              const on = shows(m.key)
              return (
                <View key={m.key} style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.m, paddingHorizontal: SPACE.gutter, paddingVertical: SPACE.s, borderTopWidth: i ? 0.5 : 0, borderTopColor: c.separator }}>
                  <View style={{ width: 24, alignItems: 'center' }}>
                    <MarkIcon mark={m.key} size={ICON.m} color={c.secondary} style={{ opacity: on ? 1 : 0.4 }} />
                  </View>
                  <Text style={{ flex: 1, color: on ? c.label : c.secondary, ...TYPE.row }}>{t(m.label)}</Text>
                  <Switch value={on} onValueChange={() => toggle(m.key)} trackColor={{ true: c.accent, false: c.fill }} thumbColor="#ffffff" accessibilityLabel={t(m.label)} />
                </View>
              )
            })}
          </Card>
        </View>
      </ScrollView>
      <PickerSheet visible={!!picker} onClose={() => setPicker(null)} groups={picker ? [picker] : []} />
    </View>
  )
}

function Card({ children }: { children: ReactNode }) {
  const c = useColors()
  return <View style={{ backgroundColor: c.surface, borderRadius: RADIUS.card, overflow: 'hidden' }}>{children}</View>
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  const c = useColors()
  return (
    <View>
      <Text style={{ color: c.label, ...TYPE.section, paddingHorizontal: SPACE.xs, paddingBottom: SPACE.s }}>{title}</Text>
      <Card>
        {/* Hairlines between rows */}
        {(Array.isArray(children) ? children : [children]).filter(Boolean).map((child, i) => (
          <View key={i} style={{ borderTopWidth: i ? 0.5 : 0, borderTopColor: c.separator }}>
            {child}
          </View>
        ))}
      </Card>
    </View>
  )
}

/** A card row: label (and a small note) on the left, the control on the right; tappable when given `onPress` */
function Row({ label, note, children, onPress, disabled }: { label: string; note?: string; children?: ReactNode; onPress?: () => void; disabled?: boolean }) {
  const c = useColors()
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress || disabled}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: SPACE.m, minHeight: 50, paddingHorizontal: SPACE.gutter, paddingVertical: SPACE.s, backgroundColor: pressed ? c.fill : undefined, opacity: disabled ? 0.4 : 1 })}
    >
      <View style={{ flex: 1 }}>
        <Text style={{ color: c.label, ...TYPE.row }}>{label}</Text>
        {note && <Text style={{ color: c.secondary, ...TYPE.note }}>{note}</Text>}
      </View>
      {children}
    </Pressable>
  )
}

function Button({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  const c = useColors()
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => ({ flex: 1, alignItems: 'center', paddingVertical: SPACE.m, borderRadius: RADIUS.card, backgroundColor: c.surface, opacity: disabled ? 0.4 : pressed ? 0.6 : 1 })}
    >
      <Text style={{ color: c.accent, ...TYPE.row, fontWeight: '500' }}>{label}</Text>
    </Pressable>
  )
}
