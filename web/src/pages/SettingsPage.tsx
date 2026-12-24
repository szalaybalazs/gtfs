import { RADII, useNearbyRadius, type Radius } from '@gone/shared/nearbyRadius'
import { useAnimateNumbers } from '@gone/shared/animateNumbers'
import { formatDistance } from '@gone/shared/geo'
import { CircleHalf, Moon, Sun } from '@mynaui/icons-react'
import type { ReactNode } from 'react'
import Menu from '../components/Menu'
import { ChevronIcon, UpDownIcon } from '../components/Icons'
import { Legend } from '../components/LineMarks'
import { useState } from 'react'
import { Link } from 'react-router'
import NavBar from '../components/NavBar'
import { useDeparturesView, type DeparturesView } from '@gone/shared/departuresView'
import { useFavorites } from '@gone/shared/favorites'
import { useHomeNearby } from '@gone/shared/homeNearby'
import { useShortNames } from '@gone/shared/shortNames'
import { useTabByPlace } from '@gone/shared/tabByPlace'
import { formatBytes, intlLocale, LANGUAGE_OPTIONS, useLocaleSetting, useT } from '@gone/shared/i18n'
import { THEME_OPTIONS } from '@gone/shared/themeSetting'
import { getTheme, setTheme, type Theme } from '../lib/theme'
import { resetSchedule, useSchedule } from '@gone/shared/schedule/store'

const THEME_ICONS: Record<Theme, ReactNode> = {
  system: <CircleHalf className="h-5 w-5" />,
  light: <Sun className="h-5 w-5" />,
  dark: <Moon className="h-5 w-5" />,
}

/** Row of choices in a rounded card, the selected one tinted. */
function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  options: { value: T; label: string; lang?: string; icon?: ReactNode }[]
  onChange: (value: T) => void
}) {
  return (
    <div className="flex gap-1 rounded-card bg-surface p-1" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          lang={o.lang}
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={`flex flex-1 flex-col items-center gap-1 rounded-control py-2 text-body font-medium ${value === o.value ? 'bg-fill text-accent' : ''}`}
        >
          {o.icon}
          {o.label}
        </button>
      ))}
    </div>
  )
}

