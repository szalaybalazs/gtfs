/** The owner's APK endpoint (server/src/apkHandler.ts): updates and crash reports */

/** Built in at release time (mobile/AGENTS.md): whoever has the app may download its updates, without typing anything */
const PASSWORD = process.env.EXPO_PUBLIC_APK_PASSWORD
export const canUseApk = !!PASSWORD
/** When this build was made, YYYYMMDDHHmm in UTC (scripts/release.sh); 0 for other builds */
export const BUILD = Number(process.env.EXPO_PUBLIC_BUILD ?? 0)

export async function postApk<T>(fields: Record<string, string>): Promise<T> {
  const res = await fetch('https://budapestgone.com/apk', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ json: '1', password: PASSWORD!, ...fields }).toString(),
  })
  if (!res.ok) throw new Error(`apk ${res.status}`)
  return (await res.json()) as T
}
