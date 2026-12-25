import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState, type ReactNode } from 'react'
import { CATEGORIES, categoryOf, compareLines, replacesCategory, type Category } from '@gone/shared/categories'
import { hex } from '@gone/shared/geo'
import { hasSnow, SNOW_PATH, withoutSnow } from '@gone/shared/snow'
import { useT } from '@gone/shared/i18n'
import type { RouteSummary } from '@gone/shared/api'
import CategoryIcon from '../components/CategoryIcon'
import { BusIcon, HomeIcon, MapIcon, PinIcon, PlanIcon, SearchIcon } from '../components/Icons'
import { fresh } from './fixtures'

/**
 * A sketch of the iPhone's Routes page (app/timetable/Views/RoutesView.swift) with a card per kind of transport (owner, 2026-12-25), beside the
 * page as it is. Drawn at the iPhone's own sizes: 16 round the page and in a card, 24 above a heading, 8 between tiles, five to a row.
 */
const meta: Meta = { title: 'iPhone / Routes with cards', parameters: { layout: 'fullscreen' }, globals: { viewport: { value: undefined } } }
export default meta
type Story = StoryObj

type Look = 'now' | 'under' | 'inside'
type Group = { category: Category; lines: RouteSummary[]; replacements: RouteSummary[] }

function groups(): Group[] {
  const all = fresh().routes.routes.data
  const key = (r: RouteSummary) => replacesCategory(r)
  return CATEGORIES.map((category) => ({
    category,
    lines: all.filter((r) => !key(r) && categoryOf(r) === category).sort(compareLines),
    replacements: all.filter((r) => key(r) === category.key).sort(compareLines),
  })).filter((g) => g.lines.length || g.replacements.length)
}

function Tile({ r }: { r: RouteSummary }) {
  const name = r.shortName ?? r.routeId, snow = hasSnow(name), label = snow ? withoutSnow(name) : name
  return (
    <div className="flex aspect-[2/1] items-center justify-center gap-0.5 rounded-[10.4%/20.8%] text-[17px] font-bold" style={{ background: hex(r.color, '#000'), color: hex(r.textColor, '#fff') }}>
      {label}
      {snow && (
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d={SNOW_PATH} />
        </svg>
      )}
    </div>
  )
}
const Tiles = ({ list }: { list: RouteSummary[] }) => (
  <div className="grid grid-cols-5 gap-2">
    {list.map((r) => (
      <Tile key={r.routeId} r={r} />
    ))}
  </div>
)

function Section({ g, look }: { g: Group; look: Look }) {
  const t = useT()
  const heading = (
    <h2 className={`flex items-center gap-2 text-[20px] leading-7 font-bold ${look === 'inside' ? 'pb-3' : 'px-1 pb-2'}`}>
      <CategoryIcon category={g.category} className="h-7 w-7" />
      {t(`category.${g.category.key}`)}
      <span className="text-[15px] font-normal text-secondary">{g.lines.length}</span>
    </h2>
  )
  const tiles = (
    <>
      <Tiles list={g.lines} />
      {g.replacements.length > 0 && (
        <>
          <h3 className={`pt-4 pb-2 text-[15px] font-semibold text-secondary ${look === 'now' ? 'px-1' : ''}`}>
            {t('routes.replacements')} <span className="font-normal">{g.replacements.length}</span>
          </h3>
          <Tiles list={g.replacements} />
        </>
      )}
    </>
  )
  const card = (children: ReactNode) => <div className="rounded-[16px] bg-surface p-4">{children}</div>
  if (look === 'inside') return <section className="pt-4">{card(<>{heading}{tiles}</>)}</section>
  return (
    <section className="pt-6">
      {heading}
      {look === 'under' ? card(tiles) : tiles}
    </section>
  )
}

function Phone({ look, dark = false }: { look: Look; dark?: boolean }) {
  const t = useT()
  const [all] = useState(groups)
  const [picked, setPicked] = useState<Category['key'] | null>(null)
  const tab = (Icon: typeof HomeIcon, label: string, on = false) => (
    <span className={`flex flex-1 flex-col items-center gap-0.5 rounded-full py-1.5 text-[10px] font-medium ${on ? 'bg-fill text-accent' : ''}`}>
      <Icon className="h-6 w-6" />
      {label}
    </span>
  )
  return (
    <div data-theme={dark ? 'dark' : 'light'} className="relative h-[852px] w-[393px] overflow-hidden rounded-[48px] border border-separator bg-canvas text-label shadow-lg">
      <div className="h-full overflow-y-auto px-4 pt-[104px] pb-28 [scrollbar-width:none]">
        <h1 className="px-1 pb-4 text-[34px] leading-[41px] font-bold">{t('nav.routes')}</h1>
        <div className="flex h-10 items-center gap-2 rounded-[12px] bg-fill px-3 text-[17px] text-secondary">
          <SearchIcon className="h-5 w-5" />
          Search lines
        </div>
        <div className="flex flex-wrap gap-2 pt-4 text-[14px] font-medium">
          <button type="button" onClick={() => setPicked(null)} className={`h-7 rounded-full px-3 ${picked ? 'bg-fill' : 'bg-accent text-white'}`}>
            {t('routes.all')}
          </button>
          {all.map(({ category: c }) => (
            <button key={c.key} type="button" onClick={() => setPicked(picked === c.key ? null : c.key)} className={`flex h-7 items-center gap-1.5 rounded-full pr-3 pl-1 ${picked === c.key ? 'bg-accent text-white' : 'bg-fill'}`}>
              <CategoryIcon category={c} className="h-5 w-5" />
              {t(`category.${c.key}`)}
            </button>
          ))}
        </div>
        {all.filter((g) => !picked || g.category.key === picked).map((g) => (
          <Section key={g.category.key} g={g} look={look} />
        ))}
      </div>
      <div className="pointer-events-none absolute inset-x-5 bottom-5 flex rounded-full border border-separator bg-surface/90 p-1 backdrop-blur">
        {tab(HomeIcon, t('nav.home'))}
        {tab(PinIcon, t('tab.stops'))}
        {tab(BusIcon, t('nav.routes'), true)}
        {tab(MapIcon, t('nav.map'))}
        {tab(PlanIcon, t('nav.plan'))}
      </div>
    </div>
  )
}

const Named = ({ name, children }: { name: string; children: ReactNode }) => (
  <figure className="m-0">
    <figcaption className="pb-3 text-center text-[17px] font-semibold">{name}</figcaption>
    {children}
  </figure>
)
const Row = ({ children }: { children: ReactNode }) => <div className="flex min-h-dvh flex-wrap justify-center gap-8 bg-fill p-8">{children}</div>

export const SideBySide: Story = {
  name: 'Now, and two ways with cards',
  render: () => (
    <Row>
      <Named name="Now"><Phone look="now" /></Named>
      <Named name="A · Heading above its card"><Phone look="under" /></Named>
      <Named name="B · Heading inside the card"><Phone look="inside" /></Named>
    </Row>
  ),
}
export const HeadingAbove: Story = { name: 'A · Heading above its card', render: () => <Row><Phone look="under" /></Row> }
export const HeadingInside: Story = { name: 'B · Heading inside the card', render: () => <Row><Phone look="inside" /></Row> }
