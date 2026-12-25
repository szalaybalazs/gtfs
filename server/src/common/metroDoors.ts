// Which carriage and door of a metro train stops at the way out, or at the way to the next line (T-93): M2, M3 and M4, published
// in the exits file (server/docs/schedule-format.md, "Doors") so that every app reads one list.
// First collected by riding them for https://velvet.hu/bpma/2015/06/17/metro/ (Velvet, 2015). M3 was rebuilt since (2017 to
// 2023): where a ride shows something else, it is put right here.
// Puskás Ferenc Stadion (stairs at both ends of its platforms), Pillangó utca (each platform its own stairs) and Újpest-központ agree with
// the stairs drawn in OpenStreetMap (2026-12-25).

type All = (sql: string, ...params: any[]) => any[];

/** `car` and `door` count from the end of the train that points to the first of `stations`. `line`: it leads to that line ("4-6": the
 * trams), else out, by `place` when a station has several ways. `first`: only for trains to that end (true) or to the other (false) */
type Known = { car: number; door: number; station: string; line?: string; place?: string; first?: boolean };
/** `beside`: the stations with a platform on each side of the tracks; everywhere else it is between them. From the stations' pages on the
 * Hungarian Wikipedia, BKK's lifts and how far apart the two tracks are drawn (2026-12-24). At a terminus the train may leave from either
 * track: taken as between them. `besideOut`: only for trains away from the first station (Határ út has three tracks) */
type Line = { cars: number; stations: string[]; beside: string[]; besideOut?: string[]; known: Known[] };

export const DOORS_PER_CAR = 4;

const at = (car: number, door: number, stations: string | string[], more: Partial<Known> = {}): Known[] => [stations].flat().map((station) => ({ car, door, station, ...more }));

export const METRO_LINES: Record<string, Line> = {
  M2: {
    cars: 5,
    stations: ["Örs vezér tere", "Pillangó utca", "Puskás Ferenc Stadion", "Keleti pályaudvar", "Blaha Lujza tér", "Astoria", "Deák Ferenc tér", "Kossuth Lajos tér", "Batthyány tér", "Széll Kálmán tér", "Déli pályaudvar"],
    beside: ["Pillangó utca"],
    known: [
      at(1, 1, ["Örs vezér tere", "Puskás Ferenc Stadion"]),
      at(2, 3, "Pillangó utca", { first: false }),
      at(2, 3, "Keleti pályaudvar"),
      at(2, 4, "Batthyány tér"),
      at(3, 1, "Pillangó utca", { first: true }),
      at(3, 1, "Kossuth Lajos tér"),
      at(3, 2, "Pillangó utca", { first: false }),
      at(3, 3, "Keleti pályaudvar", { line: "M4" }),
      at(3, 3, "Deák Ferenc tér", { line: "M1" }),
      // (the street is the way M1 is: the owner, 2026-12-25; the article has no way out here)
      at(3, 3, "Deák Ferenc tér"),
      at(3, 4, "Déli pályaudvar"),
      at(4, 2, "Széll Kálmán tér"),
      at(4, 3, "Blaha Lujza tér"),
      at(5, 1, "Deák Ferenc tér", { line: "M3" }),
      at(5, 3, "Astoria"),
      at(5, 4, "Puskás Ferenc Stadion"),
    ].flat(),
  },
  M3: {
    cars: 6,
    stations: ["Újpest-központ", "Újpest-városkapu", "Gyöngyösi utca", "Forgách utca", "Göncz Árpád városközpont", "Dózsa György út", "Lehel tér", "Nyugati pályaudvar", "Arany János utca", "Deák Ferenc tér", "Ferenciek tere", "Kálvin tér", "Corvin-negyed", "Semmelweis Klinikák", "Nagyvárad tér", "Népliget", "Ecseri út", "Pöttyös utca", "Határ út", "Kőbánya-Kispest"],
    beside: ["Újpest-központ", "Újpest-városkapu", "Gyöngyösi utca", "Forgách utca", "Göncz Árpád városközpont", "Dózsa György út", "Népliget", "Ecseri út", "Pöttyös utca"],
    besideOut: ["Határ út"],
    known: [
      at(1, 1, ["Újpest-városkapu", "Gyöngyösi utca", "Lehel tér", "Népliget", "Forgách utca", "Pöttyös utca", "Kőbánya-Kispest"]),
      at(1, 3, "Deák Ferenc tér", { line: "M2" }),
      at(1, 3, "Corvin-negyed"),
      at(2, 1, ["Nagyvárad tér", "Kőbánya-Kispest"]),
      at(3, 2, "Nyugati pályaudvar", { place: "Váci út" }),
      at(3, 2, ["Ferenciek tere", "Kálvin tér", "Nagyvárad tér"]),
      at(3, 4, ["Göncz Árpád városközpont", "Dózsa György út"]),
      at(4, 1, ["Göncz Árpád városközpont", "Kőbánya-Kispest"]),
      at(4, 1, "Deák Ferenc tér", { line: "M2" }),
      at(4, 3, ["Lehel tér", "Nagyvárad tér", "Ecseri út"]),
      at(5, 1, "Újpest-központ"),
      at(5, 2, "Nyugati pályaudvar", { line: "4-6" }),
      at(5, 3, "Deák Ferenc tér", { line: "M1" }),
      at(5, 3, "Deák Ferenc tér"),
      at(5, 4, ["Gyöngyösi utca", "Kőbánya-Kispest"]),
      at(6, 1, ["Arany János utca", "Semmelweis Klinikák"]),
      at(6, 4, ["Újpest-városkapu", "Forgách utca", "Lehel tér", "Határ út", "Kőbánya-Kispest"]),
      at(6, 4, "Kálvin tér", { line: "M4" }),
    ].flat(),
  },
  M4: {
    cars: 4,
    stations: ["Kelenföld vasútállomás", "Bikás park", "Újbuda-központ", "Móricz Zsigmond körtér", "Szent Gellért tér - Műegyetem", "Fővám tér", "Kálvin tér", "Rákóczi tér", "II. János Pál pápa tér", "Keleti pályaudvar"],
    beside: [],
    known: [
      at(1, 1, "Kelenföld vasútállomás", { place: "Őrmező" }),
      at(1, 4, "Móricz Zsigmond körtér", { place: "Fehérvári út" }),
      at(2, 2, "Bikás park"),
      at(2, 3, ["Móricz Zsigmond körtér", "Kálvin tér"]),
      at(2, 4, "Keleti pályaudvar", { line: "M2" }),
      at(2, 4, "Fővám tér"),
      at(3, 1, "Kelenföld vasútállomás"),
      at(3, 2, "Kálvin tér", { line: "M3" }),
      at(3, 2, "II. János Pál pápa tér"),
      at(3, 4, ["Szent Gellért tér - Műegyetem", "Rákóczi tér"]),
      at(4, 1, "Keleti pályaudvar"),
      at(4, 4, "Kelenföld vasútállomás", { place: "Vasútállomás" }),
      at(4, 4, "Újbuda-központ"),
    ].flat(),
  },
};

