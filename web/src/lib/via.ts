/**
 * BKK's own via: a stop headsign reads "Alkotás utca ► Hűvösvölgy" until the vehicle has passed the via place, then only the
 * destination. Null where there is none.
 */
export const viaOf = (stopHeadsign: string | null | undefined) =>
  stopHeadsign?.includes('►') ? stopHeadsign.split('►')[0].trim() || null : null
