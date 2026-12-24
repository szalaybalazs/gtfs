import { platform, storage } from './platform'
import { pt } from './i18n.pt'
import { createElement, Fragment, useCallback, useMemo, useSyncExternalStore, type ReactNode } from 'react'

/**
 * English, Hungarian and Portuguese UI text. Small and hand-rolled:
 *
 *   const t = useT()
 *   t('nav.home')                       // "Home" / "Kezdőlap"
 *   t('trip.statsStops', { n: 23 })     // plural picked from {n}: "23 stops" / "23 megálló"
 *   t.rich('common.towards', { to: <b>…</b> })  // like t(), but params may be React nodes
 *
 * Keys live in `en` below; `hu` must have exactly the same keys (type-checked).
 * Data from the API (stop names, headsigns, line numbers) is never translated.
 */

export type Locale = 'en' | 'hu' | 'pt'
/** What the user picked in Settings; 'auto' follows the browser. */
export type LocaleSetting = 'auto' | Locale

type Plural = { one: string; other: string }
type Message = string | Plural

const en = {
  // App shell
  'app.name': 'BudapestGONE',
  'app.city': 'Budapest',
  'nav.home': 'Home',
  'nav.routes': 'Routes',
  'nav.nearby': 'Nearby',
  'nav.map': 'Map',
  'nav.settings': 'Settings',
  'nav.mainMenu': 'Main menu',
  'tab.stops': 'Stops',
  'tab.nearby': 'Nearby',
  'nearbyDep.title': 'Departing near you',
  'nearbyDep.none': 'No stops with departures within {n} m.',
  'nearbyDep.aim': 'Point at a stop',
  'nearbyDep.stopAim': 'Stop pointing',
  'nearbyDep.freeze': 'Freeze',
  'nearbyDep.unfreeze': 'Unfreeze',
  'nearbyDep.noneAim': 'No stops in this direction. Turn your phone towards a stop to see its departures.',
  'nearbyDep.noCompass': 'No compass',
  'nearbyDep.compassDenied': 'Compass access was not allowed.',
  'nearbyDep.range': 'Range',
  'nearbyDep.width': 'Width',
  'nearbyDep.width.narrow': 'Narrow',
  'nearbyDep.width.normal': 'Normal',
  'nearbyDep.width.wide': 'Wide',

  // Shared
  'common.retry': 'Retry',
  'common.done': 'Done',
  'common.ok': 'OK',
  'common.close': 'Close',
  'common.clear': 'Clear',
  'common.loading': 'Loading…',
  'common.back': 'Back',
  'common.favourites': 'Favourites',
  'common.map': 'Map',
  'common.stops': 'Stops',
  'common.towards': 'towards {to}',
  'common.wheelchair': 'Accessibility',
  'common.bikes': 'Bikes allowed',
  'search.placeholder': 'Search',
  'search.stops': 'Search stops',
  'search.noStopMatch': 'No stops match “{q}”.',

  // Vehicle types (keys match CATEGORIES in lib/categories.ts)
  'category.metro': 'Metro',
  'category.tram': 'Tram',
  'category.trolley': 'Trolleybus',
  'category.bus': 'Bus',
  'category.night': 'Night',
  'category.boat': 'Boat',
  'category.hev': 'HÉV',
  'category.train': 'Train',
  'category.regional': 'Volán bus',

  // Units and relative times
  'unit.sec': 'sec',
  'unit.min': 'min',
  'unit.hour': 'h',
  'unit.days': 'days',
  'unit.minAgo': 'min ago',
  'unit.minBefore': 'min before',
  'short.seconds': '{n}s',
  'short.minutes': "{n}'",
  'day.today': 'Today',
  'day.tomorrow': 'Tomorrow',
  'delay.onTime': 'on time',
  'delay.late': '{n} min late',
  'delay.early': '{n} min early',

  // Realtime status (lib/realtimeStatus.ts)
  'status.scheduled': 'Scheduled',
  'status.onTime': 'Live, on time',
  'status.early': 'Live, early',
  'status.late': 'Live, late',

  // Location (lib/useGeolocation.ts)
  'geo.unsupported': 'Location is not available in this browser',
  'geo.denied': 'Location access is not allowed',
  'geo.timeout': 'Location timed out (no GPS fix yet)',
  'geo.unavailable': 'Location unavailable',
  'geo.unavailableDetail': 'Location unavailable: {detail}',

  // Settings
  'settings.appearance': 'Appearance',
  'settings.theme': 'Theme',
  'settings.theme.system': 'System',
  'settings.theme.light': 'Light',
  'settings.theme.dark': 'Dark',
  'settings.language': 'Language',
  'settings.language.auto': 'Auto',
  'settings.language.en': 'English',
  'settings.language.hu': 'Magyar',
  'settings.language.pt': 'Português',
  'settings.favourites': 'Favourites',
  'fav.disruption': 'Disruption',
  'settings.favExport': 'Copy as JSON',
  'settings.favImport': 'Paste JSON',
  'settings.favCopied': { one: 'Copied 1 favourite', other: 'Copied {n} favourites' },
  'settings.favCopyManual': 'Copy this:',
  'settings.favPastePrompt': 'Paste the copied favourites JSON:',
  'settings.favInvalid': 'That isn’t a favourites export.',
  'settings.favAdded': { one: 'Added 1 favourite', other: 'Added {n} favourites' },
  'settings.favNothing': 'Nothing new to add',
  'settings.favouriteCount': { one: '{n} favourite', other: '{n} favourites' },
  'settings.storedLocally': 'Stored in this browser only',
  'settings.storedOnDevice': 'Stored on this device only',
  'fav.edit': 'Edit',
  'fav.editTitle': 'Edit favourites',
  'fav.addWidget': 'Add widget to home screen',
  'widget.pick': 'Favourites in the widget',
  'widget.pickHint': 'Up to {n}, in Home’s order. None chosen: the first ones.',
  'settings.offline': 'Offline timetable',
  'settings.offlineSize': '{size} stored',
  'settings.offlineUpdated': 'Updated {date}',
  'settings.offlineNone': 'Not downloaded yet',
  'settings.offlineLoading': 'Downloading…',
  'settings.offlineReset': 'Delete and re-download',
  'settings.app': 'App',
  'settings.update': 'Check for updates',
  'settings.updateChecking': 'Checking…',
  'settings.updateInstall': 'Install the update',
  'settings.updateAvailable': 'A newer build is available',
  'settings.updateLatest': 'You have the latest build',
  'settings.build': 'Build {build}',
  'settings.updateDownloading': 'Downloading the update…',
  'settings.updateFailed': 'Update failed. Check the connection and try again.',
  'settings.about': 'About',
  'settings.alerts': 'Service alerts',
  'settings.stopGroupView': 'Stop group view',
  'settings.aboutText':
    'Timetables from BKK, MÁV and Volán GTFS data, with realtime data where available. Map data courtesy of OpenStreetMap (© OpenStreetMap contributors).',

  // Home
  'home.empty': 'Tap the star on a line or a stop to pin it here.',
  'home.browseLines': 'Browse lines',
  'home.tab.main': 'Home',
  'home.tab.new': 'New tab',
  'home.tab.name': 'Tab name',
  'home.tab.rename': 'Rename',
  'home.tab.left': 'Move left',
  'home.tab.right': 'Move right',
  'home.tab.delete': 'Delete tab',
  'home.tab.deleteHint': 'Its favourites move to the “{name}” tab.',
  'home.tab.moveTo': 'Move to tab',
  'home.tab.empty': 'Nothing on this tab yet. The star on a line or a stop adds it here.',
  'home.editLines': 'Edit lines',
  'settings.homeNearby': 'Nearby stops on Home',
  'settings.shortNames': 'Short stop names',
  'settings.shortNamesHint': 'Leave off landmarks added to a stop\'s name, inside sentences: "Szent Gellért tér" for "Szent Gellért tér - Műegyetem". Lists and the map keep the full name.',
  'settings.tabByPlace': 'Switch Home tabs by place',
  'settings.tabByPlaceHint': 'Home opens on the tab with the saved stop nearest to you, if one is within 1 km. Your location is only read while the app is open.',
  'dep.last': 'Last departure: {time}',
  'common.cancel': 'Cancel',
  'common.showLess': 'Show less',
  'fav.remove': 'Remove',
  'fav.removeConfirm': 'Remove from favourites',
  'fav.reorder': 'Drag to reorder',
  'home.tab.options': 'Tab options',
  'timetable.fullDay': 'Show full day',
  'timetable.showLess': 'Show less',
  'timetable.noneDay': 'No departures',
  'timetable.about': 'About these times',
  'timetable.scheduledNote': 'Scheduled times only. Delays and cancellations are not shown here: the departures list has them.',
  'home.lines': 'Lines',
  'home.nearbyStops': 'Nearby stops',
  'home.seeAll': 'See all',

  // Time display menu

  // Departures / timetable toggle
  'view.showTimetable': 'Show timetable',
  'view.showDepartures': 'Show departures',

  // Departures time picker (components/AfterFilter.tsx)
  'after.now': 'Now',
  'after.dialog': 'Departures from',
  'after.earlier': 'Earlier',
  'after.showEarlier': 'Show earlier departures',

  // Alerts
  'legend.title': 'Legend',
  'settings.marksHint': 'Turn off the markers you don\u2019t care about; they disappear from departures and lines.',
  'legend.frontDoor': 'Front-door boarding',
  'legend.replacement': 'Replacement bus',
  'legend.lowFloor': 'Accessibility',
  // BKK's own name for it: the bus only comes if it was asked for ahead, by phone or online (GTFS pickup_type 2)
  'legend.demand': 'Telebusz (book ahead)',
  'legend.circular': 'Circular line',
  'after.hour': 'Hour',
  'after.minute': 'Minute',
  'after.day': 'Day',
  'after.otherDay': 'Other day',
  'map.showEverything': 'Show everything',
  'map.onlyThisTrip': 'Only this trip',
  'layers.title': 'Map layers',
  'layers.vehicles': 'Vehicles',
  'layers.stops': 'Stops',
  'layers.lines': 'Lines',
  'stop.terminus': 'Terminus · arrivals only',
  'settings.radius': 'Search radius',
  'settings.animateNumbers': 'Animate changing numbers',
  'departures.more': 'Show more',
  'stations.summary': '{dirs} platforms · {lines} lines',
  'departures.arrives': 'Arrives',
  'departures.showArrivals': 'Arrivals',
  'departures.viewLines': 'Lines',
  'departures.viewTime': 'Timeline',
  'departures.view': 'View',
  'stop.lineCount': { one: '1 line', other: '{n} lines' },
  'alerts.today': 'today',
  'alerts.tomorrow': 'tomorrow',
  'alerts.from': 'from {when}',
  'alerts.since': 'since {when}',
  'alerts.until': 'until {when}',
  'alerts.ongoing': 'ongoing',
  'alerts.planned': 'Planned',
  'alerts.moreOngoing': { one: '1 more ongoing', other: '{n} more ongoing' },
  'alerts.morePlanned': { one: '1 planned', other: '{n} planned' },
  'alerts.showLess': 'Show less',
  'alerts.title': 'Service changes',
  'alerts.sectionOngoing': 'Ongoing',
  'alerts.sectionPlanned': 'Planned',
  'alerts.none': 'No service changes.',
  'alerts.loadError': "Couldn't load the service changes.",
  'alerts.openInBrowser': 'Open in browser',
  'alerts.noDetails': 'No details.',
  'alerts.updatedNow': 'updated just now',
  'alerts.updatedAgo': 'updated {n} min ago',
  'alerts.updatedAt': 'updated at {time}',
  'alerts.updatedYesterday': 'updated yesterday at {time}',
  'alerts.updatedOn': 'updated {date} at {time}',

  // Departures list
  'departures.title': 'Departures',
  'departures.empty': 'No departures in the coming days.',
  'departures.loadError': "Couldn't load departures.",
  'departures.yourTrip': 'Your trip',

  // Favourites
  'fav.add': 'Add to favourites',
  'fav.saved': 'Saved',
  'fav.addShort': 'Add',
  'fav.kind.line': 'Just the line',
  'fav.kind.lineStop': 'This line from this stop',
  'fav.kind.platform': 'This platform',
  'fav.kind.station': 'The whole stop, all platforms',
  'fav.kind.lines': 'These lines from here',
  'fav.lineCount': { one: '{n} line', other: '{n} lines' },

  // Nearby
  'nearby.iphoneHint':
    'On iPhone, check both: Settings → Privacy & Security → Location Services → Safari Websites (While Using), and Settings → Apps → Safari → Location (Ask or Allow). Then tap Use my location.',
  'nearby.tryAgain': 'Tap Use my location to try again.',
  'nearby.appHint': 'Allow location for BudapestGONE in the phone’s settings, then tap Use my location.',
  'nearby.openSettings': 'Open settings',
  'nearby.finding': 'Finding your location…',
  'nearby.loadingStops': 'Loading stops…',
  'nearby.loadError': "Couldn't load stops.",
  'nearby.none': 'No stops within {n} m.',
  'nearby.off': 'Location off',
  'nearby.update': 'Update',
  'nearby.useMyLocation': 'Use my location',

  // Stop group / stop
  'stations.stopsHere': 'Stops here',
  'stations.showAll': 'Show all',
  'station.loadError': "Couldn't load this stop.",
  'station.platformsNote': '{n} stops here, usually one per direction · tap one below to narrow',
  'station.samePlatform': 'All these lines leave from the same platform',
  'station.groupNote': {
    one: '{n} stop in this group · tap one below to narrow the departures',
    other: '{n} stops in this group · tap one below to narrow the departures',
  },
  'stop.everythingAt': 'Everything at {name}',
  'stop.noLines': 'No lines stop here.',

  // Stop picker
  'picker.from': 'From',
  'picker.choose': 'Choose a stop',

  // Timetable
  'timetable.loadError': "Couldn't load the timetable.",
  'timetable.noneToday': 'No more departures today.',

  // Shared stops (several lines)
  'lines.title': 'Shared stops',
  'lines.pickTwo': 'Pick at least two lines on the Routes page (long-press a line).',
  'lines.loadError': "Couldn't load shared stops.",
  'lines.never': "These lines never stop at the same place, so they can't share a departures board.",
  'lines.bothStopAt': 'Both lines stop at',
  'lines.allStopAt': 'All {n} lines stop at',
  'lines.someOfLines': 'Some of the lines',
  'lines.onlySomeMeet': 'Only some of the lines meet',
  'lines.samePlatform': 'Same platform',
  'lines.differentPlatforms': 'Different platforms · {n} stops in this group',

  // Route page
  'route.nearest': 'Nearest stop to you · {d}',
  'route.finding': 'Finding the nearest stop…',
  'route.loadError': "Couldn't load this route.",
  'route.nearestStop': 'Nearest stop',
  'route.towards': 'Towards',
  'route.swap': 'Swap direction',
  'route.empty': 'No departures in the coming days.',

  // Routes list
  'routes.all': 'All',
  'routes.loadError': "Couldn't load routes.",
  'routes.bestMatches': 'Best matches',
  'routes.none': 'No routes found',
  'routes.replacements': 'Replacement buses',
  'routes.tip': 'Tip: long-press a line to pick several and see where they meet',
  'routes.remove': 'Remove {line}',
  'routes.pickOneMore': 'Pick one more',

  // Trip page
  'trip.loadError': "Couldn't load this trip.",
  'trip.gone': 'This trip no longer exists.',
  // Big destination line under the badge: the name alone
  'trip.headsign': '{to}',
  'trip.scheduled': 'Scheduled',
  // No "via" word in either language: the stops read as a path, A ▸ B ▸ C
  'trip.via': '{stops}',
  'trip.past': 'Past trip',
  'trip.earlierStops': { one: '1 earlier stop', other: '{n} earlier stops' },
  'trip.departingIn': 'Scheduled to depart in {n} min',
  'trip.departingAt': 'Scheduled to depart at {time}',
  'stop.details': 'Stop details',
  'trip.details': 'Trip details',
  'trip.positionUnknown': 'Position time unknown',
  'trip.minutes': { one: '{n} minute', other: '{n} minutes' },
  'trip.vehicleHere': 'Vehicle is here',
  'trip.realtime': 'Realtime',
  'follow.start': 'Follow in a notification',
  'follow.following': 'Following',
  'follow.getOffAt': 'Get off at',
  'follow.leaves': 'Leaves from {stop}',
  'follow.getOff': 'Get off at {stop}',
  'follow.there': 'You’re there: {stop}',
  'follow.next': 'Get off at the next stop',
  'follow.stop': 'Stop following',
  'follow.refused': 'Notifications are off for this app. Turn them on in Settings.',
  'follow.channel': 'Followed trip',
  'follow.warningChannel': 'Time to get off',
  'trip.onTime': 'On time',
  'trip.late': '{n} min late',
  'trip.early': '{n} min early',
  'trip.statsMinutes': '{n} min',
  'trip.statsStops': { one: '{n} stop', other: '{n} stops' },

  // Map (pages/MapPage.tsx, components/MiniMap.tsx)
  'map.showMyLocation': 'Show my location',
  'map.unknownDestination': 'Unknown destination',
  'map.openFullScreen': 'Open the map full screen',
  'map.tapToExplore': 'Tap to explore',
  'map.close': 'Close map',
  'card.close': 'Close',
  'card.openTrip': 'Open trip',
  'card.stops': { one: '{n} stop in this group', other: '{n} stops in this group' },
  'card.departures': 'Departures',
  'card.seeDepartures': 'See departures',
  'card.seeTrip': 'See trip',
  'card.nextStop': 'Next stop',
  // Journey planner
  'nav.plan': 'Plan',
  'stops.nearbyRow': 'Departures around you',
  'plan.from': 'From',
  'plan.to': 'To',
  'plan.swap': 'Swap',
  'plan.myLocation': 'My location',
  'plan.choose': 'Choose a stop',
  'plan.recent': 'Recent',
  'place.home': 'Home',
  'place.setHome': 'Set home address',
  'place.add': 'Add a place',
  'place.name': 'Name of the place',
  'place.change': 'Change address',
  'place.options': 'Options for this place',
  'plan.search': 'Stop or address',
  'plan.addresses': 'Addresses and places',
  'plan.addressesFailed': 'Addresses can’t be searched right now.',
  'plan.noMatch': 'No stops or places match “{q}”.',
  'plan.leaveNow': 'Leave now',
  'plan.leaveAt': 'Leave at',
  'plan.arriveBy': 'Arrive by',
  'plan.leaveAtTime': 'Leave at {time}',
  'plan.arriveByTime': 'Arrive by {time}',
  'plan.when': 'When',
  'plan.day': 'Day',
  'plan.time': 'Time',
  'plan.walkSpeed': 'Walking speed',
  'plan.speed.4': 'Slow',
  'plan.speed.5': 'Normal',
  'plan.speed.6': 'Fast',
  'plan.speed.7': 'Very fast',
  'plan.kmh': '{n} km/h',
  'plan.min': '{n} min',
  'plan.hourMin': '{h} h {m} min',
  'plan.leaveIn': 'Leave in {n} min',
  'plan.walkMin': '{n} min walk',
  'plan.exit': 'Exit {letter}',
  'plan.entrance': 'Entrance {letter}',
  'plan.exitAt': 'Exit: {place}',
  'plan.entranceAt': 'Entrance: {place}',
  'plan.doorAny': 'Any of the marked doors is good',
  'plan.door': 'Carriage {car}, door {door} from the front',
  'aboard.which': 'Which one are you on?',
  'aboard.vehicle': 'The vehicle I’m on',
  'aboard.byPosition': 'Found by your position',
  'aboard.metres': '{n} m from you',
  'aboard.unknown': 'Not in the timetable',
  'aboard.likely': 'Most likely',
  'aboard.metro': 'On the metro',
  'aboard.left': 'Left {stop} at {time}',
  'aboard.looking': 'Comparing your position with the vehicles around you…',
  'aboard.none': 'No vehicle found at your position yet. It works best while moving.',
  'aboard.failed': 'Vehicles can’t be looked up right now.',
  'aboard.whereTo': 'I’m on it: where to?',
  'aboard.noJourney': 'No journey found from this vehicle.',
  'plan.exitPlain': 'Exit',
  'plan.entrancePlain': 'Entrance',
  'plan.exitLift': 'Exit by lift',
  'plan.entranceLift': 'Entrance by lift',
  'plan.label.fastest': 'Fastest',
  'plan.label.fewest-transfers': 'Fewest changes',
  'plan.label.least-walking': 'Least walking',
  'plan.label.robust': 'Safe changes',
  'plan.label.walk': 'Walk',
  'plan.label.hurry': 'Hurry',
  'plan.label.no-changes': 'No changes',
  'plan.onMap': 'Choose on the map',
  'plan.mapPoint': 'Point on the map',
  'plan.reachWalk': 'Normally a {walk} min walk, but you have {n} min to reach {stop}',
  'plan.reachWalkAt': 'Normally a {walk} min walk, but leaving at {time} you have {n} min to reach {stop}',
  'plan.reach': 'You have {n} min to reach {stop}',
  'plan.reachAt': 'Leaving at {time} you have {n} min to reach {stop}',
  'plan.reachGain': 'That gets you there {gain} min earlier',
  'plan.miss': 'Miss it and you arrive at {time}',
  'plan.gone': 'You can no longer catch it at {stop}',
  'plan.instead': 'You arrive at {time} instead',
  'plan.optionArrives': 'arrive {time}',
  'plan.later': 'Later',
  'plan.none': 'No journey found. Try another time or other stops.',
  'plan.noSchedule': 'The timetable isn’t on this device yet. Planning works once it has downloaded.',
  'plan.scheduleLoading': 'Loading the timetable…',
  'plan.pickEnds': 'Choose where you’re going.',
  'plan.spare': '{n} min to spare',
  'plan.riskyAt': 'Risky change at {stop}',
  // Beside the "Risky" chip, which a language may leave out here
  'plan.changeAt': 'Risky change at {stop}',
  'plan.risky': 'Risky change',
  'plan.change': 'Change here',
  'plan.missed': 'You won’t make this change',
  'plan.others': 'These go there too',
  'plan.details': 'Details',
  'plan.liveTimes': 'Live times',
  'plan.cancelled': 'Cancelled',
  'plan.destination': 'Destination',
  'journey.start': 'Start journey',
  'journey.title': 'Your journey',
  'journey.end': 'End journey',
  'journey.departsIn': 'Leaves in {n} min',
  'journey.departsNow': 'Leaves now',
  'journey.left': 'It has left',
  'journey.offIn': 'Get off in {n} min',
  'journey.offNow': 'Get off now',
  'journey.then': 'then {line} at {time}',
  'journey.walkLeft': '{n} min to go',
  'journey.there': 'You’re there',
  'journey.cancelled': '{line} is cancelled',
  'journey.missed': 'You won’t catch {line} at {stop}',
  'journey.others': 'Other ways on',
  'journey.caught': 'I caught it',
  'journey.othersFrom': 'Other ways from {stop}',
  'journey.noOthers': 'No other way found.',
  'journey.planNow': 'Your plan',
  'journey.word.cancelled': 'Cancelled',
  'journey.word.missed': 'Missed',
  'journey.word.risky': 'Risky',
  'journey.note.from': 'from {stop}',
  'journey.note.leaves': 'Leaves from',
  'journey.note.off': 'Get off at',
  'journey.note.more': { one: '… {n} more change', other: '… {n} more changes' },
  'journey.earlier': 'Earlier departures',
  'journey.alreadyLeft': 'Already left',
  'journey.alreadyLeftHint': 'On one of these? Choose it and your journey goes on from there.',
  'journey.ahead': 'Not left yet',
  'journey.noEarlier': 'No earlier departures.',
  'journey.later': 'Later',
} satisfies Record<string, Message>

