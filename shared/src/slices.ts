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

/** `wanted`: asked before each stretch; once false the rest is left (null) */
export async function inSlices<T>(steps: Steps<T>, wanted: () => boolean = () => true): Promise<T | null> {
  for (;;) {
    if (!wanted()) return null
    const until = Date.now() + SLICE_MS
    do {
      const s = steps.next()
      if (s.done) return s.value
    } while (Date.now() < until)
    await new Promise((r) => setTimeout(r, 0))
  }
}
