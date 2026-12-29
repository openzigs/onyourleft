# `@onyourleft/store`

The local activity store: **athletes, activities, laps, privacy zones and per-second streams**, in
IndexedDB via [Dexie](https://dexie.org) 4.4.5 (Apache-2.0), on the athlete's own device. Plus the
**round-trip persistence harness** at `@onyourleft/store/testing`, which every later issue's
persistence tests are meant to be written against.

Phase 1 has no server, no account and no network — owner decision D6. There is no SQL here, no
foreign keys, no query planner and no separate migration tool, and #26's acceptance criteria are
translated to this engine rather than approximated on it. The reasoning for each translation is in
the file that implements it and in the pull request that added the package.

## Schema

```mermaid
erDiagram
    ATHLETE ||--o{ ACTIVITY : owns
    ATHLETE ||--o{ PRIVACY_ZONE : defines
    ACTIVITY ||--o{ LAP : contains
    ACTIVITY ||--o| STREAM_SET : "has at most one"
    STREAM_SET ||--o{ STREAM_BLOB : "one row per channel"
    ATHLETE ||--o{ RECORDING_SESSION : "is recording"
    RECORDING_SESSION ||--o{ RECORDING_CHUNK : "one row per flush"
    ATHLETE ||--o| DEVICE_KEY : "has exactly one, write-once"
    ACTIVITY ||--o| ACTIVITY_RECORD : "has at most one signed record"
    ATHLETE ||--o{ ROUTE : "saves"
    ATHLETE ||--o{ WORKOUT : "saves"
    ATHLETE ||--o{ CAMERA_FRAME : "kept, if they asked"

    ATHLETE {
        string  id                  PK "opaque; #61 keys it to the device keypair"
        string  displayName
        number  createdAt              "UnixSeconds"
        number  thresholdPower         "Watts, optional — #78's zone basis"
        number  thresholdHeartRate     "BeatsPerMinute, optional — #78's zone basis"
    }
    ACTIVITY {
        string  id                 PK
        string  athleteId          FK "every read filters on it"
        string  name
        number  startedAt              "UnixSeconds — the absolute instant"
        string  startedAtTimeZone      "IANA id — the rider's local time"
        number  elapsedTime            "Seconds, pauses included"
        number  movingTime             "Seconds, pauses excluded"
        number  distance               "Metres"
        string  visibility             "private | followers | public; default private"
        boolean hasPosition            "false is first class — the indoor case"
        number  averagePower           "Watts, optional"
        string  originalFileKey        "optional; the file itself is #27's"
        string  originalFileSha256     "optional; #37 deduplicates on it"
        number  createdAt              "UnixSeconds"
    }
    LAP {
        string  id           PK
        string  activityId   FK
        string  athleteId    FK "denormalised: it is the scoping column"
        number  ordinal          "zero-based position in the activity"
        number  startedAt        "UnixSeconds"
        number  elapsedTime      "Seconds"
        number  movingTime       "Seconds"
        number  distance         "Metres"
        number  averagePower     "Watts, optional"
        number  maxPower         "Watts, optional (#1312)"
        number  averageHeartRate "BeatsPerMinute, optional (#1312)"
        number  maxHeartRate     "BeatsPerMinute, optional (#1312)"
        number  averageCadence   "RevolutionsPerMinute, optional (#1312)"
        number  ascent           "Metres climbed, optional (#1312)"
        boolean partial          "true only: the rider stopped part-way round (#1312)"
    }
    PRIVACY_ZONE {
        string  id         PK
        string  athleteId  FK
        number  latitude       "DegreesLatitude — never leaves the device"
        number  longitude      "DegreesLongitude — never leaves the device"
        number  radius         "Metres; 500 by default (ADR 0004 decision B)"
        string  label
        number  createdAt      "UnixSeconds"
    }
    STREAM_SET {
        string  activityId            PK "a stream set IS its activity's"
        string  athleteId             FK "the scoping column"
        number  startedAt                "UnixSeconds — the instant of sample 0"
        number  sampleIntervalSeconds    "Seconds; 1 for the 1 Hz case"
        number  sampleCount              "shared by every channel — one time base"
        string  channels                 "which channels have a blob row"
        number  encodedBytes             "what this ride costs, after compression"
    }
    STREAM_BLOB {
        string  activityId   PK "with channel: the compound primary key"
        string  channel      PK "one of the eight"
        string  athleteId    FK "denormalised: the scoping column"
        string  encoding        "how the samples are packed"
        string  compression     "deflate-raw"
        number  sampleCount
        bytes   values          "packed, little-endian, compressed"
        bytes   present         "optional presence bitmap; absent when dense"
    }
    RECORDING_SESSION {
        string  id                    PK
        string  athleteId             FK "the scoping column"
        number  startedAt                "UnixSeconds — the instant of sample 0"
        number  sampleIntervalSeconds    "Seconds; 1 for the 1 Hz case"
        string  state                    "recording | paused | stopped"
        number  updatedAt                "UnixSeconds — what the recovery list orders by"
        string  pauses                   "the intervals that keep a pause apart from a dropout"
        string  courseLaps               "optional (#1312): the laps of a course completed so far, two marks and the course's distance and climb each"
        string  openCourseLap            "optional (#1322): the lap in progress at the last flush, as a part lap"
        string  workoutBlocks            "optional (#1319): each block of the workouts ridden so far, two marks and what became of it"
    }
    RECORDING_CHUNK {
        string  sessionId    PK "with seq: the compound primary key"
        number  seq          PK "append order, from zero"
        string  athleteId    FK "denormalised: the scoping column"
        number  fromIndex       "this window's first slot in the whole recording"
        number  sampleCount
        string  channels        "packed bytes per channel; NOT compressed"
    }
    DEVICE_KEY {
        string  athleteId    PK "one row per athlete; write-once"
        string  algorithm       "Ed25519"
        string  publicKey       "32 bytes, lowercase hex"
        string  privateKey      "a NON-EXTRACTABLE CryptoKey, never bytes"
        number  createdAt       "UnixSeconds"
    }
    ACTIVITY_RECORD {
        string  activityId   PK
        string  athleteId    FK "the scoping column"
        string  record          "the signed, publishable JSON document"
    }
```

Version 1 (#26) is the first four object stores. **Version 2 (#27) adds `streamSets` and
`streamBlobs`**, **version 3 (#46) adds `recordingSessions` and `recordingChunks`**, and
**version 4 (#61) adds `deviceKeys` and `activityRecords`**. No later version changes an existing
record's shape, which is why `SCHEMA_MIGRATIONS` is still empty — see *Migrations* below.

`FK` in that diagram is a description, not a mechanism: **IndexedDB has no foreign keys**. Both
edges are enforced by code in `activity-store.ts`, and both are tested.

Quantities are `@onyourleft/domain` types — `Seconds`, `Metres`, `Watts`, `UnixSeconds`,
`DegreesLatitude`, `DegreesLongitude`. They erase to plain numbers on disk, which is why
`persisted.ts` re-enters every one of them through its domain constructor on the way back out.

`startedAtTimeZone` is an **IANA identifier**, not a UTC offset. It survives daylight saving, which
a stored offset does not, and it needs no unit: `@onyourleft/domain` has no signed-duration
quantity, and a UTC offset cannot be `Seconds`, which is non-negative by construction.

## Indexes, and the query each one serves

| Index | Query |
|---|---|
| `[athleteId+id]` | `getActivity` — the athlete-scoped point lookup |
| `[athleteId+startedAt]` | `listActivitySummaries` by date (#62's default) |
| `[athleteId+distance]` | `listActivitySummaries` by distance (#62's second sort) |
| `[athleteId+originalFileSha256]` | `findActivityByOriginalFileHash` (#37's dedup lookup) |
| `athleteId` on `activities` | `deleteAthlete`'s cascade |
| `[athleteId+activityId]` on `activityRecords` | `getActivityRecord` — the athlete-scoped point lookup for a signed record |
| `athleteId` on `activityRecords` | `deleteAthlete`'s cascade over signed records |
| `[athleteId+activityId+ordinal]` | `listLaps` |
| `activityId`, `athleteId` on `laps` | the two cascades |
| `athleteId` on `privacyZones` | `listPrivacyZones` |
| `[athleteId+activityId]` on `streamSets` | `getStreamSet`, `getStreamSetSummary` |
| `[athleteId+activityId+channel]` on `streamBlobs` | `getStreamSet`'s blob fetch and `getStreamChannel`'s single-channel one |
| `athleteId` on `streamSets`, `activityId`/`athleteId` on `streamBlobs` | the cascades |
| `[athleteId+id]` on `recordingSessions` | `getRecordingSession` — the athlete-scoped point lookup |
| `[athleteId+updatedAt]` on `recordingSessions` | nothing since #1325: a header with a damaged `updatedAt` is not in it, so `readRecordingSessions` reads on `athleteId` and orders itself |
| `[athleteId+sessionId+seq]` on `recordingChunks` | `recoverRecording` and `getRecordingFootprint`, walking the append order |
| `athleteId` on `recordingSessions`, `sessionId`/`athleteId` on `recordingChunks` | the cascades; `readRecordingSessions` and `listRecordingSessions` (#1325) |

Every activity and lap index leads with `athleteId`. That is not for speed: it means there is no
index that answers "the record with this id" without also being told whose it is, so the
cross-athlete lookup `CLAUDE.md` section 6 warns about is awkward to write by accident.

IndexedDB has no `EXPLAIN`, so "this query uses an index" is asserted one level down — at
`IDBIndex` versus `IDBObjectStore` — in `activity-store.index-path.test.ts`.

## Referential behaviour: cascade, chosen explicitly

| Deleting | Also deletes |
|---|---|
| an athlete | their activities, those activities' laps, their privacy zones, their stream sets and blobs, **and their recordings in progress with every chunk** |
| an activity | that activity's laps, its stream set and its blobs — and since #836 its note |

A half-recorded ride is a GPS trace like any other, so erasure that left it behind would leave the
athlete's route on the device under a row no scoped read can reach. That is the orphan-as-privacy-
liability case, and it is why the recording cascade is not optional.

Each cascade runs in one Dexie read-write transaction across every affected store. The reasoning,
including what cascade costs, is at the top of `activity-store.ts`.

## Migrations

The migration tool is **Dexie's own versioning** (ADR 0005 section F). Every migration is a pair of
pure functions, `up` and `down`, over serialisable records, and `down` is tested by applying `up`
then `down` to a fixture containing records and asserting the original shape returns.

`SCHEMA_MIGRATIONS` is empty today. Version 1 is the initial schema of a store that has never
shipped, and version 2 **adds** two object stores without touching any existing record — so there
is no record to transform and no `down` to write. "No migration needed" is a claim about an
athlete's existing data, so it is tested rather than asserted: `migrations.test.ts` puts rows into a
version-1 database, opens it at version 2, and checks every record survived and the new stores work.
The `up`/`down` machinery is tested end to end through a real Dexie version bump, so the first
record-shape change is an entry in an array.

⚠️ **That first change has happened, and a reviewer who remembers "`SCHEMA_MIGRATIONS` is empty" or
"`upgradeWith` is never called from `ActivityStore`" is reading the old file.** Schema version 13
(#800) gives every side-camera report a required `pose`, so the registry holds
`SIDE_REPORT_POSE_SUMMARY`, and `ActivityStore` hands every entry to Dexie as the `.upgrade()` of the
version it names. See §"The pose summary and one write-up per ride — #800". Version 15 (#793) and
version 21 (#1063, `CAMERA_FRAME_SOURCE`) are the second and third entries.

### `ensureAthlete`, and why `putAthlete` is the wrong call at start-up

Every write path that carries an owner — `putActivity`, `putRecordingSession`, `putPrivacyZone`,
`putDeviceKey` — calls `#requireAthlete` and throws `StoreReferentialError` when there is no such
row. That is what stops an orphaned ride, and it means **a client has to establish its athlete
before its first write**.

⚠️ **`putAthlete` is a `put`.** A client calling it on every start-up to make sure the row exists
would rewrite it on every page load, discarding `displayName`, `createdAt` and — since #78 —
`thresholdPower` and `thresholdHeartRate`. `ensureAthlete(record)` inserts **only if absent**, in one
transaction, and returns whatever is on disk afterwards — the *existing* row when there was one,
never the record it was handed. Idempotent, so a reload is not an error, and transactional, so two
tabs opening at the same moment cannot both decide the row is missing and have the loser erase the
winner.

`apps/web` never made either call until [#184](https://github.com/openzigs/onyourleft/issues/184),
so on a browser nobody had seeded by hand every import failed and every recording checkpoint failed
— the second one silently, because the recorder catches its own write failure and carries on in
memory. `apps/web/src/local-athlete.ts` is the fix and the seam that had no test.

`setAthleteThresholds(id, thresholds)` is the write half, added by #76, and it is narrow for the
same reason: it replaces the two thresholds and touches nothing else, so a rider saving a number
cannot destroy their display name. ⚠️ **It replaces both, and `undefined` means "not set" rather
than "leave alone"** — with the other reading there would be no way to clear a threshold at all, and
a rider who set one by mistake could never get back to the default.

Since [#3689](https://github.com/openzigs/onyourleft/issues/3689) it also takes an optional
`setBy` (`{ how, at }`: typed, a ramp test, a 20-minute test or from rides), stored as the optional
`AthleteRecord.thresholdPowerSetBy`, on this device only. ⚠️ **It never outlives the power it
describes**: given, it is stored with the power; not given, it stays only where the power is the one
already stored (a heart-rate-only save); a power cleared clears it. `at` comes from the caller's
clock, since this package reads none. `activity-store.threshold-set-by.test.ts` holds each rule.

`setAthleteMass(id, mass)` ([#325](https://github.com/openzigs/onyourleft/issues/325)) is the third
narrow athlete write, and it arrived a long way after the field it writes. `AthleteRecord.mass` has
been on this row since **schema 6**; the segment matcher froze it onto an effort and the account
export carried it, and until #325 **nothing in the program ever wrote one** — so both consumers read
a field that was always absent, and the trainer game rode every athlete at a hard-coded 80 kg. A
store can hold a field with no writer for a long time without anything going red, which is worth
remembering when reading the rest of this table. ⚠️ `undefined` **clears it**, following
`setAthleteThresholds` rather than `setAthleteUnits`: a unit system has a value a rider returns to
and a mass does not, so blank is the only way back to `apps/web`'s documented default.

⚠️ **It writes one athlete row and nothing else, and that is the whole of what keeps a board
honest.** `SegmentEffortRecord.attributes.riderMass` is a *frozen copy*, taken when the effort was
matched; `records.ts` warns that replacing it with a lookup "produces a board which looks right and
quietly rewrites history whenever somebody edits their profile".
`activity-store.mass.test.ts` reads an effort back either side of a mass change to prove it rather
than to assert it.

`setAthleteKitColour(id, kitColour)` ([#623](https://github.com/openzigs/onyourleft/issues/623)) is
the fourth, and it follows `setAthleteUnits`: the value is one of a fixed palette and going back to
the house kit is *choosing* `house`, so there is no clearing branch. ⚠️ **What it stores is a palette
KEY, never a colour** (`kit-colour.ts` says why): the colours are `apps/web/src/game/bicycle.ts`
§`KIT_PALETTE`, keyed by this package's `KitColour` through a `Record`, because this package may not
import the client and the client may import this package. The value goes through `parseKitColour`
on the way in and on the way out, so neither a cast at a call site nor a hand-edited row can put
anything but a key on the record. `misfiledKitColourStoreFactory` is its fake — the right row, a key
the reader does not use — and `activity-store.kit-colour.test.ts` holds the red/green pair.

`setAthleteBicyclePaint(id, bicyclePaint)`
([#5046](https://github.com/openzigs/onyourleft/issues/5046)) is the same shape again, for the paint
of the rider's bicycle in the realistic world: one of three keys (`bicycle-paint.ts`), through
`parseBicyclePaint` on the way in and on the way out, so an unknown stored value reads as
`green-white`. `unwrittenBicyclePaintStoreFactory` is its fake, and
`activity-store.bicycle-paint.test.ts` holds the red/green pair.

`setAthleteRider(id, rider)` ([#2839](https://github.com/openzigs/onyourleft/issues/2839)) is the
same shape for the rider's one Female / Male choice: one of two words, `female` or `male`
(`rider-body.ts`), through `parseRiderBody` on the way in and on the way out. ⚠️ **Since the
owner's ruling of 2026-11-20 ("They should be a single choice") it writes BOTH `riderBody` (the
rider the trainer game draws) and `calorieSex` (the heart-rate calorie estimate's sex, #2432)** in
one transaction; the 2026-11-18 design, in which the two were never coupled, is superseded. A row
written before the ruling can hold one without the other, or the two disagreeing, so the choice is
read through `riderChoiceOf`: `calorieSex` when it is set, else `riderBody`, else nothing (drawn
as `male`, and *Not set* for the estimate). `lookOnlyRiderStoreFactory` is its fake — a store that
writes the look and not the sex — and `activity-store.rider-body.test.ts` holds the red/green pair,
from a row whose calorie sex is the other word. `setAthleteBirthYear(id, year)` writes the year of
birth alone, which is Settings' calorie panel's write since the sex left it.

`setActivityLoadSummary(owner, id, summary)` (#77) is the same shape again, for a ride: it writes
the threshold-independent half of a ride's load and touches nothing else, and it is **athlete-scoped**
— a ride id alone must never be enough to modify a row (CLAUDE.md §6). ⚠️ The *load* is deliberately
not stored: it depends on a threshold the rider can change, so a stored one would go silently stale
across the whole history. `ActivityRecord.effortWeightedPower` records the split.

### An optional field is not a migration, and that is why #78's thresholds are optional

`AthleteRecord.thresholdPower` and `thresholdHeartRate` (#78) are **optional**, and that is a
deliberate choice about the migration path rather than about the domain. An absent field reads back
as `undefined` from a row written before it existed, so an athlete's existing database needs no data
transform, no schema version and no `.upgrade()` hook — the same reason versions 1–4 needed no
record migrations at all.

A **required** field would have been a different piece of work: it would need the first entry in
`SCHEMA_MIGRATIONS`, **and** the Dexie `.upgrade()` wiring, which does not exist yet. `upgradeWith`
in `migrations.ts` is written and is tested and is never called from `ActivityStore`. Making a field
required is therefore a change to this store's core with real risk to real databases, and it belongs
to whoever needs it rather than to a feature that only needs a number.

`AthleteRecord.units` (#238) is optional for the same reason and lands the same way — an absent field
means "nobody has chosen", and exactly one place in `apps/web` substitutes the default. ⚠️ It is the
**one** field on this row whose decode is not faithful: a stored value outside the two falls back to
`metric` rather than raising a `StoreDecodeError`. `unit-system.ts` says why — a visibility outside
its three values could publish a private ride, so refusing the row is right there; a unit preference
outside its two decides only whether a number reads `km` or `mi`, and taking a rider's whole library
away over a hand-edited setting is not a trade worth making.
`AthleteRecord.kitColour` (#623) lands the same way and is the second field decoded unfaithfully,
for the same reason: a stored value that is not a palette key decodes as `house`, the default, and
never as another entry — a jersey colour is not worth an athlete row.

⚠️ **A narrow write must be built from the row it read, not from a list of the fields it knows
about.** `setAthleteThresholds` rebuilt the record from `id`, `displayName` and `createdAt` until
#238, so saving a threshold silently erased `mass` — and would have erased `units`. The write it was
*about* landed and the read for it agreed, which is why nothing noticed: it is docs/agents/quality-gate.md §5's "a
write that reports success while the read cannot see it", applied to the field nobody was looking
at. All four narrow athlete writes now build from the decoded record, and
`activity-store.units.test.ts`, `activity-store.mass.test.ts` and
`activity-store.kit-colour.test.ts` hold it. ⚠️ `setAthleteMass` needs
a `delete` on a copy rather than a spread for its *clearing* branch, because
`exactOptionalPropertyTypes` makes `{ ...row, mass: undefined }` a type error — `withoutMass` is the
same device `withoutThresholds` is, and the clear is the branch a hand-written field list would get
wrong while every assertion about the mass itself still passed.

`fromPersistedAthlete` reads the field **faithfully** — absent stays absent — because a decoder that
substituted a default would be lying about what is on disk. Exactly one place in the program
substitutes one, `apps/web/src/analysis/thresholds.ts`, which is what makes #78's "a single athlete
threshold setting" a fact rather than a hope. A value that *is* present is validated on the way out
like every other field: a negative threshold on disk is a `StoreDecodeError`, not a zone table with
a negative boundary.

**There is no in-place rollback**, and this package guards the case where someone tries. IndexedDB
raises `VersionError` for a downgrade; Dexie 4.4.5 does not pass that on, and opens the newer
database at the older declared version without complaint. `ActivityStore` checks the backing
database's version on open and throws `StoreVersionError`. The supported path back is
**export → downgrade → re-import**.

## Streams — #27, decided in [ADR 0011](../../docs/adr/0011-stream-storage.md)

Streams are **append-once and read-whole**: nobody asks for "power at second 4,137", they fetch a
series to draw a chart. So a stream set is stored as **one packed typed array per channel**, not as
rows and not as JSON.

| Channel | Stored as | Bytes/sample | Resolution |
|---|---|---|---|
| `power` | `uint16` | 2 | 1 W |
| `heartRate` | `uint8` | 1 | 1 bpm |
| `cadence` | `uint8` | 1 | 1 rpm |
| `speed` | `uint16`, mm/s | 2 | 0.001 m/s |
| `latitude` | `sint32` FIT semicircles | 4 | 8.4 × 10⁻⁸° (~9 mm) |
| `longitude` | `sint32` FIT semicircles | 4 | 8.4 × 10⁻⁸° |
| `altitude` | `uint16`, FIT scale 5 offset 500 | 2 | 0.2 m |
| `temperature` | `sint8` | 1 | 1 °C |

**The resolution is the contract.** A value on the grid round-trips exactly; a value off it comes
back at the nearest grid point. That is acceptable only because ADR 0002 makes the athlete's
original file the canonical artefact and this set a derived rendering aid.

**A gap is `undefined`, never a zero and never interpolated.** A heart-rate strap that dropped for
thirty seconds comes back as thirty absent samples. On disk that is a packed presence bitmap, one
bit per sample, omitted entirely when the channel is dense.

Each blob is compressed with the platform's `CompressionStream` in `deflate-raw` framing.

**Measured**, by `stream-store.test.ts`, for a four-hour 1 Hz eight-channel ride:

| | |
|---|---|
| Packed, before compression | 244,800 B (239 KiB) |
| Stored | 90,763 B (88.6 KiB), **2.70×** |
| **Per recorded hour** | **22.2 KiB** |
| Retrieval of the whole set | ~6 ms on `fake-indexeddb`; product budget 500 ms on a device |

The write is **one Dexie transaction across `activities`, `streamSets` and `streamBlobs`**, so a
failure part way through leaves neither a metadata row nor a blob. Encoding and compression happen
before the transaction opens, because awaiting a promise Dexie did not create inside one lets the
IndexedDB transaction commit out from under the code still using it.

```ts
await store.putStreamSet({ activityId, athleteId, startedAt, sampleInterval: seconds(1),
                           sampleCount, channels: { power: [...], heartRate: [...] } });
const set     = await store.getStreamSet(owner, activityId);        // every channel
const power   = await store.getStreamChannel(owner, activityId, 'power');  // one channel
const summary = await store.getStreamSetSummary(owner, activityId); // no samples decoded
```

### A finished ride in one write — #1326

`putFinishedRide({ activity, streams, laps, recordingSession })` writes a recorded ride whole: the
activity, its stream set and its laps, and `savedAs` on the checkpoint it was recorded into, in **one**
transaction. A ride is then in the library whole or not at all, and no crash can leave it there while
its checkpoint still reads as unsaved (which offered the same ride for saving twice). Each part is
checked by the same code as `putActivity`, `putStreamSet` and `putLap`. A `recordingSession` this
athlete does not have is left alone, not an error: the ride is still saved. The importer still writes
its parts separately; `piecewiseRideStoreFactory` is this path's broken-store fake.

## Recording checkpoints — #46

A **recording in progress** is stored differently from a finished ride, and the difference is the
whole of #46's guarantee.

| | `streamSets` + `streamBlobs` (#27) | `recordingSessions` + `recordingChunks` (#46) |
|---|---|---|
| Written | once, when the ride is saved | every few seconds, while it is being ridden |
| Shape | whole set, replaced | contiguous windows, appended |
| Compressed | yes, `deflate-raw` | **no** — packed only |
| Lifetime | the athlete's history | until the ride is finalised or discarded |

**Append-only is what makes a crash survivable.** A chunk covers `[fromIndex, fromIndex +
sampleCount)` and is never revisited, and an IndexedDB transaction either commits or does not — so a
crash mid-write leaves the chunk absent, never half-written, and the chunks before it are still a
correct prefix of the ride.

`recoverRecording` therefore reads the **contiguous prefix** and stops at the first hole, counting
what it skipped in `chunksAfterGap`. Rows either side of a lost flush are both real, and joining
them would shift every later sample onto the wrong second while producing an array of exactly the
length a caller expects — the right shape and the wrong ride.

**Chunks are deliberately not compressed.** Deflate earns its place on a finished set (239 KB to
about 53 KB) and not on a five-sample chunk: it would emit more bytes than it saved,
`CompressionStream` is asynchronous so it would put a suspension point in the one path that must
complete before the tab dies, and a chunk lives for minutes. The bytes are still packed by
`stream-codec.ts`, gaps included as a presence bitmap — a recovery that filled its gaps would return
a ride that reads as complete and is not.

**Measured**, by `recording-store.test.ts` and asserted exactly there: a four-hour, 1 Hz,
eight-channel recording occupies **244,806 bytes — 239.07 KiB** of packed samples across 2,880
chunk rows. 17 bytes per sample, plus one presence-bitmap byte per chunk that carries a gap. Against
the 1 GiB an origin can conservatively rely on, that is headroom for roughly four thousand
simultaneous four-hour checkpoints, and a checkpoint is transient.

The flush cadence, and the data-loss bound that follows from it, belong to the client:
`apps/web/src/recording/recorder.ts`.

## The round-trip harness — #28

`@onyourleft/store/testing`. The primitive is **write through the public path → close every
connection → open a fresh one → read through the public path → compare**, and `read()` cannot be
served by the handle that wrote.

```ts
import { createStoreHarness, seedAthletes, seedRide, streamSetFor,
         assertStreamSetRoundTrip, ATHLETE_A } from '@onyourleft/store/testing';

const harness = createStoreHarness();
await seedAthletes(harness);                       // three athletes, always
const ride = await seedRide(harness, ATHLETE_A);
await assertStreamSetRoundTrip(harness, streamSetFor(ride));
await harness.destroy();
```

It is **proved by deliberately breaking persistence**: `fakes.ts` holds five broken repositories —
one that writes to memory, one that commits to the real database under a key the reader does not
use, one that fills every gap with a zero, one whose every second flush is acknowledged and never
written, and one that tidies a signed claim on its way in — and the *same* assertion body is run
against each and required to go red. Adding a write path to `ActivityStore` fails to compile until
`fakes.ts` accounts for it, which is how the fourth fake arrived with #46's checkpoint write and the
fifth with #61's signed record. The fifth one's red/green pair is in `identity-store.test.ts` rather
than `harness.test.ts`, because it needs WebCrypto and that file imports no platform primitive.

`docs/agents/quality-gate.md` section 5 documents it for the issues that will consume it.

## Identity — #61, decided in [ADR 0014](../../docs/adr/0014-portable-identity.md)

Schema version 4 adds two stores and no field to any existing one.

| Store | Row | Leaves the device |
|---|---|---|
| `deviceKeys` | one per athlete: the Ed25519 keypair, private half as a **non-extractable `CryptoKey`**, public half as lowercase hex | never, in any form |
| `activityRecords` | one per ride: the signed, content-addressed record | that is what it is *for* |

The record format itself is specified in
[`docs/architecture.md`](../../docs/architecture.md) §"The signed activity record", written so a
verifier can be built from the prose. The *algorithm* — the canonical byte encoding, the record
shape and the verification logic — lives in `@onyourleft/domain`, which cannot name `crypto`; this
package supplies the primitive, in `web-crypto.ts`, and nothing else in the program calls
`crypto.subtle` for a signature.

```ts
import { ensureSigningKey } from '@onyourleft/domain';
import { createWebCryptoKeystore, webCryptoVerifier } from '@onyourleft/store';

// Generated on first run; every launch after that reuses it.
const key = await ensureSigningKey(createWebCryptoKeystore(store, athlete));
```

Six things to know before you touch it:

- **`deviceKeys` has no secondary index, on purpose.** Its primary key is `athleteId`, so the only
  lookup it admits is already scoped. An index by public key would be a query that finds a key
  without being told whose it is, which is the shape CLAUDE.md §6 names.
- **An identity is write-once.** `putDeviceKey` refuses to replace an existing key with a different
  one. Two tabs racing to create one both end up with the winner's — the alternative outcomes are
  "one tab cannot sign" and "the athlete's history splits in two", and the second is the failure
  #61's first acceptance criterion is about.
- **The private key is a handle, never bytes.** `extractable: false`, so `crypto.subtle.exportKey`
  on it rejects. Do not "simplify" it to a stored byte array: the non-extractability *is* "the
  private key never leaves the device". ⚠️ That flag is set by `generateDeviceKey` and **is not
  re-checked when a row is read or written** (#161). It is a property of the only factory
  production code has, not of the store, and that is a decision rather than an oversight: a guard
  at the store boundary would reject the extractable key `identity-safety.test.ts` deliberately
  stores, and that test proves the stronger property — that the private bytes appear in no
  serialised shape, no log line and no error stack — which it can only do with a key whose bytes it
  can compute.
- **A read is not a verification** (#161). `getActivityRecord` re-parses through
  `parseSignedActivityRecord`, which establishes *shape* and nothing more; neither it nor
  `putActivityRecord` checks a signature. A `StoredActivityRecord` this store hands back looks
  authentic and may not be, so a consumer that needs authenticity calls `verifyRecordSignature`
  itself. ADR 0014 puts verification at #37's import, where a record crosses a trust boundary.
- **The two halves of a stored key are checked against each other before it signs** (#161).
  `signingKeyFor` signs a fixed probe with the private handle and verifies it against the public
  half the row advertises, once per key. Without it, a `deviceKeys` row whose `publicKey` was
  altered would sign with one half and advertise the other, and every record the device produced
  would be permanently unverifiable with nothing raising an error. `putActivityRecord`'s
  key-binding guard cannot see that: it compares the row with itself.
- **A round trip over a record ends in a verification, not a comparison.** Use
  `assertSignedRecordRoundTrip`. `roundedClaimStoreFactory` is a store that rounds one claim on its
  way in; the record comes back complete, well-formed and parseable, and only the signature check
  notices.

### Key loss and key rotation, and what happens to records already signed

Stated here because #61 asks for them to be documented behaviours with a stated consequence rather
than silent ones. The full reasoning is
[ADR 0014](../../docs/adr/0014-portable-identity.md) §Consequences.

**Key loss.** The key cannot be exported, so it cannot be backed up, and IndexedDB is deletable by
the athlete, by "clear browsing data", and by the browser under storage pressure.

| | After key loss |
|---|---|
| Records already signed | **still verify, forever** — each carries its own public key |
| The activity files | untouched; they are not encrypted |
| Signing a **new** record as the same identity | **impossible** |
| Riding, recording and exporting | unaffected |

The recovery is a **new identity**. The athlete's history then has two eras, both valid and provably
by different keys. Nothing is silently re-signed — that would be the device asserting something it
did not witness.

**Key rotation.** There is none in Phase 1, and replacing a key is refused rather than merely
undocumented. If rotation is added it must be **additive**: a new key, a transition record signed by
the *old* one, and old records left alone. Silent replacement would make every previously signed
record unverifiable against the athlete's current identity.

**Downgrading a device** is export → downgrade → re-import (ADR 0005 §F), and
`identity-rollback.test.ts` executes it: every record comes back and still verifies. The key does
not come back, for the same reason it cannot be backed up.

## Routes — #89

Schema version 7 adds one store, `routes`, keyed on `id` with every index leading with `createdBy`.
A route is a line somebody intends to ride — imported from a file, named by the rider — together
with the profile `@onyourleft/domain` built from it: elevation and gradient on a fixed 10 m grid,
the path at the same grid points, and a `loop` flag.

**Why the whole computed profile is stored, when `ActivityRecord` deliberately stores only half a
load.** The rule is the same in both places and it is about *staleness*, not about size: a ride's
load depends on the athlete's threshold, so storing the finished number would leave last year's
rides quoting a threshold the rider has since changed. A route's profile depends on **nothing but
the file it came from**. There is no setting behind it to go stale, so the expensive half is stored
and #90 reads a gradient from it at 1 Hz without recomputing a median filter between "the rider
pressed start" and "the trainer felt right".

⚠️ **A route holds no reference to an activity and no OSM identifier.** The first because it was
imported rather than cut from a ride, so `deleteActivity` has nothing to cascade — asserted, so that
nobody adds a cascade to a foreign key that is not there. The second per
[ADR 0012](../../docs/adr/0012-data-licence.md) D-1, for `SegmentRecord`'s reason: a way id would
convert the route corpus into an ODbL Derivative Database and would arrive looking like a rendering
optimisation.

⚠️ **Erasing an athlete DOES delete their routes**, and the count is reported. A saved route is a
line through the places somebody rides, which is location data about them in exactly ADR 0004's
sense; leaving it behind would leave their roads on the device under a row no scoped read can reach.

**The eighth fake is a one-bit failure.** `openedLoopStoreFactory` writes `loop: false` and gets
every coordinate, elevation and gradient right to the last bit. Nothing about the stored route is
corrupt and nothing structural notices — the ride simply stops accumulating at the end of the first
lap. `assertRouteRoundTrip` checks `loop` first and on its own line for that reason, and deleting
that line turns a test red rather than leaving the suite green.

## Workouts — #14

Schema version 8 adds one store, `workouts`, the same shape as `routes`: keyed on `id`, every index
leading with `createdBy`. A workout is a named list of blocks — steady, ramp, intervals, free ride —
each carrying a duration and, except for a free ride, a target expressed as a share of the rider's
threshold.

⚠️ **This is the only record in this package whose contents become a command to a trainer**, and
every decision below follows from that one sentence. A ride's samples are a report of something that
already happened; a route is a line to look at. A workout's blocks are turned into `setTargetPower`
writes against a machine applying physical resistance to somebody pedalling, which CLAUDE.md §6 puts
in the safety class.

**So the read path re-validates.** `fromPersistedWorkout` puts the decoded blocks back through
`validateWorkout` and rewrites a `WorkoutError` as a `StoreDecodeError`. Every other decoder here
reconstructs a record that will be *displayed*, and trusting the row costs a wrong number on a
screen. Here a row reading `target: 88` where `0.88` was meant is a plausible-looking number that
asks a trainer for 88 times threshold, and the only thing that tells the two apart is the
constructor's own guard — which never ran, because the row came off a disk rather than out of
TypeScript.

⚠️ **That guard did not cover targets until #14's store slice, and the gap was found by writing this
test.** `validateWorkout` checked every duration and every repeat count and took the `ThresholdShare`
brand at face value. A brand is a compile-time fiction for a value that arrived as data, so
`assertShare` now sits beside `assertDuration` in `packages/domain/src/workout/workout.ts` and both
are checked on the way in. The two guards exist for one reason and neither is redundant with the
constructor.

**Blocks are stored, not the timeline.** `expandWorkout` is cheap and deterministic, so a stored
expansion is the second copy that goes stale — the same argument `ActivityRecord` makes for storing
half a load. It is the opposite call from `RouteRecord`, which stores its whole computed profile, and
the difference is what the derivation reads: a profile is derived from a file the store does not
keep, and a timeline is derived from the blocks in the row beside it.

⚠️ **`description` was dropped on the way to disk until #202, and nothing noticed.** `Workout`
has carried an optional `description` since #201, `toPersistedWorkout` never wrote it and
`fromPersistedWorkout` never read it, so an imported workout's text was lost on save. The reason it
went unseen is worth more than the fix: every round-trip assertion in `workout-store.test.ts` used a
fixture with **no description in it**, so the field that was silently discarded was also the field
nothing looked at. `workoutFor` still defaults to having none — that is the absent-stays-absent case
and every existing assertion goes on covering it — and the tests that want the other case ask for
it.

It needed **no schema version**: §"An optional field is not a migration" is the rule, and an absent
key reads back as `undefined` from a row written before the field existed. The decode is faithful in
both directions — a description that is not a string on disk is a `StoreDecodeError`, and one that
is absent stays absent rather than becoming an empty string.

⚠️ **No `visibility` column, deliberately.** ADR 0004's default exists because a route or a ride
carries coordinates — a route's endpoints are usually the athlete's front door. A workout carries
none: durations and fractions, and not even the threshold they are fractions of. The privacy
machinery would be ceremony around a record with nothing private in it. A later issue that shares
workouts adds the column and the migration.

**The tenth fake loses a block.** `truncatedWorkoutStoreFactory` drops the last one on its way in,
and it survives every check a careless round trip makes: a workout missing its last block is still a
valid workout, so the re-validation passes it; the name, the id, the owner and the timestamps are
right; the list renders. A rider opens their hour-long session and it is fifty-three minutes long.
`assertWorkoutRoundTrip` compares the block count first and on its own line for that reason.

⚠️ **Erasing an athlete deletes their workouts too, and the reason is not privacy.** Nothing about a
workout is sensitive. It cascades because an erasure that leaves rows behind under an athlete id
that no longer exists is an erasure that did not happen — and the next athlete created with a
recycled id would inherit them.

## Kept camera frames — #384, decided in [ADR 0029](../../docs/adr/0029-camera-imagery-as-a-data-class.md)

`cameraFrames` is schema version 10 and it is the only table in this store that is **normally
empty**. ADR 0029 D-2, ratified by the owner on 2026-09-23:

> The default is that a frame is destroyed as soon as the analysis that consumed it has produced its
> result, and never written to durable storage at all. A rider may turn on *"keep the frames from
> this ride"* for **one ride at a time**; the switch does not persist across rides, and there is no
> global "always keep".

So a row here means a rider asked for it, that ride, on purpose. `apps/web/src/camera/keep.ts` is the
one production writer and the switch is off at every camera switch-on.

### It is its own record, and that is D-1 rather than a modelling preference

> Camera imagery … is never modelled as a stream channel beside power, cadence and heart rate, never
> stored in a `StreamSet`, and never covered by a rule whose subject is "activity data".

The operative reason is the third D-1 gives: *"a shared rule is a rule that gets widened by
accident."* A frame inside a `StreamSet` would inherit the recorder's writes, the detail view's
reads, the chart downsampler, the FIT exporter and the account export — and each of those is a path
ADR 0029 forbids.

### ⚠️ There is no `activityId` on it, and D-2 names one

D-2 says a kept frame is written *"with the activity id it belongs to"*, and this record has none.
That is a gap stated rather than a nullable column nobody sets: an `ActivityRecord` exists only once
a ride is finished and saved, and a picture is taken while the rider is pedalling. The consequence
is precise — D-2's *"deleting the activity deletes its frames in the same transaction"* is **vacuous
today**, and the two expiries that do work are `deleteCameraFrames` (the rider) and `deleteAthlete`
(the device). ⚠️ Since #1063 a **snapshot** does name its ride (§"Side-camera snapshots"); a kept
frame still does not.

### What the read surface deliberately does not have

There is **no `getCameraFrame(owner, id)`**, and `listCameraFrames` is reached from exactly one
place in the client: the account export. ADR 0029 D-11 keeps a kept frame off every screen somebody
who did not take it could meet by accident, and a point lookup is a read a screen gets built on. What
a screen may have is `countCameraFrames` — a count, which D-8's permitted column names alongside a
byte size and a format name.

⚠️ **The bytes are passed through untouched, in both directions.** They were stripped of all metadata
at capture (D-9) by being re-encoded from raw pixels, and this package re-encoding, resizing or
"normalising" them would be a second producer of image bytes in a program that is supposed to have
exactly one. `assertCameraFrameRoundTrip` compares **byte for byte** rather than by length, for the
reason `gapFillingStoreFactory` already taught this repository.

⚠️ **And `survivingFrameStoreFactory` is the fake for the failure that matters here.** #384:
*"the counterpart is worse than a lost setting: a frame the rider believes was erased, and was
not."* That store's `deleteCameraFrames` returns a **true** count and removes nothing, so the return
value, the sentence a rider reads and any read through the writing handle all say it worked. Only a
round trip that discards every connection first notices.

## The side camera's framing reference — #528, decided in [ADR 0033](../../docs/adr/0033-side-camera-link.md) D-7

`framingReferences` is schema version 11: at most one row per athlete, **keyed by the athlete**, so a
put replaces the reference rather than adding one — the owner's *"a stored reference from the
rider's last session"* expressed as a key rather than as a rule a writer has to remember.

⚠️ **It is numbers, not a picture.** ADR 0033 D-7 replaced #528's own criterion that *"the stored
reference is a picture of the rider"*: the reference is the image-plane positions of the landmarks
the pose model reports, each a share of the picture's width and height, plus the picture's shape.
There is no byte array on the record and there must never be one — a photographic reference kept
from session to session would be the *"always keep"* ADR 0029 D-2 refuses. It is still derived from a
picture of a person, so it goes with `deleteAthlete` (ADR 0029 D-4's *"everything derived from
one"*), is named in `apps/web/src/transfer/erase-device.ts` §`ERASE_REMOVES`, and travels in the
account export's manifest (ADR 0004 E).

⚠️ **Its production writer is [#530](https://github.com/openzigs/onyourleft/issues/530)'s
`apps/web/src/camera/side-analysis.ts`**, at the end of a session. #528 built the record, its erase
and its export first, so the writer landed into rules that already held. ⚠️ **Since #388 the writer
puts one only when that session's check was `matches`, or there was no reference yet
(`no-reference`)** — the owner's ruling of 2026-09-26, so a tripod that creeps a little each session
no longer resets the baseline it is checked against. The store itself is unchanged: a put still
replaces.

**`check` records whether that session's framing check passed** (ADR 0033 D-7): `matches`,
`differs`, `no-reference` or `not-checked`, in the same put as the placement it describes, so the
verdict and its numbers are always one session's. It is optional and unindexed, so it is not a
migration (§"An optional field is not a migration"). A row without it reads as *not recorded* and
fails closed: only `matches` permits a cross-session sentence in #388's report. An unrecognised value
is refused on the way in and on the way out, and the message names the allowed values, never the
stored one. `verdictlessReferenceStoreFactory` is the sixteenth fake: a put that drops `check`.

`firstReferenceStoreFactory` is the fifteenth fake: a put that keeps the row already there. It
passes every single-session test — the put succeeds, the read returns a well-formed reference for
the right athlete — and fails the round trip only once there is a previous session to keep, which
is what `framing-reference-store.test.ts` pairs it with.

A validation error names the field and the constraint and **never the value**: a landmark is where
somebody's knee was in a photograph of them (ADR 0029 D-8).

## The side camera's post-ride report — #388

`sideCameraReports` arrived at schema version 12: at most one row per **ride**, keyed by `activityId`, and
every read goes through `[athleteId+activityId]` — `getSideCameraReport(owner, activity)` cannot
answer for a ride without being told whose it is. A second put for the same ride replaces the first.

⚠️ **It is sentences, and nothing they were made from.** The owner's ruling of 2026-09-26: *"the
report's sentences are saved with that ride. No pictures and no pose points, only the rendered
observations."* So the record is a `summary` and a list of `observations`, strings bounded in number
(`MAXIMUM_SIDE_REPORT_OBSERVATIONS`) and length (`MAXIMUM_SIDE_REPORT_SENTENCE`), refused on the way
in and on the way out by one rule. **This package does not check the wording** — it cannot import
the client's vocabulary file — and the detail view renders only sentences that file can produce.
⚠️ **"Nothing they were made from" held at version 12 and not since**: owner ruling 1 on #795 keeps
the session's pose **differences** on the report too, as `pose` — §"The pose summary and one
write-up per ride — #800".

`putSideCameraReport` **refuses a report on a ride that is not the athlete's**, inside the same
transaction as the write. The report goes with `deleteActivity` (it is about that ride and nothing
else) and with `deleteAthlete` (ADR 0029 D-4's *"everything derived from one"*), is named in
`ERASE_REMOVES`, and travels in the account export inside its ride's manifest entry.

`lastSentenceDroppedReportStoreFactory` is the seventeenth fake: a put that drops the last
observation. The report comes back for the right ride with the right summary and a well-formed list,
one sentence short; `side-camera-report-store.test.ts` is the red/green pair.

## The pose summary and one write-up per ride — #800

Schema version 13, and **the first record migration this store has run**. Two things arrive, for
epic #795's after-ride write-up.

**The side camera's pose summary is a field on the report, not a store of its own.**
`SideCameraReportRecord.pose` is a `SideSessionSummaryRecord` — late-minus-early **differences** per
sagittal kind (`torso`, `knee`, `elbow`, `head`, `saddle`; a kind not compared is absent, never
`0`), the three picture counts, and which model read the poses — or `null` where none was kept.
Owner ruling 1 on #795: differences only, erasable, exported and in the policy. It is a field
because it is one per session, one session per report, written by the same writer at the same
moment: a second store would be a second key to keep in step with the first, a second cascade and a
second scoped read, for a row that can never exist without the report.

⚠️ **It is required and nullable, which is the opposite of §"An optional field is not a
migration", on purpose.** An optional field lets a writer that rebuilds the record from the fields
it knew drop the summary with every check green — `setAthleteThresholds` erasing `mass` was that
defect. A required field makes forgetting it a compile error, and it cost the migration:
`migrations.ts` §`SIDE_REPORT_POSE_SUMMARY`'s `up` puts `pose: null` on every report written at
version 12, and its `down` removes the field — **dropping a kept summary**, which its description
says. `migrations.test.ts` runs `up` then `down` on a version-12 fixture and requires the version-12
shape back exactly, and opens a real version-12 database with reports in it at version 13. A
version-13 row with no `pose` at all is refused on the way out: nothing this package writes has none.

**`rideWriteUps` is a new store: at most one row per ride, keyed by `activityId`**, so a new
analysis replaces the saved one (ruling 7) by construction. `getRideWriteUp(owner, activity)` reads
through `[athleteId+activityId]`; `putRideWriteUp` refuses a write-up on a ride that is not the
athlete's, inside the write's own transaction. The row goes with `deleteActivity` and with
`deleteAthlete` (counted as `rideWriteUps`). ⚠️ **It carries no model name, no address, no key and
no raw reply** (ADR 0031 D-3/D-4): `toPersistedRideWriteUp` writes the record's nine fields and
nothing else, and a test puts an object carrying all four and reads the row's keys off disk.

The text is **untrusted** (ADR 0029 D-8). The client screens its wording (#798) before it arrives;
this package holds it to plain text — no control character but a newline, at most
`MAXIMUM_WRITE_UP_CHARACTERS` (16 000) — and holds `missingSections` to distinct, ascending indices
below `MAXIMUM_WRITE_UP_SECTIONS` (8), on the way in and on the way out by one rule, so a hand-edited
row is refused like a bad record. `MAXIMUM_WRITE_UP_CHARACTERS` is exported so the screen uses **this**
number rather than a second one. Markup and a URL are kept as the characters they are: refusing or
rendering them is the screen's and the view's job.

Two fakes: `poselessReportStoreFactory` (the eighteenth) writes every report's summary as `null`, a
real state that only a field-by-field comparison notices; `firstWriteUpStoreFactory` (the
nineteenth) acknowledges a second write-up and keeps the first — docs/agents/quality-gate.md §5's *wrong time*.
`ride-write-up-store.test.ts` holds both red/green pairs.

⚠️ **Since #801 the summary is written**: `side-report-keeper.ts` puts the session's summary with
its sentences, or `null` when the session compared nothing. Nothing writes a write-up yet; its
writer and reader are #804's.

## The sync base — #776, after #893's review

Schema version 14, additive: a new store, `syncBases`, and no existing record changes shape. It is
**what this device and its instance agreed on at the last sync** — one row per ride (keyed by its
signed file's content hash) and per write-up and side-camera report (keyed by the ride's id), each
holding two SHA-256 digests: the device's copy and the instance's, kept apart because a pulled item
stored and read back need not serialise to the bytes it arrived in. No body, no name, no coordinate.

Without it a sync cannot tell a change here from a change there: #893's review found the client
pulling back a ride the rider had deleted, and overwriting a write-up the rider had replaced with the
instance's older copy. With it, each side's change is its copy against the base, and the device's
change wins (ADR 0036 D-3).

⚠️ **A ride's base row outlives `deleteActivity`, on purpose.** It is the device's only record that
a synced ride was deleted here — the thing that makes the next sync delete it on the instance rather
than pull it back. `deleteAthlete` removes every row (counted as `syncBases`): an erased device is a
fresh one, which pulls and deletes nothing on the instance. The primary key is
`[athleteId+kind+key]`, so `deleteSyncBase(owner, kind, key)` cannot name a row without naming whose
it is; `listSyncBase(owner)` reads by the athlete. One rule holds a row on the way in and on the way
out (`persisted.ts` §`syncBaseProblem`).

The twentieth fake, `cascadingSyncBaseStoreFactory`, takes a ride's base rows with the ride — the
tidy cascade a reader of `deleteActivity` would add, and exactly the defect the base exists to
prevent. `assertSyncBaseRoundTrip` deletes the ride between its write and its read, and
`sync-base-store.test.ts` holds the red/green pair.

## "May be raced" — #793

Schema version 15, the **second record migration**: every activity gains a required `mayBeRaced`,
written `false` onto every ride that predates it (`migrations.ts` §`ACTIVITY_MAY_BE_RACED`, whose
`down` drops a consent given since — the safe direction). It is a ride's consent to another rider
racing a ghost of it (ADR 0021 D-5.1, ADR 0039 D-2.1): off unless the rider turns it on, revocable
through `setActivityMayBeRaced`, and **never** the share setting.

`listRaceableAttempts({ route, requester })` is the cross-rider read: other athletes' rides on the
route whose riders consented, never the requester's own. It walks the athletes on the device and
asks each one's `[athleteId+routeId]` index, so there is still no index that answers "rides on this
route" without an athlete (`schema.ts` §`STORES_V15`). `activity-store.race-consent.test.ts` is
ADR 0021 D-5.3's consent-scoped test; `consentIgnoredStoreFactory` answers the read without the flag
and must go red. ⚠️ Nothing calls the read yet: #331 is its first caller, and must not touch
`activity-store.ghost-scope.test.ts` in the same pull request as anything else (ADR 0039 D-2.3).

A sync base row of kind `race-consent` (keyed by the ride's id) is what stops a device that still
says "yes" putting a consent back after another device revoked it (`apps/web/src/instance/sync.ts`).

## The rider's goals, ride notes and documents — #836, ADR 0040 D-1

Schema version 16, additive: a new store, `riderTexts`, and no existing record changes shape. It
holds what the rider writes or adds for the ride analysis to look back on — **their goals** (one row,
key `goals`), **a note on a ride** (key: the ride's id; the ride must be the athlete's) and **their
documents** (key: the document's id, with the file's name) — as plain text. The kinds are the
instance's sync kinds word for word, because each row syncs as the item of that kind (ADR 0040
D-1: the device copy is canonical; the instance's index is cut from what it synced).

The limits are in characters (UTF-16 code units, `String.length`, which is how the instance counts a
passage), and `rider-text.ts` says where each comes from: a note is at most 900, one passage; the
goals 4 000; a document 100 000, about 112 passages and about 20 s to re-embed at the one measured
CPU-only rate; at most 50 documents. A text holds no control character but a tab or a newline —
`putRiderText` folds carriage returns first — and every refusal names the field and never the value,
because free text can name anything. One rule, `riderTextProblem`, holds a row on the way in and on
the way out, so a hand-edited row is a `StoreDecodeError` rather than something believed.

| Deleting | Also deletes |
|---|---|
| a ride | its note |
| an athlete | every goal, note and document (counted as `riderTexts`) |

The primary key is `[athleteId+kind+key]`, so, like the sync base, no row can be read, replaced or
deleted without naming whose it is — which matters here more than anywhere: every athlete's goals
share the key `goals`. `activity-store.scoping.test.ts` probes that exact collision.
`assertRiderTextRoundTrip` reads a kept text back through the point read AND the list, and is red
against `memoryWriteStoreFactory`.

The sync base gains the three kinds. A note's base row is an item of its ride; a goal's and a
document's name **no** ride — their `activityId` is `null`, and `syncBaseProblem` refuses any other
combination.

## Trusted device keys — #898

Schema version 17, additive: a new store, `trustedDeviceKeys`, and no existing record changes shape.
Each row is the public key of one of the athlete's **other** devices that was admitted **on this
device** — 64 lowercase hex, as a signed record carries it — and when (`records.ts`
§`TrustedDeviceKeyRecord`). A sync takes a record pulled from an instance only when its key is this
device's own or one of these (`apps/web/src/instance/sync.ts` §"Whose key it is"): the instance's
own device list comes from the server that served the record, so it cannot be what vouches for it
(#898, the owner's decision 4). Nothing writes a row because an instance listed a key.

`putTrustedDeviceKey` keeps the first admission of a key; there is no delete but the athlete's
(counted as `trustedDeviceKeys`), because revocation is the instance's list narrowing trust, not a
row going. The primary key is `[athleteId+publicKey]`; `listTrustedDeviceKeys(owner)` reads by the
athlete, and one rule, `trustedDeviceKeyProblem`, holds a row on the way in and out.
`assertTrustedDeviceKeyRoundTrip` is red against `memoryWriteStoreFactory`.

## Typed workout goals — #1236, ADR 0048 D-10

Schema version 18, additive: a new store, `workoutGoals`, and no existing record changes shape. One
row per athlete, keyed **by** the athlete (`records.ts` §`WorkoutGoalsRecord`): the rider's own
choices that **bound** a heart-rate hold or a re-plan during the ride — a session type, a duration,
a heart-rate range to hold, a heart rate not to go above, a power ceiling as a share of their own
threshold (at most 0.85, ADR 0048 H3), minutes in range, and effort check-ins. Every field is
optional and an absent one is no goal, never a default. ⚠️ **They are not #836's free-text goals**
(a `riderTexts` row of kind `goal`), which never set a bound.

The model and its one check are `@onyourleft/domain` §`readWorkoutGoals` (`workout/goals.ts`), which
refuses a malformed set **whole** — an unknown key included, ADR 0017 D-4's reasoning — and names
the field and the constraint. `putWorkoutGoals` runs it on the way in and replaces the row whole;
`getWorkoutGoals(owner)` runs it again on the way out and answers `none`, `kept`, or `fault` with
the reason and **no** goals, so a hand-edited row never bounds a ride with part of a goal.
`deleteWorkoutGoals(owner)` clears them; `deleteAthlete` counts them as `workoutGoals`. Bounds
against the athlete's own thresholds are checked where a hold is computed, not here, because a
threshold can change after the goals were saved.

There is no `up`/`down` pair: no record changes shape, so a `down` would be the identity (§
"Migrations"). The rollback is export → downgrade → re-import, executed with rides in the database by
`workout-goals-store.test.ts` §"version 18 rolls back". `assertWorkoutGoalsRoundTrip` is red against
`memoryWriteStoreFactory`.

## A write only over what was read — #1263

`putRiderText`, `putWorkout` and `putWorkoutGoals` take an optional second argument, a
`WriteCondition`: `onlyIf(held)` is called **inside the write's own transaction** with the row the
write would replace (`undefined` for none), and when it answers `false` nothing is written and the
write throws `StoreConflictError`. A sync uses it to pull a copy only over the row it read before
waiting on the instance, so a rider's edit or delete in that wait is not undone
(`apps/web/src/instance/sync.ts`). `onlyIf` is synchronous on purpose: awaiting anything but the
database ends an IndexedDB transaction, and the write would land outside the check. No schema
change. `write-condition.test.ts` reads each answer back on a fresh connection.

## World corridors: an ODbL table — #1545, ADR 0054 D-3

Schema version 20, additive: a new store, `worldCorridors`, and no existing record changes shape.
⚠️ **This package's code is Apache-2.0; the rows of this one table are ODbL 1.0 data.** They are the
map features in a route's corridor, read once from the basemap archive by #1539: building footprints
with `kind`, `height` and `min_height`, land-use polygons with `kind`, water polygons, footway lines
with `kind` and `kind_detail`, street lines with `kind`, `kind_detail` and whether each is a bridge or a
tunnel, and which tiles were read and when — no OSM identifier, no name, no
address (ADR 0054 D-3.3). Each record says so, `licence: 'ODbL-1.0'`.

**Why a table of its own.** ADR 0012 D-3 lets OpenStreetMap-derived records be held only in their
own store, never as fields on a route or any other record, so that nothing else in the database
becomes a Derivative Database. One row per **(owner, route)**, keyed `[owner+routeId]` and indexed
`owner`; `getWorldCorridor(owner, routeId)`, `putWorldCorridor(record)` and
`deleteWorldCorridor(owner, routeId)` all name the owner. `putWorldCorridor` refuses a corridor for
a route the owner does not have, and refuses a `features` blob over 16 MiB with
`WorldCorridorTooLargeError`, which names the limit and the size and no coordinate.
`deleteRoute` deletes the route's corridor in the same transaction, and `deleteAthlete` counts them
as `worldCorridors`.

**It never leaves the device.** Not in the account export, not in sync, not in any instance call
(ADR 0054 D-3.5): that is what keeps ODbL §4.4 share-alike from engaging. A change that sends any of
it anywhere is a change to that ADR. `apps/web/src/transfer/world-corridor-not-exported.test.ts`
and `apps/web/src/privacy/world-corridor-never-sent.test.ts` hold the line.

**It is a cache that can be dropped.** The route keeps its own geometry, so deleting the table costs
the rider a re-read, or today's procedural world, and never a ride, a route or a setting. That is
the rollback too: export → downgrade → re-import keeps every other table and leaves version 20 with
an empty `worldCorridors`, executed by `migrations.test.ts` §"version 20 rolls back".

## Side-camera snapshots — #1063, decided in [ADR 0044](../../docs/adr/0044-side-camera-live-view-and-snapshot.md) D-3 and D-5

Schema version 21, a **record migration**: `cameraFrames` gains an `[athleteId+activityId]` index,
and every row gains `source` (`'kept'` or `'snapshot'`), `activityId` and `outline`.
`CAMERA_FRAME_SOURCE` makes every earlier row a `'kept'` frame with no ride and no outline; its `down`
drops the three fields, so a snapshot comes back as a version-20 kept frame that has lost its ride and
outline and kept its picture. `migrations.test.ts` runs the pair on a fixture and against a real
version-20 database.

A **snapshot** is one still the rider pressed *Save snapshot* for on the side camera's live view. It
names the ride it was taken in, and `putCameraFrame` refuses one whose ride this athlete does not hold.
A kept frame (#384) still names none. `cameraFrameProblem` is the one rule for both directions. The
outline is the landmarks the snapshot was shown with, as image-plane shares (`framingReferenceProblem`'s
rule), and never an angle.

Its reads take the owner first: `listRideSnapshots(owner, ride)` is the one read of a picture a screen
may make (the ride page's snapshot section, after the rider opens it), `countRideSnapshots` is what the
closed section says, and `deleteRideSnapshot(owner, ride, id)` deletes one. There is still no read by
id. Whatever removes a ride for good (`deleteActivity`, and since #1431 a ride leaving Recently
deleted) deletes its snapshots **in the same transaction**, so ADR 0029 D-2's *"deleting the
activity deletes its frames"* holds for a snapshot; moving a ride to Recently deleted leaves them,
as it leaves the ride's report and streams, so a ride brought back is whole. `survivingSnapshotStoreFactory` is
the store that reports one snapshot deleted and keeps the picture, and `camera-frame-store.test.ts` is
the red/green pair.

## Ridden blocks: the second ODbL table — #2891, ADR 0090 D-6

Schema version 23, additive: a new store, `riddenBlocks`, and no existing record changes shape. It is
the open-world ride's cache. A block is one z14 tile of the archive's grid, read as its four z15
tiles, and a row holds what `worldCorridors` holds for a corridor, for one block: the decoded features
(packed by the app, never the raw tile bytes), the four tiles' states, the archive URL and identity,
the reader version, when it was read and **when it was last ridden**. ⚠️ ODbL 1.0 data, held in its
own table for `worldCorridors`' reason, and **location data**: which blocks a rider has ridden says
where they ride.

One row per **(owner, block)**, keyed `[owner+block]` and indexed `owner` and `[owner+riddenAt]`.
`getRiddenBlock(owner, block)` and `markRiddenBlock(owner, block, riddenAt)` both take the owner first,
so `activity-store.scoping.test.ts` derives a probe for each one. `putRiddenBlock(record)` refuses
another licence, features that are not a `Blob` or are over 4 MiB (the message names the sizes and
never the block), a block that is not a non-negative integer, and an owner who is not an athlete, so
nothing outlives an erase. **Bounded**: in the same transaction as the write it drops that owner's
least recently ridden blocks past `RIDDEN_BLOCKS_LIMIT` (256), and another owner's are never counted.
⚠️ **256 and 4 MiB are owed to a tablet measurement** (ADR 0090 D-6.5). `deleteAthlete` counts the
removed rows as `riddenBlocks`.

**It never leaves the device** (ADR 0090 D-6.4). `apps/web/src/transfer/ridden-blocks-not-exported.test.ts`
and `apps/web/src/privacy/world-corridor-never-sent.test.ts` hold that. **It is a cache that can be
dropped**, which is also the rollback: export → downgrade → re-import keeps every other table,
`worldCorridors` included and read back, and leaves version 23 with an empty `riddenBlocks`. That is
run by `migrations.test.ts` §"version 23 rolls back".

## The privacy-zone trim key — #4449, ADR 0004 B

Schema version 24, additive: a new store, `trimKeys`, and no existing record changes shape. ADR 0004 B
draws a shared copy's trim radius deterministically from (activity id, zone id) and asks for a
**keyed** derivation. Until #4449 the app drew it from an unkeyed FNV-1a hash, so anybody who knew the
two ids could compute the radius. The key is HMAC-SHA-256, one per athlete on this device, made with
`extractable: false`, so it signs and cannot be read out, like `deviceKeys`' private half.

`ensureTrimKey(storage, owner)` (`web-crypto.ts`) returns the stored key, or makes one on first use.
`putTrimKey` is **write-once**: a second key would draw a second radius for a ride already shared,
which hands an observer two constraints. Two tabs that both make the first key race as the device
keystore does, and the loser adopts the winner's. `getTrimKey(owner)` is a point lookup on the
athlete, and `activity-store.scoping.test.ts` probes it. `deleteAthlete` removes the row with the
device key. `trim-key-store.test.ts` covers all of this through a fresh connection.

⚠️ **The key does not survive a rollback or a second device.** It cannot be exported, so export →
downgrade → re-import (`migrations.test.ts` §"version 24 rolls back") comes back without it. A second
device makes its own key too. Either way, a copy shared after that is trimmed at new edges. No trimmed
copy is shared anywhere today (#4449's own note), so nothing published moves.

## Not in this package

- **Devices and gear.** Additive object stores in a later schema version.
- **Anything server-shaped.** There is no server in Phase 1.
- **The record format.** It is `@onyourleft/domain`'s, so that the same code verifies on a device
  and on an instance. This package stores records and supplies the primitive.
