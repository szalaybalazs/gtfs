import type { Meta, StoryObj } from '@storybook/react-vite'
import type { ReactNode } from 'react'
import home from './landing/home.jpg'
import homeDark from './landing/home-dark.jpg'
import island from './landing/island.jpg'
import journey from './landing/journey.jpg'
import journeyDark from './landing/journey-dark.jpg'
import line from './landing/line.jpg'
import lock from './landing/lock.jpg'
import map from './landing/map.jpg'
import metro from './landing/metro.jpg'
import metroTrain from './landing/metro-train.jpg'
import plan from './landing/plan.jpg'
import planDark from './landing/plan-dark.jpg'
import planHu from './landing/plan-hu.jpg'
import routes from './landing/routes.jpg'
import station from './landing/station.jpg'
import stops from './landing/stops.jpg'
import trip from './landing/trip.jpg'

/**
 * A draft of the app's landing page, kept as a story until it has a home of its own (owner, 2026-12-18).
 * Its phone screens are screenshots of the iOS app from the simulator (owner: the web pages in frames did not look as good).
 * It claims only what the apps do: no push alerts, no store names, no prices; the one call to action is the web app.
 * Brought up to date 2026-12-24 (metro doors and exits, planning from on board, the Hungarian). The doors have not been checked on rides yet
 * (TASKS.md T-93): do that before this page goes public. The Hungarian examples are what `shared/src/hungarian.ts` gives.
 */
const meta: Meta = { title: 'Landing', parameters: { layout: 'fullscreen' }, globals: { viewport: { value: undefined } } }
export default meta

const SITE = 'https://budapestgone.com'

