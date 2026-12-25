import type { Mark } from '@gone/shared/shownMarks'
import { memo } from 'react'
import { Image, type ImageStyle, type StyleProp, type ViewStyle } from 'react-native'
import { parse, SvgAst, type JsxAST, type SvgProps } from 'react-native-svg'
import { ICON_IMAGE } from './iconImages'
import { ICON_XML, MARK_XML } from './iconXml'

const parsed = new Map<string, JsxAST | null>()
/** An SVG text as a drawing. react-native-svg's SvgXml reads the text again for every icon mounted; here once each */
export function Drawing({ xml, ...props }: SvgProps & { xml: string }) {
  let ast = parsed.get(xml)
  if (ast === undefined) parsed.set(xml, (ast = parse(xml)))
  return <SvgAst ast={ast} override={props} />
}

/**
 * The app's icons: the same drawings as the web app (Mynaui, mynaui.com/icons, plus its own), from iconXml.ts. Names follow
 * web/src/components/Icons.tsx. `color` is the stroke/fill (currentColor in the SVGs).
 */
export type IconName = keyof typeof ICON_XML
export type IconProps = { size?: number; color: string; style?: StyleProp<ViewStyle>; label?: string }

export const Icon = memo(function Icon({ name, size = 24, color, style, label }: IconProps & { name: IconName }) {
  return (
    <Drawing
      xml={ICON_XML[name]}
      width={size}
      height={size}
      color={color}
      style={style}
      accessible={!!label}
      accessibilityLabel={label}
      accessibilityElementsHidden={!label}
      importantForAccessibility={label ? 'yes' : 'no-hide-descendants'}
    />
  )
})

/**
 * An icon that stands on every row of a list, as a tinted picture: one view, where a drawing is four (a stop's page has seventy of these,
 * and they were a quarter of the work of opening it). Only the sizes in iconImages.ts.
 */
export const Picture = memo(function Picture({ name, size, color, style, label }: { name: keyof typeof ICON_IMAGE; size: number; color: string; style?: StyleProp<ImageStyle>; label?: string }) {
  return (
    <Image
      source={ICON_IMAGE[name]}
      fadeDuration={0}
      style={[{ width: size, height: size, tintColor: color }, style]}
      accessible={!!label}
      accessibilityLabel={label}
      importantForAccessibility={label ? 'yes' : 'no-hide-descendants'}
    />
  )
})

const named = (name: IconName) => (p: IconProps) => <Icon name={name} {...p} />

export const SearchIcon = named('Search')
export const ChevronIcon = named('ChevronRight')
export const ChevronUpIcon = named('ChevronUp')
export const ChevronDownIcon = named('ChevronDown')
export const ArrowRightIcon = named('ArrowRight')
export const ChevronsIcon = named('ChevronsRight')
export const UpDownIcon = named('ArrowUpDown')
export const RefreshIcon = named('Refresh')
export const FollowIcon = named('Mobile')
export const WheelchairIcon = named('Wheelchair')
export const SwapIcon = named('ArrowLeftRight')
export const MenuIcon = named('Menu')
export const HomeIcon = named('Home')
export const BusIcon = named('Train')
/** The tilted arrow; the upright one is your location */
export const PlanIcon = named('NavigationOne')
export const WalkIcon = named('Walk')
export const PinIcon = named('MapPin')
export const MapIcon = named('Map')
export const GearIcon = named('Cog')
export const CloseIcon = named('X')
export const ListIcon = named('Rows')
export const TimetableViewIcon = named('GridOne')
export const TimeOrderIcon = named('Menu')
export const BoardIcon = named('SquareHalf')
export const GridIcon = named('Grid')
export const ClockIcon = named('ClockCircle')
export const CheckIcon = named('Check')
export const LayersIcon = named('LayersThree')
export const SunIcon = named('Sun')
export const MoonIcon = named('Moon')
export const SystemThemeIcon = named('CircleHalf')
export const SnowIcon = named('Snow')
export const RangeIcon = named('Range')
export const CompassIcon = named('Compass')
export const BackIcon = named('ArrowLeft')
export const TrashIcon = named('Trash')
export const MinusIcon = named('Minus')
export const PlusIcon = named('Plus')
export const ExternalLinkIcon = named('ExternalLink')
export const DangerIcon = named('DangerTriangle')
export const LocationIcon = ({ filled, ...p }: IconProps & { filled?: boolean }) => <Icon name={filled ? 'NavigationSolid' : 'Navigation'} {...p} />
export const StarIcon = ({ filled, ...p }: IconProps & { filled?: boolean }) => <Icon name={filled ? 'StarSolid' : 'Star'} {...p} />

/** One of BKK's legend marks (front door, replacement, accessible, on request, circular, bikes), as web's MarkIcon */
export const MarkIcon = memo(function MarkIcon({ mark, size = 16, color, style, label }: IconProps & { mark: Mark | 'bikes' }) {
  if (size === 16) return <Picture name={`${mark}16`} size={size} color={color} style={style as StyleProp<ImageStyle>} label={label} />
  return <Drawing xml={MARK_XML[mark]} width={size} height={size} color={color} style={style} accessibilityLabel={label} />
})
