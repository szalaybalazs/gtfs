import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'

/**
 * A vehicle with no line (nothing assigned): 5 candidate markers next to the current one, with a switch for the symbol on
 * them, on light and dark basemap colours. Pick one; it then goes into lib/mapIcons.ts (web) and the iOS map.
 */
const meta: Meta = { title: 'Map / Unassigned vehicle (variants)', parameters: { layout: 'fullscreen' } }
export default meta

type Variant = { key: string; name: string; note: string; size: number; disc: string; ink: string; arrow: string }

const VARIANTS: Variant[] = [
  { key: 'now', name: 'Current', note: 'Brown-grey disc', size: 28, disc: 'background:#7a6a58;border:2px solid #fff', ink: '#fff', arrow: '#7a6a58' },
  { key: 'a', name: 'A · Hollow', note: 'White disc, grey ring', size: 28, disc: 'background:#fff;border:3px solid #8e8e93', ink: '#636366', arrow: '#8e8e93' },
  { key: 'b', name: 'B · Neutral grey', note: 'Plain grey, white ring', size: 28, disc: 'background:#8e8e93;border:2px solid #fff', ink: '#fff', arrow: '#8e8e93' },
  { key: 'c', name: 'C · Quiet', note: 'Smaller and see-through', size: 22, disc: 'background:rgb(142 142 147/.6);border:1.5px solid rgb(255 255 255/.8)', ink: '#fff', arrow: 'rgb(142 142 147/.6)' },
  { key: 'd', name: 'D · Slate', note: 'Dark slate, white ring', size: 28, disc: 'background:#475569;border:2px solid #fff', ink: '#fff', arrow: '#475569' },
  { key: 'e', name: 'E · Dashed', note: 'Pale disc, dashed ring', size: 28, disc: 'background:#f2f2f7;border:2px dashed #636366', ink: '#48484a', arrow: '#636366' },
]

/** A plain bus front: BKK's own pictogram is a filled square, unreadable at this size */
const bus = (size: number, ink: string) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="${ink}"><path fill-rule="evenodd" d="M4 6a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3v12h-2v1.5a1.5 1.5 0 0 1-3 0V18H9v1.5a1.5 1.5 0 0 1-3 0V18H4Zm2 1v5h12V7ZM8 14a1.3 1.3 0 1 0 0 2.6A1.3 1.3 0 0 0 8 14Zm8 0a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6Z"/></svg>`

const SYMBOLS = ['None', '?', '–', '…', 'Bus'] as const
type Symbol = (typeof SYMBOLS)[number]

function marker(v: Variant, symbol: Symbol, bearing: number) {
  const glyph = Math.round(v.size * 0.55)
  const inside = symbol === 'None' ? '' : symbol === 'Bus' ? bus(Math.round(v.size * 0.64), v.ink) : symbol
  return (
    `<div style="position:relative;width:${v.size}px;height:${v.size}px">` +
    `<div style="position:absolute;inset:-7px;transform:rotate(${bearing}deg)"><div style="margin:0 auto;width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;border-bottom:7px solid ${v.arrow}"></div></div>` +
    `<div style="position:absolute;inset:0;box-sizing:border-box;border-radius:50%;${v.disc};color:${v.ink};box-shadow:0 1px 4px rgb(0 0 0/.35);display:flex;align-items:center;justify-content:center;font:800 ${glyph}px system-ui">${inside}</div></div>`
  )
}

/** Ordinary line vehicles around it, to judge how much the unassigned one stands out */
const NEIGHBOURS = [
  { label: '7', bg: '#009EE3', fg: '#fff' },
  { label: '4', bg: '#FFD800', fg: '#000' },
]
const neighbour = (r: (typeof NEIGHBOURS)[number]) =>
  `<div style="width:28px;height:28px;box-sizing:border-box;border-radius:50%;background:${r.bg};color:${r.fg};border:2px solid #fff;box-shadow:0 1px 4px rgb(0 0 0/.35);display:flex;align-items:center;justify-content:center;font:700 11px system-ui">${r.label}</div>`

function Panel({ dark, symbol }: { dark: boolean; symbol: Symbol }) {
  return (
    <div style={{ background: dark ? '#1d1f22' : '#efece4', color: dark ? '#eee' : '#222', padding: 16 }}>
      <p style={{ font: '600 13px system-ui', opacity: 0.7, marginBottom: 8 }}>{dark ? 'Dark map' : 'Light map'}</p>
      {VARIANTS.map((v) => (
        <div key={v.key} style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '14px 0', borderTop: `1px solid ${dark ? '#333' : '#ddd'}` }}>
          <div style={{ width: 130, flexShrink: 0 }}>
            <p style={{ font: '700 14px system-ui' }}>{v.name}</p>
            <p style={{ font: '12px system-ui', opacity: 0.7 }}>{v.note}</p>
          </div>
          <div dangerouslySetInnerHTML={{ __html: neighbour(NEIGHBOURS[0]) }} />
          <div style={{ padding: 7 }} dangerouslySetInnerHTML={{ __html: marker(v, symbol, 45) }} />
          <div dangerouslySetInnerHTML={{ __html: neighbour(NEIGHBOURS[1]) }} />
          <div style={{ padding: 7 }} dangerouslySetInnerHTML={{ __html: marker(v, symbol, 220) }} />
        </div>
      ))}
    </div>
  )
}

function Chooser() {
  const [symbol, setSymbol] = useState<Symbol>('?')
  return (
    <div>
      <div className="sticky top-0 z-10 flex gap-2 bg-surface p-3 shadow">
        {SYMBOLS.map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={s === symbol}
            onClick={() => setSymbol(s)}
            className={`flex-1 rounded-full py-2 text-[15px] font-semibold ${s === symbol ? 'bg-accent text-white' : 'bg-fill'}`}
          >
            {s}
          </button>
        ))}
      </div>
      <Panel dark={false} symbol={symbol} />
      <Panel dark symbol={symbol} />
    </div>
  )
}

export const Variants: StoryObj = { render: () => <Chooser /> }
