/** BKK marks Christmas-season lines with a snowflake character in the line name ("18❆"); it is drawn as the mynaui Snow icon instead. */
const SNOW = /[❄❅❆]/g
export const hasSnow = (name: string | null | undefined) => !!name && /[❄❅❆]/.test(name)
export const withoutSnow = (name: string) => name.replace(SNOW, '').trim()
/** mynaui "Snow" (solid, MIT), in the text colour; em-sized so it follows the font */
export const SNOW_PATH = 'M13.425 2.217a1 1 0 0 1 1.39 1.423l-.069.075L13 5.42v4.866l4.349-2.454.64-2.33.032-.097a1 1 0 0 1 1.897.626l-.482 1.756 1.817.477.098.03a1 1 0 0 1-.504 1.926l-.1-.022-2.405-.63L14.035 12l4.307 2.43 2.405-.63.1-.02a1 1 0 0 1 .406 1.955l-1.817.476.482 1.757.021.1a1 1 0 0 1-1.918.526l-.032-.098-.64-2.33L13 13.712v4.866l1.746 1.707.07.075a1 1 0 0 1-1.391 1.423l-.077-.068L12 20.398l-1.348 1.317a1 1 0 0 1-1.398-1.43L11 18.578v-4.866l-4.35 2.454-.64 2.33-.03.098a1 1 0 0 1-1.898-.626l.482-1.757-1.817-.476-.098-.03a1 1 0 0 1 .504-1.926l.1.022 2.404.629L9.964 12 5.657 9.57l-2.404.63-.1.02a1 1 0 0 1-.406-1.955l1.817-.477-.482-1.756-.021-.1a1 1 0 0 1 1.919-.526l.03.098.64 2.329L11 10.287V5.421L9.254 3.715l-.07-.075a1 1 0 0 1 1.391-1.423l.077.068L12 3.602l1.348-1.317z'
export const snowSvg = (em = 0.95) =>
  `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" style="display:inline-block;width:${em}em;height:${em}em;margin-left:.1em;vertical-align:-.12em"><path d="${SNOW_PATH}"/></svg>`
