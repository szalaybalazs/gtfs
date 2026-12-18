import { useAnimateNumbers } from '@gone/shared/animateNumbers'
import { memo } from 'react'
import { StyleSheet, View, type TextStyle } from 'react-native'
import { Text } from './Text'
import Animated, {
  Easing,
  LayoutAnimationConfig,
  LinearTransition,
  useReducedMotion,
  withTiming,
  type EntryExitAnimationFunction,
} from 'react-native-reanimated'

const DURATION = 300
const EASE = Easing.bezier(0.22, 1, 0.36, 1)

/**
 * A glyph comes in from above and the old one leaves downwards, fading (web RollingNumber, iOS
 * `.contentTransition(.numericText())`). Reanimated layout animations: a changed glyph is a new view (its key holds the
 * character), so the old one runs its exit on the UI thread while the new one runs its entry; React renders once.
 */
function rollIn(distance: number): EntryExitAnimationFunction {
  return () => {
    'worklet'
    return {
      initialValues: { opacity: 0, transform: [{ translateY: -distance }] },
      animations: {
        opacity: withTiming(1, { duration: DURATION, easing: EASE }),
        transform: [{ translateY: withTiming(0, { duration: DURATION, easing: EASE }) }],
      },
    }
  }
}
function rollOut(distance: number): EntryExitAnimationFunction {
  return () => {
    'worklet'
    return {
      initialValues: { opacity: 1, transform: [{ translateY: 0 }] },
      animations: {
        opacity: withTiming(0, { duration: DURATION * 0.8, easing: EASE }),
        transform: [{ translateY: withTiming(distance, { duration: DURATION, easing: EASE }) }],
      },
    }
  }
}

// One per font size: the builders are plain functions, so this only saves allocations on every second's render
const cache = new Map<number, { enter: EntryExitAnimationFunction; exit: EntryExitAnimationFunction }>()
function rolls(fontSize: number) {
  let r = cache.get(fontSize)
  if (!r) cache.set(fontSize, (r = { enter: rollIn(fontSize * 0.6), exit: rollOut(fontSize * 0.6) }))
  return r
}
// Neighbours glide when a slot opens or closes (9 → 10, 2½ → 2) instead of jumping
const glide = LinearTransition.duration(DURATION).easing(EASE)

/**
 * "3", "2½", "2½'", "10s", "-12", "17:23" → sign / digits / half / rest. Only the digits and the half roll; the rest is
 * plain text after them (as web's parse()).
 */
function parse(value: string) {
  const m = /^([^\d½]*)(\d*)(½?)(.*)$/.exec(value) ?? ['', '', '', '', value]
  return { prefix: m[1], digits: m[2], half: m[3] === '½', suffix: m[4] }
}

/**
 * A number whose changed digits roll vertically, each on its own, on the UI thread (no JS per frame). Digits are matched
 * from the right, so 10 → 9 rolls the ones and lets the tens leave. Plain text when "Animate numbers" is off or the system
 * asks for reduced motion, and while `still` (e.g. a row on its way out).
 */
export default memo(RollingNumber, (a, b) => a.value === b.value && a.still === b.still && sameStyle(a.style, b.style))

/** Styles are written inline, so compared by what they hold */
function sameStyle(a: TextStyle = {}, b: TextStyle = {}) {
  const keys = Object.keys(a) as (keyof TextStyle)[]
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k] || JSON.stringify(a[k]) === JSON.stringify(b[k]))
}

function RollingNumber({ value, style, still = false }: { value: string; style?: TextStyle; still?: boolean }) {
  const [on] = useAnimateNumbers()
  const reduced = useReducedMotion()
  if (!on || reduced || still) return <Text style={style}>{value}</Text>
  const flat = StyleSheet.flatten(style) ?? {}
  const fontSize = flat.fontSize ?? 14
  const { enter, exit } = rolls(fontSize)
  const { prefix, digits, half, suffix } = parse(value)
  const glyph = (key: string, char: string) => (
    <Animated.View key={key} entering={enter} exiting={exit}>
      <Text style={[style, styles.glyph]}>{char}</Text>
    </Animated.View>
  )
  return (
    // Mounting the number doesn't roll it in (a list appearing stays still); only later changes animate
    <LayoutAnimationConfig skipEntering skipExiting>
      <View style={styles.row} accessible accessibilityLabel={value}>
        {prefix ? <Text style={style}>{prefix}</Text> : null}
        {[...digits].map((d, i) => {
          const pos = digits.length - 1 - i
          return (
            // A new slot's glyph rolls in by itself; a slot that goes (10 → 9) rolls its last glyph out
            <Animated.View key={`d${pos}`} layout={glide} exiting={exit}>
              {glyph(`${pos}:${d}`, d)}
            </Animated.View>
          )
        })}
        {half && (
          <Animated.View key="half" layout={glide} entering={enter} exiting={exit}>
            <Text style={[style, styles.glyph]}>½</Text>
          </Animated.View>
        )}
        {suffix ? (
          <Animated.View layout={glide}>
            <Text style={style}>{suffix}</Text>
          </Animated.View>
        ) : null}
      </View>
    </LayoutAnimationConfig>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-end' },
  // Every digit the same width, so a rolling one doesn't shift its neighbours
  glyph: { fontVariant: ['tabular-nums'] },
})
