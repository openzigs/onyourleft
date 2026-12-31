# What the coverage report covers

Part of the agent instructions. The root [`CLAUDE.md`](../../CLAUDE.md) is the index; this file
carries the part of §5 on the coverage report's scope, moved out of it verbatim on 2026-10-05 so that it is read when it is needed
rather than loaded into every session. **Read it when you touch the coverage configuration, read a coverage figure, or wonder why a file reads as untested.**

It has the same authority as the root file. Where the text below says "this file" or
"CLAUDE.md", it means the root index and the files under `docs/agents/` together; a bare
"§4c" is found through the topic map in the root.

---

## 5. The quality gate: what the coverage report covers

**What the report covers**, decided in [#110](https://github.com/openzigs/onyourleft/issues/110) and
recorded in `vitest.config.ts` beside the patterns: `packages/*/src/**`, `packages/*/*/src/**` (the
adapter directories that need a platform library — `packages/sensors/web-bluetooth/src` today) and
`apps/*/src/**`. The `packages/fit/tools/` tree is **deliberately outside it**: it is the #29 fixture
generator, authoring-time code that produces a committed artefact and ships in nothing. Its tests do
run — `packages/fit/vitest.config.ts` includes `tools/**/*.test.ts` — and the corpus tests assert
its output; including it in the report would only mix a generator's coverage into a codec's
denominator. #107's observation that the report listed `apps/web` alone at 125 statements predated
the second pattern and is no longer true: all six packages appear (`packages/physics` since #88).

⚠️ **Since [#1280](https://github.com/openzigs/onyourleft/issues/1280) the report is taken
NIGHTLY, not on each pull request.** The required job runs `test:required` — the same files with no
coverage — and `.github/workflows/nightly.yml` runs `test:coverage`, publishes the table in that
run's summary and uploads the HTML as `coverage-report` (the owner's ruling of 2026-10-12; §4c
§"Coverage out of the required job — #1280" has the measurement). For a branch's own figure, run
`pnpm run test:coverage` locally or `gh workflow run nightly.yml --ref <branch>`.

⚠️ **Since [#852](https://github.com/openzigs/onyourleft/issues/852) the report is taken WITHOUT
two test files**, and a module only they exercise reads as untested in it. `test:coverage` excludes
the #545 near-field rides and the FIT decode fuzz, which `test:uninstrumented` runs with no
coverage (§4c says why: CI time). Measured locally on 2026-09-29, the total moved from 94.43 % of
statements to 93.19 %, and almost all of it is two files: `apps/web/src/game/near-field.ts`
**98.87 % → 23.22 %** and `near-field-testing.ts` 92.54 % → 0 %; `packages/fit/src/xml/` lost 12
statements, and nothing else moved. Those two numbers are the instrumentation's absence, not the
tests': read a low figure on either file as *not measured*, and run
`pnpm exec vitest run --coverage apps/web/src/game/near-field.test.ts` for the real one.

⚠️ **Since [#1076](https://github.com/openzigs/onyourleft/issues/1076) it is also taken without
`realistic-textures.test.ts` and without every `.a11y.test.` file** — the first nightly, the
second run once, by the `Accessibility` step. Measured locally on 2026-10-03 against the same
tree with #852's script, the total moved from 91.90 % of statements to 90.17 % (branches
86.82 → 85.00 %), over 30 files, almost all of it what only the accessibility tests render:
`game/three-renderer.ts` 83.50 → 74.22 % (the realistic textures), `a11y/section-lines.ts`
100 → 6.06 %, `a11y/audit.ts` 98.44 → 77.04 %, `a11y/button-hierarchy.ts` 100 → 50 %,
`ride/RideAnnouncer.tsx` 98.95 → 73.95 %, `ride/RideResultCard.tsx` 100 → 6.25 %. Those are
the instrumentation's absence, not the tests': every one of those files is still run, and gates,
in `test:a11y` or nightly. Run `pnpm exec vitest run --coverage --project web .a11y.test.` for
the accessibility half's own figure.

⚠️ **Since [#5173](https://github.com/openzigs/onyourleft/issues/5173) CI takes it without the 40
files of `test:coverage:beside`, and none of those files took a covered line with it.** The first
comparison did find one line covered before and not after, `rooms/RaceResult.tsx` line 234, which
none of them reaches: it runs only where a test file is still going a second after a case has closed
the view, so a slow run covers it and a quick one does not. V8's counters make a case that walks a
ride two to four times as long, and those are the heaviest files whose every covered statement,
function and branch another file of the run covers too; the nightly `beside` job runs them whole,
with no coverage. A file is there only because that was measured, never because it is slow: each
candidate was run alone under coverage on CI (run 52974528142), and one stays in the report if
anything it reaches is reached by no file left in it. Of 98 candidates 58 stayed. **To move a file
there**, merge the parts' blobs with it and without it (`test:coverage:merge` over the
`coverage-blob-<n>` artefacts) and compare `coverage-final.json`: nothing may go from covered to
uncovered. Two files moved on the first try without that comparison and lost 18 statements of
`three-renderer.ts`; they are back. A file whose tests stop covering a line it alone reached is not
this list's concern, and one there that starts to reach new code reads as untested until it is taken
off the list. Locally `test:coverage` still runs every one of them under coverage.

⚠️ **A test must not open a profiler in its own process** —
[#4768](https://github.com/openzigs/onyourleft/issues/4768). `Profiler.enable` on any
`node:inspector` session, once that session is disabled or let go, turns the whole isolate's
coverage from exact counts to best effort, whichever session started it, and Vitest's V8 coverage
is another session on the same isolate. Every file that worker ran then reads each function it
called as covered throughout, and some it called as not called. `tools/scene-profile/main.test.ts`
did it: alone under `--coverage` it read 5 427 branches as covered where 4 164 are (`scene.ts` 680
of 881 where 368 are), saw 117 files where there are 149, and no statement had a count above 1. It
now runs the real profile as `run.mjs` in a child process and refuses a session in the worker. A
count of 1 on every statement of a file that a loop runs through is the sign.
