import { useEffect, useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'

/**
 * Vehicle markers when the map is zoomed out: a small teardrop whose point shows the heading, which grows and rounds into the
 * full disc (white border, number, direction arrow) as you zoom in. Everything is a function of the zoom, like the live markers.
 * Drag the slider, press play, or look at the fixed zoom levels underneath.
 */
const meta: Meta = { title: 'Map / Vehicle zoomed out (teardrop)', parameters: { layout: 'fullscreen' } }
export default meta

type R = { label: string; bg: string; fg: string; bearing: number }
const ROUTES: R[] = [
  { label: '7', bg: '#009EE3', fg: '#fff', bearing: 45 },
  { label: '4', bg: '#FFD800', fg: '#000', bearing: 120 },
  { label: 'M2', bg: '#E41F18', fg: '#fff', bearing: 270 },
  { label: '914', bg: '#1E1E1E', fg: '#fff', bearing: 200 },
  { label: '72M', bg: '#E41F18', fg: '#fff', bearing: 0 },
]

const Z0 = 11 // smallest teardrop
const Z_FULL = 14.5 // the full disc
const clamp01 = (n: number) => Math.min(1, Math.max(0, n))
const t = (z: number, a: number, b: number) => clamp01((z - a) / (b - a))
const lerp = (a: number, b: number, k: number) => a + (b - a) * k

/** Size, roundness, border, arrow and number as functions of the zoom */
function params(z: number, outlined: boolean) {
  const grow = t(z, Z0, Z_FULL)
  return {
    size: lerp(9, 28, grow ** 0.8), // px, edge length of the square that becomes the disc
    round: 0, // always a teardrop
    // the white outline: from the start (thin on the small teardrop) or only appearing as it grows
    border: outlined ? lerp(1.25, 2, t(z, Z0, 13.5)) : lerp(0, 2, t(z, 12.5, 13.5)),
    arrow: 0, // no separate arrow: the point is the heading
    label: t(z, 14, Z_FULL),
  }
}

function Vehicle({ r, z, scale = 1, outlined }: { r: R; z: number; scale?: number; outlined: boolean }) {
  const p = params(z, outlined)
  const box = r.label.length > 2 ? 34 : 28
  const size = (p.size * box) / 28
  // The pointed corner is the top-right one of the square; rotating by (bearing - 45) makes it point along the heading
  const tip = `${lerp(0, 50, p.round)}%`
  return (
    <div style={{ position: 'relative', width: box, height: box, transform: `scale(${scale})`, flexShrink: 0 }}>
      {/* the direction arrow (full size only) */}
      <div style={{ position: 'absolute', inset: -7, transform: `rotate(${r.bearing}deg)`, opacity: p.arrow }}>
        <div style={{ margin: '0 auto', width: 0, height: 0, borderLeft: '5px solid transparent', borderRight: '5px solid transparent', borderBottom: `7px solid ${r.bg}` }} />
      </div>
      <div
        style={{
          position: 'absolute',
          left: (box - size) / 2,
          top: (box - size) / 2,
          width: size,
          height: size,
          background: r.bg,
          color: r.fg,
          boxSizing: 'border-box',
          border: `${p.border}px solid #fff`,
          borderRadius: `50% ${tip} 50% 50%`,
          transform: `rotate(${r.bearing - 45 * (1 - p.round)}deg)`,
          boxShadow: `0 1px ${lerp(1, 4, p.round)}px rgb(0 0 0 / .35)`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {/* the number stays upright whatever the rotation */}
        <span style={{ font: `700 ${r.label.length > 2 ? 9 : 11}px system-ui`, opacity: p.label, transform: `rotate(${-(r.bearing - 45 * (1 - p.round))}deg)` }}>{r.label}</span>
      </div>
    </div>
  )
}

const STAGES = [11, 12, 13, 13.5, 14, 14.5]

function Panel({ dark, z, outlined }: { dark: boolean; z: number; outlined: boolean }) {
  const bg = dark ? '#1d1f22' : '#efece4'
  const fg = dark ? '#eee' : '#222'
  return (
    <div style={{ background: bg, color: fg, padding: 20 }}>
      <p style={{ font: '600 13px system-ui', opacity: 0.7, marginBottom: 12 }}>{dark ? 'Dark map' : 'Light map'} · zoom {z.toFixed(2)}</p>
      <div style={{ display: 'flex', gap: 28, alignItems: 'center', padding: '10px 0 18px' }}>
        {ROUTES.map((r) => (
          <Vehicle key={r.label} r={r} z={z} scale={2} outlined={outlined} />
        ))}
      </div>
      <p style={{ font: '600 12px system-ui', opacity: 0.6, margin: '6px 0' }}>Fixed zoom levels</p>
      {ROUTES.map((r) => (
        <div key={r.label} style={{ display: 'flex', alignItems: 'center', gap: 34, padding: '10px 0', borderTop: `1px solid ${dark ? '#333' : '#ddd'}` }}>
          {STAGES.map((s) => (
            <div key={s} style={{ textAlign: 'center', width: 44 }}>
              <Vehicle r={r} z={s} outlined={outlined} />
              <div style={{ font: '10px system-ui', opacity: 0.55, marginTop: 8 }}>{s}</div>
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

function Story() {
  const [z, setZ] = useState(11)
  const [play, setPlay] = useState(false)
  // The teardrop's white outline as part of its default shape (on) or only on the grown disc (off)
  const [outlined, setOutlined] = useState(true)
  useEffect(() => {
    if (!play) return
    let dir = 1
    const id = setInterval(() => {
      setZ((v) => {
        const n = v + dir * 0.03
        if (n >= 14.7) dir = -1
        if (n <= 10.8) dir = 1
        return n
      })
    }, 30)
    return () => clearInterval(id)
  }, [play])
  return (
    <div>
      <div style={{ padding: 16, display: 'flex', gap: 14, alignItems: 'center', font: '13px system-ui' }}>
        <button onClick={() => setPlay((p) => !p)}>{play ? 'Pause' : 'Play'}</button>
        <input type="range" min={10.8} max={14.7} step={0.01} value={z} onChange={(e) => (setPlay(false), setZ(Number(e.target.value)))} style={{ flex: 1 }} />
        <span style={{ fontVariantNumeric: 'tabular-nums', width: 40 }}>{z.toFixed(2)}</span>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <input type="checkbox" checked={outlined} onChange={(e) => setOutlined(e.target.checked)} /> Outline always
        </label>
      </div>
      <Panel dark={false} z={z} outlined={outlined} />
      <Panel dark z={z} outlined={outlined} />
    </div>
  )
}

export const Zoom: StoryObj = { render: () => <Story /> }
