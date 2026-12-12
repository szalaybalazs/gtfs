import { Resource } from "sst";

// Every feed that goes into the database; the version check watches all of them
export const SOURCES: { url: string; headers?: Record<string, string> }[] = [
  { url: "https://go.bkk.hu/api/static/v1/public-gtfs/budapest_gtfs.zip" },
  { url: "https://gtfs.kti.hu/public-gtfs/volanbusz_gtfs.zip" },
  { url: "https://www.mavcsoport.hu/gtfs/gtfsMavMenetrend.zip", headers: { Authorization: `Basic ${Resource.MavAuth.value}` } },
];

const sigOf = async (src: (typeof SOURCES)[number]) => {
  try {
    const h = await fetch(src.url, { method: "HEAD", headers: src.headers, signal: AbortSignal.timeout(15_000) });
    if (!h.ok) return null;
    return h.headers.get("etag") ?? h.headers.get("last-modified") ?? h.headers.get("content-length");
  } catch {
    return null;
  }
};

/**
 * One signature for all sources (ETag, else Last-Modified, else size). A source that can't be checked makes the whole
 * signature unknown (null), which callers treat as "import" for the job and "can't tell" for the checker.
 */
export const currentSignature = async (): Promise<string | null> => {
  const sigs = await Promise.all(SOURCES.map(sigOf));
  return sigs.every(Boolean) ? sigs.join(" | ") : null;
};

export const DB_KEY = "timetable.sqlite.zst";

// The uploaded database carries what it was built from as object metadata: `source-sig`, and `publish-failed` when its
// offline schedule did not go out: how many imports of these sources in a row ended so. The API has the new timetable then,
// the apps don't, so the import is run again for the same sources, a few times.
/** After this many failed publishes of the same sources nothing is retried (a refused publish counts as all of them at once) */
export const PUBLISH_TRIES = 3;
export type Stored = { sig?: string; failed: number };
export const storedOf = (metadata: Record<string, string> | undefined): Stored => ({
  sig: metadata?.["source-sig"],
  failed: Number(metadata?.["publish-failed"]) || 0,
});
/** Nothing to import: the same sources, and their schedule was published (or failed too often to try again unasked) */
export const upToDate = (stored: Stored, sig: string) => stored.sig === sig && (stored.failed === 0 || stored.failed >= PUBLISH_TRIES);
