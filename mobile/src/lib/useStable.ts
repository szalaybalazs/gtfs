import { useCallback, useLayoutEffect, useRef } from 'react'

/** The latest `fn` behind a function that never changes, for handlers passed to memoised children */
export function useStable<A extends unknown[], R>(fn: (...args: A) => R) {
  const latest = useRef(fn)
  useLayoutEffect(() => {
    latest.current = fn
  })
  return useCallback((...args: A) => latest.current(...args), [])
}
