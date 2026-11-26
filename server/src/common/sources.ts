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
