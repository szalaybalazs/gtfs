// TODO(agent map): a small non-interactive map (MapLibre). Stub API so station/trip pages compile.
/** A small map of these stops (and optionally a trip's path); `onPress` opens it full screen */
export default function MiniMap(_props: { stops: { stopId: string; lat: number; lon: number; name?: string | null }[]; path?: [number, number][] | null; color?: string | null; height?: number; onPress?: () => void }) {
  return null
}
