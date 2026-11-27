// GET /apk: the Android app's APK for the owner, behind a password (HTTP Basic auth, any user name). The file stays private
// in the bucket (apk/budapestgone.apk); a correct password gets a redirect to a short-lived presigned link. A Lambda response
// can't carry a 45 MB file, and CloudFront Functions or signed cookies would add parts for one user.
import { GetObjectCommand, HeadObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { timingSafeEqual } from "node:crypto";
import { Resource } from "sst";
import { logEvent } from "./common/log";

const s3 = new S3Client({});
const KEY = "apk/budapestgone.apk";
const LINK_SECONDS = 300;

type Event = { headers?: Record<string, string | undefined>; requestContext?: { http?: { method?: string } } };

const unauthorized = () => ({
  statusCode: 401,
  headers: { "WWW-Authenticate": 'Basic realm="BudapestGONE APK", charset="UTF-8"', "Cache-Control": "no-store", "Content-Type": "text/plain" },
  body: "Password required",
});

function passwordOk(header: string | undefined) {
  if (!header?.startsWith("Basic ")) return false;
  const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
  const given = Buffer.from(decoded.slice(decoded.indexOf(":") + 1));
  const expected = Buffer.from(Resource.ApkPassword.value);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export async function handler(event: Event) {
  if (!passwordOk(event.headers?.authorization)) {
    logEvent("apk_denied", { hadAuth: !!event.headers?.authorization });
    return unauthorized();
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
    return { statusCode: 302, headers: { Location: url, "Cache-Control": "no-store" }, body: "" };
  } catch (err) {
    logEvent("apk_missing", { error: String(err) });
    return { statusCode: 404, headers: { "Cache-Control": "no-store", "Content-Type": "text/plain" }, body: "No APK uploaded yet" };
  }
}