export type MessageKey = keyof typeof en

const hu: Record<MessageKey, Message> = {
  'app.name': 'BudapestGONE',
  'app.city': 'Budapest',
  'nav.home': 'Kezdőlap',
  'nav.routes': 'Vonalak',
  'nav.nearby': 'Közeli megállók',
  'nav.map': 'Térkép',
  'nav.settings': 'Beállítások',
  'tab.stops': 'Megállók',
  'tab.nearby': 'Körülöttem',
  'nearbyDep.title': 'Indulások a közeledben',
  'nearbyDep.none': 'Nincs megálló indulásokkal {n} méteren belül.',
  'nearbyDep.aim': 'Irányítsd egy megálló felé',
  'nearbyDep.stopAim': 'Irányítás leállítása',
  'nearbyDep.freeze': 'Befagyasztás',
  'nearbyDep.unfreeze': 'Feloldás',
  'nearbyDep.noneAim': 'Erre nincsenek megállók. Fordítsd a telefonodat egy megálló felé, hogy lásd az ottani indulásokat.',
  'nearbyDep.noCompass': 'Nincs iránytű',
  'nearbyDep.compassDenied': 'Az iránytű használata nincs engedélyezve.',
  'nearbyDep.range': 'Hatótáv',
  'nearbyDep.width': 'Szélesség',
  'nearbyDep.width.narrow': 'Keskeny',
  'nearbyDep.width.normal': 'Normál',
  'nearbyDep.width.wide': 'Széles',
  'nav.mainMenu': 'Főmenü',

  'common.retry': 'Újra',
  'common.done': 'Kész',
  'common.ok': 'OK',
  'common.close': 'Bezárás',
  'common.clear': 'Törlés',
  'common.loading': 'Betöltés…',
  'common.back': 'Vissza',
  'common.favourites': 'Kedvencek',
  'common.map': 'Térkép',
  'common.stops': 'Megállók',
  'common.towards': '{to} felé',
  'common.wheelchair': 'Akadálymentes',
  'common.bikes': 'Kerékpár szállítható',
  'search.placeholder': 'Keresés',
  'search.stops': 'Megálló keresése',
  'search.noStopMatch': 'Nincs ilyen megálló: „{q}”.',

  'category.metro': 'Metró',
  'category.tram': 'Villamos',
  'category.trolley': 'Trolibusz',
  'category.bus': 'Busz',
  'category.night': 'Éjszakai',
  'category.boat': 'Hajó',
  'category.hev': 'HÉV',
  'category.train': 'Vonat',
  'category.regional': 'Volánbusz',

  'unit.sec': 's',
  'unit.min': 'perc',
  'unit.hour': 'ó',
  'unit.days': 'nap',
  'unit.minAgo': 'perce',
  'unit.minBefore': 'perccel előtte',
  'short.seconds': '{n}s',
  'short.minutes': "{n}'",
  'day.today': 'Ma',
  'day.tomorrow': 'Holnap',
  'delay.onTime': 'időben',
  'delay.late': '{n} percet késik',
  'delay.early': '{n} percet siet',

  'status.scheduled': 'Menetrend szerint',
  'status.onTime': 'Élő, időben',
  'status.early': 'Élő, siet',
  'status.late': 'Élő, késik',

  'geo.unsupported': 'Ebben a böngészőben nem érhető el a helymeghatározás',
  'geo.denied': 'A helymeghatározás nincs engedélyezve',
  'geo.timeout': 'A helymeghatározás túl sokáig tartott (még nincs GPS-jel)',
  'geo.unavailable': 'A helyzeted nem érhető el',
  'geo.unavailableDetail': 'A helyzeted nem érhető el: {detail}',

  'settings.appearance': 'Megjelenés',
  'settings.theme': 'Téma',
  'settings.theme.system': 'Rendszer',
  'settings.theme.light': 'Világos',
  'settings.theme.dark': 'Sötét',
  'settings.language': 'Nyelv',
  'settings.language.auto': 'Automatikus',
  'settings.language.en': 'English',
  'settings.language.hu': 'Magyar',
  'settings.language.pt': 'Português',
  'settings.favourites': 'Kedvencek',
  'fav.disruption': 'Üzemzavar',
  'settings.favExport': 'Másolás JSON-ként',
  'settings.favImport': 'JSON beillesztése',
  'settings.favCopied': '{n} kedvenc kimásolva',
  'settings.favCopyManual': 'Másold ki ezt:',
  'settings.favPastePrompt': 'Illeszd be a kimásolt kedvencek JSON-t:',
  'settings.favInvalid': 'Ez nem kedvencek exportja.',
  'settings.favAdded': '{n} kedvenc hozzáadva',
  'settings.favNothing': 'Nincs új hozzáadnivaló',
  'settings.favouriteCount': '{n} kedvenc',
  'settings.storedLocally': 'Csak ebben a böngészőben tárolva',
  'settings.storedOnDevice': 'Csak ezen az eszközön tárolva',
  'fav.edit': 'Szerkesztés',
  'fav.editTitle': 'Kedvencek szerkesztése',
  'fav.addWidget': 'Widget a kezdőképernyőre',
  'widget.pick': 'Kedvencek a widgeten',
  'widget.pickHint': 'Legfeljebb {n}, a kezdőlap sorrendjében. Ha egyet sem választasz: az elsők.',
  'settings.offline': 'Offline menetrend',
  'settings.offlineSize': '{size} tárolva',
  'settings.offlineUpdated': 'Frissítve: {date}',
  'settings.offlineNone': 'Még nincs letöltve',
  'settings.offlineLoading': 'Letöltés…',
  'settings.offlineReset': 'Törlés és újraletöltés',
  'settings.app': 'Alkalmazás',
  'settings.update': 'Frissítések keresése',
  'settings.updateChecking': 'Keresés…',
  'settings.updateInstall': 'Frissítés telepítése',
  'settings.updateAvailable': 'Újabb verzió érhető el',
  'settings.updateLatest': 'A legfrissebb verzió van telepítve',
  'settings.build': 'Build: {build}',
  'settings.updateDownloading': 'Frissítés letöltése…',
  'settings.updateFailed': 'A frissítés nem sikerült. Ellenőrizd a kapcsolatot, és próbáld újra.',
  'settings.about': 'Névjegy',
  'settings.alerts': 'Forgalmi változások',
  'settings.stopGroupView': 'Megállócsoport nézete',
  'settings.aboutText':
    'Menetrendek a BKK, a MÁV és a Volán GTFS-adataiból, ahol elérhető, valós idejű adatokkal. Térképadatok az OpenStreetMap jóvoltából (© OpenStreetMap-közreműködők).',

  'home.empty': 'Nyomj a csillagra egy járatnál vagy megállónál, hogy kitűzd a kezdőlapra a kedvenceid közé.',
  'home.browseLines': 'Vonalak böngészése',
  'home.tab.main': 'Otthon',
  'home.tab.new': 'Új fül',
  'home.tab.name': 'Fül neve',
  'home.tab.rename': 'Átnevezés',
  'home.tab.left': 'Balra',
  'home.tab.right': 'Jobbra',
  'home.tab.delete': 'Fül törlése',
  'home.tab.deleteHint': 'A kedvencei a(z) „{name}” fülre kerülnek.',
  'home.tab.moveTo': 'Áthelyezés másik fülre',
  'home.tab.empty': 'Ezen a fülön még nincs semmi. A vonalak és megállók csillagával ide teheted őket.',
  'home.editLines': 'Vonalak szerkesztése',
  'settings.homeNearby': 'Közeli megállók a kezdőlapon',
  'settings.shortNames': 'Rövid megállónevek',
  'settings.shortNamesHint': 'A megálló nevéhez toldott helyek elmaradnak a mondatokból: „Szent Gellért tér”, nem „Szent Gellért tér - Műegyetem”. A listákban és a térképen marad a teljes név.',
  'settings.tabByPlace': 'Fülváltás hely szerint',
  'settings.tabByPlaceHint': 'A kezdőlap azon a fülön nyílik meg, amelyiken a hozzád legközelebbi mentett megálló van, ha akad ilyen 1 km-en belül. Az app csak akkor nézi meg, hol vagy, amikor nyitva van.',
  'dep.last': 'Utolsó indulás: {time}',
  'common.cancel': 'Mégse',
  'common.showLess': 'Kevesebb',
  'fav.remove': 'Eltávolítás',
  'fav.removeConfirm': 'Eltávolítás a kedvencek közül',
  'fav.reorder': 'Húzd az átrendezéshez',
  'home.tab.options': 'Fül beállításai',
  'timetable.fullDay': 'Egész nap',
  'timetable.showLess': 'Kevesebb',
  'timetable.noneDay': 'Nincs indulás',
  'timetable.about': 'Ezekről az időpontokról',
  'timetable.scheduledNote': 'Csak menetrend szerinti időpontok. A késések és a kimaradó járatok itt nem látszanak: az indulások listájában találod őket.',
  'home.lines': 'Vonalak',
  'home.nearbyStops': 'Közeli megállók',
  'home.seeAll': 'Összes megálló',


  'view.showTimetable': 'Menetrend mutatása',
  'view.showDepartures': 'Indulások mutatása',

  'after.now': 'Most',
  'after.dialog': 'Indulások ettől',
  'after.earlier': 'Korábbiak',
  'after.showEarlier': 'Korábbi indulások mutatása',

  'legend.title': 'Jelmagyarázat',
  'settings.marksHint': 'Kapcsold ki, ami nem érdekel: eltűnik az indulásokból és a vonalakról.',
  'legend.frontDoor': 'Első ajtós felszállási rend',
  'legend.replacement': 'Pótlóbusz',
  'legend.lowFloor': 'Akadálymentes',
  'legend.demand': 'Telebusz (előre igényelni kell)',
  'legend.circular': 'Körjárat',
  'after.hour': 'Óra',
  'after.minute': 'Perc',
  'after.day': 'Nap',
  'after.otherDay': 'Más nap',
  'map.showEverything': 'Minden mutatása',
  'map.onlyThisTrip': 'Csak ez a járat',
  'layers.title': 'Térképrétegek',
  'layers.vehicles': 'Járművek',
  'layers.stops': 'Megállók',
  'layers.lines': 'Vonalak',
  'stop.terminus': 'Végállomás · csak leszállás',
  'settings.radius': 'Keresési sugár',
  'settings.animateNumbers': 'Változó számok animálása',
  'departures.more': 'Továbbiak',
  'stations.summary': '{dirs} peron · {lines} vonal',
  'departures.arrives': 'Érkezik',
  'departures.showArrivals': 'Érkezők',
  'departures.viewLines': 'Vonalak',
  'departures.viewTime': 'Időrend',
  'departures.view': 'Nézet',
  'stop.lineCount': { one: '1 vonal', other: '{n} vonal' },
  'alerts.today': 'ma',
  'alerts.tomorrow': 'holnap',
  'alerts.from': 'kezdete: {when}',
  'alerts.since': '{when} óta',
  'alerts.until': '{when}-ig',
  'alerts.ongoing': 'visszavonásig',
  'alerts.planned': 'Tervezett',
  'alerts.moreOngoing': { one: 'még 1 folyamatban', other: 'még {n} folyamatban' },
  'alerts.morePlanned': { one: '1 tervezett', other: '{n} tervezett' },
  'alerts.showLess': 'Kevesebb',
  'alerts.title': 'Forgalmi változások',
  'alerts.sectionOngoing': 'Folyamatban',
  'alerts.sectionPlanned': 'Tervezett',
  'alerts.none': 'Nincs forgalmi változás.',
  'alerts.loadError': 'Nem sikerült betölteni a forgalmi változásokat.',
  'alerts.openInBrowser': 'Megnyitás böngészőben',
  'alerts.noDetails': 'Nincs részletes leírás.',
  'alerts.updatedNow': 'most frissítve',
  'alerts.updatedAgo': '{n} perce frissítve',
  'alerts.updatedAt': 'frissítve: {time}',
  'alerts.updatedYesterday': 'frissítve: tegnap {time}',
  'alerts.updatedOn': 'frissítve: {date} {time}',

  'departures.title': 'Indulások',
  'departures.empty': 'A következő napokban nincs indulás.',
  'departures.loadError': 'Nem sikerült betölteni az indulásokat.',
  'departures.yourTrip': 'Ezzel jöttél',

  'fav.add': 'Hozzáadás a kedvencekhez',
  'fav.saved': 'Mentve',
  'fav.addShort': 'Hozzáadás',
  'fav.kind.line': 'Csak a járat',
  'fav.kind.lineStop': 'Ez a járat ebből a megállóból',
  'fav.kind.platform': 'Ez az állás',
  'fav.kind.station': 'Az egész megálló, minden állás',
  'fav.kind.lines': 'Ezek a járatok innen',
  'fav.lineCount': '{n} járat',

  'nearby.iphoneHint':
    'iPhone-on ellenőrizd mindkettőt: Beállítások → Adatvédelem és biztonság → Helymeghatározás → Safari-webhelyek (Az app használata közben), valamint Beállítások → Appok → Safari → Helyzet (Kérdezzen vagy Engedélyezés). Utána koppints a Frissítés gombra.',
  'nearby.tryAgain': 'Koppints a Frissítés gombra az újrapróbáláshoz.',
  'nearby.appHint': 'Engedélyezd a helymeghatározást a BudapestGONE számára a telefon beállításaiban, majd koppints a Frissítés gombra.',
  'nearby.openSettings': 'Beállítások megnyitása',
  'nearby.finding': 'Helyzeted meghatározása…',
  'nearby.loadingStops': 'Megállók betöltése…',
  'nearby.loadError': 'Nem sikerült betölteni a megállókat.',
  'nearby.none': 'Nincs megálló {n} m-en belül.',
  'nearby.off': 'Helyzet kikapcsolva',
  'nearby.update': 'Frissítés',
  'nearby.useMyLocation': 'Frissítés',

  'stations.stopsHere': 'Megállóhelyek itt',
  'stations.showAll': 'Összes',
  'station.loadError': 'Nem sikerült betölteni a megállót.',
  'station.platformsNote': '{n} megállóhely, általában irányonként egy · koppints egyre lent a szűkítéshez',
  'station.samePlatform': 'Ezek a járatok mind ugyanarról a megállóhelyről indulnak',
  'station.groupNote': '{n} megállóhely tartozik ide · koppints egyre lent az indulások szűkítéséhez',
  'stop.everythingAt': 'Minden járat itt: {name}',
  'stop.noLines': 'Itt nem áll meg járat.',

  'picker.from': 'Honnan',
  'picker.choose': 'Válassz megállót',

  'timetable.loadError': 'Nem sikerült betölteni a menetrendet.',
  'timetable.noneToday': 'Ma már nincs több indulás.',

  'lines.title': 'Közös megállók',
  'lines.pickTwo': 'Válassz legalább két vonalat a Vonalak oldalon (nyomd hosszan a vonalat).',
  'lines.loadError': 'Nem sikerült betölteni a közös megállókat.',
  'lines.never': 'Ezek a járatok sehol sem állnak meg ugyanott, így nincs közös indulási táblájuk.',
  'lines.bothStopAt': 'Mindkét járat megáll itt',
  'lines.allStopAt': 'Mind a(z) {n} járat megáll itt',
  'lines.someOfLines': 'Néhány járat',
  'lines.onlySomeMeet': 'Csak néhány járat találkozik',
  'lines.samePlatform': 'Közös megállóhely',
  'lines.differentPlatforms': 'Külön megállóhelyek · {n} megállóhely ebben a csoportban',

  'route.nearest': 'Legközelebbi megálló · {d}',
  'route.finding': 'Legközelebbi megálló keresése…',
  'route.loadError': 'Nem sikerült betölteni a járatot.',
  'route.nearestStop': 'Legközelebbi megálló',
  'route.towards': 'Irány',
  'route.swap': 'Irányváltás',
  'route.empty': 'A következő napokban nincs indulás.',

  'routes.all': 'Mind',
  'routes.loadError': 'Nem sikerült betölteni a járatokat.',
  'routes.bestMatches': 'Legjobb találatok',
  'routes.none': 'Nincs ilyen járat',
  'routes.replacements': 'Pótlóbuszok',
  'routes.tip': 'Tipp: nyomj hosszan egy járatot, válassz ki többet, és megnézheted, hol találkoznak',
  'routes.remove': '{line} eltávolítása',
  'routes.pickOneMore': 'Még egyet',

  'trip.loadError': 'Nem sikerült betölteni a járatot.',
  'trip.gone': 'Ez a járat már nem létezik.',
  'trip.headsign': '{to}',
  'trip.scheduled': 'Menetrend szerint',
  'trip.via': '{stops}',
  'trip.past': 'Múltbéli járat',
  'trip.earlierStops': '{n} korábbi megálló',
  'trip.departingIn': 'A menetrend szerint {n} perc múlva indul',
  'trip.departingAt': 'A menetrend szerint {time}-kor indul',
  'stop.details': 'A megálló adatai',
  'trip.details': 'A járat adatai',
  'trip.positionUnknown': 'A pozíció ideje ismeretlen',
  'trip.minutes': '{n} perc',
  'trip.vehicleHere': 'Itt jár a jármű',
  'trip.realtime': 'Élő adat',
  'follow.start': 'Követés értesítésben',
  'follow.following': 'Követve',
  'follow.getOffAt': 'Leszállás itt',
  'follow.leaves': 'Innen indul: {stop}',
  'follow.getOff': 'Leszállás: {stop}',
  'follow.there': 'Megérkeztél {stop}',
  'follow.next': 'A következő megállónál szállj le!',
  'follow.stop': 'Követés vége',
  'follow.refused': 'Az értesítések ki vannak kapcsolva ennél az appnál. A Beállításokban kapcsolhatod be.',
  'follow.channel': 'Követett járat',
  'follow.warningChannel': 'Leszállás előtt',
  'trip.onTime': 'Időben',
  'trip.late': '{n} percet késik',
  'trip.early': '{n} percet siet',
  'trip.statsMinutes': '{n} perc',
  'trip.statsStops': '{n} megálló',

  'map.showMyLocation': 'Saját helyzet mutatása',
  'map.unknownDestination': 'Ismeretlen úti cél',
  'map.openFullScreen': 'Térkép teljes képernyőn',
  'map.tapToExplore': 'Koppints a nagyításhoz',
  'map.close': 'Térkép bezárása',
  'card.close': 'Bezárás',
  'card.openTrip': 'Járat megnyitása',
  'card.stops': '{n} megállóhely tartozik ide',
  'card.departures': 'Indulások',
  'card.seeDepartures': 'Indulások megtekintése',
  'card.seeTrip': 'Járat megtekintése',
  'card.nextStop': 'Következő megálló',
  // Journey planner
  'nav.plan': 'Útvonal',
  'stops.nearbyRow': 'Indulások a közelben',
  'plan.from': 'Honnan',
  'plan.to': 'Hova',
  'plan.swap': 'Megfordítás',
  'plan.myLocation': 'Jelenlegi hely',
  'plan.choose': 'Válassz megállót',
  'plan.recent': 'Legutóbbiak',
  'place.home': 'Otthon',
  'place.setHome': 'Otthon megadása',
  'place.add': 'Hely hozzáadása',
  'place.name': 'A hely neve',
  'place.change': 'Cím módosítása',
  'place.options': 'A hely beállításai',
  'plan.search': 'Megálló vagy cím',
  'plan.addresses': 'Címek és helyek',
  'plan.addressesFailed': 'Most nem lehet címet keresni.',
  'plan.noMatch': 'Nincs ilyen megálló vagy hely: „{q}”.',
  'plan.leaveNow': 'Indulás most',
  'plan.leaveAt': 'Indulás',
  'plan.arriveBy': 'Érkezés',
  'plan.leaveAtTime': 'Indulás: {time}',
  'plan.arriveByTime': 'Érkezés: {time}',
  'plan.when': 'Mikor',
  'plan.day': 'Nap',
  'plan.time': 'Idő',
  'plan.walkSpeed': 'Gyaloglás tempója',
  'plan.speed.4': 'Lassú',
  'plan.speed.5': 'Normál',
  'plan.speed.6': 'Gyors',
  'plan.speed.7': 'Nagyon gyors',
  'plan.kmh': '{n} km/h',
  'plan.min': '{n} perc',
  'plan.hourMin': '{h} óra {m} perc',
  'plan.leaveIn': 'Indulás {n} perc múlva',
  'plan.walkMin': '{n} perc séta',
  'plan.exit': '{letter} kijárat',
  'plan.entrance': '{letter} bejárat',
  'plan.exitAt': 'Kijárat: {place}',
  'plan.entranceAt': 'Bejárat: {place}',
  'plan.doorAny': 'Bármelyik jelölt ajtó jó',
  'plan.door': '{car}. kocsi, {door}. ajtó elölről',
  'aboard.which': 'Melyiken utazol?',
  'aboard.vehicle': 'Amin éppen utazom',
  'aboard.byPosition': 'A helyzeted alapján megkeressük',
  'aboard.metres': '{n} m-re tőled',
  'aboard.unknown': 'Nincs a menetrendben',
  'aboard.likely': 'Legvalószínűbb',
  'aboard.metro': 'Metrón',
  'aboard.left': 'Innen indult: {stop}, {time}',
  'aboard.looking': 'Összevetjük a helyzetedet a közeli járművekkel…',
  'aboard.none': 'Még nem találtunk járművet a helyzetednél. Menet közben a legbiztosabb.',
  'aboard.failed': 'A járművek most nem kérdezhetők le.',
  'aboard.whereTo': 'Ezen utazom: hová tovább?',
  'aboard.noJourney': 'Erről a járműről nem találtunk utat.',
  'plan.exitPlain': 'Kijárat',
  'plan.entrancePlain': 'Bejárat',
  'plan.exitLift': 'Kijárat lifttel',
  'plan.entranceLift': 'Bejárat lifttel',
  'plan.label.fastest': 'Leggyorsabb',
  'plan.label.fewest-transfers': 'Legkevesebb átszállás',
  'plan.label.least-walking': 'Legkevesebb gyaloglás',
  'plan.label.robust': 'Kényelmes átszállás',
  'plan.label.walk': 'Gyalog',
  'plan.label.hurry': 'Sietős',
  'plan.label.no-changes': 'Átszállás nélkül',
  'plan.onMap': 'Kijelölés a térképen',
  'plan.mapPoint': 'Pont a térképen',
  'plan.reachWalk': 'Normál tempóban {walk} perc séta, most {n} perc alatt kell odaérned {stop}',
  'plan.reachWalkAt': 'Normál tempóban {walk} perc séta, de {time}-kor indulva {n} perc alatt kell odaérned {stop}',
  'plan.reach': '{n} perc alatt oda kell érned {stop}',
  'plan.reachAt': '{time}-kor indulva {n} perc alatt kell odaérned {stop}',
  'plan.reachGain': 'Így {gain} perccel előbb érkezel',
  'plan.miss': 'Ha lekésed, {time}-kor érsz oda',
  'plan.gone': 'Ezt már nem éred el {stop}',
  'plan.instead': 'Így {time}-kor érsz oda',
  'plan.optionArrives': 'érkezés {time}',
  'plan.later': 'Későbbi indulások',
  'plan.none': 'Nincs találat. Próbáld más időponttal vagy másik megállóval.',
  'plan.noSchedule': 'A menetrend még nincs letöltve. Amint megvan, lehet tervezni.',
  'plan.scheduleLoading': 'Menetrend betöltése…',
  'plan.pickEnds': 'Hova mész?',
  'plan.spare': '{n} perc ráhagyás',
  'plan.riskyAt': 'Szoros átszállás {stop}',
  'plan.changeAt': 'Átszállás {stop}',
  'plan.risky': 'Kevés idő az átszállásra',
  'plan.change': 'Átszállás ugyanitt',
  'plan.missed': 'Valószínűleg nem éred el ezt az átszállást',
  'plan.others': 'Ezek is odavisznek',
  'plan.details': 'Részletek',
  'plan.liveTimes': 'Valós idejű adatok',
  'plan.cancelled': 'Törölve',
  'plan.destination': 'Úti cél',
  'journey.start': 'Utazás indítása',
  'journey.title': 'Utazásod',
  'journey.end': 'Utazás befejezése',
  'journey.departsIn': '{n} perc múlva indul',
  'journey.departsNow': 'Most indul',
  'journey.left': 'Már elment',
  'journey.offIn': 'Leszállás {n} perc múlva',
  'journey.offNow': 'Most szállj le',
  'journey.then': 'utána {line}, {time}',
  'journey.walkLeft': 'Még {n} perc',
  'journey.there': 'Megérkeztél',
  'journey.cancelled': '{line}: törölve',
  'journey.missed': 'Valószínűleg nem éred el {line}',
  'journey.others': 'Más lehetőségek',
  'journey.caught': 'Elértem',
  'journey.othersFrom': 'Más lehetőségek {stop} indulva',
  'journey.noOthers': 'Nincs más lehetőség.',
  'journey.planNow': 'A terved',
  'journey.word.cancelled': 'Törölve',
  'journey.word.missed': 'Lekésed',
  'journey.word.risky': 'Szoros',
  'journey.note.from': 'innen: {stop}',
  'journey.note.leaves': 'Felszállás itt:',
  'journey.note.off': 'Leszállás itt:',
  'journey.note.more': '… még {n} átszállás',
  'journey.earlier': 'Korábbi indulások',
  'journey.alreadyLeft': 'Már elment',
  'journey.alreadyLeftHint': 'Ezek egyikén utazol? Válaszd ki, és onnan tervezzük tovább az utat.',
  'journey.ahead': 'Még nem ment el',
  'journey.noEarlier': 'Nincs korábbi indulás.',
  'journey.later': 'Később',
}

