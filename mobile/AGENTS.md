# mobile/

Android app "BudapestGONE" (React Native 0.88, Expo SDK 58, Expo Router, Hermes). Logic comes from `../shared` (`@gone/shared/…`,
see `shared/AGENTS.md`); this folder holds the native UI and the Android platform (`src/platform.ts`). Plan and status:
TASKS.md T-9 … T-16.

## Expo changes fast: check the docs, not memory
Before using an Expo or React Native API, read the SDK 58 docs (`https://docs.expo.dev/versions/v58.0.0/`, index at
`https://docs.expo.dev/llms.txt`). Add packages with `npx expo install <pkg>` (picks SDK-compatible versions).

## Layout
- `src/app/`: routes (Expo Router). `(tabs)/` has Home, Stops, Routes, Map, Plan (JS tabs); Nearby opens from Stops.
  Planner: `plan.tsx` (form and results), `journey.tsx` (the planned journey, followed live), over `shared/src/planner/`.
- `src/platform.ts`: imported first by `src/app/_layout.tsx`. Settings in `expo-sqlite/kv-store` (sync, same keys as web's
  localStorage), the offline schedule as files in `Documents/schedule` (+ `schedule-kv/manifest.json`, written last),
  each file is written as `<name>.tmp` and then moved (`File.write` is asynchronous: await it; Expo's overwriting move is
  delete then rename, so `kvGet` also reads a parsable `.tmp`), brotli-encoded files are decoded natively by Expo's `fetch`, `markFresh()` for
  pull to refresh (`fresh=1` for 5 s).
- `src/polyfills.ts`: a UTF-8 `TextDecoder` if Hermes lacks one.
- `_layout.tsx` installs the OpenStreetMap foot router (`shared/src/planner/osmFootRouter.ts`): real walks at a journey's
  ends and the walks' lines on its map, online only. The planner's place picker asks Photon for addresses from 3 characters.
