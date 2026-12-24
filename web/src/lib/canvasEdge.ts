/** The edge of a black badge that stands on the page itself, where the dark theme's black would swallow it (`--color-edge`); none on cards */
export const canvasEdge = (color: string | null | undefined, onCanvas?: boolean) =>
  onCanvas && /^#?0{6}$/.test(color || '000000') ? 'inset 0 0 0 1px var(--color-edge)' : undefined