const CSS = `
.lp{--mg:#b5179e;--pink:#f0a6e4;--ink:#16181d;--mut:#555a66;--bg:#f6f5f8;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--ink);background:var(--bg);min-height:100vh;line-height:1.45;overflow-x:hidden}
.lp *{box-sizing:border-box}
.lp a{color:inherit}
.lp .wrap{max-width:1120px;margin:0 auto;padding:0 28px}
.lp h1{font-size:62px;line-height:1.02;font-weight:800;letter-spacing:-.025em;margin:0 0 20px}
.lp h2{font-size:40px;line-height:1.08;font-weight:800;letter-spacing:-.02em;margin:0 0 14px}
.lp h3{font-size:19px;font-weight:700;margin:0 0 6px}
.lp p{font-size:18px;color:var(--mut);margin:0 0 12px;max-width:31em}
.lp .lead{font-size:21px}
.lp .kick{font-size:13px;font-weight:700;letter-spacing:.09em;text-transform:uppercase;color:var(--mg);margin-bottom:12px}
.lp .cta{display:inline-block;background:var(--mg);color:#fff;font-weight:700;font-size:17px;padding:14px 24px;border-radius:14px;text-decoration:none;box-shadow:0 10px 24px -10px rgba(181,23,158,.7)}
.lp .ticks{list-style:none;padding:0;margin:18px 0 0}
.lp .ticks li{position:relative;padding-left:30px;font-size:17px;margin-bottom:10px;color:var(--ink)}
.lp .ticks li::before{content:"";position:absolute;left:0;top:3px;width:19px;height:19px;border-radius:50%;background:var(--mg)}
.lp .ticks li::after{content:"";position:absolute;left:6px;top:7px;width:6px;height:9px;border:solid #fff;border-width:0 2.5px 2.5px 0;transform:rotate(40deg) translate(-1px,-2px)}

/* the phone: 1em is a hundredth of its width, so the frame scales with it */
.lp .phone{position:relative;flex:none;width:100em;font-size:2.8px;border-radius:16.5em;background:#0b0c0f;padding:3em;box-shadow:0 0 0 .5em #2b2d33 inset,0 12em 22em -9em rgba(20,10,30,.55),0 3em 7em -2em rgba(20,10,30,.25)}
.lp .phone img{display:block;width:100%;aspect-ratio:722/1568;object-fit:cover;border-radius:13.6em}
.lp .phone .isl{position:absolute;left:50%;top:5.05em;width:28em;height:8.2em;margin-left:-14em;border-radius:5em;background:#000}
.lp .phone.s{font-size:2.3px}
.lp .phone.l{font-size:3.1px}

.lp nav{position:absolute;left:0;right:0;top:0;z-index:2}
.lp nav .wrap{display:flex;align-items:center;justify-content:space-between;height:76px}
.lp .logo{font-weight:800;font-size:21px;letter-spacing:-.02em;color:#fff;text-decoration:none}
.lp .logo b{color:var(--pink)}
.lp nav .go{color:#fff;font-weight:600;font-size:15px;text-decoration:none;border:1px solid rgba(255,255,255,.3);padding:8px 14px;border-radius:999px}

.lp .hero{position:relative;color:#fff;background:radial-gradient(900px 600px at 78% 40%,rgba(181,23,158,.5),transparent 65%),radial-gradient(700px 500px at 10% 110%,rgba(0,158,227,.22),transparent 60%),linear-gradient(160deg,#2a1232,#11131b);overflow:hidden}
.lp .hero>.wrap{display:flex;align-items:center;gap:36px;padding-top:120px;padding-bottom:0}
.lp .hero .txt{flex:1;min-width:0;padding-bottom:84px}
.lp .hero h1 em{font-style:normal;color:var(--pink)}
.lp .hero p{color:#cfd0dc;max-width:21em}
.lp .hero .kick{color:var(--pink)}
.lp .where{display:flex;gap:8px;flex-wrap:wrap;margin-top:22px}
.lp .where span{font-size:14px;font-weight:600;color:#e6e6ef;background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.14);padding:6px 12px;border-radius:999px}
.lp .fan{flex:none;display:flex;align-items:flex-end;justify-content:center;width:540px;height:620px;position:relative;margin-bottom:-70px}
.lp .fan .phone{position:absolute;bottom:0}
.lp .fan .a{left:28px;transform:rotate(-9deg);transform-origin:bottom right;bottom:-30px}
.lp .fan .c{right:0;transform:rotate(9deg);transform-origin:bottom left;bottom:-30px}
.lp .fan .b{z-index:1;bottom:20px}

.lp .lines{background:#fff;border-bottom:1px solid #e8e6ee;padding:20px 0}
.lp .lines .wrap{display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:center}
.lp .lines i{font-style:normal;font-size:14px;color:#7a7f8a;margin:0 8px}
.lp .bdg{display:inline-block;min-width:46px;text-align:center;font-weight:800;font-size:15px;padding:5px 9px;border-radius:8px;color:#fff}

.lp .sec{padding:96px 0}
.lp .sec .wrap{display:flex;gap:64px;align-items:center}
.lp .sec.flip .wrap{flex-direction:row-reverse}
.lp .sec .txt{flex:1;min-width:0}
.lp .pair{flex:none;display:flex;align-items:flex-start}
.lp .pair .phone + .phone{margin-left:-12px;margin-top:64px}
.lp .pair.apart .phone + .phone{margin-left:18px}
.lp .pair.up .phone + .phone{margin-top:-0px}
.lp .pair.up .phone:first-child{margin-top:64px}
.lp .white{background:#fff}
.lp .dark{background:linear-gradient(170deg,#161922,#1f1426);color:#fff}
.lp .dark p{color:#bfc1cf}
.lp .dark .kick{color:var(--pink)}
.lp .dark .ticks li{color:#eeeef5}
.lp .tint{background:linear-gradient(180deg,#f8e9f5,#f6f5f8)}

.lp .head{text-align:center;max-width:720px;margin:0 auto 48px;padding:0 28px}
.lp .head p{margin:0 auto}
.lp .row{display:grid;grid-template-columns:repeat(4,1fr);gap:28px;max-width:1120px;margin:0 auto;padding:0 28px}
.lp .row figure{margin:0;display:flex;flex-direction:column;align-items:center;text-align:center}
.lp .row figcaption{margin-top:20px}
.lp .row figcaption p{font-size:15px;margin:0}

.lp .plat{background:#11131b;color:#fff;padding:88px 0}
.lp .plat .head p{color:#bfc1cf}
.lp .plat .cols{display:grid;grid-template-columns:repeat(3,1fr);gap:20px;max-width:1120px;margin:0 auto;padding:0 28px}
.lp .plat .col{border:1px solid rgba(255,255,255,.12);background:rgba(255,255,255,.05);border-radius:24px;padding:28px}
.lp .plat .col h3{font-size:26px;letter-spacing:-.01em;margin-bottom:10px}
.lp .plat .col ul{margin:0;padding:0;list-style:none}
.lp .plat .col li{font-size:16px;color:#cfd0dc;padding:9px 0;border-top:1px solid rgba(255,255,255,.1)}
.lp .plat .col a{color:var(--pink);font-weight:600}

.lp .grid{display:grid;grid-template-columns:repeat(3,1fr);gap:18px;max-width:1120px;margin:0 auto;padding:0 28px}
.lp .card{background:#fff;border-radius:22px;padding:24px;border:1px solid #ebe9f0}
.lp .card p{font-size:15.5px;margin:0}
.lp .card .dot{min-width:38px;padding:0 9px;width:fit-content;height:38px;border-radius:12px;margin-bottom:14px;display:flex;align-items:center;justify-content:center;color:#fff;font-weight:800;font-size:15px}

.lp .end{margin:96px auto 0;max-width:1064px;border-radius:32px;background:linear-gradient(135deg,#b5179e,#7a1090);color:#fff;text-align:center;padding:64px 28px}
.lp .end h2{font-size:44px}
.lp .end p{color:#f6d8f1;margin:0 auto 24px}
.lp .end .cta{background:#fff;color:var(--mg);box-shadow:none}
.lp footer{text-align:center;color:#7a7f8a;font-size:14px;padding:40px 28px 48px}

.lp .cut{display:block;width:100%;max-width:460px;margin:22px 0;border-radius:18px;box-shadow:0 10px 30px -14px rgba(20,10,30,.35)}
.lp .say{list-style:none;padding:0;margin:20px 0 0;display:grid;grid-template-columns:auto 1fr;gap:10px 16px;align-items:baseline;max-width:30em}
.lp .say li{display:contents}
.lp .say i{font-style:normal;font-size:15px;color:var(--mut)}
.lp .say b{font-size:18px;font-weight:700;color:var(--ink)}
.lp .say em{font-style:normal;color:var(--mg)}

@media (max-width:1000px){
.lp .fan{width:430px;height:520px}
.lp .fan .phone{font-size:2.3px}
.lp .sec .wrap{gap:40px}
.lp .pair .phone{font-size:2.3px}
.lp .row .phone{font-size:1.9px}
}
@media (max-width:820px){
.lp h1{font-size:42px}
.lp h2{font-size:30px}
.lp .end h2{font-size:32px}
.lp p{font-size:17px}
.lp .lead{font-size:19px}
.lp .wrap{padding:0 22px}
.lp .hero>.wrap{flex-direction:column;align-items:stretch;padding-top:104px;gap:8px}
.lp .hero .txt{padding-bottom:36px}
.lp .fan{width:100%;max-width:400px;height:430px;margin:0 auto -60px}
.lp .fan .phone{font-size:1.9px}
.lp .sec{padding:64px 0}
.lp .sec .wrap,.lp .sec.flip .wrap{flex-direction:column;align-items:stretch;gap:36px}
.lp .pair{justify-content:center}
.lp .pair .phone{font-size:1.75px}
.lp .pair .phone + .phone{margin-left:-8px;margin-top:40px}
.lp .pair.apart .phone + .phone{margin-left:10px}
.lp .pair.up .phone:first-child{margin-top:40px}
.lp .pair.one .phone{font-size:2.5px}
.lp .row{grid-template-columns:repeat(2,1fr);gap:36px 14px;padding:0 22px}
.lp .row .phone{font-size:1.6px}
.lp .plat{padding:64px 0}
.lp .plat .cols,.lp .grid{grid-template-columns:1fr;padding:0 22px}
.lp .end{margin:64px 16px 0;padding:48px 22px}
.lp .lines i{display:none}
}
`