/** A platform as published: its stop id, the train's carriages, 1 when the train goes to your right as you face it from there, and the doors
 * to leave it by, counted from the front of the train: `[car, door, line ("": out), place?]` */
export type DoorsRow = [stopId: string, cars: number, right: 0 | 1, spots: [car: number, door: number, line: string, place?: string][]];

/** The station as it is called here: a platform's name may end in the line's letter ("Astoria M") */
const plain = (name: string) => name.replace(/(\s*\+?\s*[MH])+$/, "");

/**
 * Every platform of the three lines, by the trips that call there: a platform serves one direction. `gaps`: stations of the feed not in the
 * list (renamed, or new), stations of the list the feed lacks, and platforms used both ways (left out).
 */
export function metroDoors(all: All): { doc: [perCar: number, platforms: DoorsRow[]]; gaps: string[] } {
  const rows: DoorsRow[] = [], gaps = new Set<string>();
  for (const [name, line] of Object.entries(METRO_LINES)) {
    /** stop id -> its station, and whether trains there go to the first station's end */
    const platforms = new Map<string, { station: number; first: boolean }>(), twoWay = new Set<string>();
    const place = new Map(line.stations.map((s, i) => [s, i]));
    for (const { trip } of all("SELECT min(t.trip_id) AS trip FROM trips t JOIN routes r ON r.route_id = t.route_id WHERE r.route_short_name = ? AND r.route_type = 1 GROUP BY t.route_id, t.direction_id, t.shape_id", name)) {
      const stops = all("SELECT st.stop_id, s.stop_name FROM stop_times st JOIN stops s ON s.stop_id = st.stop_id WHERE st.trip_id = ? ORDER BY st.stop_sequence", trip)
        .map((r) => ({ id: String(r.stop_id), name: plain(String(r.stop_name)), station: place.get(plain(String(r.stop_name))) }));
      for (const s of stops) if (s.station === undefined) gaps.add(`${name}: ${s.name} is not in the list`);
      const known = stops.filter((s) => s.station !== undefined);
      if (known.length < 2) continue;
      const toFirst = known[known.length - 1].station! < known[0].station!;
      for (const s of known) {
        // At a terminus one platform can serve both ways (Örs vezér tere): its doors are for the trains that end there
        const first = s.station === 0 || (s.station !== line.stations.length - 1 && toFirst);
        const had = platforms.get(s.id);
        if (had && had.first !== first) twoWay.add(s.id);
        platforms.set(s.id, { station: s.station!, first });
      }
    }
    for (const id of twoWay) (platforms.delete(id), gaps.add(`${name}: ${id} is used both ways`));
    line.stations.forEach((s, i) => [...platforms.values()].some((p) => p.station === i) || gaps.add(`${name}: no platform of ${s}`));
    for (const [id, { station, first }] of [...platforms].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      const s = line.stations[station];
      const spots = line.known.filter((k) => k.station === s && (k.first === undefined || k.first === first))
        .map((k): DoorsRow[3][number] => [first ? k.car : line.cars + 1 - k.car, first ? k.door : DOORS_PER_CAR + 1 - k.door, k.line ?? "", ...(k.place ? [k.place] as [string] : [] as unknown as [string])])
        .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      rows.push([id, line.cars, line.beside.includes(s) || (!first && !!line.besideOut?.includes(s)) ? 1 : 0, spots]);
    }
  }
  return { doc: [DOORS_PER_CAR, rows], gaps: [...gaps] };
}