/** Every text; also where the iPhone app's come from (scripts/sync-ios-strings.ts) */
export const catalogue: Record<Locale, Record<MessageKey, Message>> = { en, hu, pt }

// ---- Locale store ----

const KEY = 'locale'
const listeners = new Set<() => void>()

function readSetting(): LocaleSetting {
  try {
    const v = storage.getItem(KEY)
    return v === 'en' || v === 'hu' || v === 'pt' ? v : 'auto'
  } catch {
    return 'auto'
  }
}

function browserLocale(): Locale {
  try {
    const l = (platform().deviceLanguage() ?? '').toLowerCase()
    return l.startsWith('hu') ? 'hu' : l.startsWith('pt') ? 'pt' : 'en'
  } catch {
    return 'en'
  }
}

/** The language actually shown. */
export function getLocale(): Locale {
  const s = readSetting()
  return s === 'auto' ? browserLocale() : s
}

/** BCP 47 tag for Intl / toLocale* formatting. */
export function intlLocale(locale: Locale = getLocale()) {
  return locale === 'hu' ? 'hu-HU' : locale === 'pt' ? 'pt-PT' : 'en-GB'
}

/** Call once at startup: follows device language changes in 'auto', and calls  with the language shown now and on each change. */
export function initLocale(apply?: (locale: Locale) => void) {
  if (apply) {
    const run = () => apply(getLocale())
    run()
    listeners.add(run)
  }
  platform().onDeviceLanguageChange(() => listeners.forEach((l) => l()))
}

