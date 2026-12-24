# `@onyourleft/fit`

The FIT / GPX / TCX codec. It holds the **FIT activity file decoder**
([#30](https://github.com/openzigs/onyourleft/issues/30)), the **FIT activity file encoder**
([#31](https://github.com/openzigs/onyourleft/issues/31)), **GPX 1.1 and TCX v2 import and export**
([#32](https://github.com/openzigs/onyourleft/issues/32)), **route import** from GPX
([#89](https://github.com/openzigs/onyourleft/issues/89)) and from TCX and FIT courses
([#2740](https://github.com/openzigs/onyourleft/issues/2740)), and the synthetic fixture corpus and
generator ([#29](https://github.com/openzigs/onyourleft/issues/29)).

Apache-2.0, like everything under `packages/`.

**It is handed bytes; it never opens anything.** `tsconfig.platform-free.json` compiles `src/` with
`lib: ["ES2024"]` and `types: []`, so `node:fs`, `fetch` and even `TextDecoder` are compile errors
here rather than review findings. That is what lets [#15](https://github.com/openzigs/onyourleft/issues/15)
use the decoder unchanged in a browser, in a Capacitor shell and — in Phase 3 — on an instance.

---

## 1. ADR 0006 declaration

[ADR 0006](../../docs/adr/0006-fit-codec-licensing.md) chose option (c): implement from the publicly
served FIT protocol documentation and depend on nothing carrying Garmin's terms.

> **No Garmin FIT SDK in any language, `Profile.xlsx`, `garmin/fit-sdk-tools` artefact, `FitCSVTool`,
> `Fitgen` or `ActivityRepairTool` was consulted, downloaded, installed or read in the course of the
> work in this package, and `@garmin/fitsdk` appears in no dependency block of this repository or its
> lockfile.** (R1, R4.)

Section 3 below is the R2 record: where every profile number came from, per message, with the date it
was read.

### `fit-file-parser` is a test-time devDependency, and that is a ruling rather than a lapse

⚠️ The sentence above **used to say** that `fit-file-parser` appeared in no dependency block either.
It now does, pinned exactly at **6.1.2 (MIT)** in this package's `devDependencies`. That changed with
#31 and it changed because #31's revision block ruled on it directly.

The original acceptance criterion was *"validating with the SDK's own checker rather than our own"*.
That criterion is **struck**, under **R1** — obtaining and running `FitCSVTool` makes the operator a
Licensee, and a Licensee contributing to an Apache-2.0 package is the §2(d) event ADR 0006 exists to
avoid. The permitted replacement the block names is *"an independent non-Garmin decoder, as a
test-time devDependency that is never shipped. `fit-file-parser` (MIT) and `dtcooper/python-fitparse`
(MIT) both qualify."*

That is consistent with ADR 0006 rejecting option (b) rather than in tension with it: (b) was
rejected for putting SDK-derived material into a **distributed** artefact, and a devDependency is
neither distributed nor linked into one. It is severable in one line.

Concretely:

- It is imported from **two test files**,
  [`tools/fixture-corpus/third-party-acceptance.test.ts`](tools/fixture-corpus/third-party-acceptance.test.ts)
  and, since #2738, [`tools/route-fixtures/fit-course.test.ts`](tools/route-fixtures/fit-course.test.ts)
  (a course file), and never from `src/`. `packages/fit`'s `exports` do not reach it.
- Its dependency closure is `buffer` (MIT) → `base64-js` (MIT), `ieee754` (BSD-3-Clause). All
  permissive, all fine under `packages/` per docs/agents/licence-boundary.md §3. Verified with `pnpm licenses list --json`.
- It exists to **disagree with this package**. Its own reading of a file is what #31's third-party
  acceptance criterion is asserted against.

---

## 2. Using the FIT codec

```ts
import { decodeFitActivity } from '@onyourleft/fit';

const { activity, faults } = decodeFitActivity(bytes);
```

`activity` is the file's contents in `@onyourleft/domain` quantities. `faults` is every recoverable
problem, each a `FitDecodeError` carrying a `code` and the `byteOffset` it was found at.

### Two kinds of bad file, and they are not the same kind

`decodeFitActivity` **throws** a `FitDecodeError` only when nothing about the bytes can be believed,
and **collects a fault** when the file is readable up to a point.

| Thrown | When |
|---|---|
| `file-too-large` | more than `MAXIMUM_FIT_FILE_BYTES` (32 MiB), the largest file read; nothing of it is read |
| `file-too-short` | fewer bytes than the smallest legal header |
| `bad-header-size` | the header's own size byte is not a size a header can have |
| `bad-signature` | bytes 8..11 are not `.FIT` |
| `bad-header-crc` | the 14-byte header's CRC does not match its first twelve bytes |
| `bad-file-crc` | the trailing CRC does not match the bytes it covers |
| `too-many-points` | `decodeFitRoute` only: more points than a route is read with (`MAXIMUM_POINTS`, 1 500 000) |

| Collected | When |
|---|---|
| `truncated-file` | the header promises more data than the file contains |
| `truncated-record` | a message runs off the end of the available bytes |
| `missing-file-crc` | the file ends without its two CRC bytes |
| `undefined-local-message-type` | a data message names a local type no definition has bound |
| `empty-definition` | a definition declares no field with a size. Said once for the file; the data messages against such a definition carry nothing and are left out, and every other message is read |
| `too-many-messages` | more messages than an activity keeps (`MAXIMUM_FIT_MESSAGES`, 400 000), or more field descriptions (`MAXIMUM_FIT_FIELD_DESCRIPTIONS`, 1 024); the first ones are kept |
| `too-many-developer-fields` | more developer field values than an activity keeps (`MAXIMUM_FIT_DEVELOPER_FIELDS`, 500 000). **Every message is kept**; the developer field values past the limit are left out |
| `compressed-timestamp-without-reference` | a compressed-timestamp record arrived before any full timestamp |
| `invalid-field-value` | a field decoded to a value `@onyourleft/domain` rejects |
| `duplicate-file-id` | a second `file_id` arrived after the first; **the first is kept** |

At most `MAXIMUM_FAULTS_PER_CODE` faults of each code are collected, the first ones found; the GPX
and TCX decoders hold their fault lists to the same number.

A truncated file therefore returns **the records that were readable, plus a fault naming the byte
offset of the cut**. It never discards the ride and it never returns a silently empty activity — a
silent empty result is indistinguishable from a rest day.

**A fault message never carries the value that caused it.** ADR 0004 decision D fixes the rule for a
coordinate — *the field and the constraint, never the value* — and this package applies it to every
field, because the message that reports a rejected latitude and the message that reports a rejected
cadence are written by the same code, and an exemption is where the next coordinate leaks into a
public CI log.

### What decoding a file costs, and why it is a number rather than a hope — #127

`decodeFitActivity` **streams**. It walks the record stream twice — once to gather the
`field_description` messages, which have to be complete before any record is mapped, and once to
assemble — and it never builds the intermediate `FitMessage[]` at all. What survives the call is the
activity and nothing else.

**The bound a caller may assume is `MAXIMUM_RETAINED_BYTES_PER_INPUT_BYTE`, exported from this
package, and it is 32.** It is a constant in the code and never a value read from the file being
decoded, which is the lesson [#27](https://github.com/openzigs/onyourleft/issues/27) left: the guard
that failed there was bounded by the row's own declared sample count, so a hostile row raised its own
ceiling.

Measured on Node 24, on a 4.55 MiB file built by repeating the baseline ride 1 400 times:

| | peak bytes of heap per byte of file | a 20 MiB ride |
|---|---:|---|
| `decodeFitActivity`, before #127 | 97.2 | ~1.9 GiB — the browser tab |
| `decodeFitActivity`, now | 10.5 | ~210 MiB |
| the declared ceiling | 32 | 640 MiB |

The second walk costs wall clock, and less of it than a second walk sounds like: **0.33 s → 0.41 s**
on the same file. Allocating and keeping 177 800 message objects was the expensive half, not walking
the records.

`decodeActivity(readFitContainer(bytes))` still works, still gives an identical result, and is still
the shape that costs the array — `readFitContainer` is for callers that want every message at once
and know the file is small. A new caller handed an untrusted file should use `decodeFitActivity`, or
`streamFitContainer` if it wants the messages themselves.

⚠️ **The measurement is a peak, and a peak is not observable with `process.memoryUsage()`.** A decode
is synchronous, so nothing can sample the heap while it runs, and by the time it returns the
intermediate has already become collectable — `heapUsed` after a forced collection reads 47.9 MiB for
the array spelling and 48.4 MiB for the streaming one, which is to say it cannot tell them apart. So
[`tools/memory/retention.test.ts`](tools/memory/retention.test.ts) runs each spelling in a child
process whose old space is capped at `32 × the input's own length` and lets V8 decide, and it asserts
**both directions**: the streaming decode has to fit, and the array-building one has to fail. A
ceiling every implementation passes is a comment.

### A gap is `undefined`

Every field of the decoded shape is optional, and a field the file did not record is `undefined` —
never zero, never the base type's invalid marker. That is `packages/store`'s rule for stream gaps
([ADR 0011](../../docs/adr/0011-stream-storage.md)) and it is the same rule for the same reason: an
indoor ride has **no** position channel, and a channel of zeros puts it in the Gulf of Guinea.

### Which shape it decodes into, and why that one

The decoder defines its own shape rather than reusing `packages/store`'s `ActivityRecord`, and rather
than hoisting those record types into `packages/domain`. The reason is that the mapping the other two
options exist to remove does not go away: a decoder is handed bytes, and it cannot produce an
`ActivityId`, an `AthleteId`, a display name, an ADR 0004 visibility or an IANA time zone. Every one
of those is supplied by whoever imports the file (#37), not by the file, so `ActivityRecord` is not
the decoder's output under any of the three options.

What **is** shared is the thing that matters: the units. Every measured value is a
`@onyourleft/domain` quantity — the same branded types `packages/store`'s records and stream channels
carry — so mapping fit → store is a field rename and never a unit conversion. And the shape is
symmetric, which is what #31 needs: decode is `bytes → FitActivity`, encode will be
`FitActivity → bytes`, and `packages/fit` still depends on nothing but `@onyourleft/domain`.

### `date_time` is two things sharing one field

A FIT `date_time` at or below `FIT_SYSTEM_TIME_MAX` is seconds since the device powered on, not an
instant. The decoded type is a union so a consumer cannot read one and forget the other exists:

```ts
type FitDateTime =
  | { kind: 'instant'; instant: UnixSeconds }
  | { kind: 'systemTime'; sinceDeviceStart: Seconds };
```

`packages/domain`'s `time.ts` asks for exactly this, and `timestamp-epoch-boundary.fit` is the
fixture that pins it.

### Using the encoder

```ts
import { decodeFitActivity, encodeFitActivity } from '@onyourleft/fit';

const { activity } = decodeFitActivity(bytes);
const { bytes: written, faults } = encodeFitActivity(activity);
```

`FitActivity` satisfies `FitEncodeInput` structurally, so `encode(decode(x))` needs no adapter —
which is what makes the corpus round trip a test of the encoder rather than a test of a mapping
written to make it pass. Every collection is optional, so a ride recorded on a trainer is
`{ records, laps, sessions, summary }` and nothing else.

`faults` is every field of the input that could not be carried into the bytes, each naming the global
message number and field number it came from. A caller that ignores them still gets its bytes —
`missing-file-id` is the one fault that is about the file rather than about a field in it, and it is
the one a caller that ignores faults ships a non-conformant file on.

| Fault | When |
|---|---|
| `nothing-to-encode` | the activity carries no messages at all, so the file is a header and a checksum |
| `missing-file-id` | the activity carries no `file_id`, so the file has no file type in it. The protocol requires a `file_id` and requires it **first** — it is what a reader dispatching on file type reads before anything else. The rest of the file is written all the same, and a lenient reader will take it; a strict one is entitled not to |
| `value-not-representable` | a value no base type in this profile subset can hold, or one `@onyourleft/domain` rejects. **The one value is written as a gap; the channel is kept** |
| `instant-not-representable` | an instant before the 1989 epoch or past `uint32`. Dropped, never wrapped |
| `instant-reads-back-as-system-time` | an instant whose FIT `date_time` falls in the range reserved for "seconds since the device powered on" — before 1998-07-03T21:24:15Z. Written anyway, because the format offers no alternative, and reported |

`too-many-message-types` is the only **thrown** `FitEncodeError`: an activity needing more than the
sixteen local message types a FIT file can bind at once has no file to write. Nothing this profile
subset produces reaches it.

#### What the encoder decides that the caller does not

- **A channel no record carries is not declared at all**, so an indoor ride's record definition has
  no `position_lat` field rather than a channel of invalid markers, and certainly not one of zeros.
- **A record missing a channel other records carry gets that base type's invalid marker.** Never a
  zero: "the strap was not reporting" and "the rider produced no watts" are different facts and both
  average plausibly. **The marker fills the field's whole declared width**, one element at a time —
  a sixteen-byte `developer_data_id.application_id` that a message does not carry is sixteen bytes
  of `0xFF`, not four. A data message has no delimiters, so a field written at the wrong width moves
  every field and every record after it; the encoder reports `faults: []` and the decoder reports
  `truncated-record`. ⚠️ **The corpus cannot see this and a round trip through it stays green**:
  `developer-fields.fit` carries the same two-byte field on all thirty of its records, and two is
  one of the three widths a base-type-driven writer gets right by accident. It is covered in
  `src/encode/container.test.ts` and `src/encode/activity.test.ts` instead, at widths 1, 2, 3, 4, 5,
  8 and 16.
- **A channel is widened when its values do not fit its natural base type.** `heart-rate-16-bit.fit`
  carries 260–310 bpm in a `uint16`, which is legal, and an encoder that always wrote a `uint8` would
  turn 260 into 4. A value that is *equal* to a base type's invalid marker — 255 bpm in a `uint8` —
  counts as not fitting, because every reader would read it as a gap.
- **The natural width is a floor, never a ceiling.** `manufacturer` is written as a `uint16` even
  when it would fit a byte. Squeezing it is a gratuitous way to find out which third-party readers
  read the definition message properly.

---

## 3. Where the FIT numbers came from — ADR 0006 R2

R2 requires the provenance of every profile number to be recorded per message, naming the source and
the date. This record is **independent of the one in
[`fixtures/README.md`](fixtures/README.md)**, which was compiled for #29. That is deliberate:
`fixtures/README.md` §5 asks #30 to re-verify rather than inherit, *"so that a disagreement is
visible rather than shared"*, and
[`tools/fixture-corpus/decode-corpus.test.ts`](tools/fixture-corpus/decode-corpus.test.ts) asserts the
two tables agree. If they ever disagree, that test says so.

### Sources

| Source | What was taken from it | Read |
| --- | --- | --- |
| Garmin's public FIT protocol documentation, `developer.garmin.com/fit/articles/fit-protocol/fit_protocol.html` | The container: file header layout, record header bits including the compressed timestamp header, definition message layout, the base type table, the CRC description | 2026-09-04 |
| `fitfileeditor.com/skill` — an independent format reference | Corroboration of all of the above, including the developer field section of a definition message; the global message numbers 0, 18, 19, 20, 21, 23, 34, 132 | 2026-09-04 |
| `pinns.co.uk/osm/fit-for-dummies.html` — an independent write-up | Corroboration of the `record` message field numbers, read from an annotated hex dump | 2026-09-04 |
| The `blog.studioblueplanet.net` write-up of an independent FIT reader | Corroboration of the header, the definition/data record split and the local message type range | 2026-09-04 |
| The #29 fixture corpus in [`fixtures/`](fixtures) — files this project generated and lawfully holds, which ADR 0006 R2 names as a permitted source | The field definition numbers of `lap`, `session`, `activity`, `device_info`, `developer_data_id`, `field_description` and `hr`, and the global message numbers 206 and 207 | 2026-09-04 |
| ExifTool's Garmin FIT tag reference, `exiftool.org/TagNames/Garmin.html` — an independent format reference | #2740: the global message numbers `course` 31 and `course_point` 32; `course.sport` 4 and `course.name` 5; `course_point` fields 1–6; `file_id.type` 6 for a course; `course_point.type` 0–25 | 2026-12-09 |
| The published TCX v2 schema, `www8.garmin.com/xmlschemas/TrainingCenterDatabasev2.xsd` | #2740: `Course_t`, `CoursePoint_t` and the sixteen values of `CoursePointType_t`, which are FIT's `course_point.type` 0–15 in the same order | 2026-12-09 |
| The CRC catalogue's published parameters for CRC-16/ARC | The polynomial, and the check value `0xBB3D` over `123456789` that pins this implementation | 2026-09-04 |

**No number was taken from a Garmin SDK artefact, from `Profile.xlsx`, or from GPL/AGPL prior-art
source.** Reading prior art to check a protocol detail is permitted by `docs/agents/scope-and-ip.md` §6; copying from
it is not, and nothing was copied. That includes the sixteen-entry CRC nibble table the public
documentation presents inside a C routine: the routine is expression, so `src/decode/crc.ts` works its
own table out from the polynomial instead, and `crc.test.ts` regenerates the nibble table from the same
polynomial and asserts the two agree.

> ⚠️ **Two of the numbers below rest on the corpus alone**, and that is stated rather than hidden.
> `field_description` = 206 and `developer_data_id` = 207 were not found on any of the independent
> web sources read for this work. They are recorded here because the corpus is a permitted R2 source
> and because they are checked by a passing decode of `developer-fields.fit`; a reader who finds a
> published table disagreeing with them should treat that table as the better evidence.

### Container

| Element | Value | Source |
| --- | --- | --- |
| File header size | 14 bytes; 12 is the legacy form and is read | protocol documentation, corroborated |
| Header layout | `size(1) protocolVersion(1) profileVersion(2) dataSize(4) ".FIT"(4) [headerCrc(2)]` | protocol documentation, corroborated |
| Header CRC | over bytes 0..11; a stored `0` means the writer did not compute one | protocol documentation |
| Normal record header | bit 7 clear; bit 6 definition/data, bit 5 developer data, bits 0–3 local message type | protocol documentation, corroborated |
| Compressed timestamp header | bit 7 set; bits 5–6 local message type (0–3), bits 0–4 a time offset in seconds relative to the most recent full timestamp, rolling over every 32 s | protocol documentation, corroborated |
| Definition message | `reserved(1) architecture(1) globalMessageNumber(2) fieldCount(1)` then `number(1) size(1) baseType(1)` per field; then, if the developer flag is set, `developerFieldCount(1)` and `number(1) size(1) developerDataIndex(1)` per developer field | protocol documentation, corroborated |
| Architecture | `0` little-endian, `1` big-endian, and it governs the definition's own `globalMessageNumber` as well as its data | protocol documentation, corroborated |
| Base type byte | low five bits the type number, bit 7 set when the type is endian-sensitive | protocol documentation, corroborated |
| File CRC | the last two bytes, little-endian, over every preceding byte | protocol documentation, corroborated |
| CRC algorithm | CRC-16/ARC: reflected polynomial `0xA001`, initial value `0x0000`, no final XOR | CRC catalogue; check value asserted in `crc.test.ts` |

`profileVersion` carries **no meaning for this decoder** and is deliberately given none. The corpus
stamps its own constant into it so that it does not claim to be a Garmin SDK version, which under R2
would be a record of a rule violation rather than a fact.

### Base types

| Number | Name | Size | Invalid marker |
| ---: | --- | ---: | --- |
| 0 | `enum` | 1 | `0xFF` |
| 1 | `sint8` | 1 | `0x7F` |
| 2 | `uint8` | 1 | `0xFF` |
| 3 | `sint16` | 2 | `0x7FFF` |
| 4 | `uint16` | 2 | `0xFFFF` |
| 5 | `sint32` | 4 | `0x7FFFFFFF` |
| 6 | `uint32` | 4 | `0xFFFFFFFF` |
| 7 | `string` | 1 per element | `0x00` — a NUL-terminated, NUL-padded field |
| 8 | `float32` | 4 | `NaN` |
| 9 | `float64` | 8 | `NaN` |
| 10 | `uint8z` | 1 | `0x00` |
| 11 | `uint16z` | 2 | `0x0000` |
| 12 | `uint32z` | 4 | `0x00000000` |
| 13 | `byte` | 1 per element | every byte `0xFF` |

Source: the protocol documentation's base type table, corroborated against `fitfileeditor.com/skill`,
both read 2026-09-04.

### Global message numbers

| Message | Number | Source |
| --- | ---: | --- |
| `file_id` | 0 | protocol documentation, corroborated by two independent references |
| `session` | 18 | independent format reference |
| `lap` | 19 | independent format reference |
| `record` | 20 | protocol documentation, corroborated by two independent references |
| `event` | 21 | independent format reference, corroborated by the hex-dump write-up |
| `device_info` | 23 | independent format reference |
| `course` | 31 | ExifTool's tag reference (#2740) |
| `course_point` | 32 | ExifTool's tag reference (#2740) |
| `activity` | 34 | independent format reference |
| `hr` | 132 | independent format reference |
| `field_description` | 206 | the #29 corpus **only** — see the warning above |
| `developer_data_id` | 207 | the #29 corpus **only** — see the warning above |

### Field definition numbers

`timestamp` is 253 and `message_index` is 254 in every message that carries them; both are reserved
across the profile rather than assigned per message.

| Message | Field → number | Source |
| --- | --- | --- |
| `file_id` | `type` 0, `manufacturer` 1, `product` 2, `serial_number` 3, `time_created` 4 | independent format reference |
| `record` | `position_lat` 0, `position_long` 1, `altitude` 2, `heart_rate` 3, `cadence` 4, `distance` 5, `speed` 6, `power` 7, `temperature` 13 | hex-dump write-up, corroborated by the independent format reference |
| `event` | `event` 0, `event_type` 1, `data` 3 | the #29 corpus |
| `lap` | `start_time` 2, `total_elapsed_time` 7, `total_timer_time` 8, `total_distance` 9 | independent format reference (names), the #29 corpus (numbers) |
| `session` | `start_time` 2, `sport` 5, `total_elapsed_time` 7, `total_timer_time` 8, `total_distance` 9, `num_laps` 26 | independent format reference (names), the #29 corpus (numbers) |
| `activity` | `total_timer_time` 0, `num_sessions` 1, `type` 2, `event` 3, `event_type` 4, `local_timestamp` 5 | independent format reference (names), the #29 corpus (numbers) |
| `device_info` | `device_index` 0, `manufacturer` 2, `serial_number` 3, `product` 4, `software_version` 5 | the #29 corpus |
| `developer_data_id` | `application_id` 1, `manufacturer_id` 2, `developer_data_index` 3, `application_version` 4 | the #29 corpus |
| `field_description` | `developer_data_index` 0, `field_definition_number` 1, `fit_base_type_id` 2, `field_name` 3, `units` 8 | the #29 corpus |
| `hr` | `event_timestamp` 9 | the #29 corpus |
| `course` | `sport` 4 (#2738), `name` 5 | ExifTool's tag reference (#2740) |
| `course_point` | `timestamp` 1, `position_lat` 2, `position_long` 3, `distance` 4, `type` 5, `name` 6 | ExifTool's tag reference (#2740) |

### Scales, offsets and enumerated values

| Element | Value | Where it is applied |
| --- | --- | --- |
| `record.distance`, `lap`/`session.total_distance` | centimetres | `SCALE.distance` = 100 |
| `record.speed` | millimetres per second | `SCALE.speed` = 1000 |
| `lap`/`session`/`activity` durations | milliseconds | `SCALE.time` = 1000 |
| `record.altitude` | `uint16`, scale 5, offset 500 m | **`@onyourleft/domain`'s `fitAltitudeToMetres`**, not re-derived here |
| `position_lat`, `position_long` | semicircles, `sint32` | **`@onyourleft/domain`'s `semicirclesToPosition`**, not re-derived here |
| `date_time` | seconds since 1989-12-31T00:00:00Z | **`@onyourleft/domain`'s `fitTimestampToUnixSeconds`**, not re-derived here |
| `file_id.type` = 4 | an activity file | `FILE_TYPE_ACTIVITY` |
| `file_id.type` = 6 | a course file | `FILE_TYPE_COURSE` |
| `course_point.type` = 0–15 | generic, summit, valley, water, food, danger, left, right, straight, first aid, 4th to 1st category, hors category, sprint — TCX's `CoursePointType_t` in the same order; 16 and above (forks, slight and sharp turns, U-turn, segment ends) are read as generic | `src/route/course-point.ts` |
| `session.sport` = 2 | cycling | `SPORT_CYCLING` |
| `event.event` = 0 | the recording timer | `EVENT_TIMER` |
| `event.event_type` = 0 / 1 | timer started / stopped | `EVENT_TYPE_START` / `EVENT_TYPE_STOP` |

`hr.event_timestamp` is deliberately **not** scaled by its 1/1024 s tick rate. It is a free-running
counter, `event-timestamp-1024-wrap.fit` walks it across its rollover twice, and dividing a wrapped
counter by its tick rate destroys the modulus `unsignedCounterDelta` needs.

---

## 4. Only the subset is supported

ADR 0006: *"A narrow profile means files containing messages outside it decode with those messages
skipped, not with an error."* A global message number this profile does not name is counted in
`activity.skippedGlobalMessages` and dropped, so "the profile is too narrow for this file" is
something a reviewer can see rather than something that shows up as missing data.

**The profile grows by pull request, not by regeneration.** There is no code-generation step to rerun
when a message is added. Adding one is a deliberate change with a provenance line in section 3, which
is slower and is the point.

### Known gaps, named so nobody assumes they are covered

- **64-bit base types** (`sint64`, `uint64`, `uint64z`). A field declaring one keeps its bytes and has
  no numeric value; nothing desynchronises, because the definition message gave its size. Nothing in
  this profile subset uses one.
- **Arrays of a numeric base type.** A field whose declared size is a multiple of its base type's
  width keeps its bytes and has no scalar value, rather than silently becoming its first element.
- **A record with one coordinate and not the other** is reported as an `invalid-field-value` fault and
  the position is dropped. `GeographicPosition` is a pair by construction, and pairing the survivor
  with a zero is the bug the indoor fixture exists to prevent.
- **Accumulated fields and component expansion.** FIT can express a field as bit-packed components of
  another. Nothing in this profile subset does, and the decoder does not implement it.
- **Chained files.** A FIT file may be followed immediately by another complete FIT file. Bytes after
  the first file's trailing CRC are ignored rather than decoded as a second activity.
- **`hr.event_timestamp` above 65535.** The decoder reads the field through
  `@onyourleft/domain`'s `eventTicks`, which is a **`uint16`** counter reading and rejects anything
  above 65535. Real FIT declares the field as a `uint32` ticking at 1024 Hz, so a file whose `hr`
  messages run past **≈ 64 seconds** carries values the reading rejects: those messages get an
  `invalid-field-value` fault and lose that one field, while every other field of the message — and
  the whole rest of the ride — decodes. This is a real interoperability limit against real head
  units, not a theoretical one, and it is why `event-timestamp-1024-wrap.fit` walks a `uint16`
  counter rather than a `uint32` one. Widening it means widening the domain quantity and the
  `unsignedCounterDelta` modulus with it, which is a change to a merged package and belongs in its
  own issue. Tested at `src/decode/activity.test.ts` — *"drops an hr event timestamp wider than the
  uint16 counter it is read as"*.

The encoder's own gaps, which are not the same list:

- **It never writes a compressed timestamp header.** The decoder reads them, because real files use
  them; the encoder writes an ordinary `timestamp` field on every message. A compressed header saves
  three bytes per record and costs a class of bug — a five-bit offset relative to the most recent
  full timestamp — that no reader can diagnose from the outside.
- **It never rebinds a local message type.** Sixteen distinct message shapes is the limit and
  exceeding it is `too-many-message-types` rather than a silent rebinding, which would make every
  earlier definition unreadable to a streaming reader.
- **It writes little-endian only.** The decoder reads either order; a writer has no reason to offer
  a choice.
- **A developer field is carried verbatim** — its bytes, its size and its application index, exactly
  as the decoder found them. Nothing is re-derived from a `field_description` the encoder may never
  have been given. A `record` and, since #1320, a `lap` carry them, decoded and encoded alike;
  `apps/web` marks which of its own splits are laps with one of its own (`transfer/fit-lap-mark.ts`),
  which takes no number from the profile.

---

## 5. The fixture corpus

[`fixtures/README.md`](fixtures/README.md) is the reference: what each file is for, why no real
person's ride is ever a fixture (ADR 0004 decision G), and the byte-stability and region guards.

The decoder is tested against the **committed** corpus in
[`tools/fixture-corpus/decode-corpus.test.ts`](tools/fixture-corpus/decode-corpus.test.ts), field by
field, with expectations computed from the generator's ride model rather than from the decoder. That
file lives under `tools/` because it reads files off disk and `src/` is compiled with no platform
surface at all — the decoder it exercises has no such dependency; the harness around it does.

### The corpus is also fuzz seed material

[`tools/fuzz/`](tools/fuzz/) mutates the committed corpus and requires the FIT decoder and the
GPX/TCX readers to survive it — #128. It runs inside `pnpm run test`, but ⚠️ **since #866 not in
the required CI job**: CI runs it in the nightly workflow (`pnpm run test:uninstrumented`), which
cannot block a merge. **A pull request that touches the FIT decoder or the GPX/TCX readers runs
`pnpm run test:uninstrumented` locally before it is opened**, and re-runs the M16 mutation in
`src/decode/container.ts` — otherwise a regression the fuzz exists to catch is found the morning
after it merges.

- **Seeded, not random.** Every case is a pure function of `FUZZ_SEED` in
  [`decode-fuzz.test.ts`](tools/fuzz/decode-fuzz.test.ts), the committed corpus and a stated budget.
  A failure prints the seed, the case index, the mutation kind, the seed file and the byte offset,
  which is the whole reproduction.
- **Two things it asserts beyond "it did not crash."** No message may report bytes from outside the
  data section the header declared, and no decode may produce more output than the input could
  encode. The first is what catches a missing record-length check: `subarray` clamps rather than
  throwing, so a bounds bug in this decoder has no exception to watch for.
- **Three more on the GPX/TCX arm, added by
  [#149](https://github.com/openzigs/onyourleft/issues/149).** That arm watched the error type and
  nothing else, and #149 proved what that was worth: removing the element-nesting-depth guard from
  `src/xml/parse.ts` left the suite at 8 passed of 8. The reasoning above transfers verbatim, so the
  arm now also asserts that a `<!DOCTYPE` was refused **at or before** the declaration rather than
  somewhere after it; that a document the reader *accepted* did not nest past `MAXIMUM_DEPTH`; and
  that no more track points, laps, faults, elements or **characters of text** came out than the
  document had characters to encode. The last of those is entity expansion stated as arithmetic:
  every escape this parser resolves contracts, so a reader that emitted more than it was handed
  grew it from somewhere.
- **The corpus had to grow for two of those to mean anything.** `deep-nesting.gpx` and
  `deep-nesting.tcx` are committed fixtures because the fuzz cannot invent the attack: its cases are
  byte substitutions and truncations, and no run of single-byte edits on a nominal file produces
  three hundred levels of nesting.
- **It repairs the checksums on half the mutations, deliberately.** A FIT file's trailing CRC is
  verified before any record is read, so a fuzzer that does not recompute it tests `bad-file-crc`
  tens of thousands of times and never reaches the record loop at all.
- **The harness is itself tested** in [`harness.test.ts`](tools/fuzz/harness.test.ts): each
  invariant is run against input that violates it and required to go red, the same discipline
  `@onyourleft/store/testing` uses for the round-trip harness.

## 6. Commands

```bash
pnpm --filter @onyourleft/fit run test        # run once; never `vitest` on its own
pnpm --filter @onyourleft/fit run typecheck   # both programs: the package, and src/ alone
pnpm --filter @onyourleft/fit run fixtures:generate
```

---

## 7. GPX and TCX — #32

### `<trk>` and `<rte>`, and which one wins — #89

GPX has two ways to carry an ordered list of places. `<trk>`/`<trkseg>`/`<trkpt>` is where a device
writes a ride it recorded; `<rte>`/`<rtept>` is where a planner writes a ride somebody intends to
do. They differ in what they may carry — an `<rtept>` has no time and no sensor extensions — and not
in shape, so `decodeGpx` reads both and both become laps.

⚠️ **A `<trk>` wins outright: `<rte>` points are used only when the document has no track at all.**
Route planners routinely export both, describing the same line twice at different densities, and
concatenating them would double the ride and put a teleport in the middle of it. `src/route/` relies
on this rule to import a planned route from a file whose other half is a coarse summary of it.

`src/route/gpx-route.ts` is the composition — this decoder, then `@onyourleft/domain`'s
`routeProfile` — and it is deliberately the only new reader #89 added. #89's own words: *"reuse it,
do not write a second parser"*, and the reason is more than duplication: `src/xml/parse.ts` is where
this program refuses a `<!DOCTYPE`, and a route importer with its own reader would be a second front
door with no lock on it. `src/route/gpx-route.test.ts` asserts the DOCTYPE refusal through the route
entry point for exactly that reason.

### TCX and FIT courses — #2740

`decodeTcxRoute` and `decodeFitRoute` return the same `DecodedRoute` as `decodeGpxRoute`, plus the
file's **course points** (`coursePoints`, empty for GPX). Both also read a recorded ride's file.

- **TCX** is read by the same `parseXml`, so the DOCTYPE refusal covers it with no code of its own.
  It is not `decodeTcx`: a `<Course>` keeps its points in a `<Track>` beside its `<Lap>`, not inside
  it. Only the first `<Course>` (or `<Activity>`) is read, rather than joining two routes with a
  straight line.
- **FIT** streams through `streamFitContainer`. ⚠️ **A damaged file is refused, not imported
  short** (`truncated-file`, `truncated-record`, `missing-file-crc`, `undefined-local-message-type`),
  which is the opposite of `decodeFitActivity`: a ride cut short is still a ride, but a route cut
  short is a road that ends with nothing to say so.
- The six fixtures in `src/route/fixtures/` (a valid course in each format, an XXE and a
  billion-laughs TCX, a truncated and a lying-header FIT) are written by
  `pnpm --filter @onyourleft/fit run route-fixtures:generate`, all inside `NULL-ISLAND`, and
  `tools/route-fixtures/course-fixtures.test.ts` holds the committed bytes to a fresh generation.


### The schema versions this package targets

#32's last acceptance criterion is that these are pinned here rather than inferred from the code.

| What | Namespace / version | Read | Written |
| --- | --- | :---: | :---: |
| **GPX 1.1** | `http://www.topografix.com/GPX/1/1` | yes | yes |
| GPX 1.0 | `http://www.topografix.com/GPX/1/0` | as far as `trk`/`trkseg`/`trkpt` allows | **no** |
| Garmin `TrackPointExtension` v1 | `http://www.garmin.com/xmlschemas/TrackPointExtension/v1` | yes | no |
| Garmin `TrackPointExtension` v2 | `http://www.garmin.com/xmlschemas/TrackPointExtension/v2` | yes | yes |
| Garmin `PowerExtension` v1 | `http://www.garmin.com/xmlschemas/PowerExtension/v1` | yes | yes |
| **TCX v2** | `http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2` | yes | yes |
| Garmin `ActivityExtension` v2 (`TPX`) | `http://www.garmin.com/xmlschemas/ActivityExtension/v2` | yes | yes |

**Extensions are recognised by local element name, case-insensitively, and only inside an
`<extensions>` / `<Extensions>` subtree.** Matching on namespace URI alone would be correct and
would drop most real files: Garmin has two `TrackPointExtension` versions in the wild, and Strava,
Wahoo, Hammerhead and Zwift each write their own. Power alone appears as `PowerInWatts`, `power` and
`Watts`. The scoping to an extensions subtree is what keeps that from being reckless — a `<name>`
element elsewhere in the document is not a channel.

### What each format cannot carry

Round-trip is *"semantically equal for every channel the format can represent, with the lossy
channels documented explicitly"*. This is that list, and `gpx.test.ts` and `tcx.test.ts` assert each
line rather than only describing it.

| Channel | GPX 1.1 | TCX v2 |
| --- | :---: | :---: |
| position, altitude, time | yes | yes |
| heart rate, cadence | `gpxtpx` | native |
| power | `gpxpx:PowerInWatts` | `ns3:TPX/Watts` |
| speed | `gpxtpx:speed` | `ns3:TPX/Speed` |
| temperature | `gpxtpx:atemp` | **lost** — no element in TCX v2 or `ActivityExtension` |
| per-point distance | **lost** — no element in GPX 1.1 or any extension written here | native |
| lap `totalElapsedTime`, `totalDistance` | **lost** — GPX has no lap | native |
| lap average and highest heart rate, average cadence (#1321) | **lost** — GPX has no lap | native |
| lap average and highest power (#1321) | **lost** | `ns3:LX/AvgWatts`, `MaxWatts` |
| lap `calories` (#2435) | **lost** | `Calories`, in whole kcal; **an absent one is omitted**, though the schema requires the element, rather than written as a false `0` |
| lap `intensity`, `triggerMethod` (#1321) | **lost** | native; **an absent one is written `Active` / `Manual`**, because both elements are required |
| activity name | `<trk><name>` | **lost** — `<Notes>` is a rider's note, not a title |
| lap boundaries | one `<trkseg>` per lap; the count survives | native |
| sport | `<type>`, free text, passed through | `Sport`, mapped onto `Biking` / `Running` / `Other`; **an absent sport becomes `Other`, not absent** |
| activity start | `<metadata><time>`; **derived from the first point when absent** | `<Id>`; derived the same way |
| lap start | **lost** — GPX has no per-segment time, so the first point's timestamp comes back | `Lap@StartTime`, native; derived from the first point only when absent |

A GPX lap is a `<trkseg>`, which is the nearest thing the format has. A ride imported from TCX and
exported as GPX keeps its points, its segments and every channel with an extension; it loses each
lap's totals because there is nowhere to put them.

⚠️ **The last three rows are things the exporter *supplies*, not channels it drops**, and they are
the reason `withoutGpxLossyChannels` and `withoutTcxLossyChannels` apply those derivations rather
than only stripping channels. A normaliser that described a tidier export than the encoder performs
would turn every round-trip test into a test of the fixture — which is what happened while
`sampleActivity()` set every start time to exactly the value the derivation produces, and while the
TCX normaliser mapped an absent sport to absent and the encoder beside it wrote `Sport="Other"`.

### Timestamps

Both formats carry absolute instants and nothing else, so `TrackPoint.timestamp` is a `UnixSeconds`
rather than the FIT decoder's `{ instant } | { systemTime }` union — XML has no way to write "seconds
since the device powered on" and no file does.

ISO 8601 is parsed and written by hand rather than through `new Date(text)`, because ECMAScript
leaves parsing outside its own Date Time String Format implementation-defined and these files arrive
hand-edited. **A timestamp with no zone designator is refused, not assumed to be UTC and not read as
local time** — the same file would otherwise import as a different ride depending on where the rider
is sitting. Fractional seconds are truncated toward the past, never rounded; rounding moves a sample
past the next one. Everything is written as `YYYY-MM-DDTHH:MM:SSZ`, always UTC: a local time with an
offset would round-trip equally well and would put the rider's approximate longitude into a file they
may have exported precisely to share without it.

### XML is a security boundary, and the defence is the grammar

`SECURITY.md` names **XXE in GPX and TCX specifically**. This package parses XML with its own reader
([`src/xml/parse.ts`](src/xml/parse.ts)) rather than a dependency, for three reasons in this order:
`src/` has no platform surface so `DOMParser` is a compile error; a parser dependency under
`packages/` is a licence question before it is a technical one (docs/agents/licence-boundary.md §3, and MPL/EPL/BlueOak are
unruled until #24); and the subset needed is small enough that the FIT decoder's precedent —
depending on nothing — applies.

The defence is **two independent layers**, because one control is a single edit away from being none:

1. **A `<!DOCTYPE` is a fatal error before its contents are read.** A DTD is the only place an XML
   document can declare an entity, so this closes external entity resolution *and* billion-laughs
   entity expansion at the same point and by the same rule. It is a property of the grammar, not a
   parser setting that can be re-enabled.
2. **The only entity references resolved at all are the five XML predefines and numeric character
   references.** `&xxe;` in a document with no DOCTYPE is `unknown-entity` — never a silent empty
   string and never a passthrough.

Plus a nesting depth limit of 256, against a document built out of ten megabytes of `<a>`. That
third defence had **no fixture and no test that could see it removed** until
[#149](https://github.com/openzigs/onyourleft/issues/149): deleting the check throws nothing at all,
because the parser is iterative and simply accepts the document. `deep-nesting.gpx` and
`deep-nesting.tcx` are the fixtures, and the fuzz invariant that a document the reader *accepted* did
not nest past `MAXIMUM_DEPTH` is what turns their deletion red.

**A character XML 1.0 forbids is refused on the way in and dropped on the way out.** A `&#1;` is
`bad-character-reference`, and `escapeXmlText` removes any C0 control other than tab, line feed and
carriage return, along with unpaired surrogates and `U+FFFE`/`U+FFFF`. Both halves at once,
deliberately: this package accepted `&#1;` on import and wrote the character back out raw, so a
control character round-tripped through a codec that agreed with itself and produced a document expat
rejects. **A leniency shared by both ends of a codec is invisible to a round-trip test**, which is
why `write.test.ts` pins the writer's character class to the parser's `isXmlCharacter` rather than
trusting the two to stay in step.

Asserted against the **committed** hostile fixtures in
[`tools/fixture-corpus/xml-corpus.test.ts`](tools/fixture-corpus/xml-corpus.test.ts):
`xxe-external-entity.gpx`, `xxe-external-entity.tcx`, `billion-laughs.gpx`, `deep-nesting.gpx` and
`deep-nesting.tcx`. Deleting any layer turns those tests red, which is what makes this paragraph a
description of behaviour rather than a claim about intent.

⚠️ **Layer 1 and layer 2 hide each other from an error-type check, and that is why the fuzz watches
the offset.** Make the parser *skip* a DOCTYPE instead of refusing it and `billion-laughs.gpx` is
still refused — layer 2 catches `&lol6;` — with the same error type, at a different place. #149's
`assertDoctypeRefusedBeforeItsContents` is what notices the difference.

**Nothing under `src/xml` reads a file, opens a socket or resolves a URI.** It cannot: `src/`
compiles with `lib: ["ES2024"]` and `types: []`.

### Errors

`ActivityXmlError` carries a `code` and a **character offset**, and splits the same way the FIT
decoder's does. Structural problems — not well-formed, a DOCTYPE, a truncation, the wrong root
element — are **thrown**, because there is no partial answer to give and offering one for a DOCTYPE
is the vulnerability. A single unreadable value inside an otherwise readable document — a latitude
that is not a number, a timestamp with no zone, a heart rate `@onyourleft/domain` rejects — is a
**collected fault**, the point is dropped, and the rest of the ride survives.

A message never carries the value that caused it (ADR 0004 decision D). That matters more here than
in the FIT decoder: an XML parse error naturally wants to quote the offending text, and the offending
text in a GPX file is very often a coordinate.

The reader's limits are constants of this package: a document of at most `MAXIMUM_XML_DOCUMENT_BYTES`
(128 MiB, which holds a 48-hour ride at a point a second as either format; a longer one is
`document-too-large`, thrown before any of it is read), elements nested at
most `MAXIMUM_DEPTH` deep, and at most `MAXIMUM_ATTRIBUTES` (256) attributes on one start tag
(`attribute-limit-exceeded`, thrown). A decoded activity lists at most `MAXIMUM_XML_LAPS` (100 000)
laps, a GPX `<trkseg>` or `<rte>` being one: past that the points of later laps join the last lap
listed, none is lost, and one `too-many-laps` fault is collected.

GPX, TCX and a FIT file read as a route are all held to `MAXIMUM_POINTS` (1 500 000): one more is
`too-many-points`, thrown at the point past the limit before it is made. `src/point-limit.ts` says how
the number was chosen, and that no ride or route the other limits admit reaches it. A TCX or FIT
route's course points count with its line's.

A decoder keeps at most `MAXIMUM_FAULTS_PER_CODE` (1 000) faults of each code, the first ones, and
past that it drops a bad value without making a fault, or an error of any kind, for it.

`gpxRouteOutline` reads how long the line of a GPX route is, and whether `decodeGpxRoute` could build
a profile from it: from the points that would, with no profile built, no point kept and no fault
collected. It throws for a document that is not well-formed GPX, as `decodeGpxRoute` does.

## 8. Route export — #74, and the four questions it asks

`src/route/` holds both directions now: `decodeGpxRoute` (#89) reads a planner's file into a
profile, and `encodeGpxRoute` / `encodeTcxRoute` (#74) write a profile back out as a file a head
unit can load. #74 asks four things to be **stated rather than assumed**, and this is where they are
stated.

### What is exported is the profile grid, not the imported file

A `RouteRecord` stores a `RouteProfile` and nothing else, so by the time a route can be exported the
original sampling is gone. What goes out is the ~10 m grid with **despiked** elevations. A
200-point planner file comes back as a 500-point line following the same ground more evenly, and a
file with one bad elevation reading comes back without it. It is not a copy of the input.

### GPX gets a `<trk>`, not a `<rte>`

`<rte>` is *"an ordered list of waypoints leading to a destination"* — turn cues, which a device may
route between however it likes. A route here is several hundred to several thousand grid points;
handed those as `<rtept>`, a head unit that re-routes gives the rider **a different ride under the
name of the one they loaded**. `<trk>` is the least interpretable thing the format offers, which is
what you want when you cannot test the device.

⚠️ **Whether a given head unit prefers `<rte>` is unverified.** See the next heading.

### FIT course export — #2738

> *"Can this project write a FIT Course file? … Treat FIT course export as unproven."* (#74)

**It can, since #2738:** `encodeFitRoute` (`src/route/fit-course.ts`) writes `file_id` (type course),
`course` (sport cycling, the name), one `record` per grid sample (position, altitude, distance) and
one `course_point` per course point (position, distance along the route, type, name). The two
reasons #74 gave for not attempting it are settled:

1. **ADR 0006 R2.** The course message set is now read from public sources and recorded in §3
   (ExifTool's tag reference and the TCX v2 schema, 2026-12-09). No Garmin FIT SDK source was read.
2. **`fit-file-parser` does read course files.** `tools/route-fixtures/fit-course.test.ts` has the
   pinned devDependency read an exported course: the type is course, the sport is cycling, every record
   is there, and the course points come back in order with their kinds.

It writes **no timestamps, no lap and no timer events**. A route happened to nobody, and whether a
device needs a lap is a hardware question. **Course points are capped at `COURSE_POINT_LIMIT` (200)**
by `capCoursePoints` in `course.ts`: the first 200 in route order are kept and the rest are dropped
with a `course-points-truncated` fault. That is the cycling-device figure from Garmin's reported
behaviour, and the rule every course exporter applies (GPX and TCX write course points from #2739).
FIT has no free-text field, so the OSM notice cannot travel in the file. That is reported as
`fit-attribution-has-no-field`. ⚠️ **Loading the file on a real head unit is #138 and the device
list (#733).** The export screen (`apps/web/src/routes/export.ts`) does not offer FIT yet; that
wiring is #2739.

### What is undischarged, and what would settle it

| #74 criterion | Status |
|---|---|
| loads on a real head unit, with device, firmware and date recorded | ⚠️ **undischarged.** No device here, and the vendors' documentation was not reachable from this environment. Somebody with an Edge or an ELEMNT loads a file and records what happened. This is also what settles `<trk>` versus `<rte>` |
| round trip within a stated tolerance | ✅ derived from the write precision and measured — `course.test.ts` §`TOLERANCE` |
| a real serialiser, hostile names intact | ✅ the same `XmlWriter` `encodeGpx` uses, which has **no "known safe" path** |
| a freehand leg exports without claiming it is a road | ⚠️ **it does not survive, and neither format has a field for it.** GPX and TCX both describe a line and nothing about how it was chosen. This program has no such flag either: [#71](https://github.com/openzigs/onyourleft/issues/71)'s drawing canvas does not exist, so no route here currently *has* a freehand leg to lose. When it does, the distinction is a `RouteProfile` field and an extension element, and it is a decision, not a mapping |
| works entirely offline | ✅ by construction — nothing in this path can name a network global |
| a long route exports without exhausting memory | ✅ **302 km, 30 226 grid samples, GPX 2.58 MB and TCX 7.57 MB, both written in about 360 ms** (2026-09-08, Node 24). TCX is roughly three times the size for the same route. **It does not simplify** — see `course.ts`, and `courseSampleCount` is what a caller warns from |
| ODbL attribution in the file's own metadata | ✅ GPX `<metadata><copyright>` with the licence URL; TCX has no metadata element, so it goes in the Course's `Notes`, the only free-text field the format has. ⚠️ **On by default, which over-attributes on purpose** — a `RouteProfile` records no provenance, and crediting a project that did not contribute is a smaller harm than breaching a share-alike licence. The fix is a provenance field, and [#70](https://github.com/openzigs/onyourleft/issues/70) is the issue that should add it |
