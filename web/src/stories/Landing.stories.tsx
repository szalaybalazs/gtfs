import type { Meta, StoryObj } from '@storybook/react-vite'

/**
 * A first draft of the app's landing page, kept as a story until it has a home of its own (owner, 2026-12-18).
 * Its phone screens are not pictures: each is another story of this Storybook in a frame, so they follow the app's layout.
 * The lock screen card is drawn here after app/BudapestGONEWidgets/JourneyActivityWidget.swift.
 */
const meta: Meta = { title: 'Landing', parameters: { layout: 'fullscreen' }, globals: { viewport: { value: undefined } } }
export default meta

const CSS = `
.lp{font-family:system-ui,sans-serif;color:#16181d;background:#f6f5f8;min-height:100vh;line-height:1.45}
.lp *{box-sizing:border-box}
.lp section{max-width:1080px;margin:0 auto;padding:72px 28px;display:flex;gap:56px;align-items:center}
.lp section.flip{flex-direction:row-reverse}
.lp .txt{flex:1;min-width:0}
.lp h1{font-size:56px;line-height:1.05;font-weight:800;letter-spacing:-.02em;margin:0 0 18px}
.lp h1 em{font-style:normal;color:#b5179e}
.lp h2{font-size:34px;line-height:1.12;font-weight:800;letter-spacing:-.015em;margin:0 0 12px}
.lp p{font-size:18px;color:#4a4f5a;margin:0 0 10px;max-width:30em}
.lp .lead{font-size:21px}
.lp .kick{font-size:13px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#b5179e;margin-bottom:10px}
.lp .cta{display:inline-block;margin-top:18px;background:#b5179e;color:#fff;font-weight:700;font-size:17px;padding:13px 22px;border-radius:14px;text-decoration:none}
.lp .note{font-size:14px;color:#7a7f8a;margin-top:12px}
.lp .hero{background:linear-gradient(160deg,#2a1830,#141821);color:#fff}
.lp .hero p{color:#c9cbd6}
.lp .phone{flex:none;width:300px;height:620px;border-radius:44px;background:#0c0d10;padding:10px;box-shadow:0 30px 60px -20px rgba(20,10,30,.45)}
.lp .phone .scr{width:100%;height:100%;border-radius:35px;overflow:hidden;background:#fff}
.lp .phone iframe{width:375px;height:800px;border:0;transform:scale(.7467);transform-origin:0 0}
.lp .lock{flex:none;width:300px;height:620px;border-radius:44px;background:#0c0d10;padding:10px;box-shadow:0 30px 60px -20px rgba(20,10,30,.45)}
.lp .lock .scr{height:100%;border-radius:35px;background:linear-gradient(170deg,#6b4a2c,#2b2622 45%,#23262f);display:flex;flex-direction:column;justify-content:space-between;padding:54px 10px 26px;color:#fff}
.lp .lock .clock{text-align:center;font-size:74px;font-weight:600;line-height:1;opacity:.85}
.lp .lock .date{text-align:center;font-size:15px;opacity:.8;margin-bottom:4px}
.lp .act{border-radius:22px;background:rgba(80,82,92,.72);overflow:hidden;font-size:12px}
.lp .act .ban{background:rgba(200,130,10,.6);padding:6px 12px;font-weight:600;display:flex;gap:7px;align-items:center}
.lp .act .chip{background:#f59e0b;color:#000;border-radius:99px;padding:1px 7px;font-size:11px}
.lp .act .in{padding:10px 12px}
.lp .act .row{display:flex;align-items:flex-end;gap:8px}
.lp .act .g{color:rgba(235,235,245,.68)}
.lp .act .big{font-size:16px;font-weight:700}
.lp .act .min{margin-left:auto;font-size:22px;font-weight:700;white-space:nowrap}
.lp .act .ft{display:flex;align-items:center;gap:5px;margin-top:8px;color:rgba(235,235,245,.6)}
.lp .bd{display:inline-flex;align-items:center;justify-content:center;border-radius:5px;font-weight:700;min-width:32px;height:17px;font-size:11px;padding:0 5px;color:#fff}
.lp .grid{display:grid;grid-template-columns:repeat(3,1fr);gap:18px;max-width:1080px;margin:0 auto;padding:24px 28px 80px}
.lp .card{background:#fff;border-radius:20px;padding:22px}
.lp .card h3{font-size:18px;font-weight:700;margin:0 0 6px}
.lp .card p{font-size:15px;margin:0}
.lp footer{text-align:center;color:#7a7f8a;font-size:14px;padding:0 28px 48px}
@media (max-width:760px){.lp section,.lp section.flip{flex-direction:column;padding:48px 22px;gap:32px}.lp h1{font-size:40px}.lp h2{font-size:28px}.lp .grid{grid-template-columns:1fr}}
`

