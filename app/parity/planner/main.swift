//
//  The Swift journey planner run on the cases server/scripts/dump-planner-cases.ts wrote, against the shared code's answers.
//  usage: parity <folder> [--time]      (run.sh builds and runs it)
//

import Foundation

let args = CommandLine.arguments.dropFirst()
guard let folder = args.first(where: { !$0.hasPrefix("--") }) else { fatalError("usage: parity <folder> [--time]") }
let timing = args.contains("--time")
func file(_ name: String) -> Data {
    guard let d = FileManager.default.contents(atPath: folder + "/" + name) else { fatalError("missing \(name) in \(folder)") }
    return d
}
let doc = try! JSONSerialization.jsonObject(with: file("cases.json")) as! [String: Any]
let stops = (try! JSONSerialization.jsonObject(with: file("stops.json")) as! [[String: Any]]).map {
    PlannerStop(stopId: $0["stopId"] as! String, station: $0["station"] as! String, name: $0["name"] as! String,
                lat: ($0["lat"] as! NSNumber).doubleValue, lon: ($0["lon"] as! NSNumber).doubleValue)
}

/// The schedule as it is, and with its calendar moved by `shift` days (the night the clocks go back)
struct World { let book: RouteBook; let net: PlannerNetwork }
var worlds: [Int: World] = [:]
func world(_ shift: Int) -> World {
    if let w = worlds[shift] { return w }
    var tables = ScheduleTables()
    for i in 0..<(doc["packs"] as! Int) { try! ScheduleDecoder.decodePack(file("pack-\(i).bin"), into: &tables) }
    for i in tables.masks.indices { tables.masks[i].base += shift }
    let data = ScheduleData(version: "local", builtAt: nil, tables: tables)
    let net = PlannerNetwork(data: data, stops: stops)
    net.applyWalks(doc["walks"] as! Bool ? file("walks.bin") : nil, exits: doc["exits"] as? Bool == true ? PlannerExits(file("exits.json")) : nil)
    let w = World(book: RouteBook(meta: tables.meta, scheduleRouteIds: tables.routes.map(\.routeId)), net: net)
    worlds[shift] = w
    return w
}

// MARK: An answer as text, the same on both sides

func unix(_ d: Date?) -> String { d.map { String(Int($0.timeIntervalSince1970.rounded())) } ?? "-" }
func line(_ r: Journey.Ride) -> String {
    ["R", r.line.routeId, r.headsign ?? "-", r.tripId, r.serviceDate, r.from.stopId ?? "-", r.to.stopId ?? "-", r.via.map { $0.stopId ?? "-" }.joined(separator: ","),
     unix(r.departure), unix(r.arrival), String(r.delay), String(r.arrivalDelay), r.live ? "1" : "0", r.cancelled ? "1" : "0", String(r.fromSeq), String(r.toSeq)].joined(separator: "|")
}
func lines(_ j: Journey) -> [String] {
    var out = [["J", j.hurry ? "1" : "0", j.labels.map(\.rawValue).joined(separator: ","), unix(j.departure), unix(j.arrival), String(j.walkM), String(j.walkS),
                String(j.effortS), j.gainS.map(String.init) ?? "-"].joined(separator: "|")]
    for leg in j.legs {
        switch leg {
        case .ride(let r): out.append(line(r))
        case .walk(let w):
            var f = ["W", w.role.rawValue, w.from.stopId ?? "-", w.to.stopId ?? "-", String(w.metres), String(w.seconds), unix(w.start)]
            if let c = w.connection {
                f += [String(c.availableS), String(c.marginS), String(c.needS), c.needS > 0 ? String(format: "%.1f", c.hurryKmh) : "-", c.fragile ? "1" : "0", c.missed ? "1" : "0", unix(c.ifMissed)]
            } else { f.append("-") }
            func exit(_ e: JourneyExit?) -> String { e.map { "\($0.station).\($0.index).\($0.label)\($0.name ?? "")\($0.lift ? "*" : "")" } ?? "-" }
            f += [String(w.stationS), String(w.minS), exit(w.fromExit), exit(w.toExit)]
            out.append(f.joined(separator: "|"))
        }
    }
    return out
}

// MARK: The cases