/**
 * A screenshot from the iOS simulator (landing/*.jpg, 722x1568: retake them there when the app changes).
 * `simctl io screenshot` leaves the Dynamic Island out, so the frame draws it; `island` is for a shot that has its own.
 */
function Phone({ shot, alt, size, className, island: own }: { shot: string; alt: string; size?: 's' | 'l'; className?: string; island?: boolean }) {
  return (
    <div className={['phone', size, className].filter(Boolean).join(' ')}>
      <img src={shot} alt={alt} loading="lazy" />
      {!own && <div className="isl" />}
    </div>
  )
}

/** A line's badge in its BKK colour */
function Badge({ name, bg, fg = '#fff' }: { name: string; bg: string; fg?: string }) {
  return (
    <span className="bdg" style={{ background: bg, color: fg }}>
      {name}
    </span>
  )
}

const YELLOW = '#ffd800'
const BUS = '#009ee3'
const TROLLEY = '#e41f18'
const LINES: [string, string, string?][] = [
  ['M1', YELLOW, '#111'],
  ['M2', '#e41f18'],
  ['M3', '#005ca5'],
  ['M4', '#4ca22f'],
  ['4', YELLOW, '#111'],
  ['6', YELLOW, '#111'],
  ['47', YELLOW, '#111'],
  ['49', YELLOW, '#111'],
  ['7', BUS],
  ['9', BUS],
  ['100E', BUS],
  ['72', TROLLEY],
  ['H5', '#821066'],
  ['H7', '#ee7203'],
  ['D14', '#2a5db0'],
  ['907', '#111'],
  ['979', '#111'],
]