/** Another story of this Storybook, at a phone's size */
function Phone({ story }: { story: string }) {
  return (
    <div className="phone">
      <div className="scr">
        <iframe title={story} src={`iframe.html?id=${story}&viewMode=story`} scrolling="no" />
      </div>
    </div>
  )
}

const Badge = ({ line, color }: { line: string; color: string }) => (
  <span className="bd" style={{ background: color }}>
    {line}
  </span>
)

function LockScreen() {
  return (
    <div className="lock">
      <div className="scr">
        <div>
          <div className="date">Fri, Dec 18</div>
          <div className="clock">22:58</div>
        </div>
        <div className="act">
          <div className="ban">
            <span className="chip">Risky</span>Risky change at Bikás park
          </div>
          <div className="in">
            <div className="row">
              <div>
                <div className="g" style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
                  Get off <Badge line="M3" color="#005ca5" /> at
                </div>
                <div className="big">Kálvin tér</div>
              </div>
              <div className="min">1 min</div>
            </div>
            <div className="ft">
              then <Badge line="M4" color="#4ca22f" /> › <Badge line="58" color="#009fe3" />
              <span style={{ marginLeft: 'auto' }}>arrive 23:19</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function Landing() {
  return (
    <div className="lp">
      <style>{CSS}</style>
      <div className="hero">
        <section>
          <div className="txt">
            <div className="kick" style={{ color: '#f0a6e4' }}>Budapest public transport</div>
            <h1>
              Open it. <em style={{ color: '#f0a6e4' }}>Your departures are already there.</em>
            </h1>
            <p className="lead">BudapestGONE keeps the whole timetable on your phone and adds live times on top. No spinner, no waiting, no signal needed.</p>
            <a className="cta" href="https://budapestgone.com">Open the web app</a>
            <div className="note" style={{ color: '#9a9cab' }}>iPhone, Android and the web. Free, no account.</div>
          </div>
          <Phone story="pages--home" />
        </section>
      </div>

      <section className="flip">
        <div className="txt">
          <div className="kick">Departures</div>
          <h2>Every stop, the moment you ask</h2>
          <p>Buses, trams, metro, HÉV, trains and Volán buses in one list, with live delays where the vehicle reports them.</p>
          <p>Underground with no signal, the timetable still answers.</p>
        </div>
        <Phone story="pages--station-board" />
      </section>

      <section>
        <div className="txt">
          <div className="kick">Journeys</div>
          <h2>Start a journey and put the phone away</h2>
          <p>The lock screen says one thing at a time: where to walk, what to board, where to get off.</p>
          <p>If a change turns risky or you will miss it, you are told early, with other ways on from where you are.</p>
        </div>
        <LockScreen />
      </section>

      <section className="flip">
        <div className="txt">
          <div className="kick">Vehicles</div>
          <h2>Follow the one you are waiting for</h2>
          <p>See where your bus is now, how late it runs and every stop it still has to make.</p>
        </div>
        <Phone story="pages--trip" />
      </section>

      <div className="grid">
        <div className="card">
          <h3>Door to door</h3>
          <p>Plans with real walking routes and the right metro exit.</p>
        </div>
        <div className="card">
          <h3>Live map</h3>
          <p>Vehicles moving along their lines, filtered to the kinds you ride.</p>
        </div>
        <div className="card">
          <h3>Widgets</h3>
          <p>Your favourite stop on the home screen, on iPhone and Android.</p>
        </div>
        <div className="card">
          <h3>Favourites</h3>
          <p>Stops and lines grouped your way: home, work, anywhere.</p>
        </div>
        <div className="card">
          <h3>Service alerts</h3>
          <p>Diversions and closures on the lines and stops you look at.</p>
        </div>
        <div className="card">
          <h3>Three languages</h3>
          <p>English, Magyar, Português.</p>
        </div>
      </div>
      <footer>BudapestGONE · timetable data from BKK, MÁV and Volán</footer>
    </div>
  )
}

export const Draft: StoryObj = { render: () => <Landing /> }
