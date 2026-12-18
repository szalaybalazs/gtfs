import type { ComponentRef } from 'react'
import { PixelRatio, Text as RNText, TextInput as RNTextInput, useWindowDimensions, type TextInputProps, type TextProps } from 'react-native'

/**
 * How far texts grow with the phone's text size (T-72): up to the largest ordinary size. Above it the rows' fixed parts
 * (badges, time columns) no longer fit, and the phone's own display zoom is the better tool.
 */
export const TEXT_MAX = 1.35

/** The phone's text size as a factor, capped as the texts are: for the boxes that have to grow with their text */
export const textScale = () => Math.min(PixelRatio.getFontScale(), TEXT_MAX)
/** The same, followed when the setting changes */
export const useTextScale = () => Math.min(useWindowDimensions().fontScale, TEXT_MAX)

/** React Native's Text, growing with the phone's text size up to `TEXT_MAX`. Every text of the app is this one. */
export function Text(props: TextProps) {
  return <RNText maxFontSizeMultiplier={TEXT_MAX} {...props} />
}

/** The same for a field. (`ref` is an ordinary prop since React 19.) */
export function TextInput(props: TextInputProps) {
  return <RNTextInput maxFontSizeMultiplier={TEXT_MAX} {...props} />
}
export type TextInput = ComponentRef<typeof RNTextInput>
