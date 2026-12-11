import GtfsRealtimeBindings from "gtfs-realtime-bindings";
import { Resource } from "sst";

/**
 * BKK service alerts (works, diversions, replacement buses…) from the
 * GTFS-realtime Alerts feed. Kept in memory, refreshed every 5 minutes.
 */
const URL = "https://go.bkk.hu/api/query/v1/ws/gtfs-rt/full/Alerts.pb";
const TTL_MS = 5 * 60_000;

export type Alert = {
  id: string;
  header: Record<string, string>;
  description: Record<string, string>;
  url: string | null;
  start: number | null; // unix seconds
  end: number | null;
  updated: number | null; // unix seconds
  effect: string | null;
  routeIds: string[];
  stopIds: string[];
};

let cache: Alert[] = [];
let fetchedAt = 0;
let inflight: Promise<void> | undefined;

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…",
  aacute: "á", eacute: "é", iacute: "í", oacute: "ó", ouml: "ö", uacute: "ú", uuml: "ü",
  Aacute: "Á", Eacute: "É", Iacute: "Í", Oacute: "Ó", Ouml: "Ö", Uacute: "Ú", Uuml: "Ü",
};
/** Named and numeric HTML codes, in one pass so "&amp;#43;" stays literal text. Unknown ones are left as they are. */
export const decodeEntities = (text: string) =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (code, body: string) => {
    if (body[0] !== "#") return ENTITIES[body] ?? code;
    const n = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : Number(body.slice(1));
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : code;
  });

/** HTML description -> plain text with paragraph breaks (the app renders text, not HTML) */
export const toText = (html: string) =>
  decodeEntities(
    html
      .replace(/<\s*(br|\/p|\/li|\/div)\s*\/?>/gi, "\n")
      .replace(/<li[^>]*>/gi, "• ")
      .replace(/<[^>]+>/g, "")
  )
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n\n")
    .trim();

/** Language -> text. Empty translations are left out, so asking for them falls back to another language. */
export const translations = (t: any, text = false) =>
  Object.fromEntries(
    (t?.translation ?? [])
      .map((x: any) => [x.language || "hu", text ? toText(x.text ?? "") : decodeEntities(x.text ?? "").trim()])
      .filter(([, value]: [string, string]) => value)
  );

// BKK sends why a service changes only as the GTFS-realtime `cause` code; its description is then just the list of changes
// (bkkinfo.hu writes the "Due to …" sentence from the code itself). Add that sentence.
//
// Findings, 2026-11-26 (TASKS.md T-8):
// - The raw feed entry has no reason text, BKK's extension (field 1006) included: only the `cause` code.
// - BKK Info's pages do print one, in Hungarian (m.bkkinfo.hu/zavarok/<id>) and English (/en/zavarok/<id>).
//   154088 (OTHER_CAUSE) reads "forgalmi ok miatt" / "Due to traffic-related cause".
// - Page wording is finer than the code: CONSTRUCTION pages say "felújítás" or "építkezés".
// - Most notices carry no cause code (66 of 104). Some of their pages still give a reason (148130: "közműjavítás").
// Decision: keep the code wording for now; no page reading.
const CAUSES: Record<string, { en: string; hu: string }> = {
  // BKK Info words this code "forgalmi ok miatt" (checked on notice 154088)
  OTHER_CAUSE: { en: "traffic reasons", hu: "Forgalmi ok" },
  ACCIDENT: { en: "an accident", hu: "Baleset" },
  CONSTRUCTION: { en: "construction works", hu: "Építési munkák" },
  MAINTENANCE: { en: "maintenance works", hu: "Karbantartás" },
  TECHNICAL_PROBLEM: { en: "a technical problem", hu: "Műszaki hiba" },
  STRIKE: { en: "a strike", hu: "Sztrájk" },
  DEMONSTRATION: { en: "a demonstration", hu: "Demonstráció" },
  HOLIDAY: { en: "a holiday", hu: "Ünnepnap" },
  WEATHER: { en: "the weather", hu: "Időjárás" },
  POLICE_ACTIVITY: { en: "police activity", hu: "Rendőrségi intézkedés" },
  MEDICAL_EMERGENCY: { en: "a medical emergency", hu: "Orvosi eset" },
};
/** Prefixes the cause to descriptions that are only a list (one that starts with prose already explains itself) */
export const withCause = (description: Record<string, string>, cause: string | null | undefined) => {
  const c = cause ? CAUSES[cause] : undefined;
  if (!c) return description;
  return Object.fromEntries(
    Object.entries(description).map(([lang, text]) => {
      const intro = lang === "hu" ? `${c.hu} miatt:` : lang === "en" ? `Due to ${c.en}:` : null;
      return [lang, intro && text.startsWith("•") ? `${intro}\n\n${text}` : text];
    })
  );
};

