# `@onyourleft/domain`

The shared vocabulary: the canonical representation of every quantity this program measures, the
conversions into and out of the formats it reads, and the validation that happens where an untrusted
number becomes a typed one.

Apache-2.0, like everything under `packages/`. **No platform API at all** — no DOM, no Node globals,
no I/O, no network types — because the same code runs on a phone in Phase 1 and on an instance in
Phase 3. See [`docs/architecture.md`](../../docs/architecture.md).

## The canonical representations

One representation per quantity, chosen once, so that "every conversion in the program goes through
this package" is enforceable rather than aspirational. SI where the sensors and the physics model
already speak SI; the rest are conversions *out*.

| Quantity | Canonical unit | Type | Constructor | Rejects |
|---|---|---|---|---|
| Distance | metre | `Metres` | `metres()` | non-finite, negative |
| Speed | metre per second | `MetresPerSecond` | `metresPerSecond()` | non-finite, negative |
| Power | watt | `Watts` | `watts()` | non-finite, negative |
| Work | joule | `Joules` | `joules()` | non-finite, negative |
| Food energy (a ride's calorie estimate, #2431) | kilocalorie | `Kilocalories` | `kilocalories()` | non-finite, negative |
| Cadence | revolution per minute | `RevolutionsPerMinute` | `revolutionsPerMinute()` | non-finite, negative |
| Heart rate | beat per minute | `BeatsPerMinute` | `beatsPerMinute()` | non-finite, negative |
| Altitude | metre, **signed** | `AltitudeMetres` | `altitudeMetres()` | non-finite |
| Temperature | degree Celsius | `DegreesCelsius` | `degreesCelsius()` | non-finite, below absolute zero |
| Mass | kilogram | `Kilograms` | `kilograms()` | non-finite, zero or negative |
| Latitude | decimal degree, WGS 84, north positive | `DegreesLatitude` | `degreesLatitude()` | non-finite, outside ±90 |
| Longitude | decimal degree, WGS 84, east positive | `DegreesLongitude` | `degreesLongitude()` | non-finite, outside ±180 |
| Position | the two above, as named fields | `GeographicPosition` | `geographicPosition()` | nothing — it takes already-labelled coordinates, so a transposition is a **compile** error and the range checks already ran |
| Duration | second | `Seconds` | `seconds()` | non-finite, negative |
| Instant | second since the Unix epoch | `UnixSeconds` | `unixSeconds()` | non-finite |
| Gradient | percent of grade, **signed** | `GradePercent` | `gradePercent()` | non-finite |
| Resistance | unitless brake level | `ResistanceLevel` | `resistanceLevel()` | non-finite, negative |
| Share of a full scale (a battery level, #2046) | whole percent | `Percent` | `percent()` | non-finite, not a whole number, outside 0 to 100 |

Presentation-only, never stored or transmitted: `KilometresPerHour` (`kilometresPerHour()`) and
`MilesPerHour` (`milesPerHour()`).

### The imperial definitions live here too

A client that renders miles, feet or pounds needs the factor, and a factor written out in a client
is one the device and a Phase 3 instance can disagree about. So the 1959 international yard and
pound agreement's definitions are exported from this package and nowhere else:
`METRES_PER_FOOT`, `FEET_PER_MILE` and `METRES_PER_MILE` in
[`src/length.ts`](src/length.ts), and `KILOGRAMS_PER_POUND` in [`src/mass.ts`](src/mass.ts) since
[#325](https://github.com/openzigs/onyourleft/issues/325). Each is exact; `mass.ts` records what it
deliberately leaves out, including the stone, and why that is a change to the shape of a measurement
rather than a constant. Since [#809](https://github.com/openzigs/onyourleft/issues/809) `mass.ts`
also holds `wattsPerKilogram(power, mass)`, the one place a power becomes watts per kilogram of the
rider (never rider plus bicycle), so no client writes `power / mass` itself.

### Three of those choices are worth reading twice

**Altitude is signed and is not a `Metres`.** About a hundred million people live below sea level and
the Dead Sea shore is around -430 m, so the non-negative guard that is correct for a distance is a
data-loss bug for an altitude. The separate type is also what stops an altitude being summed into a
distance.

**Latitude and longitude are different types.** It costs a little ceremony at every construction
site and it buys the one geographic bug that is easiest to write and hardest to see. A swapped pair
stays inside the valid range whenever both values are under 90 degrees — which is most of Europe —
so no range check finds it. `GeographicPosition` uses named fields rather than a tuple for the same
reason: GeoJSON orders a position `[longitude, latitude]` and nearly everything else orders it the
other way.

**An instant is a number of seconds, not a `Date`.** `Date` is mutable, carries an implicit local
time zone in half its methods, and is exactly the platform-flavoured type this package must not
spread.

### Validation is definitional, not plausible

A constructor rejects values that are **not the quantity at all**: `NaN`, a negative distance, a
temperature below absolute zero, a latitude of 91. It does not reject values that are merely
unlikely. A heart rate of 260 bpm is a strap fault rather than a decoding fault, and telling those
apart needs the neighbouring samples that analysis (#75–#78) has and a constructor does not. A
plausibility check placed here would silently drop real data from the one athlete who is an outlier.

Everything rejected throws `UnitError`, and the message names the field and the reason.

### A coordinate message names the field and the constraint, never the value

[ADR 0004](../../docs/adr/0004-privacy-and-location.md) decision D, applied here by
[#104](https://github.com/openzigs/onyourleft/issues/104):

> When the quantity being reported is a coordinate — a latitude, a longitude, a semicircle field of
> either, a position, or an altitude reported together with one — a message may name **the field**
> and **the constraint** and must not name **the value**. Every other quantity keeps its value in
> the message.

```text
latitude in semicircles must be a whole number                                    ✅
latitude in semicircles must be between -1073741824 and 1073741824                ✅ bounds are the constraint
latitude in semicircles must be a whole number, received 614507218.4              ❌ 51.5074°N
latitude in semicircles must be between … and …, received 1803997218              ❌ 151.2093°E, and VALID
heart rate in beats per minute must not be negative, received -1                  ✅ not a coordinate
```

The second bad line is the one worth understanding, because it leaks a coordinate that is *correct*.
`latitudeSemicircles` bounds its argument at the pole (±2^30) rather than at the field width, so a
transposed `position_lat` / `position_long` pair — the bug `position.ts` exists to catch — reaches
the range guard for every athlete whose longitude is outside ±90°: the Americas, Oceania and East
Asia. A European pair never gets there, which is why it was invisible in the review of
[#102](https://github.com/openzigs/onyourleft/pull/102).

The rule is **narrow on purpose**. For a malformed GATT payload, a doubly scaled FIT field or an
out-of-epoch timestamp the offending number is most of the diagnostic, so a blanket redaction would
buy a coordinate's privacy at the cost of every other quantity's debuggability.
`src/coordinate-message.test.ts` asserts both halves, so over-applying it fails a test rather than
passing review.

**Adding a coordinate quantity: name it.** `unit-error.ts` decides whether to redact by reading the
field label the constructor passes — any label containing the whole word `latitude` or `longitude`
is redacted — so a new coordinate inherits the rule instead of depending on its author having read
this section. The corollary is that the labels are load-bearing: a coordinate labelled something
that says neither word is not covered, and needs `COORDINATE_LABEL` widened along with it.

**Altitude keeps its value here**, because the ADR makes it a coordinate only when it is "reported
together with" a latitude or longitude, and nothing in this package ever reports it together with
anything: `altitudeMetres` takes one number and knows of no position. The layer that *does* have the
positional context applies the rule where the context is — `packages/store`'s stream codec redacts
the `altitude` channel alongside `latitude` and `longitude`, because in a stream all three arrive at
the same sample index.

Decision D binds **every layer that formats a coordinate into a string**, not only this package: log
lines, UI toasts, crash reports, analytics breadcrumbs and any Phase 3 API error body.

## Unit safety is a compile error

`Quantity<Unit>` intersects `number` with a phantom property keyed on a `unique symbol` that is
never exported, so nothing outside this package can produce a quantity except through a constructor
— which is also where validation lives, making "has a unit" and "has been checked" the same
statement.

```ts
import { metresPerSecond, metresPerSecondToKilometresPerHour, metres } from '@onyourleft/domain';

metresPerSecondToKilometresPerHour(metresPerSecond(10)); // 36
metresPerSecondToKilometresPerHour(10);                  // compile error: not a MetresPerSecond
metresPerSecondToKilometresPerHour(metres(10));          // compile error: metres are not a speed
```

The type erases completely: a `Metres` at runtime is a plain `number`, with no wrapper and no
allocation, which matters on the hot path of a 1 Hz record loop. It is assignable **to** `number`,
so `Math.abs(distance)` and `a < b` work unchanged; arithmetic widens back to `number`, and the way
back in is the constructor, which re-validates.

`src/unit-safety.test.ts` asserts the compile failures with `@ts-expect-error`. That is not
decoration: an unused `@ts-expect-error` is itself a TypeScript error, so if a wrong-unit call ever
starts to compile, `pnpm run typecheck` fails and CI fails with it. A runtime test could not make
that assertion — by the time a test runs the brand has erased and the wrong-unit call would happily
return a wrong number.

A cast still defeats it — which is why nothing in this package casts to produce a value it returns.
Every conversion returns through the constructor of the type it produces, so a quantity handed out
here is one its own constructor would have accepted. That is not decoration: `metresPerSecond(
Number.MAX_VALUE)` is a legitimate speed, and times 3.6 it is `Infinity`, which
`kilometresPerHour()` rejects. While `speed.ts` cast, the package could produce a value it would
itself refuse. It now throws instead (#103).

The guard is against mistakes, not against a determined author: a caller can still write
`10 as unknown as Metres`.

## The conversions, and the bug each one prevents

### FIT semicircles — `position.ts`

`degrees = semicircles × 180 / 2³¹`, over the full `sint32` range.

The sign is carried by the two's-complement integer itself, so an implementation that reaches for
`Math.abs`, or that reads the field as `uint32`, produces a coordinate that is still a valid
coordinate: +45.5 comes back as -45.5 or as 214.7, and the first puts a French ride in the Southern
Ocean. Every test uses a negative latitude and a negative longitude for that reason.

**Round-trip precision: better than 1×10⁻⁷ degrees**, about 1.1 cm. The true worst case is half a
semicircle, 4.19×10⁻⁸ degrees or about 4.7 mm — two orders of magnitude below the best civilian GNSS
fix, so the encoding is lossless for every purpose this program has.

A longitude of exactly +180° scales to 2³¹, one past the largest `sint32`, and is **clamped** to
2³¹−1 rather than wrapped: wrapping would send a point on the antimeridian to −180°, the same place
on the globe but with a sign flip that turns a track crossing the line into one crossing the whole
map. The clamp costs about 9 mm.

**A raw `sint32` is not a coordinate until it is labelled.** `latitudeSemicircles()` and
`longitudeSemicircles()` are the only way in, and they return distinct branded types
(`LatitudeSemicircles`, `LongitudeSemicircles`) that every function here consumes and produces. So
`semicirclesToPosition(longitude, latitude)` is a **compile** error, not a runtime one — which
matters because a runtime range check cannot see a transposition when both values are under 90°, and
that is most of Europe. London is 51.5074 N, 0.1278 W; transposed it is a valid position in Kenya.

⚠️ **The one transposition no type can catch — read this before writing a decode loop.** Applying
the *wrong label* at the field read — `latitudeSemicircles(positionLongField)` — declares that field
to be a latitude and this package believes you. A FIT record message carries `position_lat` and
`position_long` one field apart, both `sint32`, so #30 and #31 must call the labelling functions **at
the field read**, where the field name is visible next to the label and a reviewer can check them
against each other. Nothing downstream re-labels, so that single line is the whole trust boundary.

### The FIT epoch — `time.ts`

FIT's `date_time` counts seconds from **1989-12-31T00:00:00Z**, 631 065 600 s after the Unix epoch.
Treating one as the other dates a 2026 ride to 2006 — a date that sorts, formats and charts
perfectly well.

An instant **before** that epoch is **rejected**, not wrapped. A negative `date_time` written into an
unsigned field reappears as a date sixty years in the future, which is plausible enough to store and
impossible to detect afterwards. The range check runs before the round-to-nearest-second, so an
instant a fraction of a second before the epoch is rejected rather than rounded onto it.

FIT reserves `date_time` values below `0x10000000` for **system time** — seconds since power-on, from
a device with no clock. That threshold lands in mid-1998, below every real outdoor ride. This package
does not reject them, because 0 is a legitimate `date_time` meaning the epoch itself; it exposes
`isFitSystemTime()` and the FIT codec (#30, #31) is expected to branch on it.

### Event-time counters — `time.ts`

CSCS and CPS report the time of the last wheel or crank event as a **`uint16` that wraps**.
`unsignedCounterDelta()` is the primitive; `eventTimeIntervalSeconds()` is the event-time form.

**The tick rate is an argument, never a constant.** The CSCS wheel and crank event times and the CPS
*crank* event time are 1/1024 s (`EVENT_TICKS_PER_SECOND_1024`); the CPS **wheel** event time, one
field away in the same packet, is 1/2048 s (`EVENT_TICKS_PER_SECOND_2048`). Hard-coding either
halves or doubles the result.

**The interval is computed from a named-field reading, not from three positional numbers** (#103):

```ts
eventTimeIntervalSeconds({
  previousTicks: eventTicks(1000),
  currentTicks: eventTicks(1512),
  ticksPerSecond: EVENT_TICKS_PER_SECOND_1024,
}); // 0.5
```

All three values are small non-negative integers and all are plausible in each other's roles, so on
the old three-argument form every wrong ordering typechecked and returned a plausible answer:
`(1000, 1024, 1512)` gave 0.0159 s and `(1512, 1000, 1024)` gave 63.5 s — a rollover read as a bike
stopped for a minute, one tick short of the ambiguity horizon below. Nothing threw. A literal union
`1024 | 2048` for the rate does not fix it, because both constants are in the union and the CPS
crank and wheel rates are exactly the pair that gets confused. Named fields remove the ordering, and
`EventTicks` and `EventTickRate` are different brands so a rate cannot be written into a reading's
field.

What remains, and cannot be typed away: `previousTicks` and `currentTicks` hold the same kind of
value — this notification's reading becomes the next one's previous — so naming them the wrong way
round still compiles. It is now a **mislabel written out at the call site**, the same irreducible
residue as `latitudeSemicircles(longitudeField)`.

**A wrap is not distinguishable from a very long interval, and it cannot be made so.** The counter
carries the elapsed time only modulo 65 536 ticks — 64 s at 1024 Hz, 32 s at 2048 Hz. Within one
period the modulus recovers the interval exactly, rollover included. Beyond it, an interval of 636
ticks and one of 66 172 ticks produce byte-identical readings: the sensor did not transmit the
difference, so no arithmetic can recover it. A test asserts exactly this, so the limitation is
pinned rather than assumed.

**What a consumer must do** (#41, #42): record the wall-clock time at which each notification
arrived and call `eventTimeIntervalIsAmbiguous(elapsedRealSeconds, ticksPerSecond)` before trusting
an interval. When it is ambiguous, drop the sample and restart the accumulator rather than emitting a
cadence — a sensor idle for longer than a period is a stopped bike, and "no reading" is the honest
output. `eventTimeAmbiguityHorizonSeconds()` publishes the horizon. This package cannot measure
elapsed real time itself: a clock is a platform API and it has none.

### FIT altitude — `altitude.ts`

`metres = raw / 5 − 500`, a `uint16`. Dropping the offset puts every point 500 m too high, which
looks like a plausible mountain profile; dropping the scale multiplies total ascent by five, and
total ascent is a number nobody checks against anything. The all-ones value `0xFFFF` is FIT's
"no value" marker and is **rejected by name** — decoded arithmetically it is 12 606.8 m, high but not
absurd enough to notice in an averaged elevation profile.

### FTMS speed — `speed.ts`

FTMS Indoor Bike Data carries speed as a `uint16` in units of **0.01 km/h**.
`hundredthsKilometresPerHourToMetresPerSecond()` undoes both the scaling and the unit in one place.

Every function in this file returns through a constructor rather than casting, so
`metresPerSecondToKilometresPerHour(metresPerSecond(Number.MAX_VALUE))` throws `UnitError` instead
of handing back `Infinity` labelled `KilometresPerHour` (#103).

⚠️ **The imperial pair is now complete in both directions, and #326 is why.** Until then every
conversion here went *outwards* — a canonical value becoming something a rider reads — because
nothing in the program asked a rider for a speed. The wind control on the game screen does, and a
rider who reads in miles per hour has to be able to type in them, so
`milesPerHourToMetresPerSecond()` joined `kilometresPerHourToMetresPerSecond()`. The alternative is
a client dividing by 2.2369 at a call site, which is exactly what
`apps/web/src/units/no-inline-units.ts` refuses.

## The wind — `route/wind.ts`

`packages/physics` models a headwind completely — a **signed** air speed and a drag term written
`V_a·|V_a|` rather than `V_a²` specifically so that a tailwind stronger than the rider does not come
out as a headwind — and says outright that turning a wind *direction* into that headwind is the
caller's job, *"because it needs a course and a compass and this package has neither"*. Between #88
and #326 no caller supplied one, so the value was zero on every tick of every ride.

This package has the course (`route/profile.ts`) and the compass (`geodesy.ts`), so the resolution
lives here:

- `headingOnRoute(profile, distance)` — which way the road goes at a distance along it, read through
  the same grid lookup `gradeAt` and `positionAt` use, so the hill, the drawn position and the
  direction cannot disagree about which ten metres the rider is in. `undefined` where the route does
  not say, which is two coincident grid positions or a profile with one point.
- `tangentialWindMetresPerSecond(wind, heading)` — `speed · cos(fromBearing − heading)`, **positive
  for a headwind**, which is the sign `airSpeedMetresPerSecond` adds to the ground speed.
  `Wind.fromBearing` is the meteorological convention: the direction the wind blows *from*.
- `headwindOnRoute(profile, distance, wind)` — the two composed.

It is here rather than in a client for the reason `distanceBetween` is: the rider's tick and the bot
pacer's tick both need this number, and a second copy of the cosine would be the first crack in "the
bot and the rider ride the same air". Where a wind *vector* comes from is not this package's
question — `apps/web/src/game/wind-choice.ts` has a rider type one in today, and anything external
is [#248](https://github.com/openzigs/onyourleft/issues/248).

## Geodesy — `geodesy.ts`

`distanceBetween(a, b)` is the great-circle distance between two positions, in metres. It is not a
conversion, and it is here for the reason signing and the recording engine are: **it must give the
same answer on the device and on an instance.** The number decides whether a track point falls
inside a privacy zone ([ADR 0004](../../docs/adr/0004-privacy-and-location.md) decision B), and that
judgement is made in both places — the client strips before upload *and* the instance enforces in
its response bodies, which decision C calls "two layers, not one". Two implementations of a distance
are two places for those layers to disagree about whether a point is inside a disc, and a
disagreement there publishes a front door.

Haversine on a sphere of the IUGG mean radius, 6 371 008.8 m, which is within about 0.5% of the WGS
84 geodesic anywhere on the globe — at most 10 m over the 250 m–2 km radii a zone uses, and inside
the GNSS error the radius is chosen against. `geodesy.ts` records why the spherical law of cosines
and Vincenty's inverse formula were both rejected, and why the clamp before `asin` is load-bearing
rather than defensive.

## Not decided here

**The vertical datum of an altitude.** Whether `AltitudeMetres` is above the WGS 84 ellipsoid or
above a geoid model is a separate decision, and the two differ by up to about 50 m worldwide and
around 45 m in western Europe. Every Phase 1 source is a device-reported figure whose datum the
device does not state. Consumers must not assume one, and must not mix a barometric altitude with a
GNSS one without recording which is which. Settling it needs a geoid model — data rather than code —
and belongs to the elevation work.

**Torque.** CPS accumulated torque (1/32 N·m) has no canonical type here yet, because torque is not
one of the quantities #25 was asked to fix and #42 owns the characteristic. Add it there, or in the
issue that first needs it.

## Layout

| File | Holds |
|---|---|
| `quantity.ts` | the `Quantity<Unit>` nominal-typing mechanism |
| `quantities.ts` | every canonical type and its validating constructor |
| `unit-error.ts` | `UnitError` and the shared guards |
| `speed.ts` | m/s ↔ km/h, and the FTMS 0.01 km/h scaling |
| `position.ts` | the FIT semicircle encoding |
| `altitude.ts` | the FIT altitude scale and offset |
| `geodesy.ts` | great-circle distance — the number a privacy-zone test rests on |
| `time.ts` | the FIT epoch, and wrapping event-time counters |
| `recording/channels.ts` | what the recorder merges and produces, generic over a channel map |
| `recording/session.ts` | the recording session state machine and the stream merge (#45) |
| `recording/errors.ts` | `RecordingError` and its codes |
| `identity/canonical.ts` | RFC 8785 canonical JSON — **what exactly is signed** (#61) |
| `identity/record.ts` | the signed activity record: the format, signing, and the five verification answers |
| `identity/seam.ts` | `SigningKey`, `SignatureVerifier`, `Sha256`, `Keystore`, and `ensureSigningKey` |
| `identity/hex.ts`, `identity/utf8.ts` | lowercase hex and UTF-8, written out because both are platform APIs here |
| `identity/errors.ts` | `IdentityError`, and the rule that no message names the material it rejected |
| `identity/testing.ts` | a **non-cryptographic** stand-in, for this package's own tests. Not exported |
| `route/profile.ts` | elevation and gradient as a function of distance (#89) |
| `route/rolling.ts` | the open-world ride's rolling route (#2895, ADR 0087 D-4.1, D-6): a profile on a ride-anchored 10 m grid that grows along the street graph's default ways, swaps its tail at a junction only before the 100 m lock, turns round at a U-turn or a dead end, and keeps 1 km behind the rider. `route/rolling-testing.ts` builds synthetic street graphs for its tests |
| `trainer/simulation.ts` | the gradient setpoint driver: what to tell a trainer, and when (#90) |
| `pacer/pacing.ts` | the bot pacer's pacing rule: a target w/kg, and how it responds to a gradient (#92) |
| `pacer/gap.ts` | how far ahead the bot is, as a distance and as a time (#92) |
| `pacer/errors.ts` | `PacerError` and its codes |
| `lap-race/race.ts` | the lap race's model (#1897, ADR 0060 D-3, D-4): each racer's effort distance (handed in from the physics, never computed here) and a race offset clamped to ±10 m, drawn and ranked at their sum; laps by `course-laps.ts`'s arithmetic, the finish, and a stated tie rule. Pure: `eslint.config.js` refuses `Date` and `Math.random` under `lap-race/` |
| `lap-race/items.ts` | the item rules (#1899, ADR 0060 D-4.3, D-5): pick-ups at fixed fractions of the lap, a position-weighted draw table (this project's own numbers, stated with the reasoning), and effects that move only the race offset, as a bounded rate through `race.ts`'s clamp. One item held at a time, never combined. Hits are decided from drawn distance and a discrete lane only: a `puddle` lies in the holder's lane at the next pick-up point ahead, and a `crosswind-gust` hits every racer within 30 m ahead in that lane. With no effect running, an offset drifts back toward 0 at 0.25 m/s (`OFFSET_DRIFT_METRES_PER_SECOND`) and never crosses it. The catalogue (`tailwind`, `tow`, `puddle`, `crosswind-gust`, `rain-cape`) is as the owner ruled it on 2026-10-31 and awaits re-approval; there are no rider-facing words here (#1904) |
| `lap-race/item-race.ts` | a race with its items, one tick at a time: inputs in (effort distances, lanes, uses), the whole race out as plain data that serialises byte for byte. With items off it never calls the item rules |
| `lap-race/bots.ts` | the bots' tiers and decisions (#1900, ADR 0060 D-7, D-9): four W/kg tiers at the #92 bot's fixed 75 kg (approved by the owner on 2026-10-31), and `botDecision`, which sets when to use the held item and which lane to ride from the race as it stands, the race's own seed (refused unless a safe whole number) and how far the bot will ride this tick. It steers round a puddle ahead in its lane, with a look-ahead that grows with that travel; places its puddle when a racer is close behind and a pick-up point is still ahead; and sends its gust when a racer ahead in its lane is within the gust's 30 m. It returns no power, so there is no rubber-banding. It imports nothing from `ghost/` or `recording/`, and a test reads its imports. The effort is `@onyourleft/physics` §`stepBotRace`'s. Since #1959 the solo race decides through `strategy.ts`, and `botDecision` stays as the #1900 yardstick that module's tests measure against |
| `lap-race/strategy.ts` | the bots' strategy (#1959, ADR 0060 D-5.4, D-9): `strategicBotDecision` scores using the held item now, in metres gained plus metres taken from others (the strengths are `items.ts`' own), against what its personality holds that item for; holds nothing back on the last lap but a tailwind kept for the line, and spends everything at a last call; scores each lane for puddles over the next pick-up spacing, a gust's line from behind, a gust's targets and a puddle's victims, and keeps a lane it moved into for `BOT_LANE_DWELL_MS` (10 s since #2665) unless a rival's puddle lies in it within its look-ahead; a rival behind in gust reach costs a lane only while it holds a crosswind gust (#2665). A `defensive` bot puts its cape on for a rival lining up behind it (one not lined up there last tick, which its `BotMemory` remembers, or one that has sat there for `BOT_RELINE_MS` of race time, #1986). Three personalities (`aggressive`, `defensive`, `opportunist`), dealt to a solo race's field from its seed by `botFieldPersonalities`, and a skill (`naive`, `canny`, `crafty`) chosen apart from the tier: a lower skill misjudges items and lanes (by up to `BOT_MISJUDGE_METRES` × `BOT_SKILL_MISJUDGEMENT`: 12 m naive, 1.5 m canny, none crafty; a lane's held for `BOT_LANE_JUDGEMENT_MS`, 60 s, each bot's spells staggered, #2665), sees less far ahead and plans less for a fresh draw and the line. Names and numbers are a proposal for the owner; no rider-facing words. It returns no power, never reads another racer's item or cape but for a crosswind gust held within reach behind it (which the HUD warns a rider of, #2665), and draws nothing from the race's generator. `strategy-testing.ts` races a thousand fields on made-up speeds for its tests |
| `lap-race/plan.ts` | the bots' race plan (#1960, [ADR 0061](../../docs/adr/0061-lap-race-bots-a-course-only-energy-plan-never-another-racer.md), and since #2458 [ADR 0067](../../docs/adr/0067-lap-race-bots-race-with-a-strategy-that-reads-the-race.md) D-1 and D-2): `botRacePlan` fixes a bot's plan from its tier, its pace, the race's course and the race's seed (where the closing sprint opens, 200 to 300 m of effort distance from the line, the same for every bot in the race), with a **capacity** fixed for the race: its CP, its own power (its tier's times its ability times its archetype's `BOT_ARCHETYPE_CP_SHARE`, #2459); its W′, `BOT_WPRIME_JOULES` for its tier (10, 14, 18 and 22 kJ, proposals for the owner) times its archetype's `BOT_ARCHETYPE_WPRIME_FACTOR`; its peak, its archetype's `BOT_ARCHETYPE_PEAK_SHARE` of its tier, never over `BOT_PLAN_SURGE_CEILING` (1.5); its archetype's recovery rate; and #92's −20 % floor. `botPlanStep` sets each tick's power from the grade under the bot, the effort distance it has left and its W′ balance (`wbal.ts`): its own power on the flat, more up a climb, less down a descent, and the sprint at the close, each limited to what its balance pays for. The balance starts full; there is no banking, and no mean-power tolerance (ADR 0067 D-1.3 replaced ADR 0061 D-8.1). Since #2455 a style eases a bot under its own power outside its hard part, where it recovers. Nothing changes a capacity by rank or gap |
| `lap-race/wbal.ts` | each bot's W′ balance (#2458, ADR 0067 D-2, D-5.2), in the discrete differential (Froncioni, Skiba and Clarke) form: `stepWbal` spends `(P − CP)·dt` above CP and recovers `(CP − P)·dt·(W′ − wbal)/W′` below it (times the capacity's `recoveryFactor`, its archetype's, since #2459), clamped to `[0, W′]`; at 0 the bot is exhausted, and `spendableWatts` caps it at CP until it has recovered `BOT_WBAL_REENTRY_FRACTION` (a fifth) of W′, and otherwise at what the balance pays for in the tick, its peak and 7 W/kg (`BOT_CEILING_WATTS`), never under its floor. Only `+ − × ÷`, `Math.min` and `Math.max`, so it is bit-identical on x86 and ARM; its test scans for an exponential, a power, a random draw or a clock. A 60 s trace stepped at 0.05 s and at 1 s ends within `BOT_WBAL_TICK_TOLERANCE` (0.5 % of W′) |
| `lap-race/archetype.ts` | each bot's rider archetype and its tactics skill (#2459, ADR 0067 D-1.1 and D-7). `BOT_STYLE_ARCHETYPE` reads the archetype off the pace #2455 deals (`even` a rouleur, `fast-start` and `negative-split` attackers, `climber` and `sprinter` themselves), so there is one deal, `botFieldArchetypes`, and a bot's name matches how it races. Each column of the power profile is a named table: `BOT_ARCHETYPE_CP_SHARE`, `_WPRIME_FACTOR`, `_PEAK_SHARE`, `_RECOVERY_FACTOR`, `_CLIMB_GRADE_PERCENT`, `_SPRINT_FACTOR`, and `_ATTACK_PROPENSITY` for #2462's tactics; no share is over the tier, so tier order holds. `botTacticsMisjudgement` scales `strategy.ts`' `BOT_SKILL_MISJUDGEMENT` to a gap, the distance to the line and the bot's own W′ balance, drawn once per `BOT_TACTICS_WINDOW_MS` (1 s) so the tick rate changes nothing. Every number is a proposal for the owner |
| `lap-race/tactics.ts` | each bot's race-aware tactics (#2462, ADR 0067 D-0, D-1, D-7): `decideTactic(view, archetype, skill, memory, seed)` picks one of seven states, `sit-in`, `follow`, `attack`, `chase`, `recover`, `flyer` and `kick`, by utility over a `RaceView` (rank, gaps ahead and behind on effort distance, whether the racer ahead or the rider is in a move, laps left, metres to the line, the grade ahead, its W′ balance and capacity), weighted by `archetype.ts`' attack propensity (`BOT_TACTIC_UTILITY`). The state it holds gets `BOT_TACTIC_COMMITMENT` and a dwell of `BOT_TACTIC_DWELL_MS` (4 s), cut short only by the launch and by a W′ under `BOT_TACTIC_WBAL_FLOOR` (read on the actual balance), which shuts `attack` and `chase`. It is chosen once per `BOT_TACTICS_WINDOW_MS`, with the skill's misjudgement drawn for the window, so the tick rate changes nothing; the power target follows the state through `wbal.ts` §`spendableWatts`, so no state raises a capacity. Every threshold is a named constant and a proposal for the owner. Wired by #2463 in `@onyourleft/physics` §`stepBotRace`, through `plan.ts` §`botPlanStep`'s `tactic` |
| `lap-race/pace.ts` | each bot's own pace (#2455, under ADR 0061 D-1's "any randomness from the race's own seed"): `botFieldPaces` deals a solo race's field, from its seed, an ability each from 1 − `BOT_ABILITY_SPREAD` (6 %) to 1 of its tier, one bot to each equal share of that band, and the five pacing styles in turn: `even`, `fast-start` (its own power on the first lap, `BOT_STYLE_EASING` (4 %) under it after), `negative-split` (the reverse, saving for the last lap), `climber` and `sprinter`; since #2459 what a style does to a bot's capacity (its W′, its climbing, its kick) is its archetype's row in `archetype.ts`, spent from each bot's own W′ balance (#2458, ADR 0067 D-1, D-2). The tiers keep their order. Course-only, fixed at the start: nothing in a pace reads a place, a gap or another racer. The numbers are proposals for the owner |
| `lap-race/random.ts` | the race's own seeded generator (a Weyl counter through the public-domain `lowbias32` hash), written here so `apps/web`'s AGPL one does not cross the licence boundary |
| `lap-race/errors.ts` | `LapRaceError` and its codes; no message names a value |
| `group-ride/roles.ts` | the AI group ride's line phases (`forming`, `steady`, `changing`, `latching`, and `waiting` and `regrouping` for #3301) and the ten rider roles (#3299, epic #3296, ADR 0101 proposed): closed lists, every switch over them exhaustive, so an unhandled one is a compile error and an unknown one at run time throws `unknown-value`. `lineRoles` seats a line: the front `on-front`, then `second-wheel`, the back `last-wheel`, the member aside `drifting-back` or `latching`, a rider who sits in `sitting-in` |
| `group-ride/rotation.ts` | the paceline rotation for one line (#3299): `stepRotation(state, view)` decides once per `ROTATION_WINDOW_MS` (1 s) and returns roles, the speed each bot is asked to ride and `pull-off-due` / `pull-off-repeat` facts for the cue selector (#3302). A bot's pull is 30 s times its strength (CP over the line's mean, 0.5 to 1.5), times what is left of its reserve (`lap-race/wbal.ts`, read, not copied), times a seeded ±10 %; it ends early when the bot is tired (under a quarter of W′, or exhausted). Every bot pulls at the group's speed and a new front asks for the speed of the window before, so it does not lift. No change starts on a bend tighter than 25 m or from 300 m before a climb to its crest: deferred, not dropped. The rider's press ends their pull at once; with none, a rider under the group's speed by 1.5 km/h for 5 s is brought round anyway, and the pull-off is asked for at 30 s and once more 10 s later, never again. A rider who sits in is never on the front. Reads odometers, speeds, reserves and two road facts, never a lateral position (ADR 0038 D-3.4); only `+ − × ÷`, `min` and `max`, and its test scans for anything else. Every number is proposed |
| `group-ride/climb-ahead.ts` | `lineClimbAheadM(profile, frontM)` (#3348): what `RotationView.climbAheadM` is given. Metres to the next climb's start, **0 from a climb's start to its crest**, `null` with none in reach. `courseHillsAhead` reads only the road ahead, so it reports no climb in one's last 200 m, which is right for a model that plans and lifted the rotation's hold 200 m before the top; here the front is on a climb while the stretch it stands on, behind and ahead, is part of one. #3362: read at the profile sample nearest the front and counted in whole samples, so a climb of the least length does not flicker with where the front is between two; a climb starts with 200 m unbroken at 3 % or steeper and goes on over any easing shorter than `LINE_CLIMB_EASING_METRES` (100 m), so a stepped climb is held to its top, while the easings bridged since the last 200 m stretch add up to under `LINE_CLIMB_EASED_METRES` (200 m), so a long rolling road is not one endless climb (owner ruling, 2026-11-27); at or past the end of a route that is not a loop it is `null`; a profile whose `resolution` is not finite and a metre or more is refused (`view-out-of-range`). `courseHillsAhead` is unchanged |
| `group-ride/plan.ts` | the group ride's plan (#3298, epic #3296): `planGroupRide` solves once, from the course and a speed model the caller passes (physics depends on this package, so the front rider's steady speed arrives as a function), for the base power whose time over the route is distance ÷ the rider's target, so the target is a true ride average. The front is shaped by `groupGradeFactor` (#92's rule downhill, its −20 % floor; uphill capped at +5 %, half the pacer's lift), eases 5 % in the 300 m before a climb and holds the flat effort 200 m over the top (ADR 0082's `pacerTerrainAt`). `powerAt` adds a time ledger's correction inside ±5 % of base; `stepGroupLedger` books no time for a paused step, so waiting is not chased back. A target it cannot make is returned as a `GroupRideError` naming the most (or least) it can average. It is `solveGroupPlan`, the whole of the search and every question of the speed model, then `groupPlanOf`, which makes the plan from that solution in one pass with no model (#3614): the solution is plain data, so a caller may solve on another thread and carry it across. Only `+ − × ÷ min max sqrt`; `eslint.config.js` refuses `Date` and `Math.random` under `group-ride/`. The figures are proposals for ADR 0101 (#3297). `group-ride/fixtures/courses.ts` (exported as `@onyourleft/domain/group-ride-testing`) builds the synthetic courses its tests and physics' ride |
| `group-ride/cues.ts` | the rider's cue (#3302): `stepCues(state, view)` picks at most one cue a window from the rotation's answer, as a kind and a family (`event` or `correction`), never a sentence or a sound (those are #3305's and #3306's). Events (`next-up`, `your-pull`, `pull-off`, `ease`, `last-wheel`, `back-in-line`, `climb`, `regroup`) are said once when they happen and are never held by the correction limit. Corrections (`close-gap`, `surging`, `past-front`, `eased-too-much`, `shorter-pull`) only out of band for a dwell, at most one every 20 s, the same one at most twice in a row, then a quiet mark counted for the debrief. No power reading, no cue at all; on a climb, from its cue to its crest, nothing but `pull-off` and `last-wheel`. `shorter-pull` reads the rider's own threshold (`GamePort.ownThresholdPower`, #2077) and is never said without one. `CUE_ASK` maps every kind to hold, ease, position or inform: no kind urges more effort. Every number is proposed |
| `group-ride/turn-ahead.ts` | how far off the rider's turn on the front is (#3655): `riderTurnAhead(rotation, view)` counts the members who pull before the rider and adds up what is left of the pull running and each later bot's planned pull (`rotation.ts` §`botPullPlannedMs`: its strength and its reserve now, without the seeded ±10 %). An estimate, never under nought, and `null` for a rider who sits in, is on the front, or is off the line. Read, never written: no state, and nothing the line decides. Since #3655 `cues.ts` also says `line-up` (once a turn, for the pull change that makes the rider third, `CUE_LINE_UP_SEAT`, in a line of six or more) and says `next-up` `CUE_NEXT_UP_AHEAD_MS` (10 s) before the pull ahead of the rider ends, once a turn. |
| `group-ride/step.ts` | the group stepped through the one physics (#3300): `stepGroupRide(state, input, road)` moves the line's bots one tick on beside the rider. Physics depends on this package, so the draft call, the tick and the holding power arrive as a `GroupPhysics` (`@onyourleft/physics` §`groupRidePhysics` is the real one, and `packages/physics/src/group-ride.test.ts` holds the issue's criteria on it). One draft call a tick over every member's odometer, the rider's included; the factors come back by id and the rider's is for the caller's simulation. The front rides the plan's power with the ledger's correction, and with anybody ahead of it on the road no more than what holds the speed the rotation asks (it does not lift in the old front's shelter and does not chase a rider off the front). A bot on a wheel rides `lap-race/tactics.ts` §`botWheelWatts`, the lap race's rule and not a copy, on the member ahead of it in the line, the rider's wheel where that is the rider; the feed-forward carries the wheel's surplus (a bot's from its power, the rider's from their change of speed). The member aside aims at the last wheel from the moment it pulls off, easing no more than the rotation asks. A bot asked for less than zero watts pedals nothing and sits up: its drag multiplier rises from its draft factor toward 1, never past it (the author's rule: the physics has no brake). Down a descent, a line that holds for a rider who stopped brakes as well, for what sitting up cannot take, and stands at rest (#3406). The rider's odometer and speed are read and nothing of theirs is returned but a draft factor and a role. No-drop and the ledger's pause are #3301's. Only `+ − × ÷`, `min` and `max` |
| `group-ride/errors.ts` | `GroupRideError` and its codes; no message names a coordinate: the plan's name speeds, the rotation's name no value |
| `workout/format.ts` | the workout file format (ADR 0017): **version 2** since #1239, written only when a workout carries a heart-rate hold, and **version 3** since #2302, written only when a block carries an advisory cadence cue — so a workout with neither is still a version-1 file an older build opens; a version-1 file carrying a hold, or a version-1 or version-2 file carrying a cue, is refused |
| `workout/heart-rate-hold.ts` | the heart-rate hold (#1239, ADR 0048 D-3): the target one hold block should have, decided every 5 s from a heart rate inside an envelope the owner approved (H1–H11, each a named, exported constant). Pure, and asked by `workout/player.ts`, which stays the one writer of a target |
| `workout/replan.ts` | re-plans during the ride (#1242, ADR 0048 D-4 to D-6): the closed list of moves and reasons an instance agent may propose, a decoder that reads a proposal whole or not at all, and `validateProposal`, which accepts or refuses one on the device against P1–P7 (each number a named, exported constant) and computes the next plan revision. Pure: `now` is a parameter, and `eslint.config.js` refuses `Date` and `Math.random` in this file. Called by the instance job (#1243) and by the device (#1244, `apps/web/src/workout/replan-session.ts`). Since #1244 also `planNotApplied` (an accepted move dropped before its boundary: the plan keeps its blocks, takes a new revision number and keeps the move's P4 times) and `readReplanRecord` (P9's record read whole or not at all, for `packages/store`) |
| `workout/template.ts` | built-in workout templates (#2298, epic #2295): a template is a TypeScript constant with bounded parameters, and `tailorWorkout` turns one and a rider's choices into an ordinary `Workout` re-validated by `validateWorkout`, so it adds no file-format version. An intensity offset (−25 % to +10 %, the owner's ruling, narrowed by each template) scales every main-set power target and never a free ride, a heart-rate hold, the warm-up or the cool-down; repeats and recovery apply only where the main set declares them. Since #2299 a chosen length (`targetMinutes`) is met by the main set's one strategy: `repeat` changes the repeat count only, `stretch` every block's length by one factor inside the template's bounds, and `fixed` (a test) refuses a length. The warm-up and cool-down shorten towards their floors (5 and 3 minutes unless the template says otherwise) only when the main set cannot meet the length alone, and are never removed; a length outside ±5 % or ±3 minutes is refused with the nearest lengths the template can make. A choice outside a template's bounds, or one it does not offer, is refused (`invalid-choice`), never clamped or ignored |
| `workout/library/` | the built-in workout library (#2300, #2301, #2302, epic #2295): `BUILT_IN_WORKOUTS`, fifty-six templates in thirteen categories (fifty-four training templates in twelve, and the two tests), authored in this project's own words from training facts (the owner's ruling R-1; nothing vendored, spike 0038), one file per category. A heart-rate ride is written as a `heart-rate-zone-hold` (R-4): its range is shares of threshold heart rate, resolved by `tailorWorkout` from the rider's own threshold heart rate and rounded inward, refused when narrower than 6 bpm, and ridden as its steady start share when no threshold heart rate is given. `catalogue.test.ts` holds the gates every template passes by enumeration: it tailors at its defaults, at both intensity ends and at every browse length it offers; ids and names are unique and the ids are listed; no name or summary carries another product's name or a load-metric mark (spike 0038 §3); every working target sits in its category's band, read from `POWER_ZONE_LOWER_FRACTIONS` and `SWEET_SPOT_FRACTIONS` (`analysis/zones.ts`, 0.88–0.94); every sprint is a free ride of 30 s at most (the owner's ruling 6) with at least 2 minutes of easy riding after it. `sprint.test.ts` rides a sprint template through the player and proves the stall rescue (#585) still fires after a sprint. Since #2303 it also holds the two threshold tests (`test.ts`, category `test`): their band runs from the ramp's first step to its declared maximum and admits the 20-minute test's released effort, and a test's id ends with its category rather than leading with it |
| `workout/library/cadence.ts` | the four cadence drills (#2302): high-cadence spin-ups, a cadence ladder and two low-cadence strength sets. Their cues are advisory and never written to a trainer; none is below 60 rpm, and each low-cadence effort is entered over a ramp. Their band in `catalogue.test.ts` is Endurance and Tempo together (0.56–0.91): a drill is worked on a moderate target, and the cue is the drill. `cadence-trend.test.ts` records whether the ERG stall rescue's trend rule fires on each (it does not, as written), and the finding is on #137 |
| `workout/library/test.ts` | the two threshold tests as built-in templates (#2303): a ramp of one-minute steps from 0.6 of threshold up 0.06 a step, **capped at 2.0** (24 steps), with a free-ride cool-down; and a 20-minute test whose five hard minutes, effort and cool-down are free-ride blocks (#3686), in two variants of one id with the same block counts — `twentyMinuteTest({ openers })`, its openers in ERG (`TWENTY_MINUTE_TEST`) or one free ride when ridden from a starting point (`TWENTY_MINUTE_TEST_SELF_PACED`, no ERG target above 0.65). Both `fixed`, with no intensity offset. Their estimate is `analysis/threshold-estimate.ts` §`estimateThreshold`: 0.75 × the ramp's best minute, 0.95 × the twenty-minute average (literature conventions, stated once in `THRESHOLD_TEST_RULES`), from `bestMeanPower` so a dropout is never zero watts, and **refused with a reason** for a recording that did not ride the test's minimum |
| `workout/library/test-player.ts` | `createThresholdTestPlayer`: the ordinary player, with the test's own end. In the effort, the first stall-rescue verdict or the rider's *I'm done* ends it and starts the cool-down — for the ramp a free ride, so the end is the player's existing `release` and never the rescue racing a rising target. `player.ts`, `erg-safety.ts` and the trainer-command seam are unchanged |
| `index.ts` | the public surface; consumers import from here and never from a file inside |

`recording/` is the one part of this package that is not a unit or a conversion, and it is here for
the reason signing and analysis are: **it must run identically on the device and on an instance**,
and #85's native shell has to reuse it unchanged. Two constraints fall out of that and are worth
knowing before you extend it:

- **It reads no clock and schedules nothing.** `setTimeout` is not a declared name in this package
  — `tsconfig.json` narrows `lib` to `ES2024` with `types: []` — so a session that wanted to
  auto-pause after thirty seconds could not schedule it if it tried. Every instant is a parameter:
  `start(at)`, `observe({ at })`, `advanceTo(now)`. That makes every timing case testable without
  fake timers, which is the better design anyway.
- **It is generic over a channel map** rather than naming the eight stream channels.
  `@onyourleft/store` and `@onyourleft/sensors` both already name them and both depend on this
  package, so it can import neither; the composition root (`apps/web/src/recording/channels.ts`)
  instantiates it. A reading is still typed per channel — `ChannelReading` is a discriminated union
  over the map, so a heart rate in the power channel is a compile error, and
  `recording/recording-safety.test.ts` pins that with `@ts-expect-error`.

`identity/` is here for the reason `recording/` is, and it meets the constraint head-on: signing and
verification "must run identically on the device and on an instance", and **there is no WebCrypto in
this package** — `crypto.subtle` is `TS2304: Cannot find name 'crypto'` under the `lib` narrowing.
So the seam is explicit. This package owns *what is signed* (the canonicalisation), *the record
format*, *the verification logic* and *the identity lifecycle*; the caller injects a `SigningKey`, a
`SignatureVerifier` and a `Sha256`. `packages/store/src/web-crypto.ts` supplies them from
`crypto.subtle` and #7's instance will supply them from Node, and **the two must agree byte for
byte** — which is why the message handed across the seam is bytes: the canonicalisation happens once,
here, and neither implementation gets a chance to serialise anything.

Two things about it that are decisions rather than details, both argued in
[ADR 0014](../../docs/adr/0014-portable-identity.md):

- **The record carries no location and cannot be made to.** `ActivityClaims` has no coordinate
  member, and the parser rejects any member it does not know, so a record arriving from another
  device cannot smuggle one in either.
- **The scheme is Ed25519 and there is no cryptography dependency**, because `crypto.subtle`
  implements it in every engine this project supports. A dependency under `packages/` is a licence
  question before it is anything else, and the one that is never added never has to clear it.

`trainer/simulation.ts` is here for the same reason `recording/` is, and it is the clearest case of
it. A trainer's gradient is decided from the route profile in `route/`, and the *renderer* draws its
hill from the same numbers — `route/profile.ts` says #90 and #91 "must read the same numbers from
the same code", and a second gradient lookup beside the FTMS control point would be a second source
of truth for the hill under the rider. It obeys the recording engine's rule to the letter: **time
arrives as a parameter**, so `sample({ at, distance })` is a pure function of what it was given and
"at a +6 % section the trainer is told +6 %" is an assertion rather than a stopwatch exercise. It
names no op code, no characteristic and no byte; `@onyourleft/sensors/protocol` writes what it
decides, and `packages/sensors/README.md` §"Driving simulation mode from a route" describes the
other half.

`pacer/` is the bot pacer's arithmetic (#92) — **a synthetic rider ahead of you on the route, riding
a chosen w/kg, that will not wait for you.** It is split across two packages by the dependency
direction and by nothing else: the rule needs the route profile, which is here, and the rider needs
the physics tick, which is in `@onyourleft/physics` and depends on this package. So `pacing.ts`
decides how hard the bot is pedalling and `@onyourleft/physics` §`advanceBot` decides where that gets
it, through **the same `advance` a rider's own ride runs through**.

⚠️ **That the bot is synthetic is a constraint, not a description of how it happens to be
implemented today.** [ADR 0007](../../docs/adr/0007-patent-posture.md) D4 is the reason: Peloton's
US 10,486,026 claim 1 needs "archived performance data … previously generated by the other users"
and US 11,170,886 claim 19 needs "live performance parameters" from a live session, and a bot has
neither because **there is no recorded ride behind it, from this rider or from anyone else.** Its
whole input is a target intensity, a fixed 75 kg, a `RouteProfile` — elevation as a function of
*distance*, with no time axis and no athlete in it — and an elapsed time the caller supplies.

#92 requires that to be *checked rather than assumed*, and it is, in three places:

- **At compile time.** `BotPacerPlan` is constrained by a mapped type that maps every non-scalar
  field to `never`, applied as a constraint rather than as a conditional — see the ⚠️ in `pacing.ts`
  about why the other direction enforces nothing. Adding `readonly samples: readonly number[]` to
  the plan makes `pacing.ts` itself fail with `TS2344`.
- **At run time.** `pacing.test.ts` walks the object a bot is actually handed and fails on any key
  outside a named allowlist, so a new field cannot arrive without somebody reading its name.
- **By the package boundary.** This package may name no platform API at all, so there is no I/O
  through which stored data could reach the bot other than those parameters.

There is no leaderboard, no ranking and no comparison against any other person: the only comparison
the feature makes is the rider against the bot, and the bot is arithmetic. A test asserts the
exported surface of `pacing.ts` and `gap.ts` names no athlete, activity, effort, ghost or ranking.

⚠️ **`gap.ts` compares two odometers and never wraps either.** That is the behaviour on a loop: a
bot a full lap ahead reads as a lap's worth of metres ahead rather than as level with you.
`route/profile.ts` §`distanceOnRoute` is what wraps, and it answers a different question — *what
gradient is here*, not *who is in front*.

Tests sit beside their module and import from `./index`, so a function that exists but is not
exported from the barrel — which is a function no consumer can call — fails its own test.

## Commands

```bash
pnpm --filter @onyourleft/domain run test        # run once; never `vitest` on its own
pnpm --filter @onyourleft/domain run typecheck   # also the gate for the compile-failure tests
```
