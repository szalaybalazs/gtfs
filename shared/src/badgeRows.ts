/**
 * Which line badges go on which row of a stop's card: as many as fit on two rows, then "+8" (as iOS's LineBadges). Widths are
 * measured by each app; nothing here knows about views.
 */

export type BadgeRows = { /** the badges of each row: from, to (not included) */ rows: [number, number][]; /** how many "+n" stands for; 0: all are shown */ hidden: number; /** more than two rows: "+n" / "Show less" is there */ folds: boolean }

const ROWS = 2

/** `last`: room the last row leaves at its end (a header card's corner). `most` rows; the rest is left out. */
function fillRows(widths: number[], width: number, gap: number, last: number, most: number): [number, number][] {
  const fill = (start: number, room: number) => {
    let x = 0, i = start
    while (i < widths.length && (x + widths[i] <= room || i === start)) x += widths[i++] + gap
    return i
  }
  const out: [number, number][] = []
  for (let at = 0; at < widths.length && out.length < most; ) {
    let end = fill(at, width)
    // The last row: what doesn't fit beside the corner goes to one more
    if (end === widths.length || out.length === most - 1) end = fill(at, width - last)
    out.push([at, end])
    at = end
  }
  return out
}

/** `more`: the width of "+n" with its chevron; `all`: opened by a tap */
export function badgeRows(widths: number[], { width, gap, more, last = 0, all = false }: { width: number; gap: number; more: number; last?: number; all?: boolean }): BadgeRows {
  const full = fillRows(widths, width, gap, last, Infinity)
  const folds = full.length > ROWS
  const rows = folds && !all ? fillRows(widths, width, gap, last + more + gap, ROWS) : full
  return { rows, hidden: widths.length - (rows[rows.length - 1]?.[1] ?? 0), folds }
}
