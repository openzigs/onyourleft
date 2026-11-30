# ADR 0108: New installs start in the realistic world — superseding ADR 0026 D-3's stylised default

- **Status**: **Accepted, 2026-11-29**, on the owner's ruling of that day, recorded at the top of
  [#3523](https://github.com/openzigs/onyourleft/issues/3523): *"New installs start in the realistic
  world (towns and roads from map data) instead of the stylised one."* D-1 and D-2 are that ruling.
  D-3, that an existing install which never chose moves too, is the recommendation the ruling itself
  makes (*"recommend existing installs with no stored value also move to realistic"*), taken as
  written. D-4 is the ruling's own fallback clause. D-5 is the author's account of what follows
- **Date**: 2026-11-29
- **Deciders**: **the owner**, in the ruling on #3523. The author wrote it up in the pull request
  that builds it
- **Issue**: [#3523](https://github.com/openzigs/onyourleft/issues/3523)
- **Number**: **0108**. On 2026-11-29 `docs/adr/` holds no file numbered 0108, and no open
  pull request or issue names it. 0107 is claimed by the open pull request
  [#3527](https://github.com/openzigs/onyourleft/pull/3527) (#3475), which this ADR skips.
- **Supersedes**: [ADR 0026](0026-realistic-game-world.md) D-3's last bullet, **only**: *"The
  default is the stylised world on every device, until a measurement taken with #457's procedure
  shows a device class holding the realistic top rung for twenty minutes with the headroom #457
  states. Changing a default cites that measurement. ADR 0008 D-4's floor device is never defaulted
  to realism."* Every other part of D-3 is unchanged, by name: the two coherent worlds, the stylised
  set kept and never deleted, the realistic world never entered by the ladder on its own, the
  whole-world step down (on frame time since ADR 0026's 2026-11-06 amendment), and
  [ADR 0068](0068-a-delivery-round-holds-the-realistic-worlds-floor.md)'s hold during a Delivery
  round. ADR 0026 gains an appended amendment pointing here ([ADR 0013](0013-adr-amendments.md));
  its body is not edited
- **Relates to**: ADR 0026 D-7 (the realistic set is fetched, not precached, and an offline ride
  falls back and says so), ADR 0026 D-12, [ADR 0008](0008-mobile-client-architecture.md) D-4 (the
  floor device), [ADR 0054](0054-towns-from-real-map-data.md) D-6.5
  (the corridor read that the realistic world makes)

## Context

ADR 0026 D-3 made the stylised world every device's default, to change only on a measurement of a
device class, and never for the floor device. The realistic world was chosen in Settings, and
`apps/web/src/game/world-preference.ts` read anything other than a stored `'on'` as "no".

On 2026-11-29 a fresh iOS install opened the stylised world for exactly that reason. The same day
the realistic world was read at 55–60 fps on the iOS test tablet (render scale 0.67) and 57–59 fps
on the Android test tablet. On that, the owner ruled that new installs start in the realistic world,
falling back to the stylised one where map data cannot be had.

⚠️ **What is not shown.** Those readings are not D-3's measurement: they are not a twenty-minute
soak with #457's procedure, and they are two devices, not a device class. ADR 0008 D-4's floor
device has not been measured at all. This ADR does not claim D-3's condition was met; it records
that the owner changed the default without it, and what keeps a device that cannot hold the
realistic world riding (D-4).

## Decision

**D-1. With nothing stored, a device rides the realistic world.** `readRealisticWorldChoice` reads
nothing stored, a value it never wrote, and a store it cannot read as "yes". Only `'off'` is "no".

**D-2. A rider's stored choice is kept, both ways.** The Settings switch stays, and turning it off
stores `'off'`: the stylised world as a choice of its own, told apart from "never chosen". The key
stays `oyl.game.realisticWorld.v1`. `'off'` has only ever been written by a rider turning the switch
off, so every stored `'off'` is a real choice, and no second key or migration is needed.

**D-3. An existing install that never chose moves to the realistic world as well.** Nothing on the
device separates it from a new install, and the ruling recommended it. A rider who had turned the
switch off keeps the stylised world.

**D-4. Where the realistic world cannot be had, the ride falls back to the stylised world, as it
already did, in the same words.** Offline in a browser, a failed or rejected load, and a device too
slow for the realistic floor all land on the stylised ladder's top and say so
(`realistic-assets.ts` §`realisticWorldNotice`, §`REALISTIC_WORLD_LEFT_NOTICE`). The world is never
blank: the view draws the stylised world until the realistic one has arrived. This replaces D-3's
*"the floor device is never defaulted to realism"*: the floor device now starts in realism and
leaves it on frame time, for the rest of the ride. During a Delivery round ADR 0068 holds the
realistic floor instead, as before.

**D-5. What follows, stated so that nobody has to infer it.**

- **The realistic set is downloaded by default in a browser**, when a ride starts (ADR 0026 D-7,
  about 33 MB). D-7's *"fetched when the rider chooses the realistic world"* now means "fetched
  unless the rider chose the stylised world". The precache is unchanged: the stylised world is still
  precached, the realistic set still is not, and the Android shell still ships it in the APK.
- **The corridor read happens by default.** ADR 0054 D-6.5's read of a route's map tiles, when a
  route is chosen or saved, ran only in the realistic world, so it now runs on a new install unless
  map tiles are off or the stylised world is chosen. It goes to the same host as the map tiles,
  which are already on by default, and it is still never made near a privacy zone or while a ride is
  recording. `docs/privacy-policy.md` says so in the same pull request.
- **A Delivery round is offered by default**, because ADR 0059 D-3.1 runs it only in the realistic
  world.

## Consequences

- A new install sees the towns and roads from map data on its first ride, which is what the owner
  asked for.
- A device that cannot hold the realistic world now starts every ride in it and leaves it once its
  frame time says so, where before it never entered it. The rider sees the ride screen's notice and
  *Settings › Game world*'s report, and can turn the switch off to stop the attempt.
- A browser rider on a metered connection downloads the realistic set on their first ride unless
  they turn it off; Settings states the size before they do.
- The tests that held the old default now hold the new one (`world-preference.test.ts`,
  `realistic-offered.test.ts`, `realistic-choice.test.tsx` §"a device that stored nothing"), and the
  suites written for a stylised ride store `'off'` first, as a rider who chose it has.

### What would make this ADR wrong

- **A floor-class device measured riding badly in the realistic world before the ladder leaves it**,
  such as a long stall while the set loads or a crash before the first step down. Then the default
  would need a device gate, which is a new decision and a new ADR, not a quiet change to the reader.
- **A rider-facing complaint about the default download** on a metered connection. Then the answer
  is a smaller first download or an explicit question on first ride, decided by the owner.
