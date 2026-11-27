import { useT } from '@gone/shared/i18n'

/** A platform's own card, below what you came for: the number on its sign. */
export default function StopDetails({ stop }: { stop: { stopId: string; code?: string | null } }) {
  const t = useT()
  return (
    <section>
      <h2 className="px-1 pb-heading text-xl font-bold">{t('stop.details')}</h2>
      <p className="rounded-2xl bg-surface p-gutter font-mono text-[15px] font-medium">#{stop.code || stop.stopId}</p>
    </section>
  )
}
