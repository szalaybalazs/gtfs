import { SNOW_PATH } from '@gone/shared/snow'
import Svg, { Path } from 'react-native-svg'

/** The snow icon BKK's snowflake character is drawn as (as on web and iOS), in the text's colour; also works inside a Text */
export default function SnowIcon({ size, color }: { size: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" accessibilityLabel="❄">
      <Path d={SNOW_PATH} fill={color} />
    </Svg>
  )
}
