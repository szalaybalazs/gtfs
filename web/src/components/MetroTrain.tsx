import { drawn, trainWords, type TrainPlan } from '@gone/shared/planner/metroDoors'
import { useT } from '@gone/shared/i18n'
import { ArrowRightIcon } from './Icons'

/** A metro train as you see it from the platform, the door nearest the way out or the next line in the brand colour, an arrow the way it goes
 * (T-93; as on the iPhone, MetroTrain.swift) */
export default function MetroTrain({ plan }: { plan: TrainPlan }) {
  const t = useT()
  const arrow = <ArrowRightIcon className={`h-3 w-3.5 shrink-0 text-secondary ${plan.frontRight ? '' : 'rotate-180'}`} aria-hidden />
  return (
    <div className="py-2">
      <div aria-hidden className="flex items-center gap-0.5">
        {!plan.frontRight && arrow}
        {drawn(plan.cars, plan).map((car) => (
          <span key={car} className="flex h-2.5 w-10 min-w-0 items-end overflow-hidden rounded-[3px] border border-secondary/45 px-px">
            {drawn(plan.doors, plan).map((door) => {
              const it = plan.spots.some((s) => s.car === car && s.door === door)
              return (
                <span key={door} className="flex h-full flex-1 items-end justify-center">
                  <span data-door={it ? `${car}.${door}` : undefined} className={it ? 'h-3/4 w-1 bg-accent' : 'h-3/5 w-[1.5px] bg-secondary/35'} />
                </span>
              )
            })}
          </span>
        ))}
        {plan.frontRight && arrow}
      </div>
      {trainWords(plan, t).map((line) => (
        <p key={line} className="mt-1 text-note font-medium text-secondary">{line}</p>
      ))}
    </div>
  )
}
