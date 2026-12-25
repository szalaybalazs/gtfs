/**
 * Long work in steps, for phones where it would hold up every tap for seconds: written once as a generator that yields between
 * its steps, then either run to its end at once (`finish`) or in short stretches with the app free in between (`inSlices`).
 */
export type Steps<T> = Generator<void, T, void>

export function finish<T>(steps: Steps<T>): T {
  for (;;) {
    const s = steps.next()
    if (s.done) return s.value
  }
}

const SLICE_MS = 12

let line: Promise<unknown> = Promise.resolve()
/** Waits for one's turn: small jobs that come together (every card of Home, back in front) one at a time, with the app free in between */
export const myTurn = () => (line = line.then(() => new Promise((r) => setTimeout(r, 0))))

/** How long after a touch the page it opens is still being made, on a weak phone */
const HANDS_ON_MS = 2_000
let touched = -Infinity
/** The app says so at each touch: work nobody waits for steps aside */
export const handsOn = () => void (touched = Date.now())

/**
 * `wanted`: asked before each stretch; once false the rest is left (null). `ahead`: nobody waits for it (yet): it then rests while the
 * app is being used, or everything opened meanwhile took half as long again.
 */
export async function inSlices<T>(steps: Steps<T>, wanted: () => boolean = () => true, ahead: () => boolean = () => false): Promise<T | null> {
  for (;;) {
    if (!wanted()) return null
    if (ahead() && Date.now() - touched < HANDS_ON_MS) {
      await new Promise((r) => setTimeout(r, 200))
      continue
    }
    const until = Date.now() + SLICE_MS
    do {
      const s = steps.next()
      if (s.done) return s.value
    } while (Date.now() < until)
    await new Promise((r) => setTimeout(r, 0))
  }
}