export default function SettingsPage() {
  const t = useT()
  const [theme, setThemeState] = useState(getTheme)
  const [language, setLanguage] = useLocaleSetting()
  const [radius, setRadius] = useNearbyRadius()
  const [animateNumbers, setAnimateNumbers] = useAnimateNumbers()
  const { favorites, tabs, clear, exportJson, importJson } = useFavorites()
  const [homeNearby, setHomeNearby] = useHomeNearby()
  const [shortNames, setShortNames] = useShortNames()
  const [tabByPlace, setTabByPlace] = useTabByPlace()
  const [view, setView] = useDeparturesView()
  const schedule = useSchedule()
  // Short status under the favourites card ("Copied", "Added 3", …)
  const [favNote, setFavNote] = useState<string | null>(null)
  const copyFavorites = async () => {
    try {
      await navigator.clipboard.writeText(exportJson())
      setFavNote(t('settings.favCopied', { n: favorites.length }))
    } catch {
      // No clipboard access: show it so it can be copied by hand
      window.prompt(t('settings.favCopyManual'), exportJson())
    }
  }
  const pasteFavorites = async () => {
    let text: string | null = null
    try {
      text = await navigator.clipboard.readText()
    } catch {
      // Reading the clipboard isn't allowed everywhere; ask for it instead
    }
    if (!text?.trim().startsWith('{') && !text?.trim().startsWith('[')) text = window.prompt(t('settings.favPastePrompt'))
    if (!text) return
    const added = importJson(text)
    setFavNote(added == null ? t('settings.favInvalid') : added === 0 ? t('settings.favNothing') : t('settings.favAdded', { n: added }))
  }

  return (
    <div className="min-h-dvh">
      <NavBar title={t('nav.settings')} menu />
      <main className="page space-y-section pt-gutter xl:columns-2 xl:gap-5 xl:*:break-inside-avoid pb-[calc(env(safe-area-inset-bottom)+2rem)]">
        <section>
          <h2 className="px-1 pb-heading text-section font-bold">{t('settings.appearance')}</h2>
          <Choice
            label={t('settings.theme')}
            value={theme}
            options={THEME_OPTIONS.map((o) => ({ value: o.value, label: t(o.label), icon: THEME_ICONS[o.value] }))}
            onChange={(value) => {
              setTheme(value)
              setThemeState(value)
            }}
          />
        </section>

        <section>
          <h2 className="px-1 pb-heading text-section font-bold">{t('settings.language')}</h2>
          {/* A dropdown row: current language on the right, the list opens below it */}
          <div className="flex items-center justify-between rounded-card bg-surface py-1 pr-1 pl-4">
            <span className="text-row">{t('settings.language')}</span>
            <Menu
              label={t('settings.language')}
              value={language}
              options={LANGUAGE_OPTIONS.map((o) => ({ value: o.value, title: t(o.label) }))}
              onChange={setLanguage}
              icon={
                <span className="flex items-center gap-1 text-row text-secondary">
                  {t(LANGUAGE_OPTIONS.find((o) => o.value === language)!.label)}
                  <UpDownIcon className="h-4 w-4" />
                </span>
              }
            />
          </div>
          <div className="mt-2 flex items-center justify-between gap-3 rounded-card bg-surface py-3 pr-4 pl-4">
            <div>
              <div className="text-row">{t('settings.shortNames')}</div>
              <div className="text-note text-secondary">{t('settings.shortNamesHint')}</div>
            </div>
            <input type="checkbox" className="h-6 w-11 shrink-0 accent-accent" checked={shortNames} onChange={(e) => setShortNames(e.target.checked)} aria-label={t('settings.shortNames')} />
          </div>
        </section>

        <section>
          <h2 className="px-1 pb-heading text-section font-bold">{t('nav.nearby')}</h2>
          <div className="flex items-center justify-between rounded-card bg-surface py-3 pr-4 pl-4">
            <span className="text-row">{t('settings.animateNumbers')}</span>
            <input type="checkbox" className="h-6 w-11 accent-accent" checked={animateNumbers} onChange={(e) => setAnimateNumbers(e.target.checked)} aria-label={t('settings.animateNumbers')} />
          </div>
          <div className="mt-2 flex items-center justify-between rounded-card bg-surface py-3 pr-4 pl-4">
            <span className="text-row">{t('settings.homeNearby')}</span>
            <input type="checkbox" className="h-6 w-11 accent-accent" checked={homeNearby} onChange={(e) => setHomeNearby(e.target.checked)} aria-label={t('settings.homeNearby')} />
          </div>
          {/* Only with tabs to switch between */}
          {tabs.length > 1 && (
            <div className="mt-2 flex items-center justify-between gap-3 rounded-card bg-surface py-3 pr-4 pl-4">
              <div>
                <div className="text-row">{t('settings.tabByPlace')}</div>
                <div className="text-note text-secondary">{t('settings.tabByPlaceHint')}</div>
              </div>
              <input type="checkbox" className="h-6 w-11 shrink-0 accent-accent" checked={tabByPlace} onChange={(e) => setTabByPlace(e.target.checked)} aria-label={t('settings.tabByPlace')} />
            </div>
          )}
          {/* How far "Nearby stops" looks; wider helps where stops are sparse */}
          <div className="mt-2 flex items-center justify-between rounded-card bg-surface py-1 pr-1 pl-4">
            <span className="text-row">{t('settings.radius')}</span>
            <Menu
              label={t('settings.radius')}
              value={String(radius)}
              options={RADII.map((r) => ({ value: String(r), title: formatDistance(r) }))}
              onChange={(v) => setRadius(Number(v) as Radius)}
              icon={
                <span className="flex items-center gap-1 text-row text-secondary">
                  {formatDistance(radius)}
                  <UpDownIcon className="h-4 w-4" />
                </span>
              }
            />
          </div>
        </section>

        <section>
          <h2 className="px-1 pb-heading text-section font-bold">{t('card.departures')}</h2>
          {/* What a stop group opens with (as iOS and Android); the switch on its page changes the same setting */}
          <div className="flex items-center justify-between rounded-card bg-surface py-1 pr-1 pl-4">
            <span className="text-row">{t('settings.stopGroupView')}</span>
            <Menu<DeparturesView>
              label={t('settings.stopGroupView')}
              value={view}
              options={[
                { value: 'lines', title: t('departures.viewLines') },
                { value: 'timeline', title: t('departures.viewTime') },
              ]}
              onChange={setView}
              icon={
                <span className="flex items-center gap-1 text-row text-secondary">
                  {t(view === 'timeline' ? 'departures.viewTime' : 'departures.viewLines')}
                  <UpDownIcon className="h-4 w-4" />
                </span>
              }
            />
          </div>
          {/* Every service change, not only those of the line or stop on screen */}
          <Link to="/alerts" className="mt-2 flex items-center justify-between rounded-card bg-surface py-3 pr-3 pl-4 hover:bg-fill/60 active:bg-fill">
            <span className="text-row">{t('settings.alerts')}</span>
            <ChevronIcon className="h-4 w-4 shrink-0 text-secondary/60" />
          </Link>
        </section>

        <section>
          <h2 className="px-1 pb-heading text-section font-bold">{t('settings.favourites')}</h2>
          <div className="flex items-center justify-between rounded-card bg-surface px-gutter list-row">
            <span>
              {t('settings.favouriteCount', { n: favorites.length })}
              <span className="block text-note text-secondary">{t('settings.storedLocally')}</span>
            </span>
            <button
              type="button"
              disabled={favorites.length === 0}
              onClick={() => window.confirm(`${t('common.clear')}: ${t('settings.favouriteCount', { n: favorites.length })}`) && clear()}
              className="font-medium text-late disabled:opacity-40"
            >
              {t('common.clear')}
            </button>
          </div>
          {/* Move favourites to another device or browser: copy as JSON there, paste here */}
          <div className="mt-2 grid grid-cols-2 gap-2">
            <button type="button" disabled={favorites.length === 0} onClick={copyFavorites} className="rounded-card bg-surface list-row font-medium text-accent active:opacity-60 disabled:opacity-40">
              {t('settings.favExport')}
            </button>
            <button type="button" onClick={pasteFavorites} className="rounded-card bg-surface list-row font-medium text-accent active:opacity-60">
              {t('settings.favImport')}
            </button>
          </div>
          {favNote && <p className="px-1 pt-2 text-note text-secondary">{favNote}</p>}
        </section>

        <section>
          <h2 className="px-1 pb-heading text-section font-bold">{t('settings.offline')}</h2>
          {/* The offline schedule on this device: its size and when the server built it (no per-operator choice: packs mix them) */}
          <div className="flex items-center justify-between gap-3 rounded-card bg-surface px-gutter list-row">
            <span>
              {schedule.bytes > 0 ? t('settings.offlineSize', { size: formatBytes(schedule.bytes) }) : t(schedule.busy ? 'settings.offlineLoading' : 'settings.offlineNone')}
              {schedule.builtAt && (
                <span className="block text-note text-secondary">
                  {t('settings.offlineUpdated', {
                    date: new Date(schedule.builtAt).toLocaleString(intlLocale(), { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Budapest' }),
                  })}
                </span>
              )}
            </span>
            <button type="button" disabled={schedule.busy} onClick={() => void resetSchedule()} className="shrink-0 font-medium text-accent active:opacity-60 disabled:opacity-40">
              {schedule.busy ? t('settings.offlineLoading') : t('settings.offlineReset')}
            </button>
          </div>
        </section>

        <section>
          <h2 className="px-1 pb-heading text-section font-bold">{t('settings.about')}</h2>
          <p className="rounded-card bg-surface p-gutter text-body text-secondary">{t('settings.aboutText')}</p>
        </section>
        <section>
          <h2 className="px-1 pb-heading text-section font-bold">{t('legend.title')}</h2>
          <p className="px-1 pb-heading text-note text-secondary">{t('settings.marksHint')}</p>
          <Legend />
        </section>
      </main>
    </div>
  )
}