function Shot({ shot, alt, title, children }: { shot: string; alt: string; title: string; children: ReactNode }) {
  return (
    <figure>
      <Phone shot={shot} alt={alt} size="s" />
      <figcaption>
        <h3>{title}</h3>
        <p>{children}</p>
      </figcaption>
    </figure>
  )
}

function Landing() {
  return (
    <div className="lp">
      <style>{CSS}</style>

      <div className="hero">
        <nav>
          <div className="wrap">
            <a className="logo" href={SITE}>
              Budapest<b>GONE</b>
            </a>
            <a className="go" href={SITE}>
              Open the web app
            </a>
          </div>
        </nav>
        <div className="wrap">
          <div className="txt">
            <div className="kick">Budapest public transport</div>
            <h1>
              Open it. <em>Your departures are already there.</em>
            </h1>
            <p className="lead">BudapestGONE keeps the whole timetable on your phone and lays live times over it. No spinner, no waiting, no signal needed.</p>
            <a className="cta" href={SITE} style={{ marginTop: 14 }}>
              Open the web app
            </a>
            <div className="where">
              <span>iPhone</span>
              <span>Android</span>
              <span>Web</span>
              <span>English · Magyar · Português</span>
            </div>
          </div>
          <div className="fan">
            <Phone className="a" shot={plan} alt="Three ways to Kelenföld, with live times" />
            <Phone className="b" size="l" shot={home} alt="Home: favourite stops and lines, then the stops nearby" />
            <Phone className="c" shot={map} alt="The map with vehicles moving on it" />
          </div>
        </div>
      </div>

      <div className="lines">
        <div className="wrap">
          {LINES.map(([name, bg, fg]) => (
            <Badge key={name} name={name} bg={bg} fg={fg} />
          ))}
          <i>metro, tram, bus, trolleybus, HÉV, boat, night lines, trains and Volán buses</i>
        </div>
      </div>

      <div className="sec">
        <div className="wrap">
          <div className="txt">
            <div className="kick">Favourites</div>
            <h2>Your stops and lines come first</h2>
            <p>Star the stops and lines you ride, and sort them into tabs of your own: Home, Work, the gym. Their next departures fill the first screen, counting down.</p>
            <p>The stops around you follow right below, wherever you happen to be.</p>
            <ul className="ticks">
              <li>A stop in one direction, or a whole station</li>
              <li>Lines as one-tap tiles</li>
              <li>Light and dark, following the phone</li>
            </ul>
          </div>
          <div className="pair">
            <Phone shot={home} alt="Favourites on the Home page" />
            <Phone shot={homeDark} alt="The same page in dark mode" />
          </div>
        </div>
      </div>

      <div className="sec dark flip">
        <div className="wrap">
          <div className="txt">
            <div className="kick">Offline</div>
            <h2>Works with no signal at all</h2>
            <p>The timetable of every line lives on the phone. Departures, favourites, full-day timetables and journey plans all answer in the metro tunnel, abroad with roaming off, or on a bad day for the network.</p>
            <p>When there is a connection, live delays are laid over what you already see. Nothing jumps, nothing reloads.</p>
            <ul className="ticks">
              <li>Departures appear the moment the app opens</li>
              <li>The planner runs on the phone</li>
              <li>The stored timetable keeps itself up to date</li>
            </ul>
          </div>
          <div className="pair up">
            <Phone shot={line} alt="Tram 4's timetable for the whole day" />
            <Phone shot={stops} alt="The stops nearby with their lines" />
          </div>
        </div>
      </div>

      <div className="sec white">
        <div className="wrap">
          <div className="txt">
            <div className="kick">Planning</div>
            <h2>Door to door, and honest about the change</h2>
            <p>Pick a stop, an address or a point on the map. Each plan says when to leave, how far the walk is and how many minutes you have to spare at every change.</p>
            <p>A change that is too tight is called risky, with the time you’d arrive if you miss it. Lines that take you the same way are listed next to the one you were told to board.</p>
            <ul className="ticks">
              <li>Live times in every plan</li>
              <li>Leave now, leave at, or arrive by</li>
              <li>Your walking pace, from slow to fast</li>
            </ul>
          </div>
          <div className="pair">
            <Phone shot={plan} alt="Three plans: the fastest, one with no changes, one later" />
            <Phone shot={journey} alt="A plan with its map and every step" />
          </div>
        </div>
      </div>

      <div className="sec flip">
        <div className="wrap">
          <div className="txt">
            <div className="kick">Metro</div>
            <h2>Stand at the right door</h2>
            <p>On the M2, M3 and M4 the plan draws the train as you see it from the platform and marks the door that stops nearest your exit, or your change.</p>
            <img className="cut" src={metroTrain} alt="The M3 as it stands at the platform: carriage 3, door 4 and carriage 6, door 2 are marked" loading="lazy" />
            <p>It also names the way in and out: Entrance D at Lehel tér, Exit A at Batthyány tér. The walk inside the station counts in the time you need.</p>
            <ul className="ticks">
              <li>The carriage and the door, counted from the front</li>
              <li>Exits by their letter, in the steps and on the map</li>
              <li>Works underground, like the rest</li>
            </ul>
          </div>
          <div className="pair one">
            <Phone shot={metro} size="l" alt="A metro journey: the door to use on the M3 and the M2, Entrance D and Exit A" />
          </div>
        </div>
      </div>

      <div className="sec tint">
        <div className="wrap">
          <div className="txt">
            <div className="kick">Journeys</div>
            <h2>Start the journey, pocket the phone</h2>
            <p>The lock screen says one thing at a time: where to walk, what to board and when it leaves, where to get off.</p>
            <p>On iPhone it sits in the Dynamic Island while you do something else. If a change turns risky, the journey offers other ways on from where you are.</p>
            <ul className="ticks">
              <li>Already on board? Plan on from the vehicle you’re sitting in</li>
              <li>Caught the one it thought you’d missed? Say so, and the plan carries on</li>
            </ul>
          </div>
          <div className="pair up apart">
            <Phone shot={lock} alt="A started journey on the lock screen" />
            <Phone shot={island} alt="The same journey in the Dynamic Island" island />
          </div>
        </div>
      </div>

      <div className="sec" style={{ paddingBottom: 72 }}>
        <div className="head">
          <div className="kick">Everything else</div>
          <h2>The whole network in your hand</h2>
          <p>Every stop, every line, and the vehicles on the road right now.</p>
        </div>
        <div className="row">
          <Shot shot={station} alt="Departures at Deák Ferenc tér, with a service alert" title="Stations and alerts">
            All platforms of a station in one list, with the diversions and closures that touch it on top.
          </Shot>
          <Shot shot={routes} alt="Every line as a tile" title="Every line">
            Metro to Volán bus, as tiles in their own colours. Search or filter by kind.
          </Shot>
          <Shot shot={trip} alt="A metro's stops with live times" title="Stop by stop">
            Tap a departure to see where it is now and when it reaches each stop.
          </Shot>
          <Shot shot={map} alt="Vehicles on the map" title="Live map">
            Stops and moving vehicles around you, with layers for the kinds you ride.
          </Shot>
        </div>
      </div>

      <div className="sec white flip">
        <div className="wrap">
          <div className="txt">
            <div className="kick">Magyarul</div>
            <h2>Hungarian the way you’d say it</h2>
            <p>Stop names and line numbers take their proper article and ending inside a sentence, so a warning reads like a person wrote it.</p>
            <ul className="say">
              <li>
                <i>at a stop</i>
                <b>
                  Szoros átszállás <em>a Deák Ferenc téren</em>
                </b>
              </li>
              <li>
                <i>from it</i>
                <b>
                  <em>az Oktogontól, Hűvösvölgyből</em>
                </b>
              </li>
              <li>
                <i>a line you catch</i>
                <b>
                  <em>a 6-ost, az M2-est, a 100E-t</em>
                </b>
              </li>
            </ul>
          </div>
          <div className="pair one">
            <Phone shot={planHu} size="l" alt="Tervek magyarul: Szoros átszállás a Deák Ferenc téren" />
          </div>
        </div>
      </div>

      <div className="plat">
        <div className="head">
          <div className="kick" style={{ color: '#f0a6e4' }}>
            Cross-platform
          </div>
          <h2>iPhone · Android · web</h2>
          <p>The same timetable and the same favourites model everywhere, built for each platform.</p>
        </div>
        <div className="cols">
          <div className="col">
            <h3>iPhone</h3>
            <ul>
              <li>Home-screen widgets for your favourites</li>
              <li>Journeys on the lock screen and in the Dynamic Island</li>
              <li>Finds the vehicle you’re on by your position</li>
              <li>Whole timetable stored offline</li>
            </ul>
          </div>
          <div className="col">
            <h3>Android</h3>
            <ul>
              <li>A favourites widget, sized to fit</li>
              <li>Your journey in a live notification</li>
              <li>Finds the vehicle you’re on by your position</li>
              <li>Whole timetable stored offline</li>
            </ul>
          </div>
          <div className="col">
            <h3>Web</h3>
            <ul>
              <li>Nothing to install</li>
              <li>Phone, tablet or desktop browser</li>
              <li>
                <a href={SITE}>budapestgone.com</a>
              </li>
            </ul>
          </div>
        </div>
      </div>

      <div className="sec" style={{ paddingBottom: 0 }}>
        <div className="wrap">
          <div className="txt">
            <div className="kick">After dark</div>
            <h2>Easy on the eyes on the last tram home</h2>
            <p>Every screen has a dark side, maps included. Night lines have their own filter, and each stop tells you when its last departure leaves.</p>
          </div>
          <div className="pair">
            <Phone shot={planDark} alt="Plans in dark mode" />
            <Phone shot={journeyDark} alt="A started journey in dark mode" />
          </div>
        </div>
      </div>

      <div className="sec" style={{ paddingBottom: 0 }}>
        <div className="grid">
          <div className="card">
            <div className="dot" style={{ background: '#821066' }}>
              H5
            </div>
            <h3>Every operator</h3>
            <p>BKK, HÉV, trains and the Volán buses around Budapest, in one list.</p>
          </div>
          <div className="card">
            <div className="dot" style={{ background: '#e0a800' }}>
              !
            </div>
            <h3>Service alerts</h3>
            <p>Ongoing and planned changes, shown on the lines and stops they affect.</p>
          </div>
          <div className="card">
            <div className="dot" style={{ background: '#b5179e' }}>
              3
            </div>
            <h3>Three languages</h3>
            <p>English, Magyar and Português, in the apps and on the web. The Hungarian gets its endings right.</p>
          </div>
          <div className="card">
            <div className="dot" style={{ background: '#ffd800', color: '#111' }}>
              47
            </div>
            <h3>Widgets</h3>
            <p>Your favourite stop's departures on the home screen, on iPhone and Android.</p>
          </div>
          <div className="card">
            <div className="dot" style={{ background: '#009ee3' }}>
              M
            </div>
            <h3>Nearby stops</h3>
            <p>The closest stops and every direction that leaves from them, sorted by distance.</p>
          </div>
          <div className="card">
            <div className="dot" style={{ background: '#111' }}>
              24
            </div>
            <h3>Full timetables</h3>
            <p>A line's whole day at any stop, as a list or as a grid.</p>
          </div>
        </div>
      </div>

      <div className="end">
        <h2>Try it on your way home</h2>
        <p>The web app opens in any browser. Nothing to install.</p>
        <a className="cta" href={SITE}>
          Open budapestgone.com
        </a>
      </div>
      <footer>BudapestGONE · Budapest public transport, on iPhone, Android and the web</footer>
    </div>
  )
}

export const Draft: StoryObj = { render: () => <Landing /> }
