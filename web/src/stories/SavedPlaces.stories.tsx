import type { Meta, StoryObj } from '@storybook/react-vite'
import { useEffect, type ReactNode } from 'react'
import { Route, Routes } from 'react-router'
import { HOME, removePlace, savePlace, setPlanForm, savedPlaces } from '@gone/shared/planner/places'
import { startSchedule } from '@gone/shared/schedule/store'
import PlacePage from '../pages/PlacePage'
import PlanPage from '../pages/PlanPage'
import { Page } from './harness'

/**
 * Saved places in the planner (T-94), to choose from (owner, 2026-12-24): as pills on the page, one tap plans the way there; or as rows in the
 * list a place is picked from, beside "Choose on the map". The real pages, with the real timetable; you stand at Kálvin tér.
 */
const meta: Meta = { title: 'Planner / Saved places', parameters: { layout: 'fullscreen' } }
export default meta
type Story = StoryObj

const HOME_AT = { name: 'Bartók Béla út 52', detail: '1111 Budapest', lat: 47.4775, lon: 19.044 }
const OTHERS = [
  { name: 'Work', place: { name: 'Váci út 1', detail: '1062 Budapest', lat: 47.5113, lon: 19.0567 } },
  { name: 'Grandma', place: { name: 'Örs vezér tere 24', detail: '1148 Budapest', lat: 47.503, lon: 19.1367 } },
]
/** The places as this story has them, before its page is drawn */
function places(home: boolean, others = 0) {
  for (const s of savedPlaces()) removePlace(s.id)
  if (home) savePlace(HOME, '', HOME_AT)
  for (const o of OTHERS.slice(0, others)) savePlace(null, o.name, o.place)
  setPlanForm({ from: 'here', to: null, mode: 'now', at: null, vehicle: null, asksTo: false })
}
function Schedule({ children }: { children: ReactNode }) {
  useEffect(startSchedule, [])
  return children
}
/** The planner with its place pages, so giving an address and the plus work here too */
const planner = (
  <Routes>
    <Route path="/plan" element={<PlanPage />} />
    <Route path="/plan/:end" element={<PlacePage />} />
    <Route path="/plan/:end/map" element={<PlacePage onMap />} />
  </Routes>
)
const plan = <Schedule><Page path="*" entry="/plan" element={planner} /></Schedule>
const list = <Schedule><Page path="*" entry="/plan/to" element={planner} /></Schedule>

export const PillsFirstTime: Story = { name: 'A · Pills: Home has no address yet', loaders: [() => places(false)], render: () => plan }
export const PillsHome: Story = { name: 'A · Pills: just Home', loaders: [() => places(true)], render: () => plan }
export const PillsMore: Story = { name: 'A · Pills: Home and two more', loaders: [() => places(true, 2)], render: () => plan }
export const Rows: Story = { name: 'B · Rows in the list', loaders: [() => places(true, 2)], render: () => list }

/** Both at once, on a wide screen */
export const Both: Story = {
  name: 'A and B side by side',
  globals: { viewport: { value: undefined } },
  loaders: [() => places(true, 2)],
  render: () => (
    <div className="flex flex-wrap justify-center gap-8 bg-fill p-8">
      {['pills', 'rows'].map((id, i) => (
        <figure key={id} className="m-0">
          <figcaption className="pb-3 text-center text-row font-semibold">{i ? 'B · Rows in the list' : 'A · Pills on the page'}</figcaption>
          <iframe title={id} src={`/iframe.html?id=${i ? 'planner-saved-places--rows' : 'planner-saved-places--pills-more'}&viewMode=story`} className="h-[740px] w-[375px] rounded-sheet border border-separator bg-canvas" />
        </figure>
      ))}
    </div>
  ),
}
