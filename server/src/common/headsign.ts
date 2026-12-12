/**
 * A trip's destination as the apps show it: the feed's headsign, or the name of the trip's last stop where the feed has
 * none (MÁV and GYSEV leave it out for trains that go on abroad, like 473 from Keleti; their rows showed "—").
 * The one rule for the offline packs (`common/schedule.ts`) and the API (`resolvers.ts`): the clients' engines and the
 * resolver must give the same text, and the "next few of each line and direction" filter keys on it.
 * `lastStopName` is only asked when the feed has no headsign. The text is not cleaned here (the front-door marker stays).
 */
export const tripHeadsign = (feed: string | null | undefined, lastStopName: () => string | null | undefined): string | null =>
  feed != null && feed.trim() !== "" ? feed : lastStopName() || null;