var same = 0, different = 0, journeys = 0, plans = 0, planSeconds = 0.0
var shown = 0
for c in doc["cases"] as! [[String: Any]] {
    let w = world(c["shift"] as! Int)
    func place(_ k: String) -> JourneyPoint {
        let p = c[k] as! [String: Any]
        return JourneyPoint(name: p["name"] as? String, lat: (p["lat"] as! NSNumber).doubleValue, lon: (p["lon"] as! NSNumber).doubleValue)
    }
    var q = JourneyQuery(from: place("from"), to: place("to"))
    q.fromStops = Set(c["fromStops"] as? [String] ?? [])
    q.toStops = Set(c["toStops"] as? [String] ?? [])
    q.settings.walkKmh = (c["walkKmh"] as! NSNumber).doubleValue
    if let walks = c["walks"] as? [String: Any] {
        func metres(_ k: String) -> [String: Double] { (walks[k] as! [String: NSNumber]).mapValues(\.doubleValue) }
        q.walks = KnownWalks(access: metres("access"), egress: metres("egress"), direct: (walks["direct"] as? NSNumber)?.doubleValue)
    }
    let at = Date(timeIntervalSince1970: (c["at"] as! NSNumber).doubleValue / 1000), now = Date(timeIntervalSince1970: (c["now"] as! NSNumber).doubleValue / 1000)
    let arrive = c["arrive"] as! Bool
    var got: [String] = []
    func say(_ title: String, _ list: [Journey]) {
        got.append("# \(title)")
        for j in list { got += lines(j) }
        journeys += list.count
    }
    func timed<T>(_ f: () -> T) -> T {
        let t = Date()
        defer { plans += 1; planSeconds += Date().timeIntervalSince(t) }
        return f()
    }
    if let on = c["aboard"] as? [String: String] {
        q.aboard = Aboard(routeId: on["routeId"]!, tripId: on["tripId"]!, serviceDate: on["serviceDate"]!)
        let rt = (c["rt"] as? [String: Any]).flatMap { ScheduleRealtime(json: try! JSONSerialization.data(withJSONObject: $0)) }
        say("aboard", timed { JourneyPlanner.plan(w.net, book: w.book, q, departAt: at, delays: rt.map { PlannerDelays($0, routes: Set(c["routes"] as! [String])) }) })
        compare(c, got)
        continue
    }
    let base = timed { arrive ? JourneyPlanner.plan(w.net, book: w.book, q, arriveBy: at, now: now) : JourneyPlanner.plan(w.net, book: w.book, q, departAt: at) }
    say("base", base)
    var first = base, delays: PlannerDelays?
    if let json = c["rt"] as? [String: Any], let rt = ScheduleRealtime(json: try! JSONSerialization.data(withJSONObject: json)) {
        let (look, cancelled) = JourneyLive.lookup(rt)
        if !arrive {
            delays = PlannerDelays(rt, routes: Set(c["routes"] as! [String]))
            first = timed { JourneyPlanner.plan(w.net, book: w.book, q, departAt: at, delays: delays) }
            say("delayed", first)
            // What the list shows of the journeys found before the realtime came
            say("listed", JourneyLive.listed(base, settings: q.settings, at: max(now, at), (look, cancelled)))
        }
        // The journeys found from the timetable, as their page would show them now
        let live = base.map { JourneyLive.updated($0, settings: q.settings, now: now, look, cancelled: cancelled, world: (w.net, w.book)) }
        say("live", live)
        for (k, j) in live.prefix(2).enumerated() {
            let o = JourneyLive.options(w.net, book: w.book, j, now: now, look, cancelled: cancelled)
            got.append("# options \(k) \(o.stops.sorted().joined(separator: ","))")
            for leg in o.found.keys.sorted() { for r in o.found[leg]! { got.append("\(leg) \(line(r))|\(unix(r.destinationArrival))") } }
        }
    }
    // Started (T-71): at each vehicle of the first journey the earlier ones and the plans from there, each put in its place
    if let after = c["started"] as? NSNumber, let j = base.first(where: { !$0.rides.isEmpty }) {
        let (look, cancelled) = JourneyLive.lookup((c["rt"] as? [String: Any]).flatMap { ScheduleRealtime(json: try! JSONSerialization.data(withJSONObject: $0)) } ?? ScheduleRealtime())
        for at in j.legs.indices {
            guard let ride = j.ride(at: at) else { continue }
            let now = ride.departure.addingTimeInterval(after.doubleValue / 1000)
            func word(_ s: JourneyStep) -> String { switch s { case .leave: "leave"; case .board: "board"; case .ride: "ride"; case .walk: "walk"; case .there: "there" } }
            let caught = j.caught(at), told = JourneyLive.updated(caught, settings: q.settings, now: now, look, cancelled: cancelled), cs = told.step(now)
            say("caught \(at) \(word(cs.step)) \(cs.trouble?.kind.rawValue ?? "-")", [caught, told])
            func put(_ title: String, _ rest: Journey) {
                let whole = j.with(rest: rest, at: at, now), s = whole.step(now)
                let kind = word(s.step)
                say("\(title) \(at) \(kind) \(s.trouble?.kind.rawValue ?? "-")", [whole])
            }
            let sooner = JourneyEarlier.rides(w.net, book: w.book, j, at: at, now: now, firsts: [], q, delays: delays, look, cancelled: cancelled, shown: [2, 3, 50][at % 3])
            got.append("# sooner \(at) \(sooner.more)")
            for e in sooner.list { put(e.left ? "left" : "ahead", e.rest) }
            let start = j.restFrom(at, now)!
            var ask = q
            ask.from = start.from
            ask.fromStops = Set([start.from.stopId].compactMap { $0 })
            ask.walks = KnownWalks()
            for p in JourneyPlanner.plan(w.net, book: w.book, ask, departAt: start.departAt, delays: delays).prefix(3) { put("rest", p) }
        }
    }
    // "Later", as the list asks for it
    var seen = Set(first.map(\.id))
    var last = JourneyPlanner.LaterFrom(at: at, departures: first.filter { !$0.rides.isEmpty && !$0.hurry }.map(\.departure))
    for k in 0..<(c["later"] as! Int) {
        let more = timed { JourneyPlanner.later(w.net, book: w.book, q, last: last, seen: seen, delays: delays) }
        say("later \(k) \(unix(more.last.at)) \(more.ended ? 1 : 0)", more.journeys)
        seen.formUnion(more.journeys.map(\.id))
        last = more.last
        if more.ended { break }
    }
    compare(c, got)
}
func compare(_ c: [String: Any], _ got: [String]) {
    let expect = c["expect"] as! [String]
    if got == expect { same += 1 } else {
        different += 1
        if shown < 5 {
            shown += 1
            let i = (0..<min(got.count, expect.count)).first { got[$0] != expect[$0] } ?? min(got.count, expect.count)
            print("case \(c["id"] as! String): line \(i) of \(expect.count) (Swift has \(got.count))")
            print("  shared: \(i < expect.count ? expect[i] : "(nothing)")")
            print("  Swift:  \(i < got.count ? got[i] : "(nothing)")")
        }
    }
}
if timing { print(String(format: "%d plans, %.1f ms each", plans, planSeconds * 1000 / Double(max(plans, 1)))) }
print("\(same)/\(same + different) cases identical (\(journeys) journeys)\(different > 0 ? ", \(different) different" : "")")
// Where to stand on the metro
var doorsWrong = 0
if let text = try? String(contentsOfFile: CommandLine.arguments[1] + "/doors.txt", encoding: .utf8), let file = FileManager.default.contents(atPath: CommandLine.arguments[1] + "/exits.json"), let metro = MetroDoors(file) {
    let lines = text.split(separator: "\n").map(String.init)
    for line in lines {
        let q = line.split(separator: "|", omittingEmptySubsequences: false).map(String.init)
        let p = metro.plan(from: q[0], to: q[1], next: q[2] == "-" ? nil : q[2])
        let got = p.map { p in "\(p.cars) \(p.doors) \(p.frontRight ? 1 : 0) " + p.spots.map { "\($0.car).\($0.door).\($0.place ?? "")" }.joined(separator: ",") } ?? "none"
        if got != q[3] { doorsWrong += 1; if doorsWrong < 4 { print("doors \(line): Swift has \(got)") } }
    }
    print("metro doors: \(lines.count - doorsWrong)/\(lines.count) the same")
}
exit(different == 0 && doorsWrong == 0 ? 0 : 1)
