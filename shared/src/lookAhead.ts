/**
 * How far ahead each list looks and how many rows it shows: one place for the numbers the three apps must agree on.
 * The iOS app is the reference (the Swift file and line are named at each one).
 */

/** Favourite cards look this many hours ahead (iOS: `Favorite.makeRequest`, FavoriteRequests.swift) */
export const FAVORITE_HOURS = 6

/** Nearby departures (iOS: NearbyDeparturesView.swift): the next two hours, 25 rows, a row that left stays 8 s */
export const NEARBY_HOURS = 2
export const NEARBY_ROWS = 25
export const NEARBY_LINGER_S = 8

/** A departed row stays this long (seconds), counting -1, -2…, in every other list */
export const LINGER_S = 10

/** Stops listed in the planner's place picker (iOS: PlannerView.swift `PlacePicker`) */
export const PICKER_STOPS = 12

// ---- A stop group's page: "Show more" adds 20 rows and an hour, up to the 6 the schedule answers (iOS: StationDetailView.swift)

/** Rows before "Show more": 20 for a whole stop group, 10 for one platform */
export const stationRows = (onePlatform: boolean, more: number) => (onePlatform ? 10 : 20) + more * 20
/** The look-ahead after `more` taps of "Show more" (null: the default, 3 h) */
export const stationHours = (more: number) => (more > 0 ? Math.min(6, 3 + more) : null)
/** What a stop's page asks for at least (`atLeast`) */
const AT_LEAST = 10
/**
 * Offered while the list is full, and until it looks as far ahead as it can. Not with fewer rows than were asked for at least:
 * those are already all there is in the next 36 hours
 */
export const stationHasMore = (rows: number, asked: number, more: number) => rows >= AT_LEAST && (rows >= asked || more < 3)