- Line and trip pages open from the stored schedule (shared `linesAndTrips.ts`): an API error shows only when nothing is known.
- `LineBadges` (a stop's lines, two rows then "+8") measures long names in a layout effect, before the first frame; needs the
  New Architecture's synchronous layout.
- `PointPicker` (a planned journey's end on the map): its map must have no padding, the pin's tip is the view's middle.
- `src/lib/tripPreview.ts`: the tapped row's line and destination for the trip page while it loads (web uses router state).
- `src/lib/useCompass.ts` `useHasCompass`: no sensor list without a sensor library, so it listens for a heading for 5 s and
  remembers the answer (`has-compass`); expo-location keeps one heading watch per app, so the probe ends before the button
  starts its own.
- `AfterFilter` holds an "Earlier" answer for its own page while another is in front (`router.setParams` always writes to
  the focused route). Switching tabs from code: `router.navigate('/(stops)/stops')` (not yet seen on a device).
- Home's "Edit" edits in place, as iOS's HomeView.swift (no editor page): real cards with corner badges (`EditCard` in
  `index.tsx`), reordered by a hold and a drag with `ReorderList` (any sizes; cells are absolute, placed on the UI thread from
  measured sizes; also the tab chips, sideways); the Lines card's lines in `LinesSheet`. Not yet tried on a device (2026-12-18).
- **Sizes** come from `src/theme.ts` and nowhere else: `TYPE` (seven roles by what a text is: page, title, section, row, body,
  note, tag; line height included), `SPACE` (4 dp steps; `gutter` for a page's sides and a card's, `section` between groups), `ROW`
  (any tappable row: 48 dp), `RADIUS`, `ICON`. Numbers only for drawings (dots, rings, the lines' marks) and the widget. A black badge directly on the
  page gets `onCanvas` (its edge in the dark theme, `useCanvasEdge`); on a card it doesn't.
- **Gaps down a page** (owner, 2026-12-25): 12 (`gutter`) between things that follow each other, 20 (`section`, by `HEADED`; `Section` with a title does it itself) above
  one with its own heading, 8 from a heading to its card and under the top bar, 16 under a tab's title. The iPhone has the same rule at 16 / 24 / 8.
- **Service changes** are one row (`AlertsBanner`) under the card of what the page is about, opening in place; never above it.
- **Sheets** are the system's: `formSheet` pages in the tab stack's `_layout.tsx`, one radius. `BottomSheet` (`title`, `full`) draws the common
  frame, opens `/sheet` (as tall as its content) or `/sheet-full` (always the whole height: service changes, the place picker) and
  leaves its content in `lib/sheet.tsx`; don't draw a sheet in a `Modal`. The Map tab opens `sheet-map` at 42 % with the
  map still live, the started journey `active-journey`: sheets with a stack of their own (`SheetStack`), holding the real pages (`Header` reads
  `useInSheet`). Link to a stop, trip or line with `openPage`, never `router.push`: tapped in a sheet it opens in that sheet (owner, 2026-12-25). `NameDialog` is a dialog, not a sheet.
- **Weak phones:** a list of countdowns uses `useNowShown` (looks every second, draws only when its text changes), not `useNow(1_000)`;
  long work goes through `inSlices` (shared/src/slices.ts), so taps get through: the schedule, the planner's network (`networkSoon`, never built in
  one go) and every search (`planSteps`). The other tabs' pages are made ahead one by one (`AHEAD` in `(tabs)/_layout.tsx`, not the map), the tab bar's
  highlight goes before the page, and Home's cards wake one after another (`Turn`, `lib/useActive.tsx`). Measured from the touch with a timer in
  `TabBar` and a log of long steps in `inSlices` (2026-12-24: a tab press right after a cold start waited up to 4.4 s, once 6.9 s of work in one piece); icons through `Drawing` (each SVG parsed once).
- The map: taps come from `map/MapTaps`, not MapLibre's `onPress` (it waits out a double tap, 0.3 s). What is chosen is marked by `map/Grown`, eased
  by the map itself (constant paint values with a `-transition`), never frame by frame from JS. Sheets are the system's only,
  never our own drawing of one (owner, 2026-12-25): slow, make the system's faster (`patches/react-native-screens.patch`: its slide started out of sight, and it waited for a layout nobody had asked for; `openSheet` before the map is drawn again; `FrameFirst`). The style's `transition` is 0, or every moved vehicle fades in again.
- The Map tab stays drawn under the others (`keptBelow`, `patches/expo-router.patch`): taken off the screen or moved among its siblings, a map loses its
  surface and is a black hole for a third of a second. After updating expo-router, make the patch again.
- After a patch to a library with native code, delete `android/build/generated/autolinking`: Gradle goes on building the old copy from the paths kept there.
- Kotlin only for what measurably can't be made fast in JS (owner, 2026-12-25): `modules/rolling-number` (countdowns), `modules/fold` (a trip's
  earlier stops: laid out once, then only moved and faded; the height animated from JS took 60 to 90 ms a frame).
- And not in its first minute: the planner's network is made then (12 s of work on the Xiaomi). It rests for 2 s after each touch (`handsOn`,
  `shared/src/slices.ts`) unless a plan waits for it; anything else long made ahead should do the same. After it, idle JavaScript uses next to nothing.
- A list's step (`useStaged`) costs some 50 ms whatever is in it: few big steps, not many small ones.
- Judge speed on a compiled app: just installed it runs uncompiled, several times slower, until Android compiles it one night. On the Xiaomi:
  `adb shell cmd package compile -m speed -f com.actegon.budapestgone` after each install.
