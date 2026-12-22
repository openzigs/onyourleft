# Spike 0049: does the Android WebView take audio focus when the menu music plays?

- **Date measured**: **2026-12-17**, between 18:02 and 18:06 device time, over adb, with the owner's
  approval of that day. Every focus line in §3 was read with `adb shell dumpsys audio` in that
  window; a line stamped earlier (17:58) is history the dump keeps, not an event of the run
- **Issue**: [#2060](https://github.com/openzigs/onyourleft/issues/2060), under the audio epic
  [#2033](https://github.com/openzigs/onyourleft/issues/2033). It gates
  [#2061](https://github.com/openzigs/onyourleft/issues/2061), the in-tree audio-focus plugin
- **Number**: **0049.** `docs/spikes/` on `origin/main` `31dc18d63` holds files up to 0048, and no
  open pull request adds a file under `docs/spikes/` on 2026-12-17, so this takes the next free
  number (`SPIKE001`)
- **Read against**: `main` at `31dc18d63`. Module names below are that commit's
- **Status of this document**: a **spike write-up**. It records a measurement and a
  recommendation, and decides nothing (`docs/agents/conventions.md` §7). Whether #2061 is built is
  the owner's call

> ## ⚠️ The answer in one paragraph
>
> **Yes: the WebView requests audio focus itself, and gives the loop up when another app takes it.**
> When the menu loop's `<audio>` element starts, Chromium's own
> `org.chromium.content.browser.AudioFocusDelegate` calls `requestAudioFocus()` for
> `AUDIOFOCUS_GAIN` with `USAGE_MEDIA` and `AUDIOFOCUS_FLAG_DELAY_OK`. **Another app already
> playing** is paused by Android when our loop starts (the other app is told `loss` and fades out
> over about 2 s); in the app as built, though, the loop does not start at all over another app's
> playback, because `menu-music.ts` asks the rider's player first (#2253), and no focus is
> requested. **Another app starting while our loop plays** takes focus from us, and Chromium
> pauses our element at once and abandons focus; the page stays visible and nothing restarts the
> loop. The two device checks #2061 lists both pass with no new native code, so **this spike
> recommends not building #2061** (§5).

## 1. What was measured on

| Item | Value |
|---|---|
| Device | an Android tablet on Android 17 (API 37) |
| Android System WebView | `com.google.android.webview` 159.0.8154.107 (`dumpsys webviewupdate`) |
| The app | `dev.openzigs.onyourleft` 0.9.0 (versionCode 1, targetSdk 36), the build installed on the tablet on 2026-12-17; Capacitor `@capacitor/android` 8.5.2 |
| The other app | the system Files app's audio preview (`com.google.android.apps.nbu.files`, `AudioPreviewActivity`), playing a 5-minute 440 Hz test tone pushed to the tablet for the run and deleted after it. No app was installed. Its media session took the media-button keys, so `adb shell cmd media_session dispatch play` / `pause` started and stopped it **in the background**, without hiding our page |
| Volume | the speaker's media stream was already at index 0 and muted, and was left so: focus and player state do not depend on volume. Nothing was heard |
| How our loop was read | CDP over `adb forward … localabstract:webview_devtools_remote_<pid>`: `Runtime.queryObjects` on `HTMLMediaElement.prototype` and `AudioContext.prototype`, reading `paused`, `currentTime` and `state`, and `document.hidden`. Case 1b alone also called `pause()` and `play()` on the app's own loop element (§2) |

## 2. The cases

`menu-music.ts` plays the loop as an `<audio>` element (`loop`, `preload="none"`) routed through
`createMediaElementSource` into the Web Audio graph (`game/web-audio.ts` §`attachMusic`). In the
Android shell it starts by itself 3 s after the launch or a return to the app, only when the
rider's player reads not in use (`AUTOPLAY_WAIT_MS`, #2357, #2253).

| Case | What was done | What happened |
|---|---|---|
| **1a. Another app already playing, our app opened (the app as built)** | Our app force-stopped; the Files preview started (it took `GAIN`); our app launched, the preview paused itself as it went behind our page, and `dispatch play` sent at once resumed it there (18:04:31); read 12 s later. Resuming about 1 s after launch stands for playing straight through it: the gate reads the rider's player only after its 3 s wait (`AUTOPLAY_WAIT_MS`), when the other app was playing again either way | **The other app kept playing and kept focus.** Our page made no media element and no audio context: the rider's-player gate held the loop silent, so the WebView requested no focus. Only the other app played, because ours never started |
| **1b. Another app already playing, our loop started anyway (the WebView alone)** | Our loop playing; the loop element paused over CDP; `dispatch play` (Files took `GAIN` from us); then `play()` called on the app's own loop element over CDP, as a press that bypassed the gate would | **Focus taken.** Chromium requested `GAIN`; Android told the Files player `loss after fade` and it paused about 2 s later. Our loop played on, alone |
| **2. Another app starts while our loop plays** | Our loop playing on a visible menu page, holding `GAIN`; `dispatch play` started the Files player in the background | **Ours stopped.** Files requested `GAIN`; Chromium handled the loss and abandoned focus 1 ms later; the loop element read `paused: true` with `document.hidden` false. It had not restarted 20 s later. Our audio context stayed `running` and its AAudio stream stayed `started` (it sounds nothing once the element is paused) |
| 2′. Another app opened in front of our loop | `am start` of the Files preview while our loop played | Confounded and recorded only for completeness: our page went hidden and `menu-music.ts` paused the loop itself 38 ms **before** Files asked for focus. Chromium then answered the loss the same way as in case 2 |

Two more things were seen on the way, neither part of the question:

- **Pausing our loop does not give focus back.** After the element was paused (by the page being
  hidden in 2′, or over CDP in 1b) the WebView kept `GAIN` until another app asked for it, and a
  running audio context with no element playing neither requested focus nor took it back.
- **Not every other player takes focus.** Chrome 159, opening the tone's URL from an intent,
  played it with no focus request and no media session, so our loop would have played over it,
  and it over ours. Android pauses only players that hold focus. Music apps generally do; none of
  the rider's own apps was used here, by the device rules for this run.

## 3. The focus lines

From `adb shell dumpsys audio`, *focus commands as seen by MediaFocusControl* and the player
events, in time order. Only `BinderProxy` and client object hashes appear beside the package
names; nothing in them is personal. uid 10406 is our app, 10125 the Files app.

**Our loop starting (a normal launch with nothing else playing, 17:58):**

```text
12-17 17:58:56:036 player piid:2599 event:started
12-17 17:58:56:115 requestAudioFocus() from uid/pid 10406/32418 AA=USAGE_MEDIA/CONTENT_TYPE_UNKNOWN clientId=android.media.AudioManager@ea4c63forg.chromium.content.browser.AudioFocusDelegate@449cb0c callingPack=dev.openzigs.onyourleft req=1 flags=0x1 sdk=36
```

The focus stack while it played:

```text
Audio Focus stack entries (last is top of stack):
  source:android.os.BinderProxy@5de5c42 -- pack: dev.openzigs.onyourleft -- client: android.media.AudioManager@ea4c63forg.chromium.content.browser.AudioFocusDelegate@449cb0c -- gain: GAIN -- flags: DELAY_OK -- loss: none -- notified: true -- limbofalse -- uid: 10406 -- attr: AudioAttributes: usage=USAGE_MEDIA content=CONTENT_TYPE_UNKNOWN flags=0x800(FLAG_MUTE_HAPTIC)  tags= bundle=null -- sdk:36
```

`req=1` is `AUDIOFOCUS_GAIN` and `flags=0x1` is `AUDIOFOCUS_FLAG_DELAY_OK`. The same request,
from the same Chromium class, appears at every loop start in the history `dumpsys audio` keeps
(back to 2026-12-11).

**Case 1a**, 18:04:30 launch, read at 18:04:42:

```text
12-17 18:04:31:226 requestAudioFocus() from uid/pid 10125/5692 AA=USAGE_MEDIA/CONTENT_TYPE_UNKNOWN clientId=android.media.AudioManager@9b0f39cjpo@13971a5 callingPack=com.google.android.apps.nbu.files req=1 flags=0x0 sdk=37
12-17 18:04:31:258 player piid:2671 event:started
Audio Focus stack entries (last is top of stack):
  source:android.os.BinderProxy@9e35488 -- pack: com.google.android.apps.nbu.files -- client: android.media.AudioManager@9b0f39cjpo@13971a5 -- gain: GAIN -- flags:  -- loss: none -- notified: true -- limbofalse -- uid: 10125 -- attr: AudioAttributes: usage=USAGE_MEDIA content=CONTENT_TYPE_UNKNOWN flags=0x800(FLAG_MUTE_HAPTIC)  tags= bundle=null -- sdk:37
```

CDP on our page at 18:04:42: `{"media":[],"contexts":[]}`, `document.hidden` false. No request
from uid 10406 in that window.

**Case 2**, our loop playing since 18:02:37, `dispatch play` at 18:02:57:

```text
12-17 18:02:37:717 requestAudioFocus() from uid/pid 10406/32418 AA=USAGE_MEDIA/CONTENT_TYPE_UNKNOWN clientId=android.media.AudioManager@ea4c63forg.chromium.content.browser.AudioFocusDelegate@449cb0c callingPack=dev.openzigs.onyourleft req=1 flags=0x1 sdk=36
12-17 18:02:57:814 requestAudioFocus() from uid/pid 10125/5692 AA=USAGE_MEDIA/CONTENT_TYPE_UNKNOWN clientId=android.media.AudioManager@9b0f39cjpo@13971a5 callingPack=com.google.android.apps.nbu.files req=1 flags=0x0 sdk=37
12-17 18:02:57:815 focus owner: android.media.AudioManager@ea4c63forg.chromium.content.browser.AudioFocusDelegate@449cb0c in uid: 10406 pack: dev.openzigs.onyourleft event: handleLoss
12-17 18:02:57:816 abandonAudioFocus() from uid/pid 10406/32418 clientId=android.media.AudioManager@ea4c63forg.chromium.content.browser.AudioFocusDelegate@449cb0c callingPack=dev.openzigs.onyourleft
12-17 18:02:57:863 player piid:2623 event:started
```

CDP on our page at 18:03:01: the loop element `paused: true`, the audio context `running`,
`document.hidden` false. Before 18:02:57 it read `paused: false`.

**Case 1b**, our loop element paused over CDP at about 18:05:05, `dispatch play` at 18:05:08,
`play()` over CDP at 18:05:12:

```text
12-17 18:05:09:159 requestAudioFocus() from uid/pid 10125/5692 AA=USAGE_MEDIA/CONTENT_TYPE_UNKNOWN clientId=android.media.AudioManager@9b0f39cjpo@13971a5 callingPack=com.google.android.apps.nbu.files req=1 flags=0x0 sdk=37
12-17 18:05:09:163 focus owner: android.media.AudioManager@f228deborg.chromium.content.browser.AudioFocusDelegate@7b63748 in uid: 10406 pack: dev.openzigs.onyourleft event: handleLoss
12-17 18:05:09:170 abandonAudioFocus() from uid/pid 10406/1921 clientId=android.media.AudioManager@f228deborg.chromium.content.browser.AudioFocusDelegate@7b63748 callingPack=dev.openzigs.onyourleft
12-17 18:05:09:174 player piid:2671 event:started
12-17 18:05:13:205 requestAudioFocus() from uid/pid 10406/1921 AA=USAGE_MEDIA/CONTENT_TYPE_UNKNOWN clientId=android.media.AudioManager@f228deborg.chromium.content.browser.AudioFocusDelegate@7b63748 callingPack=dev.openzigs.onyourleft req=1 flags=0x1 sdk=36
12-17 18:05:15:211 focus owner: android.media.AudioManager@9b0f39cjpo@13971a5 in uid: 10125 pack: com.google.android.apps.nbu.files event: dispatch: loss after fade
12-17 18:05:15:222 player piid:2671 event:paused
```

The stack at 18:05:16 held our app alone, `gain: GAIN -- flags: DELAY_OK`, and CDP read the loop
`paused: false`.

**Case 2′**, the Files preview opened in front of our playing loop at 18:02:06:

```text
12-17 18:02:07:807 player piid:2599 event:stopped
12-17 18:02:07:845 requestAudioFocus() from uid/pid 10125/5692 AA=USAGE_MEDIA/CONTENT_TYPE_UNKNOWN clientId=android.media.AudioManager@9b0f39cjpo@13971a5 callingPack=com.google.android.apps.nbu.files req=1 flags=0x0 sdk=37
12-17 18:02:07:845 focus owner: android.media.AudioManager@ea4c63forg.chromium.content.browser.AudioFocusDelegate@449cb0c in uid: 10406 pack: dev.openzigs.onyourleft event: handleLoss
12-17 18:02:07:848 abandonAudioFocus() from uid/pid 10406/32418 clientId=android.media.AudioManager@ea4c63forg.chromium.content.browser.AudioFocusDelegate@449cb0c callingPack=dev.openzigs.onyourleft
```

On Android 17 a background player with no foreground service is muted after about 10 s
(`AudioHardening background playback muted for com.google.android.apps.nbu.files … level:
partial`). That changes the other app's loudness, not its focus: the Files player kept `GAIN` and
`state:started` while muted, and the cases above were read inside, or regardless of, that window.

## 4. What was not measured

- **Web Audio on its own.** The menus' short sounds and the ride cues are Web Audio buffers, with no
  media element. No such sound was played for this run (the run started the loop only, by the rules
  set for it), so whether one requests focus was not measured directly. What was seen: a running
  audio context whose loop element was paused held an AAudio stream open (`state:started`) and made
  no focus request across 18:02:57 to 18:03:20 and 18:05:05 to 18:05:13. Chromium's
  `AudioFocusDelegate` is the media-session path, which media elements join and an `AudioContext`
  does not; read, not run.
- **The rider's own music apps.** The other app was the Files preview. A music app that requests
  `GAIN` is treated the same by Android; one that requests no focus (as Chrome did here) plays over
  our loop and ours over it, and no plugin of ours would change that.
- **A headset or Bluetooth output**, a phone, any Android before 17, and any other WebView version.
- **Ducking.** No app here asked for `GAIN_TRANSIENT_MAY_DUCK` (a navigation prompt, say), so what
  our loop does under one was not seen.
- **Whether `menu-music.ts` notices.** After case 2 the module still holds `playing = true` for an
  element Chromium paused, so its quiet-route suspension of the context (`mayHush`) does not run and
  the header's readings of the rider's player are not believed until the page is next hidden. That
  is a reading of the code, not measured; it is filed as #4526, not as part of #2061.

## 5. Recommendation for #2061

**Do not build #2061; it is not needed.** Its two owner device checks are already met on this
tablet with no new native code:

- *"With another app playing, opening the app does not start menu music"*: case 1a. The
  rider's-player gate of #2253 holds the loop silent, and if anything did start it, the WebView's
  own `GAIN` request would pause the other app (case 1b) rather than play over it.
- *"Starting another app's music while menu music plays stops ours"*: case 2. Chromium pauses the
  loop element on the focus loss and abandons focus.

The plugin's other parts add nothing measured here: `otherAppPlaying()` is what
`OtherPlayerPlugin.java`'s `isMusicActive()` already answers. As for `USAGE_GAME` attributes, this is
reasoning, not measured: they would change how the system classes our stream, not whether focus is
taken or lost. If a later run
on another device or WebView version contradicts §2, that is a second write-up, and #2061 can be
reconsidered then.

**#2062** is blocked by #2061 and asks the app to consult the plugin before the menu music plays
and to stop on a focus loss. With no plugin, the first half is the #2253 gate already on `main`,
and the stop on a focus loss is what Chromium does in case 2. One of its criteria was not measured
here: that the loop *stays paused after the next press*. Read from the code on `main`, it does
stay paused after a Home press, but only because `menu-music.ts` still holds a stale
`playing = true` (§4), which also keeps `setMusicOn(true)` and `mayHush()` wrong while it lasts.
So #2062 can close with #2061, and the stale state is fixed under #4526, where the stays-paused
behaviour gets its test.

## 6. The device afterwards

The test tone was deleted from the tablet, the Files app and our app were force-stopped, and our
app was relaunched to its normal state (it held `GAIN` with its loop playing, as it did when the run
began). The media-button session read `null` again, as it did before the run. The Chrome tab
opened for §2's side note was closed with Back, which stopped its tone, and the local server it read
from was stopped. The speaker's media volume was not changed. No screenshot was taken.
