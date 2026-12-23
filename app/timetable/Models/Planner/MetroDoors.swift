//
//  MetroDoors.swift
//  timetable
//
//  Which carriage and door of a metro train stops at the way out, or at the way to the next line (T-93; no state). M2, M3 and M4.
//  First collected by riding them for https://velvet.hu/bpma/2015/06/17/metro/ (Velvet, 2015); the texts and drawings here are ours. M3 was
//  rebuilt since (2017 to 2023): where a ride shows something else, it is put right here.
//

import Foundation

enum MetroDoors {
    /// Counted from the front of the train as it goes
    struct Spot: Hashable, Sendable { let car: Int; let door: Int; /** where it leads, when a station has several ways out */ let place: String? }
    struct Plan: Hashable, Sendable {
        let cars: Int
        let spots: [Spot]
        /// Standing on the platform and facing the train, its front is on the right. The metro keeps to the right: on a platform between the
        /// tracks it goes to your left, on one beside them to your right
        let frontRight: Bool
    }
    static let doors = 4

    private enum Leads { case out(String?), line(String) }
    /// `car` and `door` count from the end of the train that points to the first of `stations`. `first`: only for trains to that end (true)
    /// or to the other (false)
    private struct Known { let car: Int; let door: Int; let station: String; let leads: Leads; var first: Bool? = nil }
    /// `beside`: the stations with a platform on each side of the tracks; everywhere else it is between them. From the stations' pages on the
    /// Hungarian Wikipedia, BKK's lifts and how far apart the two tracks are drawn (2026-12-24). At a terminus the train may leave from either
    /// track: taken as between them. `besideOut`: only for trains away from the first station (Határ út has three tracks)
    private struct Line { let cars: Int; let stations: [String]; let beside: Set<String>; var besideOut: Set<String> = []; let known: [Known] }

    private static func at(_ car: Int, _ door: Int, _ stations: String..., leads: Leads = .out(nil), first: Bool? = nil) -> [Known] {
        stations.map { Known(car: car, door: door, station: $0, leads: leads, first: first) }
    }

    private static let lines: [String: Line] = [
        "M2": Line(cars: 5, stations: ["Örs vezér tere", "Pillangó utca", "Puskás Ferenc Stadion", "Keleti pályaudvar", "Blaha Lujza tér", "Astoria", "Deák Ferenc tér",
                                       "Kossuth Lajos tér", "Batthyány tér", "Széll Kálmán tér", "Déli pályaudvar"], beside: ["Pillangó utca"], known: [
            at(1, 1, "Örs vezér tere", "Puskás Ferenc Stadion"),
            at(2, 3, "Pillangó utca", first: false), at(2, 3, "Keleti pályaudvar"),
            at(2, 4, "Batthyány tér"),
            at(3, 1, "Pillangó utca", first: true), at(3, 1, "Kossuth Lajos tér"),
            at(3, 2, "Pillangó utca", first: false),
            at(3, 3, "Keleti pályaudvar", leads: .line("M4")), at(3, 3, "Deák Ferenc tér", leads: .line("M1")),
            at(3, 4, "Déli pályaudvar"),
            at(4, 2, "Széll Kálmán tér"), at(4, 3, "Blaha Lujza tér"),
            at(5, 1, "Deák Ferenc tér", leads: .line("M3")), at(5, 3, "Astoria"), at(5, 4, "Puskás Ferenc Stadion"),
        ].flatMap { $0 }),
        "M3": Line(cars: 6, stations: ["Újpest-központ", "Újpest-városkapu", "Gyöngyösi utca", "Forgách utca", "Göncz Árpád városközpont", "Dózsa György út", "Lehel tér",
                                       "Nyugati pályaudvar", "Arany János utca", "Deák Ferenc tér", "Ferenciek tere", "Kálvin tér", "Corvin-negyed", "Semmelweis Klinikák",
                                       "Nagyvárad tér", "Népliget", "Ecseri út", "Pöttyös utca", "Határ út", "Kőbánya-Kispest"],
                   beside: ["Újpest-központ", "Újpest-városkapu", "Gyöngyösi utca", "Forgách utca", "Göncz Árpád városközpont", "Dózsa György út", "Népliget", "Ecseri út",
                            "Pöttyös utca"], besideOut: ["Határ út"], known: [
            at(1, 1, "Újpest-városkapu", "Gyöngyösi utca", "Lehel tér", "Népliget", "Forgách utca", "Pöttyös utca", "Kőbánya-Kispest"),
            at(1, 3, "Deák Ferenc tér", leads: .line("M2")), at(1, 3, "Corvin-negyed"),
            at(2, 1, "Nagyvárad tér", "Kőbánya-Kispest"),
            at(3, 2, "Nyugati pályaudvar", leads: .out("Váci út")), at(3, 2, "Ferenciek tere", "Kálvin tér", "Nagyvárad tér"),
            at(3, 4, "Göncz Árpád városközpont", "Dózsa György út"),
            at(4, 1, "Göncz Árpád városközpont", "Kőbánya-Kispest"), at(4, 1, "Deák Ferenc tér", leads: .line("M2")),
            at(4, 3, "Lehel tér", "Nagyvárad tér", "Ecseri út"),
            at(5, 1, "Újpest-központ"), at(5, 2, "Nyugati pályaudvar", leads: .line("4-6")), at(5, 3, "Deák Ferenc tér", leads: .line("M1")),
            at(5, 4, "Gyöngyösi utca", "Kőbánya-Kispest"),
            at(6, 1, "Arany János utca", "Semmelweis Klinikák"),
            at(6, 4, "Újpest-városkapu", "Forgách utca", "Lehel tér", "Határ út", "Kőbánya-Kispest"), at(6, 4, "Kálvin tér", leads: .line("M4")),
        ].flatMap { $0 }),
        "M4": Line(cars: 4, stations: ["Kelenföld vasútállomás", "Bikás park", "Újbuda-központ", "Móricz Zsigmond körtér", "Szent Gellért tér - Műegyetem", "Fővám tér",
                                       "Kálvin tér", "Rákóczi tér", "II. János Pál pápa tér", "Keleti pályaudvar"], beside: [], known: [
            at(1, 1, "Kelenföld vasútállomás", leads: .out("Őrmező")), at(1, 4, "Móricz Zsigmond körtér", leads: .out("Fehérvári út")),
            at(2, 2, "Bikás park"), at(2, 3, "Móricz Zsigmond körtér", "Kálvin tér"),
            at(2, 4, "Keleti pályaudvar", leads: .line("M2")), at(2, 4, "Fővám tér"),
            at(3, 1, "Kelenföld vasútállomás"), at(3, 2, "Kálvin tér", leads: .line("M3")), at(3, 2, "II. János Pál pápa tér"),
            at(3, 4, "Szent Gellért tér - Műegyetem", "Rákóczi tér"),
            at(4, 1, "Keleti pályaudvar"), at(4, 4, "Kelenföld vasútállomás", leads: .out("Vasútállomás")), at(4, 4, "Újbuda-központ"),
        ].flatMap { $0 }),
    ]