- react-native-svg applies an `opacity` in `Svg`'s style twice: use the fill's own.
- No `NativeUserLocation`: its pulse redraws the map at every frame (1.4 of a weak phone's cores, idle). `map/You` is our own dot.
- A full-screen map over a page is a `Modal` with its own `GestureHandlerRootView` (trip page, "Stops here").
- `metro.config.js`: forces one copy of react / @tanstack/react-query (shared/ has its own dev copies for type-checking).
- `android/` is generated (`npx expo prebuild -p android`), not committed: change `app.json` or a config plugin instead.

## Build and run (Mac, no Android Studio)
- Tools: `brew` `openjdk@17`, `android-commandlinetools` (SDK at `/opt/homebrew/share/android-commandlinetools`, with the NDK),
  `android-platform-tools` (adb). Env: `JAVA_HOME=/opt/homebrew/opt/openjdk@17`, `ANDROID_HOME=/opt/homebrew/share/android-commandlinetools`.
- No emulator (removed to save disk, 2026-11-29): test on the phone over USB (Redmi 9A, Android 10, no compass sensor).
- Debug app: `cd android && ./gradlew app:installDebug` (first build ~10 min; `reactNativeArchitectures=arm64-v8a` in
  `android/gradle.properties` after each prebuild saves time and disk). Then Metro: launch config `mobile-metro` (port 8081,
  `adb reverse tcp:8081 tcp:8081`), and open the app on the emulator.
- Check without screenshots first: `adb logcat -d | grep ReactNativeJS`, `adb shell uiautomator dump /sdcard/ui.xml && adb pull`
  (the text on screen). Screenshots: `adb exec-out screencap -p > shot.png`.
- Type-check: `npx tsc --noEmit` (also covers the shared files it imports).
- Local servers (Metro only, ignored in release builds): `EXPO_PUBLIC_API_URL=http://127.0.0.1:4010` and/or
  `EXPO_PUBLIC_ORIGIN=http://127.0.0.1:4002` (schedule files) before `npx expo start`, with `adb reverse` for each port.
- **The test phone (Xiaomi Redmi 9A, Android 10 / MIUI 12, 720×1600), usually plugged in by USB.** It is slow (32-bit, 2 GB): what is quick here is
  quick anywhere. `adb devices` shows it. It is also somebody's phone: never delete or open personal data, uninstall the app (its favourites go with
  it) or change system settings. A system update only with the owner's explicit permission for it.
  - Wake it: `adb shell input keyevent 224; adb shell wm dismiss-keyguard` (it has no PIN).
  - Install a build: `sh scripts/release.sh build`, then `adb install -r android/app/build/outputs/apk/release/app-release.apk` (data stays). Right after
    an install it is much slower for a minute; `input tap` itself takes about 0.7 s to land.
  - Open the app: `adb shell monkey -p com.actegon.budapestgone -c android.intent.category.LAUNCHER 1`. Its language is Portuguese. The tabs are at
    y 1421: x 72 Home, 216 Stops, 360 Lines, 504 Map, 648 Plan.
  - **Before tapping by position, check that the app is in front** (`adb shell dumpsys activity activities | grep mResumedActivity`): after a crash the
    same taps land on the home screen's apps.
  - `uiautomator dump` doesn't see into the app's bottom sheets: use screenshots there. Slow or odd motion: `adb shell screenrecord`.
  - **When done:** remove what you added (places, favourites), then Home and screen off: `adb shell input keyevent 3; adb shell input keyevent 223`.
- `INSTALL_FAILED_USER_RESTRICTED` on the Xiaomi: MIUI's window (`AdbInstallActivity`) was refused, covered (Home pressed) or closed
  itself; `adb logcat -b events | grep AdbInstall` tells which. Its "Install via USB" list (Security app) has a switch per app.
- A phone with the released app can't take a debug build over it (other signing key); don't uninstall it (favourites).

## Release (signed APK at budapestgone.com/apk)
- Key: `~/.budapestgone/release.keystore` + `keystore.properties`, outside the repo; `plugins/withReleaseSigning.js` uses it
  (debug key without it). Every update must be signed with this key: back up `~/.budapestgone`.
- Settings → App → "Check for updates" asks `/apk` for the published build number and offers to install only a newer one
  (`src/lib/update.ts`). It sends the download password built into the app (`src/lib/apk.ts`).
- Build: `scripts/release.sh build` → `android/app/build/outputs/apk/release/app-release.apk`, stamped with the build number
  (UTC time; the version stays). `armeabi-v7a` + `arm64-v8a`, libraries compressed (`plugins/withSmallApk.js`), Android 7+.
  Run one Gradle build at a time: two share `android/app/build` and break each other.
- Publish: `scripts/release.sh upload` (no deploy needed for a new APK; `/apk` serves whatever is there). Password:
  server/AGENTS.md (APK Lambda).