export function setLocaleSetting(s: LocaleSetting) {
  try {
    if (s === 'auto') storage.removeItem(KEY)
    else storage.setItem(KEY, s)
  } catch {
    // Storage blocked: nothing persists, the default (auto) stays
  }
  listeners.forEach((l) => l())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useLocaleSetting(): [LocaleSetting, (s: LocaleSetting) => void] {
  const setting = useSyncExternalStore(subscribe, readSetting, () => 'auto' as LocaleSetting)
  const set = useCallback((s: LocaleSetting) => setLocaleSetting(s), [])
  return [setting, set]
}

export function useLocale(): Locale {
  return useSyncExternalStore(subscribe, getLocale, () => 'en' as Locale)
}

// ---- Formatting ----

type Params = Record<string, string | number>

const pluralRules = new Map<Locale, { select(n: number): string }>()
// Hermes (Android) has no Intl.PluralRules. For en, hu and pt-PT "one" is exactly 1 (CLDR), so that is the fallback.
const ONE_IS_ONE = { select: (n: number) => (n === 1 ? 'one' : 'other') }
function pick(locale: Locale, msg: Message, n: number | undefined): string {
  if (typeof msg === 'string') return msg
  let rules = pluralRules.get(locale)
  if (!rules) pluralRules.set(locale, (rules = typeof Intl.PluralRules === 'function' ? new Intl.PluralRules(intlLocale(locale)) : ONE_IS_ONE))
  return rules.select(n ?? 0) === 'one' ? msg.one : msg.other
}

function raw(locale: Locale, key: MessageKey, n: number | undefined) {
  return pick(locale, catalogue[locale][key] ?? en[key] ?? key, n)
}

export function translate(locale: Locale, key: MessageKey, params?: Params): string {
  const text = raw(locale, key, typeof params?.n === 'number' ? params.n : undefined)
  return params ? text.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m)) : text
}

