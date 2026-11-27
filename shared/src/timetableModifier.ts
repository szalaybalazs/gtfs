/** The modifier of a line badge: its trailing letters or snowflake ("22A" -> "A", "18❄" -> "❄"), null when it has none. */
export function lineModifier(shortName: string | null | undefined): string | null {
  const m = (shortName ?? '').match(/(\p{L}+|[❄❅❆])$/u)
  return m ? m[1] : null
}

/** The base number of a line: trailing letters or snowflake dropped, so "22A" is "22". */
export function lineBase(shortName: string | null | undefined): string {
  return (shortName ?? '').replace(/(\p{L}+|[❄❅❆])$/u, '')
}

// Line colours in the timetable: lib/lineVariants.ts (shades of each line's own colour).