## Crash reports
- Always on: `plugins/withCrashLog.js` saves Java / fatal JS stacks and Android's crash log (native crashes) to files;
  `src/lib/crashReports.ts` posts them to `/apk` at the next start. They are `app_crash` log lines of the Apk Lambda.

## Icons (same as web, no stand-ins)
- UI icons: `src/components/Icons.tsx` over `iconXml.ts`, generated from the web's Mynaui set and its own drawings by
  `web/scripts/gen-mobile-icons.mjs` (run from web/). Don't use @expo/vector-icons; add a name to the generator instead.
- Realtime mark: `LiveIcon` (web's arcs). On the map's time labels it is an image (`assets/map/live.png`).
- App icon: `assets/icon.png` is iOS's `icon-any.png`; the adaptive foreground / monochrome are drawn from iOS's
  `AppIcon.icon` layers (map in its gradient, white tram), the mark inside the 66 dp safe circle; background white.
- Line categories: `CategoryIcon` draws BKK's pictograms from `shared/assets/bkk/*.svg` (the files web uses), loaded as
  components by react-native-svg-transformer (`metro.config.js`).

## Widget
- `src/widget/`: drawn headless by `taskHandler.tsx` (its request and link come from `shared/src/favoriteCard.ts`; it asks for
  3 hours and 16 rows itself, and waits for `storedStopsLoaded()`); `ConfigScreen.tsx` is its configuration activity (`widgetFeatures` in
  app.json): the chosen favourite ids are kept per widget id (`widget-favorites:<id>`), none means the first ones. Rows by
  the widget's height (2 to 4).

## Followed trip (the phone icon on a trip's page)
- `modules/trip-follow/`: a local Expo module (Kotlin, linked by itself, its manifest is merged in). A foreground service owns the
  notification: countdown, progress, "get off at the next stop" one stop before, Stop, and its end all work without JavaScript.
- `src/lib/tripFollow.ts` gives it words and times. The service asks for new times every 30 s by an event (`refresh`): JavaScript's own
  timers stop in the background. It may only be started with the app open; `update` changes one that runs.
- A started journey uses the same notification (`journeyContent`): title "line → destination" (a trouble word first), text
  where it leaves from / where to get off; opened, a custom view (`res/layout/trip_follow_big.xml`, a row per remaining leg,
  badges drawn as bitmaps). Not yet seen on a device (2026-12-18).

## Traps
- **What is slow on a weak phone (measured on the Redmi 9A, 2026-12-25):** making and updating views, not our own code. A view costs 1 to 2 ms, an
  animated one more, and a list row 10 to 20. So: a page comes in with its header first (`useArrived`), long lists in stages (`useStaged`); a countdown
  has a clock of its own (`useNowShown` in a `Clock`), never one `now` handed down a list; icons on list rows are `Picture` (one view), not SVG (four);
  a full sheet slides up with its title and fills after; Home's opened tabs stay made, out of sight (`TabCards`).
- `modules/rolling-number/` (Kotlin) draws a rolling number whole: digits, stagger, scale and fade in one view, one frame clock for all of them. Its size is
  an invisible text's under it (`RollingNumber.tsx`), which keeps the room of a digit that is going until it has rolled out.
- Hermes has no `Intl.PluralRules` (shared i18n falls back to "one is 1", right for en/hu/pt). `Intl.DateTimeFormat` with
  `timeZone` works (checked with the device in another zone).
- One `react-native-worklets` version for the whole workspace (`overrides` in pnpm-workspace.yaml): Reanimated fails at
  start if its JS and native parts differ.
- `predictiveBackGestureEnabled` must stay false: with it on, Back skipped the app's navigation and closed the app.
- Android doesn't break "Újpest-központ" at its hyphen: wrap place names with `breakable()` (src/lib/breakable.ts).
- Disk is tight on this Mac (a debug build + NDK + Gradle caches is several GB). Watch `df -h /` before native builds.
- The owner's real phone is a Xiaomi on Android 10 / MIUI 12; its USB data connection didn't work yet (2026-11-27). Never
  update MIUI or delete personal data on it.
