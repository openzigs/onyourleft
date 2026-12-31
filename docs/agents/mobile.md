# The mobile shell: Android, and iOS since #1756

Part of the agent instructions. The root [`CLAUDE.md`](../../CLAUDE.md) is the index; this file
carries the `apps/mobile` part of the §2 layout tree, moved out of it verbatim on 2026-10-05 so that it is read when it is needed
rather than loaded into every session. **Read it when you work in `apps/mobile` (also read `apps/mobile/README.md` and `apps/mobile/RELEASE.md`).**

It has the same authority as the root file. Where the text below says "this file" or
"CLAUDE.md", it means the root index and the files under `docs/agents/` together; a bare
"§4c" is found through the topic map in the root.

---

From the layout tree of CLAUDE.md §2, under `apps/`:

```
  mobile/             Capacitor shell wrapping the same web build (#85, #87)
    android/            the generated Android project, plus the connectedDevice
                        foreground service and its plugin bridge — MIT template
                        output, whose provenance and licence obligation are
                        apps/mobile/README.md §2 and whose exemptions are .spdx-exempt
    ios/                since #1756, the generated iOS project (`cap add ios`,
                        Capacitor 8, Swift Package Manager, no Podfile): MIT
                        template output whose provenance is
                        apps/mobile/README.md §2a. Ours to maintain: the
                        Xcode project's settings (iPhone and iPad, iOS 17.0,
                        `dev.openzigs.onyourleft`, no team: CI builds it
                        unsigned) and `App/App/Info.plist` (the Bluetooth,
                        camera and local-network strings, ATS's
                        `NSAllowsLocalNetworking` alone (#1774),
                        `bluetooth-central` and no other background mode)
                        and, since #1775,
                        `App/App/PrivacyInfo.xcprivacy` (no tracking, no
                        required-reason API, the collected data types).
                        Since #5031 (ADR 0120) `Info.plist` carries no
                        AccessorySetupKit key, and `ios-ci.mjs built-app`
                        refuses a build that has one.
                        `App/App/public`, `config.xml`,
                        `capacitor.config.json` and
                        `capacitor-cordova-ios-plugins/` are what `cap sync
                        ios` writes, ignored and pruned. The `ios` shard of
                        rules.yml builds it on `macos-latest` and launches it
                        in a simulator (docs/agents/ci.md §4c "The iOS shard
                        — #1756")
    src/android/        reading a manifest as a document — NOT merging one (#87),
                        and since #318 reading the one the Gradle merge actually
                        ships: which file is the artefact, the reviewed list the
                        three injected permissions are checked against, and the
                        loud skip where nobody has run Gradle — which is CI and
                        every clean clone. Since #95 it also holds the Data
                        Safety answers filed on Play, written down as data, and
                        the rule that says whether "no location collection" is
                        still true of a permission list — run against fixtures,
                        against the reviewed list and against the merged
                        manifest itself; plus the two facts about a
                        tag-triggered workflow no pull request could otherwise
                        check, the target API floor being one number in three
                        languages and every action being pinned to a commit.
                        Since #672 `resources.ts` reads a `res/values*` file
                        the same way, and `night-colours.test.ts` holds
                        `oyl_canvas` in `res/values` and `res/values-night` to
                        the `canvas` token of the palette the web client's
                        default theme comes to in each (dark in both since
                        #999) — imported by a
                        relative path, app to app, which the boundary rule
                        permits and the workspace cannot spell otherwise
                        (`@onyourleft/web` already depends on this package) —
                        and the launch theme, the window and `MainActivity`'s
                        WebView background to use it
    src/ios/            since #1756, the scan that keeps network APIs out of
                        the Swift under ios/ (`swift-network.test.ts`, its
                        allowed list empty; #3244 is the fuller gate), and
                        since #1775 the privacy manifest's rules
                        (`privacy-manifest.ts`): a required-reason API scan of
                        every shipped native source, plugins and Capacitor's
                        included, and the collected types held to the App
                        Privacy label's rows (`app-privacy.ts`, #1776), each
                        tied to its Data Safety row by a test; since #1780
                        `app-store-listing.ts`, which reads `APP_STORE.md`, the
                        listing and review notes pasted into App Store Connect,
                        and holds them to Apple's limits and naming rules
    src/index.ts        what the shell offers the client that runs inside it —
                        the reason this package is no longer an island (§4h)
    src/ble/            the Capacitor transport against #39's interface,
                        unchanged, the one file that names BleClient, and the
                        Android side of the FTMS control point — the write
                        that is acknowledged, and the sibling that is not;
                        since #1825 an OpenBikeControl steering controller's
                        client, every plugin call bounded, beside the transport;
                        since #3604 Apple's accessory sheet
                        (`accessory-setup.ts`, ADR 0111), **off since #5031**
                        (ADR 0120): with no key in `Info.plist` the Swift
                        answers that there is no sheet, and every iOS pairs
                        from the plugin's list
    src/permission/     what a rider is told when Bluetooth will not work (#87)
    src/autoplay/       whether the WebView lets media start with no press
                        (#2357), read back from its own setting by
                        `AutoplayPlugin.java`: the one flag that lets the
                        menus' music start with no tap in the app
    src/sensitive-clipboard/ the recovery codes' Copy marked sensitive (#3788):
                        Android's `EXTRA_IS_SENSITIVE`
                        (`SensitiveClipboardPlugin.java`), iOS's local-only,
                        expiring pasteboard (`SensitiveClipboardPlugin.swift`);
                        it takes the text and answers nothing
    src/save-file/      a file saved through the system's own save screen, in a
                        folder the rider chooses (#5068): a `download` anchor
                        saves nothing in either WebView (`SaveFilePlugin.java`,
                        `SaveFilePlugin.swift`); it answers whether, never where.
                        Handed over in parts of 512 KiB and kept in a private
                        folder until it is saved (#5068), so no whole file is
                        held in memory
    src/http/           the ONE native HTTP request the shell makes (#553): a
                        picture to the rider's own computer, outside the
                        WebView that blocks it as mixed content. What limits
                        where it goes is the web transport, and
                        `no-network.test.ts` permits `CapacitorHttp` here only
    tools/              the one thing here that talks to a phone rather than
                        running on one (#410) — `webview-probe.mjs` evaluates an
                        expression inside the shell's WebView over adb, which is
                        the only way to read the origin, `crypto.subtle` and the
                        service-worker registration a measurement needs.
                        ⚠️ NOT under `scripts/` and that is deliberate: that
                        directory is the bare-clone set and this needs adb, a
                        phone and a DEBUG build, so it could never be a
                        repository check. ⚠️ It asks nothing — the questions
                        live in `docs/validation/0002` Part P as expressions, so
                        the tool has no opinion to go stale and nothing
                        decidable to test. Since #616 it also holds
                        `realistic-sampler.sh`, which runs ON the tablet (GPU
                        DVFS clock, SurfaceFlinger present times, skin, CPU,
                        meminfo), and `realistic-summary.mjs`, which turns its
                        output into a row of validation 0002 Part AH — the one
                        instrument every #615 issue is measured with. The
                        summary's arithmetic IS decidable, so it has a Vitest
                        suite (`tools/**/*.test.mjs`, in the mobile project).
                        Since #5101 `version-codes.mjs` is the versionCode
                        check (RELEASE.md §8).
                        Since #1756 `ios-ci.mjs` is the iOS job's checks
                        (the Xcode floor, the asset catalog with no
                        compiler warning (#1759), the built Info.plist,
                        Assets.car and config, since #1775 privacy
                        manifests, the simulator launch),
                        macOS-only like the job, with its
                        decisions tested in `ios-ci.test.mjs` on any machine
```
