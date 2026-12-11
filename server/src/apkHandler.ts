// /apk: the Android app's APK for the owner, behind a password typed on the page itself (a form, not browser auth). GET shows
// the form; POST checks the password and redirects to a short-lived presigned link. The file stays private in the bucket
// (apk/budapestgone.apk). A Lambda response can't carry a 45 MB file, and CloudFront Functions or signed cookies would add
// parts for one user.
import { GetObjectCommand, HeadObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { timingSafeEqual } from "node:crypto";
import { Resource } from "sst";
import { logEvent } from "./common/log";

const s3 = new S3Client({});
const KEY = "apk/budapestgone.apk";
const LINK_SECONDS = 300;
const CRASH_CHARS = 16_000;

type Event = {
  body?: string;
  isBase64Encoded?: boolean;
  headers?: Record<string, string | undefined>;
  requestContext?: { http?: { method?: string } };
};

const html = (status: number, message: string) => ({
  statusCode: status,
  headers: { "Cache-Control": "no-store", "Content-Type": "text/html; charset=utf-8" },
  body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>BudapestGONE APK</title>
<style>
body{font-family:system-ui,sans-serif;background:#f5f5f5;color:#111;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0}
form{background:#fff;padding:28px;border-radius:12px;box-shadow:0 2px 12px rgba(0,0,0,.08);width:min(90vw,320px);display:flex;flex-direction:column;gap:12px}
h1{font-size:18px;margin:0}
input{font-size:16px;padding:10px;border:1px solid #bbb;border-radius:8px}
button{font-size:16px;padding:10px;border:0;border-radius:8px;background:#111;color:#fff;cursor:pointer}
label{display:flex;gap:8px;align-items:flex-start;font-size:14px}
label input{margin:2px 0 0}
.error{color:#b00020;font-size:14px;margin:0}
</style></head><body>
<form method="post" action="/apk">
<h1>BudapestGONE Android app</h1>
${message}
<input type="password" name="password" placeholder="Password" autocomplete="current-password" autofocus required>
<label><input type="checkbox" required> I use this app at my own risk. It comes with no warranty, and no liability whatsoever is accepted.</label>
<button type="submit">Download APK</button>
</form></body></html>`,
});

const json = (body: object) => ({ statusCode: 200, headers: { "Cache-Control": "no-store", "Content-Type": "application/json" }, body: JSON.stringify(body) });

function passwordOk(given: string) {
  const givenBuf = Buffer.from(given);
  const expected = Buffer.from(Resource.ApkPassword.value);
  return givenBuf.length === expected.length && timingSafeEqual(givenBuf, expected);
}

function readForm(event: Event): URLSearchParams {
  const raw = event.body ?? "";
  return new URLSearchParams(event.isBase64Encoded ? Buffer.from(raw, "base64").toString("utf8") : raw);
}

export async function handler(event: Event) {
  if (event.requestContext?.http?.method !== "POST") {
    return html(200, "");
  }
  const form = readForm(event);
  if (!passwordOk(form.get("password") ?? "")) {
    logEvent("apk_denied", {});
    // Slow guessing down: with two instances at most, two tries a second
    await new Promise((r) => setTimeout(r, 1000));
    return html(401, '<p class="error">Wrong password.</p>');
  }
  // The app's crash reports (it keeps each one until this answers `logged`): one log line, searched by "app_crash"
  const crash = form.get("crash");
  if (crash) {
    logEvent("app_crash", { build: form.get("build"), report: crash.slice(0, CRASH_CHARS) });
    return json({ logged: true });
  }
  const bucket = Resource.Gtfs.name;
  try {
    const head = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: KEY }));
    const url = await getSignedUrl(
      // Type-only: the presigner and the client pull different copies of @smithy/types; the client is the same at runtime
      s3 as unknown as Parameters<typeof getSignedUrl>[0],
      new GetObjectCommand({ Bucket: bucket, Key: KEY, ResponseContentDisposition: 'attachment; filename="budapestgone.apk"', ResponseContentType: "application/vnd.android.package-archive" }) as unknown as Parameters<typeof getSignedUrl>[1],
      { expiresIn: LINK_SECONDS },
    );
    logEvent("apk_link", { bytes: head.ContentLength, updated: head.LastModified?.toISOString() });
    // The app's own updater asks for the link as JSON (it downloads the file itself)
    // `build` (set on upload) tells it whether that is newer than itself
    if (form.get("json")) return json({ url, build: head.Metadata?.build });
    return { statusCode: 302, headers: { Location: url, "Cache-Control": "no-store" }, body: "" };
  } catch (err) {
    logEvent("apk_missing", { error: String(err) });
    return { statusCode: 404, headers: { "Cache-Control": "no-store", "Content-Type": "text/plain" }, body: "No APK uploaded yet" };
  }
}
