import type { Meta, StoryObj } from '@storybook/react-vite'
import { DARK_PALETTE, LIGHT_PALETTE } from '@gone/shared/basemapStyle'
import { LIVE_ICON_HTML } from '@gone/shared/realtimeStatus'
import { WalkIcon } from '../components/Icons'

/**
 * The small labels on a journey's map (iOS: MapLabelContent in AppMapView.swift; web and Android: JourneyMap.tsx), as they were and with
 * an even gap round the badge: its corner is 5/24 of its height (2.9), so 3 further out the label's own 6 runs along with it.
 */
const meta: Meta = { title: 'Map / Journey label (gap round the badge)', parameters: { layout: 'fullscreen' } }
export default meta

/** `side`: beside a badge; `text`: beside anything else; `trim`: the walking icon's own empty edges are taken off, so its gap is the text's */
type Gap = { name: string; note: string; y: number; side: number; text: number; trim?: boolean }
const NOW: Gap = { name: 'Before', note: 'badge 5 from the side, 2 from top and bottom', y: 2, side: 5, text: 5 }
const TEXT5: Gap = { name: 'Even 3 pt, text 5', note: 'badge 3 all round, text and icon 5 from the side', y: 3, side: 3, text: 5, trim: true }
const TEXT4: Gap = { name: 'Chosen: text 4', note: 'badge 3 all round, text and icon 4 from the side', y: 3, side: 3, text: 4, trim: true }
/** The icon's drawing begins and ends this far inside its 12 pt box */
const ICON_EDGE = { left: -3.1, right: -2.6 }

type Item = { line?: { name: string; bg: string; fg: string }; text: string; live?: boolean; walk?: boolean; exit?: boolean }
const M2 = { name: 'M2', bg: '#E41F18', fg: '#fff' }
const ITEMS: Item[] = [
  { line: M2, text: '3 min' },
  { line: { name: '61', bg: '#FFD800', fg: '#000' }, text: '13 min' },
  { line: { name: '100E', bg: '#009EE3', fg: '#fff' }, text: '32 min' },
  { text: '12:53', live: true },
  { walk: true, text: '6 min' },
  { exit: true, text: 'Exit A' },
]

/** Sizes in iOS points: badge 14 high with 10 pt type, text 11 pt */
function Label({ item: { line, text, live, walk, exit }, gap, dark }: { item: Item; gap: Gap; dark: boolean }) {
  const bg = exit ? (dark ? '#fff' : '#000') : dark ? '#1c1c1e' : '#fff', fg = exit ? (dark ? '#000' : '#fff') : dark ? '#fff' : '#000'
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, borderRadius: 6, padding: `${gap.y}px ${gap.text}px ${gap.y}px ${line ? gap.side : gap.text}px`, background: bg, color: fg, font: '600 11px/14px system-ui', whiteSpace: 'nowrap' }}>
      {line && <span style={{ height: 14, minWidth: 14, boxSizing: 'border-box', padding: '0 4px', borderRadius: (14 * 5) / 24, background: line.bg, color: line.fg, font: '700 10px/14px system-ui', textAlign: 'center' }}>{line.name}</span>}
      {walk && <WalkIcon data-walk className="h-3 w-3 shrink-0" style={gap.trim ? { marginLeft: ICON_EDGE.left, marginRight: ICON_EDGE.right } : undefined} />}
      {text}
      {live && <span style={{ display: 'flex' }} dangerouslySetInnerHTML={{ __html: LIVE_ICON_HTML }} />}
    </span>
  )
}

/** On the map's own colours, over a line as it lies there */
function Panel({ dark }: { dark: boolean }) {
  const p = dark ? DARK_PALETTE : LIGHT_PALETTE, ink = dark ? '#fff' : '#000'
  return (
    <div style={{ width: 'min(690px, 100vw)', boxSizing: 'border-box', padding: 16, background: p.land, color: ink, font: '500 12px/16px system-ui' }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 16 }}>
        {[NOW, TEXT5, TEXT4].map((gap) => (
          <div key={gap.name}>
            <div style={{ font: '700 15px/20px system-ui' }}>{gap.name}</div>
            <div style={{ minHeight: 64, font: '500 11px/15px system-ui', opacity: 0.6 }}>{gap.note}</div>
            {/* Four times as large, to see the corners */}
            <div style={{ position: 'relative', height: 104, margin: '12px 0 20px', overflow: 'hidden', borderRadius: 12, background: p.street }}>
              <div style={{ position: 'absolute', left: -20, right: -20, top: 46, height: 12, background: M2.bg, transform: 'rotate(8deg)' }} />
              <div style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%) scale(4)', transformOrigin: 'left center' }}>
                <Label item={ITEMS[0]} gap={gap} dark={dark} />
              </div>
            </div>
            {ITEMS.map((item) => (
              <div key={item.text} style={{ position: 'relative', height: 34, display: 'flex', alignItems: 'center', paddingLeft: 14 }}>
                <div style={{ position: 'absolute', left: 0, right: 0, top: 15, height: 4, borderRadius: 2, background: item.line?.bg ?? p.major }} />
                <span style={{ position: 'relative' }}><Label item={item} gap={gap} dark={dark} /></span>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

export const EvenGap: StoryObj = {
  name: 'Before, and an even 3 pt with text at 5 or 4 (chosen)',
  render: () => (
    <div id="labels" style={{ display: 'inline-flex', flexDirection: 'column' }}>
      <Panel dark={false} />
      <Panel dark />
    </div>
  ),
}
