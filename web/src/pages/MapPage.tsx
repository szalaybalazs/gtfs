import TransitMap from '../components/TransitMap'

/** The Map page: the transit map over the whole page, no header */
export default function MapPage() {
  return (
    <div className="relative h-[calc(100dvh-var(--tabbar-total,0px))]">
      <TransitMap />
    </div>
  )
}
