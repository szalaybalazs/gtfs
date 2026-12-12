import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { Resource } from "sst";
import { task } from "sst/aws/task";
import { DB_KEY, currentSignature, storedOf, upToDate, type Stored } from "../common/sources.ts";
import { logEvent } from "../common/log.ts";

// Lambda, every few minutes: has BKK (or Volán, MÁV) republished? If so, start the Fargate import.
// Only reads response headers, so it costs next to nothing. Guards:
//  - at most MAX_PER_DAY imports are started per Budapest day; beyond that ImportThrottled is logged
//  - an import already started for the same signature in the last RUNNING_MINUTES is not started again
//  - IMPORT_PAUSED=1: only report ("UpdateAvailable"), never start
const MAX_PER_DAY = 5;
const RUNNING_MINUTES = 60;
const STATE_KEY = "import-state.json";
const s3 = new S3Client({});

type State = { day: string; started: number; sig?: string; startedAt?: number };

const readState = async (day: string): Promise<State> => {
  try {
    const res = await s3.send(new GetObjectCommand({ Bucket: Resource.Gtfs.name, Key: STATE_KEY }));
    const s = JSON.parse(await res.Body!.transformToString()) as State;
    // A new day resets the count only: an import started just before midnight may still be running
    return s.day === day ? s : { ...s, day, started: 0 };
  } catch {
    return { day, started: 0 };
  }
};

export const handler = async () => {
  logEvent("CheckRun");
  const sig = await currentSignature();
  if (!sig) {
    logEvent("CheckError");
    console.warn("Could not read every source's version header");
    return;
  }
  let stored: Stored = { failed: 0 };
  try {
    stored = storedOf((await s3.send(new HeadObjectCommand({ Bucket: Resource.Gtfs.name, Key: DB_KEY }))).Metadata);
  } catch {
    // No database yet: counts as changed
  }
  if (upToDate(stored, sig)) {
    logEvent("UpdateAvailable", { available: false, publishFailed: stored.failed });
    return;
  }
  // Also the same version again, when its offline schedule was not published (the wait below spaces the tries an hour apart)
  logEvent("UpdateAvailable", { available: true, sig, stored: stored.sig, publishFailed: stored.failed });
  console.log(stored.sig === sig ? `The schedule of ${sig} was not published (${stored.failed} tries)` : `New version: ${sig} (database has ${stored.sig ?? "none"})`);

  if (process.env.IMPORT_PAUSED) {
    logEvent("ImportSkippedPaused");
    console.log("Imports are paused (IMPORT_PAUSED); not starting one");
    return;
  }
  const day = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Budapest" });
  const state = await readState(day);
  if (state.sig === sig && state.startedAt && Date.now() - state.startedAt < RUNNING_MINUTES * 60_000) {
    console.log("An import for this version was started recently; waiting for it");
    return;
  }
  if (state.started >= MAX_PER_DAY) {
    logEvent("ImportThrottled", { started: state.started });
    console.warn(`Already started ${state.started} imports today; not starting another`);
    return;
  }
  await task.run(Resource.Import);
  logEvent("ImportStarted", { sig });
  await s3.send(
    new PutObjectCommand({
      Bucket: Resource.Gtfs.name,
      Key: STATE_KEY,
      Body: JSON.stringify({ day, started: state.started + 1, sig, startedAt: Date.now() } satisfies State),
    })
  );
};