    /// The station as it is called here: a platform's name may end in the line's letter ("Astoria M")
    private static func plain(_ name: String) -> String { name.replacingOccurrences(of: #"(\s*\+?\s*[MH])+$"#, with: "", options: .regularExpression) }

    /// Where to stand on a train of `line` from one station to another, getting off to change to `next` (nil: to go out). Nil: not known.
    static func plan(line: String, from: String, to: String, next: String?) -> Plan? {
        let from = plain(from), to = plain(to)
        guard let l = lines[line], let a = l.stations.firstIndex(of: from), let b = l.stations.firstIndex(of: to), a != b else { return nil }
        let first = b < a
        let here = l.known.filter { $0.station == to && ($0.first == nil || $0.first == first) }
        let wanted = next.map { ["4", "6"].contains($0) ? "4-6" : $0 }
        let change = here.filter { if case .line(let n) = $0.leads { n == wanted } else { false } }
        let out = here.filter { if case .out = $0.leads { true } else { false } }
        // (at Nyugati the way to the trams is a way out too, of the other end)
        let trams = here.filter { if case .line("4-6") = $0.leads { true } else { false } }
        let metro = wanted?.hasPrefix("M") == true
        let list = !change.isEmpty ? change : metro ? [] : out + trams
        guard !list.isEmpty else { return nil }
        let several = Set(list.map { "\($0.leads)" }).count > 1
        let spots = list.map { k -> Spot in
            var place: String?
            if several { switch k.leads { case .out(let p): place = p; case .line(let n): place = n } }
            return first ? Spot(car: k.car, door: k.door, place: place) : Spot(car: l.cars + 1 - k.car, door: doors + 1 - k.door, place: place)
        }
        return Plan(cars: l.cars, spots: spots.sorted { ($0.car, $0.door) < ($1.car, $1.door) }, frontRight: l.beside.contains(from) || (!first && l.besideOut.contains(from)))
    }

    /// Every station named has a place in its line's order, and every station of the line is known (for a check, see app/AGENTS.md)
    static var gaps: [String] {
        lines.flatMap { name, l in
            l.known.filter { !l.stations.contains($0.station) || !(1...l.cars).contains($0.car) || !(1...doors).contains($0.door) }.map { "\(name): \($0.station)?" }
                + l.beside.union(l.besideOut).filter { !l.stations.contains($0) }.map { "\(name): \($0)?" }
                + l.stations.filter { s in !l.known.contains { $0.station == s } }.map { "\(name): nothing of \($0)" }
        }
    }
}