export type TFunction = {
  (key: MessageKey, params?: Params): string
  /** Like t(), but params can be React nodes (e.g. a styled name). `count` picks the plural form. */
  rich: (key: MessageKey, params: Record<string, ReactNode>, count?: number) => ReactNode
  locale: Locale
}

function makeT(locale: Locale): TFunction {
  const t = ((key: MessageKey, params?: Params) => translate(locale, key, params)) as TFunction
  t.rich = (key, params, count) =>
    raw(locale, key, count)
      .split(/(\{\w+\})/)
      .filter((part) => part !== '')
      .map((part, i) => {
        const name = /^\{(\w+)\}$/.exec(part)?.[1]
        return createElement(Fragment, { key: i }, name && name in params ? params[name] : part)
      })
  t.locale = locale
  return t
}

/** `t(key, params?)` in the current language; re-renders when it changes. */
export function useT(): TFunction {
  const locale = useLocale()
  return useMemo(() => makeT(locale), [locale])
}

/** The language choices in Settings, in order ("auto": the device's language) */
export const LANGUAGE_OPTIONS: { value: LocaleSetting; label: MessageKey }[] = [
  { value: 'auto', label: 'settings.language.auto' },
  { value: 'en', label: 'settings.language.en' },
  { value: 'hu', label: 'settings.language.hu' },
  { value: 'pt', label: 'settings.language.pt' },
]

/** A size on disk: 4.1 MB, 850 KB (decimal units, as the system shows storage) */
export function formatBytes(n: number) {
  const f = new Intl.NumberFormat(intlLocale(), { maximumFractionDigits: 1 })
  return n >= 1e6 ? `${f.format(n / 1e6)} MB` : `${f.format(Math.max(1, Math.round(n / 1e3)))} KB`
}

/** Locale-aware number, e.g. 12.4 → "12,4" in Hungarian. */
export function formatNumber(n: number, options?: Intl.NumberFormatOptions) {
  return n.toLocaleString(intlLocale(), options)
}
