import type { Meta, StoryObj } from '@storybook/react-vite'
import type { ReactNode } from 'react'
import { hex } from '@gone/shared/geo'
import type { RouteSummary } from '@gone/shared/api'
import { categoryOf, replacesCategory } from '@gone/shared/categories'
import CategoryIcon from '../components/CategoryIcon'
import { ChevronIcon, PlusIcon } from '../components/Icons'
import { fresh } from './fixtures'

/**
 * Ways to show the favourite lines on the iPhone's Home (owner, 2026-12-25). Now: tiles of one width, five to a row. Each is drawn with four and
 * with eleven lines, between two favourite cards, at the iPhone's sizes (393 wide, 16 round the page and between cards). The service changes are made up.
 */
const meta: Meta = { title: 'iPhone / Favourite lines', parameters: { layout: 'fullscreen' }, globals: { viewport: { value: undefined } } }
export default meta
type Story = StoryObj

const NAMES = ['61', 'M2', 'M4', '4', '6', '56A', '64B', '105', '9', '72', '100E']
const CHANGED = new Set(['M2', '105'])
const lines = (n: number) => {
  const all = fresh().routes.routes.data
  return NAMES.map((name) => all.find((r) => r.shortName === name && !replacesCategory(r))).filter((r): r is RouteSummary => !!r).slice(0, n)
}
const paint = (r: RouteSummary) => ({ background: hex(r.color, '#000'), color: hex(r.textColor, '#fff') })
const Changed = ({ r, className }: { r: RouteSummary; className: string }) =>
  CHANGED.has(r.shortName ?? '') ? (
    <span className={`flex items-center justify-center rounded-full bg-alert text-alert-text ${className}`}>
      <b className="text-[12px] leading-none">!</b>
    </span>
  ) : null

const Card = ({ children, className = 'p-4' }: { children: ReactNode; className?: string }) => <div className={`rounded-[16px] bg-surface ${className}`}>{children}</div>
const Tile = ({ r }: { r: RouteSummary }) => (
  <div className="flex aspect-[2/1] items-center justify-center rounded-[10.4%/20.8%] text-[17px] font-bold" style={paint(r)}>
    {r.shortName}
  </div>
)

/** Tiles of one width, five to a row; a last row that isn't full stays so */
const Now = ({ n }: { n: number }) => (
  <Card>
    <div className="grid grid-cols-5 gap-2">{lines(n).map((r) => <Tile key={r.routeId} r={r} />)}</div>
  </Card>
)
/** The same, and a line with a service change says so on its tile */
const Marked = ({ n }: { n: number }) => (
  <Card>
    <div className="grid grid-cols-5 gap-2">
      {lines(n).map((r) => (
        <div key={r.routeId} className="relative">
          <Tile r={r} />
          <Changed r={r} className="absolute -top-1.5 -right-1.5 h-5 w-5 border-2 border-surface" />
        </div>
      ))}
    </div>
  </Card>
)
/** One row that scrolls sideways, on the page itself: never taller than one line, whatever is saved */
const Strip = ({ n }: { n: number }) => (
  <div className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none]">
    {lines(n).map((r) => (
      <div key={r.routeId} className="relative w-[65px] shrink-0">
        <Tile r={r} />
      </div>
    ))}
    <div className="flex h-[32.5px] w-[65px] shrink-0 items-center justify-center rounded-[7px] bg-surface text-accent">
      <PlusIcon className="h-5 w-5" />
    </div>
  </div>
)
/** By kind: a pictogram, then its lines as small badges. Many lines stay readable */
const ByKind = ({ n }: { n: number }) => {
  const kinds = new Map<string, RouteSummary[]>()
  for (const r of lines(n)) kinds.set(categoryOf(r).key, [...(kinds.get(categoryOf(r).key) ?? []), r])
  return (
    <Card className="space-y-3 p-4">
      {[...kinds.values()].map((list) => (
        <div key={categoryOf(list[0]).key} className="flex items-start gap-3">
          <CategoryIcon category={categoryOf(list[0])} className="h-7 w-7 shrink-0" />
          <div className="flex flex-1 flex-wrap gap-2">
            {list.map((r) => (
              <span key={r.routeId} className="flex h-7 w-14 items-center justify-center rounded-[6px] text-[16px] font-bold" style={paint(r)}>
                {r.shortName}
              </span>
            ))}
          </div>
        </div>
      ))}
    </Card>
  )
}
/** A row each, with where the line goes and what is wrong on it: says the most, takes the most room */
const Rows = ({ n }: { n: number }) => (
  <Card className="divide-y divide-separator overflow-hidden">
    {lines(n).map((r) => (
      <div key={r.routeId} className="flex items-center gap-3 px-4 py-2.5">
        <span className="flex h-7 w-14 shrink-0 items-center justify-center rounded-[6px] text-[16px] font-bold" style={paint(r)}>
          {r.shortName}
        </span>
        <span className="min-w-0 flex-1 truncate text-[15px]">{r.desc ?? r.longName}</span>
        <Changed r={r} className="h-5 w-5" />
        <ChevronIcon className="h-4 w-4 shrink-0 text-secondary/60" />
      </div>
    ))}
  </Card>
)

const Stop = ({ name, to }: { name: string; to: string }) => (
  <Card className="px-4 py-3">
    <p className="text-[17px] font-semibold">{name}</p>
    <p className="text-[13px] text-secondary">{to}</p>
  </Card>
)
const WAYS: { name: string; note: string; of: (p: { n: number }) => ReactNode }[] = [
  { name: 'Now', note: 'Tiles of one width, five to a row', of: Now },
  { name: 'A · Marked tiles', note: 'The same, with a mark on lines that have a service change', of: Marked },
  { name: 'B · One row', note: 'Scrolls sideways, always one line tall, with a plus', of: Strip },
  { name: 'C · By kind', note: 'Smaller badges behind their pictogram', of: ByKind },
  { name: 'D · Rows', note: 'Where each goes, and what is wrong on it', of: Rows },
]
const Home = ({ children }: { children: ReactNode }) => (
  <div className="w-[393px] space-y-4 overflow-hidden rounded-[32px] border border-separator bg-canvas p-4 text-label">
    <Stop name="Széll Kálmán tér" to="towards Örs vezér tere" />
    {children}
    <Stop name="Kálvin tér M" to="towards Városház tér" />
  </div>
)

export const Ways: Story = {
  name: 'Now, and four other ways',
  render: () => (
    <div className="flex min-h-dvh flex-wrap justify-center gap-8 bg-fill p-8">
      {WAYS.map(({ name, note, of: Way }) => (
        <div key={name} className="w-[393px] space-y-4">
          <div className="text-center">
            <p className="text-[17px] font-semibold text-label">{name}</p>
            <p className="text-[13px] text-secondary">{note}</p>
          </div>
          <Home><Way n={4} /></Home>
          <Home><Way n={11} /></Home>
        </div>
      ))}
    </div>
  ),
}
