import { useAnimateNumbers } from '@gone/shared/animateNumbers'
import { requireNativeView } from 'expo'
import { memo, useEffect, useRef, useState, type ReactNode } from 'react'
import { PixelRatio, processColor, StyleSheet, View, type TextStyle, type ViewProps } from 'react-native'
import Animated, { Easing, LinearTransition, useReducedMotion } from 'react-native-reanimated'
import { Text, useTextScale } from './Text'

const DURATION = 300
/** A digit or half that goes keeps its room until it has rolled out (the last one starts a little later); only then do the others close up */
const KEEP_MS = DURATION + 60
/** The curve and time of the digits (RollingNumberView.kt); what stands beside them moves on the same */
export const glide = LinearTransition.duration(DURATION).easing(Easing.bezier(0.22, 1, 0.36, 1))

const Native = requireNativeView<ViewProps & { value: string; initial: string; slots: number; halfRoom: boolean; textSize: number; weight: number; textColor: number; fromRight: boolean }>('RollingNumber')

/**
 * "3", "2½", "2½'", "10s", "-12", "17:23" → sign / digits / half / rest. Only the sign, the digits and the half roll; the rest is
 * plain text after them (as web's parse()).
 */
function parse(value: string) {
  const m = /^([^\d½]*)(\d*)(½?)(.*)$/.exec(value) ?? ['', '', '', '', value]
  return { prefix: m[1], digits: m[2], half: m[3] === '½', suffix: m[4] }
}

type Props = {
  value: string
  style?: TextStyle
  /** Plain text (e.g. a row on its way out) */
  still?: boolean
  /** It stands at a left edge and something follows it (a favourite's times); otherwise at a right one */
  fromLeft?: boolean
  /** What stands right after it and moves with its end (a live mark); only its being there may change */
  after?: ReactNode
}

/**
 * A number whose changed digits roll (modules/rolling-number: one native view that draws them all). Plain text until it changes for the
 * first time: most of a list never does while it is looked at. Always plain when "Animate numbers" is off or the system asks for
 * reduced motion.
 */
export default memo(RollingNumber, (a, b) => a.value === b.value && a.still === b.still && a.fromLeft === b.fromLeft && !a.after === !b.after && sameStyle(a.style, b.style))

/** Styles are written inline, so compared by what they hold */
function sameStyle(a: TextStyle = {}, b: TextStyle = {}) {
  const keys = Object.keys(a) as (keyof TextStyle)[]
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k] || JSON.stringify(a[k]) === JSON.stringify(b[k]))
}

function RollingNumber({ value, style, still = false, fromLeft = false, after }: Props) {
  const [on] = useAnimateNumbers()
  const reduced = useReducedMotion()
  const first = useRef(value)
  const [changed, setChanged] = useState(false)
  if (!changed && value !== first.current) setChanged(true)
  const plain = !on || reduced || still || !changed
  const number = plain ? <Text style={[style, styles.digits]}>{value}</Text> : <Rolling value={value} initial={first.current} style={style} fromLeft={fromLeft} />
  if (!after) return number
  return (
    <View style={styles.row}>
      {number}
      <After>{after}</After>
    </View>
  )
}

const After = memo(function After({ children }: { children: ReactNode }) {
  return <Animated.View layout={glide}>{children}</Animated.View>
}, () => true)

function Rolling({ value, initial, style, fromLeft }: { value: string; initial: string; style?: TextStyle; fromLeft: boolean }) {
  const { fontSize = 14, fontWeight, color } = StyleSheet.flatten(style) ?? {}
  const scale = useTextScale()
  const { prefix, digits, half, suffix } = parse(value)
  // The room it takes: that of what is rolling out too. Closing at once, 10 → 9 slid the 9 to where the 1 had been
  const [room, setRoom] = useState(() => {
    const was = parse(initial)
    return { digits: was.digits.length, half: was.half }
  })
  const slots = Math.max(room.digits, digits.length, 1), halfRoom = room.half || half
  useEffect(() => {
    if (room.digits === digits.length && room.half === half) return
    const closes = digits.length < room.digits || (room.half && !half)
    const timer = setTimeout(() => setRoom({ digits: digits.length, half }), closes ? KEEP_MS : 0)
    return () => clearTimeout(timer)
  }, [room, digits.length, half])
  return (
    <View accessible accessibilityLabel={value}>
      {/* Gives the view its size: every digit is as wide as a 0 */}
      <Text style={[style, styles.digits, styles.unseen]}>{`${prefix}${digits || slots ? '0'.repeat(digits ? slots : 0) : ''}${halfRoom ? '½' : ''}${suffix}`}</Text>
      <Native
        style={StyleSheet.absoluteFill}
        value={value}
        initial={initial}
        slots={digits ? slots : 0}
        halfRoom={halfRoom}
        textSize={Math.ceil(fontSize * scale * PixelRatio.get())}
        weight={fontWeight === 'bold' ? 700 : Number(fontWeight) || 400}
        textColor={processColor(color) as number}
        fromRight={!fromLeft}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row' },
  // Every digit the same width, so a rolling one doesn't shift its neighbours
  digits: { fontVariant: ['tabular-nums'] },
  unseen: { opacity: 0 },
})
