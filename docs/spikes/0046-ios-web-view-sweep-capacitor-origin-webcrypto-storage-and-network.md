# Spike 0046: sweep the iOS web view — the `capacitor://localhost` origin, WebCrypto, storage, the service worker, WebRTC, the camera and ATS

- **Date written**: **2026-12-01.** The device runs of §2 were made that day between 18:10 and 18:14
  UTC. The two maintainer runs of 2026-11-27 that §2 also cites are recorded in #1760's comments of
  that date and are not repeated here beyond what a row needs
- **Issue**: [#1760](https://github.com/openzigs/onyourleft/issues/1760), spike S2 of the iOS epic
  [#15](https://github.com/openzigs/onyourleft/issues/15). Its write-up feeds
  [#1772](https://github.com/openzigs/onyourleft/issues/1772),
  [#1773](https://github.com/openzigs/onyourleft/issues/1773),
  [#1769](https://github.com/openzigs/onyourleft/issues/1769),
  [#1770](https://github.com/openzigs/onyourleft/issues/1770),
  [#1766](https://github.com/openzigs/onyourleft/issues/1766) and
  [#1768](https://github.com/openzigs/onyourleft/issues/1768), and its revision block's added rows
  feed [#3241](https://github.com/openzigs/onyourleft/issues/3241),
  [#3242](https://github.com/openzigs/onyourleft/issues/3242) and
  [#3243](https://github.com/openzigs/onyourleft/issues/3243)
- **Number**: **0046.** `docs/spikes/` on `origin/main` `135066b94` holds files up to 0044, and the
  open pull request #3603 adds 0045 (`SPIKE001`: a number an open pull request claims is taken), so
  this takes the next free one. No other open pull request adds a file under `docs/spikes/` on
  2026-12-01
- **Read against**: `main` at `135066b94`, with `@capacitor/ios` **8.5.3** and `@capacitor/core`
  **8.5.3** (`apps/mobile/package.json`) and the app's deployment target **17.0** (D-9). Module names
  below are that commit's
- **The measurement build**: the branch
  [`spike/issue-1760-s2-probe`](https://github.com/openzigs/onyourleft/tree/spike/issue-1760-s2-probe)
  at commit `a703814766e0f8fe78dd85c7950b1022b692a41a`, which is `135066b94` plus the probe of §1.
  Run 3 of §2 is that commit exactly. Run 2 is the same commit **without** the `r11` step, which was
  added between the two runs; every row that both runs have gave the same answer in both, except the
  ones §2 names. The next commit, `d793e1b90f276d4beb049d29705a7f9a60702ca3`, adds only the run
  harness of §6 (`apps/mobile/tools/spike-s2-run.mjs`), the same script the runs used with the device
  identifier made an argument. **It is never merged** (the issue's Component line)
- **Devices** (D-9 records the version against the floor of 17):
  - **Test iPad A**, on **iPadOS 27**, over USB from the maintainer's Mac: runs 2 and 3 of
    2026-12-01.
  - **Test iPad B**, a low-memory iPad on **iPadOS 18**: the two maintainer runs of 2026-11-27, the
    first on an older 18.x point release and the second after updating to the latest 18.x (#1760's
    comments). It was locked during this session, so nothing was launched on it on 2026-12-01.
  - **No iPhone.** The iPhone halves of rows 7 and 8 are deferred until there is one, as the
    revision block says.
- **Status of this document**: a **spike write-up**. It records measurements and decides nothing
  (`docs/agents/conventions.md` §7). Every decision is the owner's, on #15 and on the issues each row
  names

> ## ⚠️ What this spike found, in one paragraph
>
> **WebKit gives `capacitor://localhost` a real origin, so nothing in `apps/web` that compares
> origins breaks on it.** In the page, in a module worker and in a blob worker, `location.origin` is
> `capacitor://localhost`, `isSecureContext` is `true`, and `new URL('capacitor://localhost/pose/a.wasm').origin`
> is `capacitor://localhost`, **not** the `null` Node prints. The pose worker's fence therefore admits
> the model and refuses every other origin, and the real pose worker loaded its model and ran on a
> picture (row 9). X25519, Ed25519, AES-GCM and HKDF all work on iPadOS 27, and **Safari's Ed25519
> signatures are randomised**, which nothing in a protocol depends on (row 3). There is **no
> `navigator.serviceWorker` at all** (row 5), and `persist()` is `false` on both iPads (row 4), which
> is #1766's premise. The basemap and terrain archives answer `Range` reads with 206 from the
> `capacitor:` origin, and the in-browser router routed a 1.2 km leg in 1.3–2.5 s. **The camera-closed
> web view offers only an mDNS `.local` host candidate, never an IP literal** (row 8). **Row 10's
> local-network prompt appears with the text `(null)`**, because the app has no
> `NSLocalNetworkUsageDescription` yet (#1774), and while it was unanswered every `CapacitorHttp`
> request failed at once with *"The Internet connection appears to be offline."* Rows 6, 7, 8 (camera
> open) and 11, and five of the six added rows, need a person and are written up in §6 for the owner.

### What this write-up leaves out, on purpose

**No device model, no exact OS build, no account, no address and no place.** The two iPads are named
as #1760's revision block names them, with the major OS version that D-9 turns on. The probe prints
no IP address: an ICE candidate is reduced to its class (§2 row 8). The LAN target of row 10, the
instance of row 6 and the end points of the routing leg are build-time variables that are not in the
branch (`VITE_SPIKE_S2_LAN`, `VITE_SPIKE_S2_INSTANCE`, `VITE_SPIKE_S2_LEG`), and are written here as
*the Mac's private IPv4 address*, *the owner's instance* and *two points about a kilometre apart inside
the routing graph's coverage*. The screenshots taken during the run show the iPad's home screen and are
not committed; what they show is described in words.

---

## 1. How the rows were measured

**The probe** is one page built by Vite beside the app (`apps/web/spike-s2.html`,
`apps/web/src/spike-s2/probe.ts` and `origin-worker.ts` on the branch), opened first through
Capacitor's `server.appStartPath`. It imports the app's own modules, so what it measures is what the
app runs: `camera/pose-runtime.ts`'s `onOrigin` and `poseAssetUrl`, the real pose worker from
`camera/pose-estimator.ts`'s `poseWorker()`, `routing/valhalla-browser-provider.ts`'s
`loadBrowserRouter`, and the published basemap, terrain and routing URLs. It runs every row that needs
no tap, then offers the rows that do as buttons: *open the camera*, *play the menu music*, *read
gamepads*, and a link into the app.

**The read-back.** Each result is printed as one `S2PROBE {json}` console line. A Capacitor debug
build copies console lines to the app's standard output, and the run harness on the Mac launches the
app with `xcrun devicectl device process launch --console --terminate-existing` and keeps those lines.
The same harness listens on the Mac's private address for row 10. A screenshot of the iPad was taken
after each run with `pymobiledevice3 developer dvt screenshot`.

**The build.** `pnpm --filter @onyourleft/web run build`, `cap sync ios`, then `xcodebuild` for the
device with the app's own bundle identifier and the maintainer's development signing, installed with
`xcrun devicectl device install app`. A first attempt under a separate bundle identifier signed by a
personal team was refused at launch because that profile is not trusted on the iPad, and trusting it
needs a tap; that is why the measurement build replaced the app's own debug build on test iPad A (§7).

## 2. The rows

"A" is test iPad A on iPadOS 27 (runs 2 and 3, 2026-12-01). "B" is test iPad B on iPadOS 18 (the
maintainer runs of 2026-11-27). Every *how observed* below is an `S2PROBE` console line unless it says
otherwise.

| Row | Answer | How it was observed | Owner of what is left |
|---|---|---|---|
| **1.** The origin, and `iosScheme` / `hostname` | **`capacitor://localhost`** on A and B. `isSecureContext` is `true`, `document.domain` is `localhost`. `iosScheme` may be any scheme that matches `^[a-z][a-z0-9.+-]*$` and that `WKWebView.handlesURLScheme` does **not** handle, so never `http` or `https`; anything else is silently reset to `capacitor`. `hostname` is free text, default `localhost`. **Recommendation in §3** | `r1.page`, both runs; the option rules read from `@capacitor/ios` 8.5.3 `CAPInstanceDescriptor.swift` §`normalize()` and `@capacitor/cli` 8.5.2's declarations | #1772 |
| **2.** `location.origin` in the page and in a module worker, and `new URL(…).origin` for a bundled asset | **`capacitor://localhost` everywhere.** The exact strings are in §4 | `r2.page-url-parser`, `r2.module-worker`, `r2.blob-worker`, both runs; B's blob worker on 2026-11-27 | #1769 pins them |
| **3.** `crypto.subtle` X25519 and Ed25519, and deterministic signatures | **Yes, all present on A**: X25519 derived 32 bytes and exported a 32-byte raw public key; Ed25519 signed and verified (64-byte signature); AES-GCM and HKDF-SHA-256 work. **Two signatures of one message by one key differed**: Ed25519 is randomised here. On B, X25519 threw `NotSupportedError` on the older 18.x point release and worked after updating to the latest 18.x. The grep is in §5: **no protocol step depends on deterministic signatures** | `r3.x25519`, `r3.ed25519`, `r3.aes-gcm+hkdf`, both runs; B from #1760's comments | ADR 0047's floor against the X25519 point release: the owner, on #15 |
| **4.** `navigator.storage.persist()` and `estimate()` | **`persist()` = `false`, `persisted()` = `false` on A and B.** Quota 10,308 MB on A, about 4,832 MB on B. An IndexedDB write committed and read back on A | `r4.storage`, `r4.indexeddb`, both runs | #1766 |
| **5.** Does a service worker register, and what depends on it | **No: `'serviceWorker' in navigator` is `false`**, so there is nothing to register. The app does not try: `offline/register.ts` returns `native-shell` before it looks for a container (`main.tsx` passes `isNativeShell(platformCapacitor())`, which is `true` on iOS), so nothing in `apps/web/src/offline/` runs its worker path in the shell. The bundled files are served by Capacitor's own scheme handler, which is what offline means inside the app | `r5.service-worker`, both runs; source read of `offline/register.ts` §`registerServiceWorker` | None: confirmed |
| **6.** Instance sign-in, sync and a room over `wss:` | **Partly answered.** A cross-origin `GET /v1/instance/keys` from the `capacitor:` page to the owner's instance, behind a publicly trusted certificate, answered **200** with JSON, which is the CORS half (`apps/instance/src/handler.ts` answers `access-control-allow-origin: *`). A `wss:` socket to a room that does not exist closed with **1006**, as the instance refuses an unknown room with a 404 before the upgrade (`room/node/router.ts`), so it shows only that the request was made. **Sign-in, sync and a live room were not run**: they need the owner's account | `r6.instance-cors-fetch`, `r6.instance-wss-nonexistent-room`, both runs | **Owner**, §6; #1773 |
| **7.** `getUserMedia`: one prompt or two | **Not measured: it needs a tap.** What needs none: `navigator.mediaDevices.getUserMedia` is a function, and `enumerateDevices()` before any permission lists one `audioinput` and one `videoinput` | `r7.media-devices`, both runs | **Owner**, §6; #1769 |
| **8.** WebRTC host candidates, with and without the camera open | **Camera closed: one UDP host candidate, an mDNS `.local` name, and no IP literal**, with no ICE server, as the side link gathers. `camera/side-link-code.ts`'s rule accepts a `.local` name, so a code can still be made; whether a peer resolves it is #1770's. **Camera open: not measured**, it needs the camera prompt | `r8.ice-camera-closed`, both runs (identical) | **Owner**, §6; #1770 |
| **9.** Does the MediaPipe Pose Landmarker worker load and run | **Yes.** The app's own pose worker, started by `poseWorker()` and fenced by `camera/pose-fence.ts`, loaded `pose/pose_landmarker_lite.task` and the runtime from `capacitor://localhost/pose/` and answered a 256×256 grey JPEG with `kind: 'landmarks'` and no landmarks, in 381 ms (run 2) and 255 ms (run 3) from start to reply. A real camera frame is #1769's | `r9.pose-worker`, both runs | #1769 (with the camera) |
| **10.** `CapacitorHttp` to the LAN under ATS, and the local-network prompt | **The prompt appears, and its explanation line reads `(null)`**: the app has no `NSLocalNetworkUsageDescription`. **While it was unanswered, `CapacitorHttp` failed at once** with `NSURLErrorDomain` *"The Internet connection appears to be offline."* in both runs, in the foreground. So ATS was never reached and is still unmeasured. The page's own `fetch` to the same `http:` address hung for 20 s with nothing reaching the Mac in run 2, and **reached the Mac in run 3 (200, `Origin: capacitor://localhost`)** with the prompt still unanswered | `r10.capacitorhttp-lan`, `r10.page-fetch-lan`, the harness's own log of requests, and a screenshot after each run showing the prompt over the home screen | **Owner** to answer the prompt, then §6's re-run; #1774 |
| **11.** Game frame rate over 30 minutes, Low Power Mode on and off | **Not measured: it needs a person riding.** | — | **Owner**, §6; #1768 |
| Added: Valhalla WASM routes one leg | **Yes.** `loadBrowserRouter` with the published graph routed a 1.2 km bicycle leg between two points inside the graph's coverage: 2,472 ms on a cold start (run 2), 1,252 ms in run 3. The 128 MiB tile budget was the app's own (`TILE_BUDGET_BYTES`) | `x.valhalla-one-leg`, `x.routing-manifest` (200), both runs | None on A. On a low-memory iPad: #3241 |
| Added: the realistic world (about 33 MB) loads without a WebContent kill on a low-memory iPad | **Not measured.** The low-memory iPad (B) was locked, and reaching the world needs taps | — | **Owner**, §6; #3241 |
| Added: basemap and terrain range requests from `capacitor://localhost` | **Yes.** A `Range: bytes=0-126` read of the published basemap and terrain archives answered **206** with 127 bytes, and `Content-Range` was readable from script | `x.basemap-range`, `x.terrain-range`, both runs | None |
| Added: menu music autoplay, and mixing with the rider's own music | **Autoplay: yes.** The bundled Ogg Vorbis file loads (31.5 s of metadata; `canPlayType('audio/ogg; codecs="vorbis"')` is `probably`), `decodeAudioData` decodes it, and **`play()` on an `Audio` element resolved with no gesture**. An `AudioContext` made at load starts `suspended`. **Mixing: not measured**, it needs a person listening | `x.audio-codecs`, `x.menu-music-element`, `x.decode-menu-music`, `x.autoplay-without-gesture`, `x.audiocontext-at-load`, both runs | **Owner** (mixing), §6; #3242 |
| Added: the Gamepad API with a pad iOS supports | **API present** (`getGamepads` is a function, no pad connected). **With a pad: not measured** | `x.gamepad-api`, both runs | **Owner**, §6; #3243 |
| Added: leaving every screen with no system back | **Not measured here.** #3238 (closed) gave every screen its own way back; walking each screen needs taps | — | **Owner**, §6; the device-check list #733 |

Also measured, for the issues that use them: WebGL2 is present with `MAX_TEXTURE_SIZE` 16384 on A
(B: 16384 on 2026-11-27), and WebAssembly is present on both.

## 3. Row 1: the recommendation for `iosScheme` and `hostname`, and the origin-dependent modules

**Recommendation: set neither. Keep Capacitor's default `capacitor://localhost`.**

1. `https` is not available: `WKWebView` handles it, and Capacitor resets any scheme it handles to
   `capacitor` without an error (§2 row 1). So the iOS app cannot share Android's
   `https://localhost`, and #1772's work is to treat a second origin as the app's, not to avoid one.
2. The default already behaves as the code needs: it is a secure context, its origin is a real
   string rather than `null`, and the same string in the page and in every worker (§4).
3. **An origin is where WebKit keeps a site's storage.** Once a build has shipped, changing the scheme
   or the host moves the app to a different origin, and every ride in IndexedDB stays behind under the
   old one. The choice is free only before the first release, and the default costs nothing.
4. A custom `hostname` buys nothing here. Capacitor's own documentation advises keeping `localhost`
   for the APIs that need a secure context; this spike did not try another host, and nothing in
   `apps/web/src` reads `location.host` or `location.hostname`.

**The origin-dependent modules for #1772.** The research's list is confirmed, with what each does
with the origin on iOS:

| Module | What it assumes | On `capacitor://localhost` |
|---|---|---|
| `apps/instance/src/handler.ts` | Every response carries `access-control-allow-origin: *` (#777); its header comment names only `https://localhost` | **Works** (row 6's 200). Only the comment is Android-only |
| `apps/web/src/instance/address.ts` | `addressRefusalText` already words `not-encrypted` for `shellKind === 'ios'` (#1755) | Nothing to change for the origin |
| `apps/web/src/map/basemap.ts` | The glyphs are a URL relative to the page, which MapLibre resolves on the main thread; the comments name `https://localhost` | Resolves to `capacitor://localhost/glyphs/…`. A same-origin fetch over `capacitor:` works (row 2's 200 for the pose model), but **labels on the iOS map were not looked at** here |
| `apps/web/src/credits/credits.ts` | The licence texts are fetched from the page's own origin; the comments name `https://localhost` | Same as the glyphs: expected to work, not looked at |
| `apps/web/src/camera/pose-runtime.ts` | `onOrigin` compares `new URL(url, origin).origin === origin` | **Works**: admits the model, refuses every other origin and every other scheme (§4) |
| `apps/web/src/instance/instance-pin.ts` | `loadedFromShell` counts any native shell, the iOS app included (#1755), so `capacitor://localhost/` is never offered as an instance address | Nothing to change |

**This spike extends the list by three**, each of which reads the shell rather than the origin and
was checked against the measurement:

| Module | Why it is on the list |
|---|---|
| `apps/web/src/offline/register.ts` | It skips the service worker for any native shell. On iOS there is no `navigator.serviceWorker` to register in any case (row 5), so a change that made it register "only on Android" would still be safe, and one that dropped the `nativeShell` test would only reach the `unsupported` branch |
| `apps/web/src/camera/pose-worker.ts` | It builds the model's address from `scope.location.origin`, which is `capacitor://localhost` in the worker (§4) |
| `apps/web/src/support/capacitor.ts` | `shellKind` is what tells the iOS app from Android everywhere above; it returns `'ios'` for `platform=ios`, which the probe read from the bridge (`meta.capacitor`) |

## 4. Row 2: the exact strings, for #1769's fence test

From run 3, on test iPad A; run 2 printed the same strings, and test iPad B's page and blob worker
printed the same origin on 2026-11-27.

| Where | Expression | Observed |
|---|---|---|
| Page | `location.origin` | `capacitor://localhost` |
| Page | `location.href` | `capacitor://localhost/spike-s2.html` |
| Page | `location.protocol` | `capacitor:` |
| Page | `isSecureContext` | `true` |
| Page | `new URL('capacitor://localhost/pose/a.wasm').origin` | `capacitor://localhost` |
| Page | `poseAssetUrl(POSE_MODEL_FILE, BASE_URL, location.origin)` | `capacitor://localhost/pose/pose_landmarker_lite.task` |
| Page | `onOrigin(that, location.origin)` | `true` |
| Page | `onOrigin('other-scheme://h/x', location.origin)` | `false` |
| Page | `onOrigin('capacitor://elsewhere/x', location.origin)` | `false` |
| Page | `onOrigin('https://cdn.jsdelivr.net/x', location.origin)` | `false` |
| Module worker (`new Worker(new URL(…), { type: 'module' })`) | `self.location.origin` | `capacitor://localhost` |
| Module worker | `self.location.href` | `capacitor://localhost/assets/origin-worker-J5jarGDA.js` |
| Module worker | `self.isSecureContext` | `true` |
| Module worker | `new URL('capacitor://localhost/pose/a.wasm').origin` | `capacitor://localhost` |
| Module worker | `onOrigin('data:,x', origin)` | `false` |
| Module worker | `fetch(poseAssetUrl)` | status 200, 5,777,746 bytes |
| Blob worker | `self.location.origin` | `capacitor://localhost` |
| Blob worker | `self.location.href` (first 25 characters) | `blob:capacitor://localhos` |

**What this settles for #1769.** The issue's worry was that WebKit might follow the URL Standard and
give a non-special scheme an opaque origin. It does not: WebKit serialises the origin of a
`capacitor:` URL as `capacitor://localhost`, in the page and in workers, so the fence's comparison
admits exactly the app's own files. The other half of the worry, that two `null` origins would admit
any opaque-origin URL, does not arise: `other-scheme://h/x` and `data:,x` were refused. Node still
prints `null` for the same expression, so **a unit test run under Node cannot reproduce this**: #1769's
test should pin these strings as WebKit's, not derive them from `new URL` in the test runner.

## 5. Row 3: the grep for deterministic Ed25519 signatures

The command, run from the repository root on `135066b94`:

```bash
grep -rn -i -E "rfc ?8032|deterministic|same signature|identical signature|signature.*toEqual|toEqual\(.*signature|expected.*signature" \
  --include=*.ts --include=*.tsx apps packages | grep -v node_modules | grep -i -E "sign|ed25519|8032"
```

and, for code that compares or hashes signature bytes:

```bash
grep -rn -E "signature *(===|!==)|(===|!==) *[a-zA-Z.]*[sS]ignature\b|digest\([^)]*signature|hash\([^)]*signature" \
  --include=*.ts --include=*.tsx apps packages | grep -v node_modules | grep -v "\.test\."
```

**One hit relies on determinism, and it is not a protocol step:**
`apps/web/src/transfer/delivery-targets-not-exported.test.tsx:1010` fixes a device key so that *"the
key and the signatures made with it (Ed25519's are deterministic, RFC 8032 §5.1.6) [are] the same
from run to run"*. It wants a repeatable test, and it runs under Vitest's Node WebCrypto, never in
WebKit. Nothing else matched: the other hits are signature-shape checks (`packages/domain/src/identity/record.ts:466`,
`packages/domain/src/identity/instance-pin.ts:237`), presence checks in `apps/instance/src/sealed/routes.ts`,
`admin/admin.ts` and `admin/webauthn.ts`, and `game/open-world/graph-build.ts`, whose "signature" is
not a cryptographic one.

**Why a randomised signature is safe here.** A ride's record is verified, never compared: the
instance runs `verifyActivityRecord` (`apps/instance/src/sync/sync.ts`) and keys what it holds on the
athlete and the file's content, answering a repeat with the first record. On the device,
`activityRecords` is keyed on `activityId`, so re-signing replaces the row
(`packages/store/src/schema.ts`). And ADR 0014 rules out re-signing an old ride with a new key
(quoted in `apps/web/src/transfer/export-everything.ts`).

## 6. What the owner still owes, and how

Every row below needs a tap, a person or a device that was locked. **The measurement build is
installed on test iPad A now** (§7), and its first page is the probe: the automatic rows run on every
launch, the owner rows are its buttons, and each result is printed on the page as well as to the
console.

| Row | What to do | What to record |
|---|---|---|
| 10 | **Answer the local-network prompt that is on test iPad A's screen now: Allow.** Then, on the Mac, re-run the harness (below) and read `r10.capacitorhttp-lan` | Whether `CapacitorHttp` reaches the Mac at an IP literal with **no** `NSAllowsLocalNetworking` (that is the ATS answer), and whether the page's `fetch` does too |
| 7 | Tap *Open the camera* | How many prompts appeared (one, or a system one and a WebKit one) and the `width`/`height` the page prints |
| 8 | The same tap prints `iceWithCameraOpen` | Whether an IP-literal host candidate appears once the camera is open |
| 6 | From *Continue into On Your Left*, sign in to the owner's instance, sync a ride, and join a room | Each of the three: works or the message shown |
| 11 | A 30-minute ride in the trainer game, once with Low Power Mode off and once on | The frame rate the game's own counter shows at 5, 15 and 30 minutes, and the thermal state |
| Added: realistic world | On test iPad B (low memory), open a ride in the realistic world | Whether it loads, or the page reloads (a WebContent kill), and after how long |
| Added: music mixing | Start the rider's own music in another app, then tap *Play the menu music* | Whether the rider's music stops, ducks or plays on |
| Added: gamepad | Connect a pad iOS supports, press a button, tap *Read gamepads* | The mapping, button and axis counts printed |
| Added: no system back | Visit every screen from Home and leave each one | Any screen with no way back |

**The re-run harness** (the Mac, the iPad on USB and unlocked): build as §1 says with the three
build-time variables set and install, then run
`node apps/mobile/tools/spike-s2-run.mjs <device-id> <out.json>` from the spike branch. It launches
the app with its console attached, listens on port 8788 of every interface of the Mac for row 10,
keeps every `S2PROBE` line, and stops on `S2PROBE-DONE` or after four minutes. The device identifier
is an argument, so the branch holds no device's identity and no address.

## 7. The state test iPad A was left in

- **The app's own debug build was replaced by the measurement build**, signed with the app's own
  bundle identifier, so the app's data container was kept: every ride on the iPad is still there, and
  *Continue into On Your Left* opens the full app. The probe added an IndexedDB database named
  `spike-s2-probe` under the app's origin and called `persist()`, which the system refused. To go back
  to a plain build, build `main` and install it the same way.
- **The local-network prompt is still on the screen, unanswered** (row 10). It belongs to the app,
  so whatever the owner answers stays with the app until it is changed in Settings.
- A separate probe app installed under another bundle identifier could not be launched (§1) and was
  uninstalled.

## 8. The research's §8 items 8 to 12

Quoted from the plan comment on #15, *"The research's §8 and §9, word for word"*.

| Item | Status | Where |
|---|---|---|
| **8.** How `navigator.storage.persist()` behaves in WKWebView inside an app; whether service workers work on `capacitor://`; the exact `iosScheme`/`hostname` options | **Answered.** `persist()` is `false` (row 4); there is no `navigator.serviceWorker` (row 5); the options are in row 1 | §2 rows 1, 4, 5; §3 |
| **9.** Whether Capacitor 8's iOS web view answers WebKit's media-capture permission request (a single prompt or a double one) | **Open**: it needs a tap on the camera prompt | §6 row 7; #1769 |
| **10.** Whether WebRTC from WKWebView counts as "traffic originating from WKWebView" for local-network privacy | **Open.** The camera-closed gather offered only an mDNS `.local` candidate (row 8), and the page's own `fetch` to a LAN address both hung (run 2) and reached the Mac (run 3) while the prompt was unanswered, so this run cannot say which process iOS attributes web-view traffic to. Settling it needs a peer connection to a LAN peer with the permission granted and then denied | §6 rows 8 and 10; #1770 |
| **11.** Whether WKWebView blocks `http:` fetches from a `capacitor://` page as mixed content (moot if the native route is used) | **Answered, in two halves.** An `http:` fetch to a public host name failed in 12 ms with `TypeError: Load failed` (run 3, `r11.page-fetch-public-http`), so it is refused, whether by mixed-content blocking or by ATS. An `http:` fetch to a private IP literal on the LAN was **not** refused and reached the Mac (run 3). The app's real LAN request goes through `CapacitorHttp`, so the page's behaviour is moot for it | §2 row 10; #1774 |
| **12.** Whether any code or test assumes deterministic Ed25519 signatures | **Answered: none that matters.** One test comment, under Node; no protocol step | §5 |

## 9. What each consuming issue gets

- **#1772**: §3's recommendation (set neither option) and the module list. The origin needs no code
  change in the six named modules; their comments name only `https://localhost`. Labels on the iOS map
  and the credits page were not looked at.
- **#1769**: §4's strings. The fence works on iOS as written, and the pose worker loads and runs; the
  camera prompt count (row 7) is still owed.
- **#1773**: CORS from `capacitor://localhost` to an instance works; sign-in, sync and a room are still
  owed (§6).
- **#1770**: with the camera closed the web view offers only an mDNS `.local` host candidate, so a
  side-link code from an iPad carries a `.local` name and no IP literal. ⚠️ [Spike 0011](0011-webrtc-host-only-on-the-lan.md)
  found that the Android WebView **cannot resolve** a `.local` candidate, and that its pairs connected
  only because the Android end published a raw private address and the other end dialled it. So an
  iPad ↔ Android pair should still connect if the Android end publishes its address, and two iPads
  that both publish only `.local` names have nothing either can dial unless WebKit resolves them. With
  the camera open is owed (§6).
- **#1774**: the prompt reads `(null)` without `NSLocalNetworkUsageDescription`, and an unanswered
  prompt fails a **foreground** `CapacitorHttp` request at once with an "offline" error, not only a
  background one: the denial message has to cover that case, and the request is worth one retry after
  the rider answers. ATS is still unmeasured (§6 row 10).
- **#1766**: `persist()` is `false` on iPadOS 18 and 27 alike.
- **#1768**: row 11 is owed in full.
- **#3241**, **#3242**, **#3243**: the routing leg works on test iPad A; the realistic world on a
  low-memory iPad, music mixing and a real pad are owed. Menu music needs no gesture to start in the
  app's web view, and the Ogg Vorbis file plays as it is.