/** Protobuf fields of one message: number -> varint value or raw bytes (fixed-width ones are skipped) */
const fields = (buf: Uint8Array) => {
  const out: [number, number | Uint8Array][] = [];
  let pos = 0;
  const varint = () => {
    let value = 0;
    for (let scale = 1; pos < buf.length; scale *= 128) {
      const byte = buf[pos++];
      value += (byte & 127) * scale;
      if (byte < 128) break;
    }
    return value;
  };
  while (pos < buf.length) {
    const tag = varint();
    const wire = tag & 7;
    if (wire === 0) out.push([tag >>> 3, varint()]);
    else if (wire === 2) {
      const length = varint();
      out.push([tag >>> 3, buf.subarray(pos, (pos += length))]);
    } else if (wire === 1) pos += 8;
    else if (wire === 5) pos += 4;
    else break;
  }
  return out;
};
const field = (buf: Uint8Array, n: number) => fields(buf).find(([f]) => f === n)?.[1];

/**
 * Alert id -> when BKK last modified it. Only in BKK's own extension of the feed (`realcity.alert`, field 1006 of the
 * alert, `modifiedTime` field 3), which the GTFS-realtime bindings drop.
 */
export const modifiedTimes = (feed: Uint8Array) => {
  const times = new Map<string, number>();
  for (const [n, entity] of fields(feed)) {
    if (n !== 2 || typeof entity === "number") continue;
    const id = field(entity, 1);
    const alert = field(entity, 5);
    if (!(id instanceof Uint8Array) || !(alert instanceof Uint8Array)) continue;
    const extension = field(alert, 1006);
    const modified = extension instanceof Uint8Array ? field(extension, 3) : undefined;
    if (typeof modified === "number" && modified > 0) times.set(new TextDecoder().decode(id), modified);
  }
  return times;
};

const refresh = async () => {
  const res = await fetch(`${URL}?key=${Resource.BkkApiKey.value}`, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`Alerts: HTTP ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const modified = modifiedTimes(bytes);
  const feed = GtfsRealtimeBindings.transit_realtime.FeedMessage.toObject(
    GtfsRealtimeBindings.transit_realtime.FeedMessage.decode(bytes),
    { enums: String, longs: Number, arrays: true }
  ) as any;
  cache = feed.entity
    .filter((e: any) => e.alert)
    .map((e: any): Alert => {
      const a = e.alert;
      const periods = a.activePeriod ?? [];
      const urls = translations(a.url);
      return {
        id: e.id,
        header: translations(a.headerText),
        description: withCause(translations(a.descriptionText, true), a.cause),
        url: urls.en ?? urls.hu ?? Object.values(urls)[0] ?? null,
        start: periods.length ? Math.min(...periods.map((p: any) => p.start ?? 0)) || null : null,
        // Open-ended while any period is (one that ended must not hide a notice another period keeps up)
        end: periods.length && periods.every((p: any) => p.end) ? Math.max(...periods.map((p: any) => p.end)) : null,
        updated: modified.get(e.id) ?? null,
        effect: a.effect ?? null,
        routeIds: [...new Set<string>((a.informedEntity ?? []).map((i: any) => i.routeId).filter(Boolean))],
        stopIds: [...new Set<string>((a.informedEntity ?? []).map((i: any) => i.stopId).filter(Boolean))],
      };
    });
  fetchedAt = Date.now();
};

export const getAlerts = async (): Promise<Alert[]> => {
  if (Date.now() - fetchedAt > TTL_MS) {
    inflight ??= refresh()
      .catch((err) => {
        console.error("Alerts refresh failed", err);
        // Back off: retry in a minute instead of on every request while BKK is down
        fetchedAt = Date.now() - TTL_MS + 60_000;
      })
      .finally(() => (inflight = undefined));
    await inflight;
  }
  return cache;
};
