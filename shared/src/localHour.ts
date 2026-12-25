/** Budapest's own time. One place asks `Intl` for it, and once an hour of the timetable: on a weak phone it takes 1.6 ms a time, as long as a view */
const TIME_ZONE = 'Europe/Budapest'
const format = new Intl.DateTimeFormat('en-GB', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
const hours = new Map<number, { year: string; month: string; day: string; hour: string }>()
const two = (n: number) => (n < 10 ? `0${n}` : String(n))

/** An instant's parts in Budapest, each as text ("07"). Its offset from UTC is whole hours, changing on the hour: minutes and seconds are UTC's */
export function budapest(ms: number) {
  const key = Math.floor(ms / 3_600_000)
  let h = hours.get(key)
  if (!h) {
    const p: Record<string, string> = {}
    for (const x of format.formatToParts(new Date(key * 3_600_000))) p[x.type] = x.value
    h = { year: p.year, month: p.month, day: p.day, hour: p.hour }
    if (hours.size > 2_000) hours.clear()
    hours.set(key, h)
  }
  const s = Math.floor(ms / 1000) - key * 3600
  return { year: h.year, month: h.month, day: h.day, hour: h.hour, minute: two(Math.floor(s / 60)), second: two(s % 60) }
}
