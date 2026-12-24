import {
  ArrowLeftRight,
  ArrowRight,
  ArrowUpDown,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ClockCircle,
  Cog,
  Grid,
  GridOne,
  Home,
  Map,
  MapPin,
  Menu,
  Navigation,
  NavigationOne,
  NavigationSolid,
  Plus,
  Refresh,
  Rows,
  Search,
  SquareHalf,
  Star,
  StarSolid,
  Train,
  Wheelchair,
  X,
} from '@mynaui/icons-react'
import type { SVGProps } from 'react'

/**
 * App icons, all from Mynaui (mynaui.com/icons) so they share one style.
 * Names stay app-level (HomeIcon, StarIcon…) so pages don't depend on the set.
 */
type P = SVGProps<SVGSVGElement>
const a = (props: P) => ({ 'aria-hidden': true as const, ...props })

export const RangeIcon = (props: P) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden {...props}>
    <circle cx="12" cy="12" r="9" />
    <circle cx="12" cy="12" r="5" />
    <circle cx="12" cy="12" r="1.2" fill="currentColor" />
  </svg>
)

export const CompassIcon = (props: P) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden {...props}>
    <circle cx="12" cy="12" r="9" />
    <path d="m15.5 8.5-2.2 4.8-4.8 2.2 2.2-4.8z" />
  </svg>
)

export const LocationIcon = ({ filled, ...props }: P & { filled?: boolean }) =>
  filled ? <NavigationSolid {...a(props)} /> : <Navigation {...a(props)} />
/** The tilted arrow; the upright one is your location */
export const PlanIcon = (props: P) => <NavigationOne {...a(props)} />
/** A walking figure (Mynaui has none), drawn in its stroke style */
export const WalkIcon = (props: P) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden {...props}>
    <circle cx="13" cy="4.5" r="1.75" />
    <path d="m7 21 3-5.5M17 21l-1.5-5-3.5-3 1-4.5M12 8.5 8.5 10 7.5 13.5M13 8.5l2 3 3 1" />
  </svg>
)
export const SearchIcon = (props: P) => <Search {...a(props)} />
export const ChevronIcon = (props: P) => <ChevronRight {...a(props)} />
export const ChevronUpIcon = (props: P) => <ChevronUp {...a(props)} />
export const ChevronDownIcon = (props: P) => <ChevronDown {...a(props)} />
export const ArrowRightIcon = (props: P) => <ArrowRight {...a(props)} />
export const UpDownIcon = (props: P) => <ArrowUpDown {...a(props)} />
export const RefreshIcon = (props: P) => <Refresh {...a(props)} />
export const WheelchairIcon = (props: P) => <Wheelchair {...a(props)} />
export const StarIcon = ({ filled, ...props }: P & { filled?: boolean }) =>
  filled ? <StarSolid {...a(props)} /> : <Star {...a(props)} />
export const PlusIcon = (props: P) => <Plus {...a(props)} />
export const SwapIcon = (props: P) => <ArrowLeftRight {...a(props)} />
export const MenuIcon = (props: P) => <Menu {...a(props)} />
export const HomeIcon = (props: P) => <Home {...a(props)} />
export const BusIcon = (props: P) => <Train {...a(props)} />
export const PinIcon = (props: P) => <MapPin {...a(props)} />
export const MapIcon = (props: P) => <Map {...a(props)} />
export const GearIcon = (props: P) => <Cog {...a(props)} />
export const CloseIcon = (props: P) => <X {...a(props)} />
export const ListIcon = (props: P) => <Rows {...a(props)} />
/** The three departure views: timetable (grid-one), time order (menu), lines board (square-half). Same on iOS. */
export const TimetableViewIcon = (props: P) => <GridOne {...a(props)} />
export const TimeOrderIcon = (props: P) => <Menu {...a(props)} />
export const BoardIcon = (props: P) => <SquareHalf {...a(props)} />
export const GridIcon = (props: P) => <Grid {...a(props)} />
export const ClockIcon = (props: P) => <ClockCircle {...a(props)} />
export const CheckIcon = (props: P) => <Check {...a(props)} />

/** Realtime marker (the BKK-style signal arcs), kept as before. */
export const LiveIcon = (props: P) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden {...props}>
    <path d="M5 19h.01M5 13a6 6 0 0 1 6 6M5 7a12 12 0 0 1 12 12" />
  </svg>
)
