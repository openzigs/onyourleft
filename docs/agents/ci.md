# What CI runs

Part of the agent instructions. The root [`CLAUDE.md`](../../CLAUDE.md) is the index; this file
carries §4c, moved out of it verbatim on 2026-10-05 so that it is read when it is needed
rather than loaded into every session. **Read it when you touch `.github/workflows/`, add or move a gate, change a timeout or a Vitest case timeout, move something to the nightly job, or read a CI timing.**

It has the same authority as the root file. Where the text below says "this file" or
"CLAUDE.md", it means the root index and the files under `docs/agents/` together; a bare
"§4c" is found through the topic map in the root.

---

### 4c. What CI runs, and what it deliberately does not

⚠️ **Since [#1285](https://github.com/openzigs/onyourleft/issues/1285) `Repository rules` is
shards side by side — `checks`, `lint` (since #3019, §"Three Vitest shards — #3019"), the Vitest suite in four parts, `tests-1` to `tests-4` (§"Four Vitest
shards — #3548"; three since #3019, two since #2154, one `tests` shard until then), and, since [#1362](https://github.com/openzigs/onyourleft/issues/1362),
the browser gate in seven parts, `browser-1` to `browser-7` (§"Seven browser shards — #5305"; six since #4797, five since #2376, three since #1720) — and one
more job that carries the required name and fails unless every shard succeeded.** A reviewer who remembers one job of
twenty-odd minutes is reading the old file, and so is every "in this same job", "the job's stop"
and "a second job could not block a merge" in the dated sections below: each was true when it was
written and is kept as the record. §"Shards — #1285" is what is true now — which step runs where,
every stop and its arithmetic, and what was measured.

⚠️ **Since [#4676](https://github.com/openzigs/onyourleft/issues/4676) a pull request runs no
Vitest shard and no browser shard**: the merge queue runs them, so a green `Repository rules` on a
pull request says nothing about the tests. §"The full tests run in the merge queue — #4676" has what
runs on each event and **what to run before you push**.

[`.github/workflows/rules.yml`](../../.github/workflows/rules.yml) runs on every pull request and,
since [#2198](https://github.com/openzigs/onyourleft/issues/2198), on every merge-queue entry
(`merge_group`; §"The merge queue — #2198"); on a push to `main` only when the queue did not pass
that commit (since #4676, §"After a merge — #4676"). It runs **exactly** the §4a commands and nothing else: `bash
scripts/run-concurrently.test.sh`, the eight bare-clone script
checks (`check-repo-rules`, `check-licence-hashes`, `check-env-example` and `check-doc-links`, each
with its own fixture suite), `shellcheck scripts/*.sh`, then `pnpm install --frozen-lockfile`, `format:check`, `lint`,
`typecheck`, `test:required` (as its two parts `test:required:shard-1` and `-2` since [#2154](https://github.com/openzigs/onyourleft/issues/2154); since [#1280](https://github.com/openzigs/onyourleft/issues/1280); `test:coverage` until then — §"Coverage out of the required job — #1280" below), `check:test-split` and its suite
`bash scripts/check-test-split.test.sh` (both since [#852](https://github.com/openzigs/onyourleft/issues/852); #852's
`test:uninstrumented` runs nightly since [#866](https://github.com/openzigs/onyourleft/issues/866) — below), `check:a11y-suite`,
`test:a11y`, `bash scripts/check-a11y-suite.test.sh`, `check:wiring`,
`bash scripts/check-wiring.test.sh`, `check:capacitor`,
`bash scripts/check-capacitor-generated.test.sh`, `check:cost-model`,
`bash scripts/check-cost-model.test.sh`, `bash scripts/coverage-summary.test.sh`, `build`,
`playwright install --only-shell chromium` (with `--with-deps` until [#2207](https://github.com/openzigs/onyourleft/issues/2207)), `test:browser`, `bash scripts/check-dependency-licences.test.sh`, `check:licences`,
`bash scripts/check-third-party-notices.test.sh`, `check:notices` and — since
[#771](https://github.com/openzigs/onyourleft/issues/771) — `bash scripts/check-instance-image.sh`, with its
suite `bash scripts/check-instance-image.test.sh` since [#841](https://github.com/openzigs/onyourleft/issues/841),
and — since #1285 — `bash scripts/check-shard-results.test.sh` in a shard and
`bash scripts/check-shard-results.sh` as the whole of the job named `Repository rules`, and —
since [#2272](https://github.com/openzigs/onyourleft/issues/2272) — `bash scripts/lint.test.sh`
beside `lint` in the concurrent step (§"Lint, a project per process — #2272"), and — since
[#3205](https://github.com/openzigs/onyourleft/issues/3205) — `node scripts/check-commit-identity.mjs`
as a `checks` step of its own before the install, with its suite `bash
scripts/check-commit-identity.test.sh` in the concurrent step (§"Commit identity — #3205"), and —
since [#3738](https://github.com/openzigs/onyourleft/issues/3738) — `bash scripts/check-secret-paths.sh
range` as the `checks` step after it, its cases in `check-repo-rules.test.sh` (§"Secret paths added in
the range — #3738"), and — since [#5101](https://github.com/openzigs/onyourleft/issues/5101) —
`node apps/mobile/tools/version-codes.mjs` in the concurrent step, which reads the `v*` tags from
`origin` itself, because the checkout has none.
⚠️ **Since #1280 it takes no coverage and publishes none**: the coverage table and the HTML
artefact are the NIGHTLY workflow's (§"The nightly job — #866"), where the two reporting steps
still cannot fail the job: the run where coverage moved unexpectedly is exactly the one whose
table you want, and a reporting step that can fail a build is a percentage floor arriving by the
back door, which §5 forbids.

⚠️ **Since [#651](https://github.com/openzigs/onyourleft/issues/651) one step, `Checks,
concurrently`, runs twenty-six of those commands AT ONCE (twenty-two until #771 added the
instance image, twenty-three until #841 added its suite, twenty-four until #852 added
`check:test-split` and its suite), and a reviewer who remembers one step per
command is reading the old file.** It runs the eight bare-clone script checks, `shellcheck`,
`format:check`, `lint`, `typecheck`, `check:wiring`, `check:cost-model`, `check:licences`, `build`,
the browser install, the instance image, `check:test-split` and seven checker suites (⚠️ since #1285 the browser install is a step of the `browser` shard instead, and the eighth suite, `check-shard-results.test.sh`, took its place: still twenty-six), after the install — the bare-clone checks need none
of it, but on their own before it they took 48 s with the runner otherwise idle. It goes through
`scripts/run-concurrently.sh` (§4a), which labels every line with its command, waits on each
process by itself and fails the step if **any** command failed — its own suite runs first, because
a runner that swallowed a failure would make that step twenty-six gates removed and still look
green, and #651's pull request proved it red on the runner with one formatting defect (run
36325105846: `format:check` FAILED, the other twelve then in that step finished, the job failed).
⚠️ **Anything that runs Vitest stays out of it**, and so do `check:capacitor` and `check:notices`,
which each run their own install under the tree the linter is walking: Vitest's 5 s case
timeout is already within a second of several cases on the slower runner, and beside other work
three of them passed it (run 36324592730) — `test:a11y` and `test:required` (`test:coverage` until #1280) each run alone
(and `test:uninstrumented` did too, from #852 until #866 moved it to the nightly job). (`check:test-split` is in it: it runs `vitest list`, which
runs no case and so has no timeout to miss.) And
`test:required` and `test:browser` are **not** run together (measured as `test:coverage`, which it was then), though they are the two longest steps:
run 36323764725 did it and both went red, because each is CPU-bound on its own.

⚠️ **The instance ([#771](https://github.com/openzigs/onyourleft/issues/771)) is tested inside this
same job and adds no step of its own but one**, decided against the three constraints that bound
everything here — one required context, a budget already spent, and no gate that needs an account,
a secret or a service this project operates. ⚠️ **This used to read "no gate that needs a service
outside the runner", and that was never true** ([#841](https://github.com/openzigs/onyourleft/issues/841)):
the install reaches the npm registry, the browser install Playwright's CDN and Ubuntu's archives,
and the image check **Docker Hub**, on every run, because a runner starts with no base image. What
each of those can do is turn `main` red on a day the service is down. For the base image's registry:

- **Its pull-rate limit DID apply here, so since [#1231](https://github.com/openzigs/onyourleft/issues/1231)
  the base image comes from the project's GHCR mirror and the required job never asks Docker Hub.**
  What the two pages say, re-read on **2026-10-21**: GitHub's [Actions limits](https://docs.github.com/en/actions/reference/limits)
  page still says *"GitHub-hosted runners pulling public images: Docker Hub's rate limit is not
  applied"* (the same words as on 2026-09-29 and 2026-10-09), with private images and every
  self-hosted runner subject to it; Docker Hub's [usage and limits](https://docs.docker.com/docker-hub/usage/)
  page gives an unauthenticated limit of *"100 per IPv4 address or IPv6 /64 subnet"* per 6 hours,
  200 for a signed-in Personal account and unlimited for paid tiers, and says nothing of GitHub or
  any exemption. The base image is public — yet on 2026-10-09 run 37994349506 on `main` failed in
  `instance image` with `toomanyrequests: unauthenticated pull rate limit`, and runs 37994374884
  and 37995040607 with auth timeouts against `registry-1.docker.io` / `auth.docker.io`; re-runs
  about 20 minutes later passed. ⚠️ A reviewer who remembers "does not apply here" is reading the
  old file: the page's sentence is not what the runner observed, and the re-read changed nothing.
  **Chosen: (a), the mirror** (the owner's recommendation, 2026-10-09). Of the three options #1231
  set out, (b) a read-only Docker Hub token in the required job fixed the rate limit but not an
  auth outage, which a logged-in pull goes through too, left a fork's pull request unauthenticated,
  and was the job's one secret — it was the stop-gap from 2026-10-09 to #1231's mirror, and both its
  steps are gone. (c), accepting re-runs, leaves `main` red on a day nobody chose. The mirror fixes
  both failures, needs no secret in the required job, and a fork pulls the same image. Until #3778
  the mirror was of Docker Hub's own `node` image (`ghcr.io/openzigs/node`, copied by a `mirror` job
  and `scripts/mirror-base-image.sh`, both retired); since #3778 it is of the Docker Hardened Images
  in the next entry: `apps/instance/Dockerfile` builds from `ghcr.io/openzigs/dhi/node:<tag>@<digest>`,
  **dhi.io's own digest**, unchanged, and `IMG008` (`scripts/check-instance-image.sh`) fails any base
  image from elsewhere — a bare `node:…`, `docker.io/…`, another GHCR owner, the retired
  `ghcr.io/openzigs/node`. Why a mirror is safe to trust: the Dockerfile pins the digest, and a
  registry cannot serve other bytes under one, so a tampered tag cannot change a build; and the
  required check verifies every pinned digest's signature (`scripts/verify-dhi-pins.sh`).
  ⚠️ **Do not prune the mirror's untagged versions** (a cleanup policy would break builds of older
  commits). ⚠️ **The GHCR package must be PUBLIC** — the required job and a self-hoster both pull it
  anonymously, and GHCR creates a package private, changeable only by its owner in the package's
  settings. Until it is public every pull outside the mirror workflow fails as `IMG004`, naming
  `ghcr.io`. ⚠️ **To move the base image**: the owner runs the mirror workflow by hand on `main` with
  `dhi_images` (`<name>:<tag>` each), and a pull request pins the references it prints in both
  `FROM` lines.
- **Docker Hardened Images: the hosted box's images, verified and mirrored**
  ([#3776](https://github.com/openzigs/onyourleft/issues/3776), the owner's ruling of 2026-12-05).
  Every image `apps/instance/Dockerfile` and `apps/instance/deploy/vps/` name must be a DHI from
  `ghcr.io/openzigs/dhi/<name>:<tag>@sha256:…`, or named with its reason and approving issue in
  `apps/instance/deploy/image-exceptions.txt` (none since #3731, which builds restic from source on DHI
  images in `deploy/vps/restic/Dockerfile`; a compose file names it as `${OYL_RESTIC_IMAGE}`, as it names
  the instance image): `REL005` in `check-repo-rules.sh`, which
  since #3778 also reads a continued instruction, `RUN --mount=…,from=`, `# syntax=`, `ONBUILD` and
  a `Containerfile`, and fails closed on a line whose first word is not an instruction (`// syntax=`,
  a heredoc) and on a leading parser directive other than `# syntax=` and `# escape=`. Since #3803's
  second review it reads a narrower language rather than chasing BuildKit's parser: a continuation
  that splits a word, a quote, backslash or backtick in a flag, a control character, a non-ASCII
  instruction line and any `<<` are refused. Since #3729 (#3779's review, F4) it fails closed on a
  compose file under `deploy/vps/` too: an image is an `image: <reference>` line, and an alias on it,
  `image` as a key in any other form, `build:`, `extends:`, `include:` and a file type it does not
  read are findings. Two security reviews on #3806 found forms that line reader passed, so the
  compose half has an authoritative check too: `scripts/check-compose-images.sh` (the `compose images`
  entry of the `checks` shard, with its suite) asks `docker compose config --format json`, with every
  profile on and placeholder values, for the model the box would run, from the directory's own file
  set and from `compose.yaml` with each other YAML file beside it. It fails unless every service's
  image is a pinned mirror image or the instance image's placeholder, every service key is on an
  allow-list, no volume is of `type: image`, and no other `image` key is anywhere; and it fails
  closed when Compose is missing or refuses the file. Since #3818 it also fails on a bind source
  outside the deploy folder (but `OYL_BACKUP_DIR` and the host metrics folder) or through a symlink in
  it, a top-level volume with driver options or another driver, any YAML file in `deploy/vps/` but
  `compose.yaml` and `restic.compose.yaml`, and, reading the files again as written
  (`--no-interpolate --no-env-resolution`), an image that is not a pin or exactly
  `${OYL_INSTANCE_IMAGE:?…}`, an interpolated volume source but `${OYL_BACKUP_DIR:?…}`, and `env_file`. Since #4120 it also fails on a bind source with a `.` or `..` segment (Compose leaves an absolute source as written), the host metrics folder on any service but `alloy` or read-write there, and, as written, any interpolation in a service but an `OYL_` variable with a literal default or message. For the Dockerfile it is the fast check; the authoritative one is
  `IMG012` in the required image check, which builds with `BUILDX_METADATA_PROVENANCE=max` and
  fails unless every image BuildKit's provenance says the build resolved is a pin
  `verify-dhi-pins.sh` verifies (`scripts/check-build-provenance.sh`). Since #3778 the instance's two stages are on the DHI node images (`-dev` to
  build, the shell-less runtime image to run), and the required `checks` shard verifies every such
  pin on GHCR (`scripts/verify-dhi-pins.sh`, `DHP001`–`DHP003`, each attestation's statement tied
  to the pinned manifest by `DHI007`, and to the type it is listed as by `DHI008`, #3861): a name under `dhi/` proves nothing, because any branch's
  workflow could push there. `WF003` fails if that step leaves the `checks` job. `mirror-base-image.yml`'s `dhi` job (one per image,
  listed by `dhi-plan`) is **the one place that logs in to dhi.io**: the existing read-only Docker Hub token, `DOCKERHUB_TOKEN` with `DOCKERHUB_USERNAME`, which no other
  workflow may name (`WF002`); the job never runs on a pull request. Since #4272 (owner ruling
  2026-12-22) the workflow also runs every Monday: a GHCR referrer list that lost a VEX document
  still verifies, and only a mirror run finds that and writes the list again, so without a schedule
  it waited for the next push to the mirror's paths. Since #4659 a run that fails opens an issue, or
  comments on the open one (its `report` job: `issues: write` alone, no checkout, never in the mirror's
  environment), and `mirror-dhi-image.test.sh` pins the schedule and that job. A same-repository pull request
  runs its own copy of a workflow, `if:` and all, with the repository's secrets, so `WF002` also
  fails any workflow that names the credential and has a `pull_request` trigger of either kind.
  Since #3803 (owner ruling 2026-12-05) both are secrets of the `dhi-mirror` environment, which
  only `main` can deploy to: `WF002` fails a `dhi` job without `environment: dhi-mirror`, a `vars.`
  fallback, and any other job that names the environment.
  It verifies each image on dhi.io (`scripts/verify-dhi-image.sh`, against the committed key
  `scripts/dhi/dhi-2.pub`), copies it by digest with its attestations, and verifies the copy. The CVE
  scan, `scan-instance-image.yml`, is **not a required check**: its verdict changes when a CVE is
  published rather than when the tree does, so it runs on image-changing pull requests, on `main`
  and daily. Since #3778 it passes the final stage's base's VEX document (`--vex`), fetched and
  verified by `verify-dhi-image.sh --vex-dir` (since #3860 every VEX attestation of the base, each
  verified, merged into that one document); since #3934 also the project's own,
  `apps/instance/deploy/instance.vex.json` (`--project-vex`, held to `CVE003`). Since #5099 its second
  job scans the off-box backup's restic image, which nothing scanned between deploys: it runs
  `restic.sh build` itself, then a backup, a check and a restore with the restic it built.
- **The published image is its own workflow, and not a gate**
  ([#2786](https://github.com/openzigs/onyourleft/issues/2786)).
  [`.github/workflows/instance-image.yml`](../../.github/workflows/instance-image.yml) builds the
  image for `linux/amd64` and `linux/arm64` (QEMU, on `ubuntu-latest`), pushes it to
  `ghcr.io/openzigs/onyourleft-instance` as a `sha-<commit>` candidate, signs the digest with cosign
  keyless, runs the guide's own `cosign verify` against it, reads every layer of each platform with
  `scripts/check-image-layers.sh`, and makes the pull-only bundle (`scripts/make-instance-bundle.sh`).
  A second job with **no checkout** brings the bundle up and requires `deploy.sh` to roll a
  never-ready image back to the published digest; only then, and only on a `v*` tag, does a third
  job tag the digest `<version>` (`scripts/tag-image-digest.sh`) and attach the bundle to the release.
  It runs on a tag, by hand, and on a same-repository pull request that touches the workflow, the
  Dockerfile, `deploy.sh` or one of the scripts (pushing a candidate, promoting nothing). Every run
  that is not a release tag also tags its own digest in a scratch registry on the runner, with that
  same script and the runner's own skopeo
  ([#5058](https://github.com/openzigs/onyourleft/issues/5058)): v0.10.0 got no version tag because
  its base had moved to zstd layers, and only a release ran the step. Before a release tag, run the
  workflow by hand on the release branch, since the runner's tools change without a pull request
  here. It is **not** a required check: the required
  `instance image` checker asks the layer question of every pull request's build as `IMG009`, and
  the three scripts' suites run in the `checks` shard. ⚠️ Its GHCR package is private until the owner
  makes it public once, by hand, like the mirror's.
- **An outage is named, not disguised.** The checker pulls the base image as its own step before it
  builds, so a registry that will not serve it fails as `IMG004`, naming the registry host (`ghcr.io`) and not
  `apps/instance` — a re-run, not a fix. Before #841 it failed as `IMG001`, *"the Dockerfile did not
  build"*.
- **Once the base image is held, the build does not ask the registry again — measured, not
  assumed** ([#852](https://github.com/openzigs/onyourleft/issues/852), 2026-09-29). In a
  `docker:29-dind` daemon (Docker Engine 29.8.1, its default image store) the pinned base was
  pulled, the daemon's network was then **disconnected** (a request to `registry-1.docker.io` from
  inside it failed to resolve), the build cache was pruned, and `docker build --no-cache` of
  `apps/instance` succeeded in about a second with `load metadata for …@sha256:…` answered locally.
  **Control**: the same disconnected daemon with the base image *not* held failed at exactly that
  step, `failed to do request: Head "https://registry-1.docker.io/v2/…"`. So after `IMG004`'s pull
  succeeds, a registry outage cannot surface as `IMG001`. ⚠️ Measured on 29.8.1 locally, not on the
  runner's own Docker; a different engine or builder driver could resolve differently.
- **The check stays in the required job, decided.** It is the only gate that the image builds and
  that `/source` names its commit (AGPL-3.0 §13), a second job could not block a merge, and it is
  exposed to one more registry than the job already was — the same trade as the install. Since
  #1231 that registry is GHCR rather than Docker Hub: the mirror moved the dependency rather than
  removing it, onto the host that already serves this repository and its Actions, and its push
  credential is in the separate workflow above, so this job holds no secret at all (⚠️ since #3205
  one step holds one, the private-term list, which is no credential: §"Commit identity — #3205"). Removing `'instance image'` from `Checks, concurrently`
  is a one-line revert if an outage ever outlasts the patience of the day.

| What | Where | Why |
|---|---|---|
| `apps/instance`'s unit and HTTP tests (the real listener on an ephemeral port) | the Vitest run, as one more project (`instance`) | no service, no second job; 51 cases in about 0.15 s locally at #767, 299 at #855 (the identity routes' files add about 1 s of case time on an idle machine — the count ages, read the run) |
| The Docker image, and `/health` inside the container | `Checks, concurrently`, as `instance image` | mostly a digest-pinned pull, so it waits rather than works — the step's shape |
| The OpenAPI drift check (#36) | the Vitest run (`src/openapi.test.ts`) | it is a byte comparison, not a tool |
| Rooms: the conformance suite (`src/room/conformance.test.ts`) against the reference, the Durable Object adapter under in-memory fakes and — since #780 — the Node adapter over real `ws` sockets on loopback | the Vitest run (`instance`) | #781, #780; a few seconds |
| Rooms: the Node adapter's router with real forked room workers, backpressure, the keepalive through a fake idle-closing proxy, and a SIGTERM mid-race through `node src/main.ts` | the Vitest run (`instance`) | #780, #791. ⚠️ These wait on real 1 Hz ticks and real processes — the instance's slowest files (`router.test.ts`, `room-host.test.ts`, `instance.test.ts`), about 45 s of case time locally |
| Rooms: the Durable Object adapter under a real `workerd` | **not CI** — `test:workerd`, a local command (§4a), decided by #781 | about 35 s, most of it waiting on the runtime's alarms and its ten-second eviction, which a job already past fifteen minutes on the 7763 cannot spend on every pull request; its logic runs in CI under the fakes. ⚠️ **The 35 s is a LOCAL figure** (34.6 s again on #781's review, on a Mac) — the suite has never run on the runner, so this decision rests on the local figure and #771's *"measure its cost on the runner before deciding"* is not met. ⚠️ The ~130 MB `workerd` binary is still downloaded by CI's install, and **that costs well under a second there** — measured for #864, §8 |
| Rooms: the two-browser e2e spec with its fan-out control | `test:browser`, the `chromium` project (`room.browser.spec.ts`, #782) | a real `startInstance` with one room worker in the spec's own process; about 9 s of case time and 3 s to start the instance, locally. Its control is a page with fan-out off, which must see nobody move. Since #782's edge-restart case, a second instance behind a relay adds about 15 s of case time |
| Rooms: made on a route, shared by code, joined, drawn and ridden (#784) | the same spec, a second case on an instance of its own (an address registers three riders an hour) | about 7 s of case time and 2 s to start its instance, locally. Its control is a page whose copy of the room's route is altered on the way in, which must be refused and draw nothing. ⚠️ **No two-browser RACE case**: a race with its 10 s countdown is about 25 s more, and §4f's all-hang arithmetic has 26 s of margin; the race is held at the jsdom shell (`rooms/rooms-shell.test.tsx`) and through the real instance, router and worker (`instance.test.ts` §"a rider's race") |
| A load test, and a Cloudflare bill | **not CI** (#792, #464) | a measurement and an account, not gates |

**What it cost, measured on the runner** — see the table directly below this paragraph, which
quotes run ids rather than estimates.

| | Run | CPU | Job | `Checks, concurrently` | Vitest with coverage | Browser gate |
|---|---|---|--:|--:|--:|--:|
| **Before**, `main` | [36576722522](https://github.com/openzigs/onyourleft/actions/runs/36576722522) | EPYC 7763 | 1231 s | 155 s | 386 s | 616 s |
| **Before**, `main` | [36569152175](https://github.com/openzigs/onyourleft/actions/runs/36569152175) | EPYC 7763 | 1221 s | | | |
| **Before**, `main` | [36563116178](https://github.com/openzigs/onyourleft/actions/runs/36563116178) | EPYC 7763 | 1206 s | | | |
| **Before**, `main` | [36574047878](https://github.com/openzigs/onyourleft/actions/runs/36574047878) | EPYC 9V74 | 985 s | 127 s | 300 s | 495 s |
| **Before**, `main` | [36559634387](https://github.com/openzigs/onyourleft/actions/runs/36559634387) | EPYC 9V74 | 970 s | | | |
| **After**, #833 | [36582905894](https://github.com/openzigs/onyourleft/actions/runs/36582905894) attempt 2 | EPYC 7763 | 1223 s | 158 s | 384 s | 605 s |
| **After**, #833 | [36582905894](https://github.com/openzigs/onyourleft/actions/runs/36582905894) attempt 1 | EPYC 9V74 | 1216 s | 154 s | 410 s | 581 s |
| **After**, #833 | [36588252465](https://github.com/openzigs/onyourleft/actions/runs/36588252465) | EPYC 9V74 | 994 s | | | |
| **After**, #833, `main` at #853 | [36615487288](https://github.com/openzigs/onyourleft/actions/runs/36615487288) | EPYC 7763 | 1276 s | 169 s | 417 s | 609 s |

⚠️ **This paragraph used to say "the delta is +4 s" on the 7763, and that was one run inside a 25 s
spread** ([#841](https://github.com/openzigs/onyourleft/issues/841)): **no measurable change, n = 1
on the 7763**, where #771 asked for two. The 1223 s run against a mean of 1219 s over three `main`
runs is inside the spread of `main` alone. The image check itself took about **10 s**
inside the concurrent step, which grew by 3 s. The instance's Vitest project is 51 cases in well under
a second. ⚠️ **A reviewer who remembers "n = 1 on the 7763" is reading the old file**: the second
7763 sample is the 36615487288 row above, found by #864, and what it does and does not say is the
paragraph after this one. **On the 9V74 it is +16 s** on the second sample (994 s against 985 s and 970 s on
`main`). ⚠️ The first 9V74 sample took 1216 s, and all of the extra time was in Vitest (+110 s) and
the browser gate (+86 s), neither of which this change touches. The second sample did not repeat it,
so it is recorded as runner variance, not as a cost. ⚠️ **The job was already past 15 minutes on the 7763 before this change** (1206–1231 s),
so #771's "if the delta pushes a green run past 15 minutes" was already true of `main`. This
change did not push it there, and moving something out of the job is #651's open question, not
this one's.

**#771's second 7763 sample, found for [#864](https://github.com/openzigs/onyourleft/issues/864).**
It had landed and nobody had read it: `main` at #853's merge,
[36615487288](https://github.com/openzigs/onyourleft/actions/runs/36615487288), the tree after #833
and #850 and before #852, printed `AMD EPYC 7763` and took **1276 s** (169 s concurrent, 417 s
Vitest with coverage, 609 s browser gate). So the 7763 after the instance is **n = 2: 1223 s and
1276 s**, against 1206–1231 s before. ⚠️ **That is not a +30 s cost of the instance**: five other
merges (#840, #843, #844, #850, #853) sit between the two samples, and #852's own "before" runs on
that same ancestry took 1256–1296 s on the 7763 — the growth is in Vitest and the browser gate, which
the instance does not touch, and its own step (the image check) is 10–15 s. Two later `main` runs on
the 7763, after #852, read the same way: [36636542091](https://github.com/openzigs/onyourleft/actions/runs/36636542091)
(#860, **1196 s**: 294 s coverage, 44 s outside it, 608 s browser gate) and
[36639122031](https://github.com/openzigs/onyourleft/actions/runs/36639122031) (#862, **1234 s**:
308 s, 45 s, 619 s). ⚠️ Every one of these CPU lines came from the racing-line test's print, which
not every run makes; the `Record the runner's CPU` step (below, §"exactly three steps") is what makes
it every run's.

**The runs since, read on 2026-09-29 for #841, and why they settle nothing about #771.** No second
`main` run after #833 has landed on a 7763 yet, so the 7763 comparison is still n = 1 — it is owed
by the next one, and its id goes in the table above. ⚠️ **That sample has since landed, and a
reviewer who remembers the 7763 comparison as owed is reading the old file**: it is
[36615487288](https://github.com/openzigs/onyourleft/actions/runs/36615487288), in the table above,
and §"#771's second 7763 sample" above says why it is n = 2 and still not a cost. What did land says the runner, not the change,
is the variable:

| | Run | CPU | Job | `Checks, concurrently` | Vitest with coverage | Browser gate |
|---|---|---|--:|--:|--:|--:|
| **Before** #833, `main` | [36585604660](https://github.com/openzigs/onyourleft/actions/runs/36585604660) | EPYC 9V74 | 977 s | 129 s | 297 s | 490 s |
| **Before** #833, `main` | [36588522202](https://github.com/openzigs/onyourleft/actions/runs/36588522202) | EPYC 7763 | 1230 s | 161 s | 391 s | 605 s |
| **Before** #833, `main` | [36595072185](https://github.com/openzigs/onyourleft/actions/runs/36595072185) | EPYC 9V45 | 738 s | 98 s | 213 s | 378 s |
| **After** #833, `main` | [36596941341](https://github.com/openzigs/onyourleft/actions/runs/36596941341) | EPYC 9V74 | 1206 s | 168 s | 379 s | 584 s |
| **After** #833 and #840, `main` | [36598959609](https://github.com/openzigs/onyourleft/actions/runs/36598959609) | EPYC 9V74 | 1228 s | 173 s | 393 s | 584 s |

The two post-#833 9V74 runs took 1206 s and 1228 s where the three before took 970–985 s — the
same 25 % the first 9V74 sample on #833's own pull request showed, and in the two steps it does not
touch; the image check itself took **12 s and 15 s** inside the concurrent step. So "EPYC 9V74" is
not one speed (the tag is the CPU model, not the VM's share of it), and one job can land anywhere
from 738 s to 1230 s. **Any before/after comparison of this job is n-per-CPU or it is noise.**

#### Lint, a project per process — #2272

⚠️ **Since [#3019](https://github.com/openzigs/onyourleft/issues/3019) `lint` and its suite are the
`lint` shard, not commands in `Checks, concurrently`**, and the readings below are the record of
when they were (§"Three Vitest shards — #3019" says why).

⚠️ **`pnpm run lint` is `scripts/lint.sh`, not `eslint .`, and a reviewer who remembers one ESLint
process is reading the old file.** On 2026-11-06 the merge-queue run for #2236 (run 42263160979)
failed in `Checks` with `JavaScript heap out of memory`: `lint` had reached its 4 GB heap after
283 s. typescript-eslint's project service keeps every TypeScript program it opens, so one process
over the whole tree held all of them at once — `apps/web`'s, `apps/instance`'s, each package's and
the root's — and the sum had grown into the limit. `scripts/lint.sh` runs one ESLint process per
directory under `apps/` and `packages/`, then one for the rest of the tree (`.` with exactly those
directories ignored), **one after another**, so the peak is the largest single program's rather
than the sum. Same `eslint.config.js`, same files, same rules: on the tree of #2272's branch the
whole-tree run (given 8 GB to finish) and the split run linted the same 2 433 files, none twice,
with the same messages. Its suite, `scripts/lint.test.sh`, is the guarantee that stays true: a
problem in every place a file can be — inside an app, inside a package, at the root, in a
directory that is no project — is reported once and fails the run, from the first process or the
last.

Every process prints `lint-memory: peak heap N MB of a M MB limit, peak RSS R MB`
(`scripts/lint-memory.mjs`), so every `Checks` log carries the margin. The heap figure is sampled,
so it counts garbage not yet collected: an upper bound, and a process whose live heap reaches the
limit prints nothing and dies instead. The limit is Node's default, about 4 GB on the 16 GB
runner; `--max-old-space-size` is **not** raised, because nothing measured needs it.

Readings, `lint` inside `Checks, concurrently` (the peak of the whole run before; of its largest
process, `apps/web`, after):

| | Run | CPU | Peak heap (limit 4 192 MB) | Peak RSS | `lint` | Result |
|---|---|---|--:|--:|--:|---|
| **Before**, merge queue for #2236 | [42263160979](https://github.com/openzigs/onyourleft/actions/runs/42263160979) | EPYC 9V74 | 4 019 MB, 3 987 MB live after its last mark-compact | — | 320 s | out of memory at 283 s, exit 134 |
| **Before**, #2272's first commit | [42274420331](https://github.com/openzigs/onyourleft/actions/runs/42274420331) attempt 1 | EPYC 9V74 | 3 990 MB | 4 456 MB | 268 s | passed |
| **Before**, the same, rerun | [42274420331](https://github.com/openzigs/onyourleft/actions/runs/42274420331) attempt 2 | Xeon Platinum 8573C | 4 013 MB | 4 435 MB | 323 s | passed |
| **After**, #2272's second commit | [42281010162](https://github.com/openzigs/onyourleft/actions/runs/42281010162) attempt 1 | Xeon Platinum 8573C | 3 254 MB (`apps/web`) | 3 689 MB | 302 s | passed |
| **After**, the same, rerun | [42281010162](https://github.com/openzigs/onyourleft/actions/runs/42281010162) attempt 2 | EPYC 7763 | 3 132 MB (`apps/web`) | 3 758 MB | 342 s | passed |
| **After**, the same, rerun | [42281010162](https://github.com/openzigs/onyourleft/actions/runs/42281010162) attempt 3 | EPYC 9V74 | 3 283 MB (`apps/web`) | 3 705 MB | 260 s | passed |

The next largest processes were `apps/instance` (1 092 to 1 354 MB) and `packages/store` (about
525 MB); the rest of the tree took about 210 MB. The `Checks` job took as long as it did before
(5 m 11 s and 6 m 12 s before; 5 m 48 s, 6 m 37 s and 5 m 08 s after), and `lint` is still the
concurrent step's long pole: `apps/instance`, first, shares four CPUs with 28 other commands.

Locally (an Apple M4 Pro, 4 144 MB limit, run alone), on the same tree: the whole-tree process
died at the limit after 124 s; the split run passed in 107 to 154 s, `apps/web` peaking at
3 309 MB sampled and **2 740 MB live** (the largest heap left after a mark-compact, from
`--trace-gc`), `apps/instance` 1 353 MB, every package 200 to 530 MB, the rest 178 MB. Given 8 GB,
the whole-tree process peaked at 5 357 MB.

⚠️ **`apps/web` is seven processes since #3741, and the sentence that stood here, "splitting its
files across processes would not shrink it", was wrong.** By 2026-12-04 the one `apps/web` process
peaked at 4 023 MB of its 4 192 MB limit (95 %), and a small change to `main` pushed it into exit
134. The program is one (`apps/web/tsconfig.json` is the only tsconfig under it, so there is no
tsconfig to split by), and loading it costs about 1.6 GB before a single file is linted (one file:
1 643 MB). Past that the heap grows with the files a process lints: `apps/web/src/game`'s 811 files
alone peaked at 3 222 MB, its `browser/` 173 files at 2 681 MB, `src/camera`'s 133 at 2 080 MB.
`scripts/lint.sh` therefore gives `apps/web` several processes, chosen by measured peak:
`slices_of` in that script names them, each takes what its paths name except what an earlier slice
named, and the last takes the rest of the project, so a file is linted once and a new directory is
linted by the last process until it is named. The owner's ruling was to split the process and not
to raise `--max-old-space-size`; the target is a peak of at most about 75 % of the limit (3 144 MB).

Same tree (2 315 `apps/web` files before and after, none twice, the same paths and no message),
local, an Apple M4 Pro, 4 192 MB limit:

| Process | Files | Peak heap | Peak RSS |
|---|--:|--:|--:|
| Before: all of `apps/web` | 2 315 | 4 023 MB | 4 318 MB |
| slice 1, `src/game/[a-o]*` | 245 | 2 544 MB | 3 297 MB |
| slice 2, `src/game/[p-z]*` | 245 | 2 763 MB | 3 307 MB |
| slice 3, the rest of `src/game/` and `src/views/` | 493 | 2 787 MB | 3 763 MB |
| slice 4, `browser/` and `src/camera/` | 306 | 2 545 MB | 3 365 MB |
| slice 5, `tools/`, `src/ride`, `design`, `shell` | 409 | 2 647 MB | 3 279 MB |
| slice 6, ten more `src/` directories | 341 | 2 620 MB | 2 999 MB |
| slice 7, the rest of `apps/web` | 276 | 2 441 MB | 2 769 MB |

The largest, 2 787 MB, is 66 % of the limit. The seven took about 85 s together, the same as the
one process (85 s): each pays its program load, and each holds far less garbage. ⚠️ **Re-measure
before moving a line of `slices_of`, and when a slice's `lint-memory:` line nears 3 144 MB, add a
slice rather than raise the limit.** The 1.6 GB every slice pays grows with the program, and the
lever that would shrink it is a second tsconfig under `apps/web`, not a bigger heap.

⚠️ **The `lint` shard runs two processes at once since
[#3878](https://github.com/openzigs/onyourleft/issues/3878)** (`LINT_LANES: '2'` on its `Lint`
step). One after another, the 19 processes had grown to fill the shard: `nightly-split.test.ts`
holds its 720 s stop at least 300 s clear of the slowest run, so the job may take 420 s, and it
took 431 s on PR #3876's run 47748193988 and up to 452 s on `main`. `scripts/lint.sh`'s main shell
starts the next queued process whenever fewer than `LINT_LANES` are running and prints each whole,
in queue order. Each process keeps its own heap limit and its own peak, so the per-process figures
above do not move; two of the largest (about 3.4 GB peak RSS each) fit in the runner's 16 GB.
This is lanes and not a second shard because the work is one queue, and a second shard would be a
second install, a second column in §"Shards — #1285"'s table and a second stop to hold clear.

⚠️ **Nothing in it is claimed or locked with `mkdir`, and that is deliberate.** The first version had
each lane claim the next process with `mkdir N.claim` and print under a `mkdir` lock. On the
Ubuntu 26.04 runner, two lanes got through the same `mkdir` twice: two blocks interleaved (run
48505093638, attempt 2), and one process was run by both lanes (run 48515469429). Neither showed
in 300 runs on macOS. `scripts/lint.test.sh` holds the queue order with the slowest process first,
which a version where the lanes print fails.

The `Lint` job (whole job, its `Lint runner tests` step and its `Lint` step, in seconds) on runs of
`main`, the merge queue and pull requests before, and on #3878's branch after:

| | Run | CPU | Job | Suite | `Lint` step |
|---|---|---|--:|--:|--:|
| Before | 48500126689 | EPYC 9V74 | 358 | 54 | 285 |
| Before | 48498339307 | EPYC 9V74 | 338 | 54 | 263 |
| Before | 48496264086 | Xeon 8370C | 419 | 61 | 336 |
| Before | 48494146015 | EPYC 9V45 | 318 | 50 | 249 |
| Before | 48492503127 | EPYC 9V74 | 362 | 57 | 284 |
| Before | 48490739940 | Xeon 6975P-C | 331 | 47 | 255 |
| Before | 48489182957 | EPYC 9V74 | **452** | 70 | 358 |
| Before | 48487977364 | EPYC 7763 | **425** | 67 | 339 |
| Before | 47748193988 | EPYC 9V74 | **431** | 70 | 339 |
| After, the first version | 48505093638 attempt 1 | EPYC 7763 | 336 | 88 | 226 |
| After | 48517606821 attempt 1 | EPYC 9V45 | 258 | 86 | 157 |
| After | 48517606821 attempt 2 | EPYC 7763 | 343 | 92 | 233 |

On the same CPU the job fell from 425 to 336 and 343 s (EPYC 7763) and from 318 to 258 s
(EPYC 9V45), and the `Lint` step from 339 to 226 and 233 s and from 249 to 157 s. The slowest
after, 343 s, is 77 s inside the 420 s the stop allows; the slowest before was 32 s over it. The
two processes running at once took 450 to 462 s summed against a `Lint` step of 226 to 233 s on
the EPYC 7763: two on four CPUs each run slower than one alone, so two lanes take about two thirds
of the time, not half. The largest process's peak heap was 2 958 MB at most before and 3 058 MB
(`apps/web` slice 3) at most after. That is a sampled figure, which counts garbage a busier process
has not yet collected, and it is still under the 3 144 MB at which the paragraph above on
`apps/web`'s seven processes says to add a slice. The suite grew by about 25 s with the cases for two lanes.

#### The merge queue — #2198

⚠️ **`main` merges through GitHub's merge queue, and the update-branch-then-merge procedure is
replaced.** That procedure (the 2026-09-29 rule, after pull requests green on stale bases broke
`main`) was: update the pull request with `main`, wait for a fresh `Repository rules` run, merge —
and every merge put the next pull request behind again, so about twenty took eight to ten hours. The
queue tests the merged result itself: it builds a `gh-readonly-queue/main/...` ref holding `main`,
every entry ahead and this pull request, runs the required check there, and merges only if it is
green. A pull request that goes red there leaves the queue and `main` never sees it. ⚠️ Since #4676
it is also the **first** full run of the tests (§"The full tests run in the merge queue — #4676").

- **To add a reviewed pull request:** `gh pr merge N --merge`, or the **Merge when ready** button.
  With its checks still running, `gh` turns on auto-merge and the pull request joins the queue when
  they pass; with them green, it joins at once. **Never `--admin`**: it merges past the queue, which
  is the stale-base merge the queue exists to stop. Pass the number — a bare `gh pr merge` in a
  shared checkout acts on whatever branch is checked out.
- **Do not update a queued pull request with `main`**, or wait for a fresh run before queuing it:
  the queue's own run is that fresh run, on the result that will land. A push to a queued pull
  request removes it from the queue.
- **Combined batches.** Reviewed pull requests may still be merged into one combined pull request
  to save CI (the owner's ruling of 2026-10-19); the combined one is queued like any other. How many
  entries the queue groups into one run is a repository setting, not this file.

What makes the queue work is in `rules.yml`, and
[`apps/web/browser/nightly-split.test.ts`](../../apps/web/browser/nightly-split.test.ts) fails on
the loss of each: the `merge_group:` trigger with no filter under it, because the queue merges
nothing until `Repository rules` has reported on its ref and without the trigger every queued pull
request waits until the queue's timeout removes it; `cancel-in-progress` true for `pull_request`
alone, because a cancelled queue run is a failed required check; and no step reading the pull
request's payload (`github.event.pull_request.*`, `github.base_ref`, `github.head_ref`), which is
absent under `merge_group`. No step read it when the trigger was added, so every job runs there
unchanged. ⚠️ Since #3205 one step does, `Commit identity`, because only the payload tells a fork's
pull request from this repository's; each of its reads falls back to the queue's own field or sits
behind an `event_name` test, and the same file holds that (§"Commit identity — #3205").

**`nightly.yml` does not run on `merge_group`, by decision.** It is not a required check, so a
queue run of it could not hold a pull request back; its `report` job runs on every event but
`pull_request`, so a red queue run would open the nightly issue for a change that has not merged;
and the pull requests that change it, or what only it tests, already run it, through its `paths:`
filter (§"The nightly job — #866"). The
same test file fails if the trigger is added there.

⚠️ **Turning the queue on is a repository setting, and it comes after `merge_group` is on
`main`**: switched on first, every queued pull request waits for a check that never reports. It is
the owner's step, not a pull request's.

#### The browser install — #2207

⚠️ **Each browser shard's `Install the pinned Chromium` is `playwright install --only-shell
chromium` since [#2207](https://github.com/openzigs/onyourleft/issues/2207), with no
`--with-deps`, and a reviewer who remembers `--with-deps chromium` there is reading the old file.**
On 2026-11-05 the step reached its ten-minute stop three times before any test ran (runs
[42057183592](https://github.com/openzigs/onyourleft/actions/runs/42057183592) `browser-1`,
[42056612186](https://github.com/openzigs/onyourleft/actions/runs/42056612186) and
[42061599294](https://github.com/openzigs/onyourleft/actions/runs/42061599294) `browser-2`, each
attempt 1), and twice more came within a minute of it (563 s and 575 s). Every one of those logs
spent its time in apt: `--with-deps` installs nine packages the runner image lacks, all fonts or font tools
(`fonts-freefont-ttf`, `fonts-ipafont-gothic`, `fonts-wqy-zenhei`, `fonts-unifont` and five more),
**21.9 MB from the runner's Ubuntu mirror at 30 to 40 kB/s**, after an `apt-get update` that took up
to three minutes. Playwright's own CDN served the full Chromium, the headless shell and FFmpeg in
about 6 s on the same runners. Every shared library a headless Chromium needs was already on the
image — apt reported each one `already the newest version` — so the step now asks apt for nothing.

- **`--only-shell`**: a headless run with no `channel` launches Playwright's headless shell and
  never the full Chromium, so the full build (the larger download) was fetched for nobody.
  `nightly-split.test.ts` holds each browser shard to exactly this command, the workflow to no
  `--with-deps`, `install-deps` or `apt-get`, and the Playwright config to no `channel` and no
  headed run — a project given either would launch a browser the step did not install.
- **The fonts were not load-bearing**: the app bundles its own font, Barlow, and every browser shard
  was green without them on this change's runs below.
- **A library a future image drops** fails the gate's first launch with Playwright's `Host system is
  missing dependencies`, red and named, rather than slowly. The answer then is `--with-deps` back on
  this step, measured, not a longer stop.
- **Not a cache**: the slow half was apt, never the CDN, and a step-level `if:` to skip a cache hit
  is something `nightly-split.test.ts` forbids in this workflow. No stop moved: the step keeps its
  `timeout-minutes: 10`, now only a stop on a hung CDN.
- `nightly.yml` and `demo-video.yml` install the same way since
  [#2209](https://github.com/openzigs/onyourleft/issues/2209) (§"The nightly and demo installs —
  #2209" below). Until then they ran `--with-deps`, so a nightly frame was drawn with fonts the
  required gate's frame was not.

**Measured.** Before: 57 readings of the step over 19 runs of 2026-11-05 (16 completed runs and the
first attempts of the three that timed out), **13 to 35 s on 50 of them**, a median of 19 s, then
64, 86, 563 and 575 s, and the three stops at 612 to 613 s. After, on this change's pull request (each shard's
step, `completed_at` less `started_at`):

| Run | `browser-1` | `browser-2` | `browser-3` |
|---|--:|--:|--:|
| [42067675664](https://github.com/openzigs/onyourleft/actions/runs/42067675664) attempt 1 | 5 s | 4 s | 6 s |
| attempt 2 | 6 s | 5 s | 4 s |
| attempt 3 | 5 s | 5 s | 5 s |

**4 to 6 s on all nine**, against a median of 19 s before: the step no longer has an apt half,
which is where all five readings of 563 s and over spent their time. Every shard of all three
attempts was green. A slow day on Playwright's CDN is still possible and still
inside the ten-minute stop; nothing here measured one.

#### The nightly and demo installs — #2209

⚠️ **`nightly.yml`'s five browser installs and `demo-video.yml`'s two are `playwright install
--only-shell chromium` since [#2209](https://github.com/openzigs/onyourleft/issues/2209)**, as the
required shards' are since #2207, and a reviewer who remembers `--with-deps` there is reading the
old file. Every nightly project and the demo's `render-video.ts` launch the headless shell, and
neither workflow now asks apt for the fonts the required gate draws without, so a nightly frame and
a required one are drawn with the same fonts. `demo-video.yml` still asks apt for **ffmpeg**: the
image has none, and Playwright's own is built to record a page's video as WebM, with no libx264 for
the render's MP4. It is installed with `--no-install-recommends`, so it brings no fonts, and the
apt-source step stays load-bearing in that workflow alone.

`nightly-split.test.ts` holds each of them to the one install command, the nightly workflow to no
command that asks apt, and the demo's to ffmpeg's two. Since #2209 its apt rule reads each command a
workflow runs, a `run: |` block line by line, for `apt` or `apt-get` in any spelling (`sudo apt -y
install …`, `apt update`) as well as `--with-deps` and `install-deps`, and not a path through
`/etc/apt/`. Its channel and headed-run rule covers the launches a spec or a tool makes for itself
(`offline.browser.spec.ts`' persistent contexts, `tools/demo/render-video.ts`) as well as the
Playwright config.

**Measured.** Before, the step (`completed_at` less `started_at`) on the four scheduled nightly runs
of 2026-11-02 to 05 ([41434484136](https://github.com/openzigs/onyourleft/actions/runs/41434484136),
[41623071258](https://github.com/openzigs/onyourleft/actions/runs/41623071258),
[41817542650](https://github.com/openzigs/onyourleft/actions/runs/41817542650),
[42014927562](https://github.com/openzigs/onyourleft/actions/runs/42014927562)): **16 to 30 s on all
20**, a median of 19 s. On the demo's last five `Demo video checks`: 18, 20, 23 and 32 s, and
**684 s** on run [42121778580](https://github.com/openzigs/onyourleft/actions/runs/42121778580),
the stall #2207 measured. After, on this change's pull request, three attempts of each:

| Run | `2 of 5` | `3 of 5` | `4 of 5` | `5 of 5` | heavy | Run | `Demo video checks` |
|---|--:|--:|--:|--:|--:|---|--:|
| [42129669442](https://github.com/openzigs/onyourleft/actions/runs/42129669442) attempt 1 | 3 s | 5 s | 4 s | 5 s | 4 s | [42129669303](https://github.com/openzigs/onyourleft/actions/runs/42129669303) attempt 1 | 3 s |
| attempt 2 | 5 s | 4 s | 4 s | 6 s | 4 s | attempt 2 | 3 s |
| attempt 3 | 5 s | 5 s | 4 s | 3 s | 3 s | attempt 3 | 4 s |

**3 to 6 s on all 18**, against 16 to 30 s and one 684 s before. Every nightly browser job and the
demo check was green on every attempt. The nightly coverage report, which installs no browser, reached
its 30-minute stop on attempt 1 as the scheduled runs of 2026-11-04 and 05 did; it is not this
change's.

#### Where the time comes from next — owed before B9 and B12

⚠️ **The stop is 30 minutes since #651 and the job on the 7763 is about 1 460–1 520 s; a reviewer
who reads "25-minute" and "1 500 s" in the sections below as today's is reading history.** Each
section here is the measurement of its day; today's is §"Thirty minutes — #651".

⚠️ **The job is now 1206–1231 s of its 25-minute `timeout-minutes` on the slower runners — about
20.5 minutes, 82 % of the stop** — and every bundle still to come adds to it: rooms and their
conformance suite on Node and on `workerd` (#779–#781), and the two-browser room spec. A stop has to
be clear of what it stops (§4f's #423 reason), so this has to be answered **before** those land, not
by raising the stop again. The time is in two steps: Vitest with coverage (379–393 s) and the
browser gate (584–605 s). The candidates, in the order they cost least in what the job proves:

1. **Run the heaviest Vitest files outside coverage instrumentation — DONE by
   [#852](https://github.com/openzigs/onyourleft/issues/852), and it bought about one minute, not
   three.** `test:coverage` `--exclude`s the #545 near-field rides and the FIT decode fuzz, and
   `test:uninstrumented` runs them with no coverage in a step of its own (`Tests outside coverage`);
   `check:test-split` holds the two lists to the whole suite, once each. They still gate exactly as
   before; what the report lost is §5's to say. #651's ratio held — the pair took 28 s of test time
   uninstrumented against 82 s instrumented locally, and 57 s against about 307 s on the runners —
   but the saving is smaller than that ratio predicted, because the uninstrumented run is its own
   Vitest start-up and its wall time is the near-field file alone (43 s of a 45 s step: two files,
   two workers, one of them idle for most of it). Measured on the 7763, the runner #771 names:

   | | Run | CPU | Job | Vitest with coverage | Tests outside coverage | Both | Browser gate |
   |---|---|---|--:|--:|--:|--:|--:|
   | **Before** #852 | [36602099227](https://github.com/openzigs/onyourleft/actions/runs/36602099227) | EPYC 7763 | 1256 s | 399 s | | 399 s | 608 s |
   | **Before** #852 | [36610049975](https://github.com/openzigs/onyourleft/actions/runs/36610049975) | EPYC 7763 | 1257 s | 399 s | | 399 s | 610 s |
   | **Before** #852 | [36613423129](https://github.com/openzigs/onyourleft/actions/runs/36613423129) | EPYC 7763 | 1296 s | 416 s | | 416 s | 621 s |
   | **After** #852 | [36615071157](https://github.com/openzigs/onyourleft/actions/runs/36615071157) | EPYC 7763 | 1220 s | 297 s | 45 s | 342 s | 616 s |

   **The two Vitest steps went from 399–416 s to 342 s: about −63 s, n = 1 after.** The job went
   from 1256–1296 s to 1220 s, −50 s against the mean, inside what the browser gate alone varies
   by. The "before" rows are other branches' pull requests on the same tree ancestry (#842, #839),
   because no `main` run in that window printed its CPU; #850's own run
   ([36612643969](https://github.com/openzigs/onyourleft/actions/runs/36612643969), the tree this
   branch starts from) landed on a 9V74 at 1170 s with 376 s of coverage. **It did not free three
   minutes**, which is the threshold #852 set for reporting back: the rest has to come from option
   2 or from the browser gate, and both are the owner's. The next files by weight
   (`realistic-textures`, `GameView`, `racing-line`, `line-on-the-road`: about 100 s of test time
   under coverage on the 9V74) are slowed about 2× rather than 3× — measured locally, 29 s against
   14 s — so moving them too would buy perhaps 25 s more of wall time and lose four more files from
   the report.
   ⚠️ **#771's second `main` sample on the 7763 is still owed**: the one `main` run after #850's
   tree ([36615069379](https://github.com/openzigs/onyourleft/actions/runs/36615069379), 1150 s)
   printed no CPU. The CPU line in these logs is not the runner's: it is printed by one Vitest
   test (the racing-line timing), and only on some runs. ⚠️ **It is no longer owed, and a reviewer
   who remembers it as owed is reading the old file**: #864 found it in an earlier `main` run,
   [36615487288](https://github.com/openzigs/onyourleft/actions/runs/36615487288) (EPYC 7763,
   1276 s) — §"#771's second 7763 sample" above — and since #866 the `Record the runner's CPU`
   step prints every run's CPU.
2. **A second, non-required job for the heaviest gates — DONE by
   [#866](https://github.com/openzigs/onyourleft/issues/866), on the owner's ruling of 2026-09-29.**
   See §"The nightly job" below: what moved, what did not, and the trade.
3. **Not a larger runner**: §8 — always charged, even on a public repository.

#### The nightly job — #866

⚠️ **[`.github/workflows/nightly.yml`](../../.github/workflows/nightly.yml) — `Nightly heavy checks` — is
NOT a required check and cannot block a merge.** It runs at 03:17 UTC, on `workflow_dispatch`, and
on a pull request that changes that file (so a change to it is seen running before it merges), the
list in `apps/web/browser/nightly.ts`, or a test file only it runs. ⚠️ **Since
[#4676](https://github.com/openzigs/onyourleft/issues/4676) on no other**: its `paths:` also named both
`package.json` files, the Playwright config, `coverage-summary.mjs` and every spec with one nightly
describe among required ones, so #4656 (a list view), #4633 and #4635 (a dependency bump) each ran all
of it. `nightly-split.test.ts` derives the list: a spec counts when **every** describe in it is nightly.
For a nightly describe in any other spec, `gh workflow run nightly.yml --ref <branch>`. A
break in anything it runs is found **the next morning, not before the merge that caused it**: the
owner accepted that trade on 2026-09-29 for the checks below and **only** for checks that are not
safety gates. It must never be renamed `Repository rules` — the required context would then report
twice — and `nightly-split.test.ts` fails if it is.

| Moved out of `Repository rules` | Seconds it cost there (run 36634388848, EPYC 9V45) | Why it is not a safety gate |
|---|--:|---|
| `test:uninstrumented` — the #545 near-field rides and the FIT decode fuzz | 28 (its own step) | the near plane is drawing; the fuzz is a robustness sweep, and the decoder's named refusals (XXE, a bad CRC, the bounds) are unit tests that stay in `test:coverage` |
| `game.browser.spec.ts` §"the realistic world — ADR 0026" and §"#545" | 69 (the `?realistic` load) | the opt-in realistic world's look and cost; its one network claim, that the DEFAULT world fetches none of it, rests in the required job on `realistic-offered.test.ts` and `precache.test.ts` |
| `game.browser.spec.ts` §"the trees' levels of detail — #617" | 56 (the `?realistic&trees` load) | triangle and draw-call budgets in the realistic world |
| `realistic.browser.spec.ts` — the owner's instruments (#616) | 36 | a measuring tool for a page that ships in no build |
| `realistic-textures.test.ts` ([#1076](https://github.com/openzigs/onyourleft/issues/1076), the owner's ruling of 2026-10-03; in `test:uninstrumented`) | ~30 on the EPYC 7763 (run 37131982824) | the opt-in realistic world's KTX2 pipeline and dressed rider, #866's class |
| `reflow.browser.spec.ts` §"the dark palette — #672, nightly since #1076" ([#1076](https://github.com/openzigs/onyourleft/issues/1076), same ruling) | ~22 on the EPYC 7763 (run 37131982824) | the same layout walk as the light palette's, which STAYS required; the dark palette's colours stay required in `theme`, `links`, `button-hierarchy` and `controls-first` |
| `list-detail.browser.spec.ts` §"#941 — the drawings’ cost to each primary" ([#1137](https://github.com/openzigs/onyourleft/issues/1137), the owner's ruling of 2026-10-05) | 32.6 s of case time on the EPYC 7763 (run 37244296171) | layout: how far a primary moves under the cards' drawings. #941's `aria-hidden` drawing and 44 × 44 link stay required, as do `controls-first`'s fold and #670's primaries |
| `list-detail.browser.spec.ts` §"#1072 — a card carried into its detail" ([#1137](https://github.com/openzigs/onyourleft/issues/1137), same ruling) | 15.7 s of case time (same run) | motion: the carry and its by-address control. Its reduced-motion case stays required, and holds that a press with no preference carries as its control |
| `motion.browser.spec.ts` §"the route cross-fade — #945, how it runs" ([#1137](https://github.com/openzigs/onyourleft/issues/1137), same ruling) | 3.2 s of case time (same run) | the fade itself: one transition, its control, its duration. Of #945's 21.6 s only these are the fade alone; reduced motion, every ride-route case (safety), focus and a hanging transition stay required |
| `sections.browser.spec.ts` §"#1014 — a screen of sections uses a tablet’s width" and §"… read across, in rows" ([#1137](https://github.com/openzigs/onyourleft/issues/1137), same ruling) | 16.6 + 17.4 s of case time (same run) | layout: columns and row order on a tablet. #1014's detail panes, #1026's row balance, `controls-first`'s fold and `reflow`'s walks stay required |

**What stays required, whatever it costs**: anything that gates trainer control; privacy (no
network, no picture, masking, scoping, erasure); licences and notices; accessibility and layout;
and the wiring gate. ⚠️ **One exception, the owner's of 2026-10-03
([#1076](https://github.com/openzigs/onyourleft/issues/1076#issuecomment-5974417148))**:
`reflow.browser.spec.ts`' walk in the DARK palette is nightly. Layout stays required — the same
walk in the light palette, the one every rider starts in, is in `test:browser` — and the dark
palette's colours stay required in `theme`, `links`, `button-hierarchy` and `controls-first`; what
moved is the repeat of the layout walk in the second palette. ⚠️ **And four more, the owner's of
2026-10-05 ([#1137](https://github.com/openzigs/onyourleft/issues/1137))**, to bring the job 180 s
clear of its stop on the EPYC 7763: #941's card-shape margins, #1072's card carry, #945's
cross-fade and #1014's two-column sections — layout and motion of the DEFAULT world, the first
nightly checks that are not about the realistic world or a second palette. Where a describe held an
accessibility or safety half it was SPLIT and only the appearance half tagged: reduced motion (#945
and #1072), focus under a fade, every #945 ride-route case, #941's `aria-hidden` drawing and 44 × 44
link, #1014's detail panes and #1026's row balance stay required, and each `nightly.ts` entry names
the required test still holding its claim's other half. A reviewer who reads "accessibility
and layout" here as admitting no exception is reading it before those rulings, and any further one
is the owner's to make, not a tag added in passing. The browser half of the split is a Playwright **tag**: a describe carrying
`@nightly` runs in the `nightly` project and in neither `chromium` nor `game`, so every test is in
exactly one run by construction, and the tagged describes must equal the reviewed list in
`apps/web/browser/nightly.ts`, each with its seconds and its reason — adding a tag anywhere else is
a red `nightly-split.test.ts`, not a quiet move. `check:test-split`, still required, fails a Vitest
file in neither run.

⚠️ **Since [#1280](https://github.com/openzigs/onyourleft/issues/1280) it also takes the coverage
report**, which is a report and not a check: three steps run `test:coverage` — the
required job's own Vitest files, under V8's instrumentation — publish the table to the run's
summary and upload the HTML as the `coverage-report` artefact. Nothing left the required job but
the table (§"Coverage out of the required job — #1280"). ⚠️ **Since
[#1701](https://github.com/openzigs/onyourleft/issues/1701) the three are the `coverage` job, on a
runner of its own** (§"Coverage in a job of its own — #1701" below); a reviewer who remembers them
as the last steps of `heavy` is reading the old file. ⚠️ **Since
[#2285](https://github.com/openzigs/onyourleft/issues/2285) the run is divided between jobs — since
[#3341](https://github.com/openzigs/onyourleft/issues/3341) five, since
[#5173](https://github.com/openzigs/onyourleft/issues/5173) six, `coverage-1` to `coverage-6` —
and `coverage` merges their results into the one report** (§"Two coverage jobs — #2285",
§"Five coverage jobs — #3341" and §"Six coverage jobs and one beside them — #5173" below). The reporting steps carry `if: ${{ !cancelled() }}`, from
when they followed the browser checks, so a red coverage run still publishes what it measured. A test
that fails under coverage there turns the nightly job red and opens its issue, deliberately: the
same test passed in the required job, so it is one that passes only without instrumentation.

**What it bought, on the runner, with the CPU each run printed** — n = 1 after, so read it as one
sample and not a figure:

| | Run | CPU | Job | Vitest with coverage | Tests outside coverage | Browser gate |
|---|---|---|--:|--:|--:|--:|
| **Before** #866 (after #852) | [36615071157](https://github.com/openzigs/onyourleft/actions/runs/36615071157) | EPYC 7763 | 1220 s | 297 s | 45 s | 616 s |
| **Before** #866, `main` | [36634388848](https://github.com/openzigs/onyourleft/actions/runs/36634388848) | EPYC 9V45 | 860 s | 199 s | 28 s | 431 s |
| **After** #866 | [36637978753](https://github.com/openzigs/onyourleft/actions/runs/36637978753) | EPYC 7763 | 887 s | 296 s | — | 338 s |

On the 7763 that is **−333 s** of job: 45 s of Vitest and 278 s of browser gate, the gate's four game
loads now two (the plain page 25 s, `?shadow-map` 39 s). The nightly run on the pull request that
made it took 281 s on an Intel Xeon 6973P-C
([36637979054](https://github.com/openzigs/onyourleft/actions/runs/36637979054)): 35 s of Vitest
and 201 s of browser checks.

**A red nightly run opens an issue titled `Nightly heavy checks failed`**, or comments on it while
it is open, from a second job whose token holds `issues: write` and nothing else and which checks
nothing out. Since #1285 (from #1286's review) the body lists each step that ended `failure` or
`cancelled`, read from the run's own jobs — one issue serves a browser check, a fuzz case and a
test that fails only under coverage, so it has to say which; the read needs no permission beyond
`issues: write` on a public repository (measured, run 38262275064), and a read that fails says so
in the body rather than costing the issue. Close the issue once a nightly run is green. The job that runs the checks is
read-only, pins its actions to the same SHAs as `rules.yml`, and runs on `ubuntu-latest`.

#### The stored light's nightly check — #4846

The last step of `heavy` is `light:bake -- --stands`: for every built-in route with stored light
(ADR 0118) it gathers the scene again from the published archive and fails where what stands in a
square is not what the light's files say stood there. **It is the only check that sees a change of
the CODE that places a plant or builds a house**: `apps/web/tools/light/shipped.test.ts`, required,
compares digests of the route's files, which such a change does not touch. So a pull request that
moves the planting merges green, and the nightly issue says so the next morning; run the command by
hand to know before. Nobody rides wrong light meanwhile, since a ride compares the same marks as it
goes and draws the device's own.

- **On `main` alone**, with the archive's read token (§"The basemap archive's read token — #2275"),
  which this step and `Tests outside coverage` are the only two to be given. It has `!cancelled()`, so
  it runs after a red check too.
- **A command and not a Vitest file**: a whole route takes longer than a Vitest case may.
- **What it costs**: 11 s for the Central Park loop on the Mac it was written on, 2026-12-25, where
  `test:uninstrumented` took 57 s against 98 to 157 s in six runs of this job: so 20 to 30 s on a
  runner, an estimate until its first night with the loop's light, since the archive cannot be read
  from a branch. With no light it was 2 s there. ⚠️ About 5 s of it is fixed and the rest grows with the
  route's length, so all ten routes, 317 km, would be some minutes and want a job of their own.

#### Two nightly browser shards — #1675

⚠️ **The nightly browser checks are two jobs since [#1675](https://github.com/openzigs/onyourleft/issues/1675)**,
and a reviewer who remembers one `Nightly browser checks` step running `test:browser:nightly` is
reading the old file. On one worker the whole set took 804 s of its 840 s stop (`GATE_BUDGET_MS`)
on run [40141730529](https://github.com/openzigs/onyourleft/actions/runs/40141730529), and runs
40139013583 and 40138498505 stopped there with 9 to 15 tests not run. Per file, from that run's
log: `realistic.browser.spec.ts` 346 s (404 s on 40139013583), `game.browser.spec.ts` 337 s, and
the four default-world files 111 s together.

- `test:browser:nightly:shard-1`, in the `heavy` job: every nightly spec but the realistic page.
  ⚠️ Since #4701 the game spec alone: §"The game spec alone in its shard — #4701" below.
- `test:browser:nightly:shard-2`, in `browser-2`: `realistic.browser.spec.ts`, whose levers each
  add a load of the owner's page, alone on its runner. ⚠️ Since #1698 that page is split across
  four jobs — six spec files since #1626 and #1815, five nightly browser jobs in all: see "Four
  nightly browser shards — #1698" below.

Split **by file**, not with Playwright's `--shard`, which balances by test count and would have
put the game spec's 54 cases alone in one half; the game spec's loads share a worker fixture, so
dividing that file pays for them twice. Both halves keep one worker and the 840 s stop.
`nightly-split.test.ts` holds every spec with a nightly describe in exactly one half, each half in
a job of its own, and the `report` job over both. `test:browser:nightly` stays the whole set as one
command, locally.

**A test a run did not reach is named, and fails the run**:
`apps/web/browser/not-run-reporter.ts` is a reporter of every run the config makes (the required
gate's as well), and prints each test Playwright counts as `did not run`, plus one `::error`
annotation on Actions with the same list.

**Measured on #1675's pull request** (Playwright's own `passed (…)` figure, which it rounds to a
tenth of a minute; headroom is 1 − that over 840 s):

| Run | Half 1 CPU | Half 1 | Headroom | Half 2 CPU | Half 2 | Headroom |
|---|---|--:|--:|---|--:|--:|
| [40151121747](https://github.com/openzigs/onyourleft/actions/runs/40151121747) | EPYC 9V74 | 342 s, 83 cases | 59 % | EPYC 7763 | 444 s, 5 cases | 47 % |
| [40152222482](https://github.com/openzigs/onyourleft/actions/runs/40152222482) attempt 1 | Xeon 8573C | 342 s | 59 % | EPYC 7763 | 462 s | 45 % |
| 40152222482 attempt 2 | EPYC 9V45 | 258 s | 69 % | EPYC 9V45 | 246 s | 71 % |

⚠️ **The second half is the one to watch**: `realistic.browser.spec.ts` grows by one load of the
owner's page per lever (#1657 added the fifth), about 60 to 90 s each on the EPYC 7763, so one or
two more levers bring it under 40 % there. The next cut is that file's own describes divided
between two jobs, not a longer stop. The first half has not yet been measured on a 7763.


#### Four nightly browser shards — #1698

⚠️ **The owner's realistic page is split across four jobs since
[#1698](https://github.com/openzigs/onyourleft/issues/1698)** — three spec files in three jobs as
#1698 left it, and since #1626 and #1815 six files in four (the table below) — and a reviewer who remembers
`browser-2` running every realistic case is reading the old file. On combined PR #1693's run
[40188796060](https://github.com/openzigs/onyourleft/actions/runs/40188796060) (EPYC 7763) that one
file's eight cases, 17 loads of the page, all passed and still reached the 840 s stop: 68 s for
#616's two loads, 148 s and 111 s for the tree levers' five, 43 s for the village, 77 s for the
mapped blobs, 114 s for the decorations' three, and 143 s and 126 s for #1623's four.

| Script | Job | Spec | Describes | Loads | On 40188796060 |
|---|---|---|---|--:|--:|
| `test:browser:nightly:shard-1` | `heavy` | every nightly spec but the page's; since #4701 `game.browser.spec.ts` alone | (#1675) | — | — |
| `test:browser:nightly:shard-2` | `browser-2` | `realistic.browser.spec.ts` | #616, #1623, since #3283 its moving cars | 7 | 337 s |
| `test:browser:nightly:shard-3` | `browser-3` | `realistic-trees.browser.spec.ts`, since #1626 `realistic-wreath.browser.spec.ts`, since #3286 `realistic-field-life.browser.spec.ts`, since #4701 `list-detail`, `motion`, `open-world`, `reflow` and `sections` | #1283, #1294, #1523, #1626, #3286 | 7 | 259 s |
| `test:browser:nightly:shard-4` | `browser-4` | `realistic-town.browser.spec.ts` | #1559, #1624 (#1625, #1626), #1689 | 7 | — |
| `test:browser:nightly:shard-5` | `browser-5` | `realistic-mapped.browser.spec.ts`, since #1815 `realistic-delivery.browser.spec.ts` | #1657, #1636, #1815, #1971 | 7 | — |

The last column is the sum of those cases on the one-job run, not a run of the shard; #1626's
loads (one in the town's shard, the wreath's two in the trees') came after it. Split by
describe into files, as #1675 split by file, so each shard is still a file filter that
`nightly-split.test.ts` can hold every nightly spec to exactly one of; the load they share is
`apps/web/browser/realistic-ride.ts`. The same test now also holds **each shard's loads of the page
times the slowest load measured** (72 s, #1623's case on that run) **at or under 60 % of the 840 s
stop**: 7 loads is the most one shard may hold, so a lever that would take a shard past it is a red
case in the required suite, not a nightly run that stops. It counts `ride(page` and `ridden(page`
calls in each nightly describe, and refuses a realistic spec whose loads it counts as none.
`report` needs every job.

⚠️ **Five shards since the combined PR that merged #1626, #1636 and #1689 together.** Each added one
load to `realistic-town.browser.spec.ts` and each passed alone; together the file held 9 loads, past
the 7 a shard may hold. The mapped towns' describes (#1657's lever, #1636's city centre) moved to
`realistic-mapped.browser.spec.ts` in `browser-5`, by the procedure below; the heading keeps
#1698's name because the spec files cite it. The loads column counts as the test does, lexically:
#1636's case loads the page twice in one loop, so `browser-5` makes four loads, and five since
#1815's Delivery village frame joined it.

**Where the next lever's describe goes**: shards 2, 3, 4 and 5 hold 6, 7, 7 and 4 loads (504 s is
the cap: 7 loads; counted lexically on 2026-10-29 for #1815, which found shard 4 at 7 since #1566),
so a describe with one load in shard 3 or 4 is a red case. Put it in the shard with the
fewest loads (shard 5); if every shard would pass 7, add `realistic-<name>.browser.spec.ts`,
a `test:browser:nightly:shard-6` script and a `browser-6` job copied from `browser-5`, name the new
`spec` in `nightly.ts`, and add the job to `report`'s `needs`. The load count is lexical, so a
load made through an alias of `ride` or a direct `page.goto` of the page is not counted: call `ride`.

⚠️ **Shard 5 is at 7 (counted lexically 2026-11-15, for #1638): the mapped file's 3, #1815's 2
and #1971's race 2.** #1638's `cityfar` candidate has no nightly load for that reason, and none
anywhere: a per-case timeout is ruled out (#1688), so its city-centre run is read on #1636's two
loads in shard 5, and the wiring in `realistic/config.test.ts`. The next lever's describe in shard 5
needs `browser-6`, by the procedure above.

⚠️ **#3286's field life is in shard 3, in `realistic-field-life.browser.spec.ts`** (a maintainer
decision of 2026-11-29, landing #3384). #3283's moving cars and #3286's field life each added one
load to `realistic.browser.spec.ts`, each passed alone, and together shard 2 held 8 loads (576 s
against the 504 s cap). Counted lexically on 2026-11-29: shards 2, 3, 4 and 5 held 7, 6, 7 and 7
without the field life, so shard 3 was the only one with a load to spare, and it was also the
fastest `browser-*` job in every recent reading: on run
[46296740807](https://github.com/openzigs/onyourleft/actions/runs/46296740807) (#3384's head
864128730, before this merge) `browser-2` took 551 s and `browser-3` 204 s, and on run
[46282541945](https://github.com/openzigs/onyourleft/actions/runs/46282541945) (#3412's head
fc93198c) 563 s and 318 s, each the job's started-to-completed seconds from the Actions API. The
field life's describe moved, unchanged, into a file of its own run in shard 3, as the wreath's
was; no cap, stop or per-case timeout moved. Shard 3 is now at 7 too, so every realistic shard is
full and the next lever's describe needs `browser-6`, by the procedure above.

#### The game spec alone in its shard — #4701

⚠️ **A nightly browser run that says a spec "did not run" was stopped by the clock, and the failure
is in another file.** On pull request #4696's run
[51240519153](https://github.com/openzigs/onyourleft/actions/runs/51240519153) the browser stopped
in `sections.browser.spec.ts` and its last two cases did not run. The log's own line is `Timed out
waiting 840s for the test suite to run`: Playwright stopped itself at `GATE_BUDGET_MS`, and nothing
in the sections spec was slow (23 s for the nine cases that ran) or had crashed.

What used the time was the game spec, the first file of that shard. Playwright starts a new worker after a
failed case, and that spec's loads of `game.html` are worker fixtures, so **one failed case pays for
every load again**: #618's failed at 03:53:45, 4 min 54 s in, and the realistic and town harnesses
then loaded a second time. Run
[51251519895](https://github.com/openzigs/onyourleft/actions/runs/51251519895) had two failures there
and stopped with 71 cases not run. A shard that takes 388 to 501 s when it is green took 592 to
853 s with a failure in it.

So since #4701 `game.browser.spec.ts` is alone in shard 1, and the five default-world files that
shared it run in shard 3, which took 119 to 194 s on six runs of 2026-12-22 and 2026-12-23. Those
files' cases came to 133 to 149 s together, so that shard is at about 350 s of its 840 s stop on
those figures, and a failed game case no longer takes another file's cases with it. No stop moved.
**Read the game spec's failure first; what did not run after it is its consequence.**

#### Coverage in a job of its own — #1701

⚠️ **`test:coverage` and its two reporting steps are the `coverage` job (`Nightly coverage
report`) since [#1701](https://github.com/openzigs/onyourleft/issues/1701)**, not the last three
steps of `heavy`. In `heavy` they ran after browser shard 1, under that job's 1 800 s stop, and
the job used 998 to 1 276 s of it on #1699's runs, 55 to 71 %. On the scheduled run
[40853930991](https://github.com/openzigs/onyourleft/actions/runs/40853930991) (2026-10-29) it
took **1 242 s**: `Tests outside coverage` 42 s, `Nightly browser checks (1 of 5)` 377 s and
`Tests under coverage` 783 s. The coverage step grows with every test file, so a slow runner would
have stopped the job and cancelled shard 1's tests with it.

The new job is `heavy`'s steps with no Chromium, because the required job's `Tests` shard installs
no browser either, and its stop is 30 minutes. `heavy` keeps its own 30 minutes, and Playwright's
840 s `GATE_BUDGET_MS` still stops shard 1 before the job's stop would. `report` needs every job,
and `nightly-split.test.ts` refuses a coverage run that shares a job with any other suite.
`nightly-split.test.ts` also holds **every nightly job's slowest measured run at or under 60 % of
its own stop**. It reads the figures from the table between the two `nightly-measurements`
markers, one column per job id — ⚠️ since #5173 the table in §"Six coverage jobs and one beside
them — #5173" below (#3341's and #2285's, in their own sections, before it); the one here is #1701's, kept as it was
measured. `report` is left
out because it runs only after a red run. A new job needs a column, and the table needs at least
three rows. Each figure is the job's own seconds, from its start to its end, as the Actions API
gives them (`gh api repos/openzigs/onyourleft/actions/runs/<id>/jobs`), not counting the time it
queued.

| Run | Event | heavy | coverage | browser-2 | browser-3 | browser-4 | browser-5 |
|---|---|--:|--:|--:|--:|--:|--:|
| [40974080277](https://github.com/openzigs/onyourleft/actions/runs/40974080277) attempt 1 | `pull_request` | 565 | 896 | 551 | 431 | 277 | 344 |
| [40974044131](https://github.com/openzigs/onyourleft/actions/runs/40974044131) | `workflow_dispatch` | 571 | 808 | 491 | 289 | 332 | 496 |
| 40974080277 attempt 2 | `pull_request` | 588 | 906 | 344 | 292 | 278 | 307 |

The stops are 1 800 s for `heavy` and `coverage` and 1 200 s for each browser shard, so the slowest
readings are 33 %, 50 %, 46 %, 36 %, 28 % and 41 % of them. `Tests under coverage` itself took 873,
783 and 882 s. The CPUs, in column order:

- Attempt 1: all EPYC 7763 except `browser-4`, an EPYC 9V74.
- The dispatch: EPYC 7763 for `heavy`, `browser-2` and `browser-4`, EPYC 9V74 for `coverage` and
  `browser-3`, and a Xeon Platinum 8370C for `browser-5`. That run went red: #1636's city-centre
  case reached its 300 s test timeout there, so its 496 s includes a case that hung.
- Attempt 2: a Xeon Platinum 8370C for `heavy`, an EPYC 7763 for `coverage`, a Xeon Platinum
  8573C for `browser-2`, and EPYC 9V74 for the other three.

The coverage job is the one closest to its bound: 60 % of 1 800 s is 1 080 s, 174 s more than its
slowest reading. When a new row turns this red, split `test:coverage` between two jobs, as #1675
split the browser checks. Do not lengthen the stop or change the 60 %. ⚠️ #2285 did that split.


#### Cheaper cases under coverage — #1688

⚠️ **From 2026-11-04 the `coverage` job was red on every nightly run**, and the table above did not
show it: its three rows predate it. A case past Vitest's 5 s timeout under coverage turned it red,
a different case most nights, and on the EPYC 7763 the job came within seconds of its 1 800 s stop.
The owner's ruling for #1688 (2026-11-06): make those cases cheaper, and **never raise a timeout
or the job's stop**. Four readings before, each the coverage job's own seconds from the Actions
API, with the slowest Vitest file's own seconds:

| Run | Event | CPU | coverage | `landform.test.ts` | Red cases |
|---|---|---|--:|--:|---|
| [42014927562](https://github.com/openzigs/onyourleft/actions/runs/42014927562) | `schedule` | EPYC 7763 | 1 761 | 1 276 | `people` (side road) 5.8 s, the 32x ride 5.0 s, `worship-steeple` 7.3 s |
| [42039098957](https://github.com/openzigs/onyourleft/actions/runs/42039098957) | `workflow_dispatch` | EPYC 7763 | 1 798 | 1 290 | `people` ×2, the 32x ride, `worship-steeple` 7.1 s, `landform-levelling` |
| [42067419110](https://github.com/openzigs/onyourleft/actions/runs/42067419110) | `workflow_dispatch` | EPYC 9V74 | 1 469 | 989 | `worship-steeple` 5.8 s |
| [42206133669](https://github.com/openzigs/onyourleft/actions/runs/42206133669) | `schedule` | EPYC 9V45 | 1 201 | 826 | two hairpin walks, 6.2 and 6.5 s, `mapped-paint` 5.7 s |

Over 19 red runs from 2026-11-04 to 2026-11-06 the cases that failed most were
`line-on-the-road.test.ts`'s hairpin walks (11 runs), `worship-steeple.test.ts` (9), the 32x ride
in `simulated-rider-wiring.test.tsx` (7), `people.test.ts`'s side roads (6 and 5),
`mapped-paint.test.ts` (5), `corridor-wiring.test.tsx` (4) and `chase-camera-bend.test.ts` (4).

**Where the time was.** A CPU profile of one worker under `--coverage` (`NODE_OPTIONS=--cpu-prof`
with `--pool=threads`) put each of those cases' time in one of four loops. V8's block coverage counts
every branch a loop takes, and a loop that branches per cell or calls a closure per row ran 5 to 12
times slower under it than without; none of them is slow in a ride.

| Loop | What it cost, locally, under coverage | Now |
|---|---|---|
| `land-class.ts` §`chamfer`, a branch per cell | 2.0 of `mapped-paint`'s and `worship-steeple`'s 2.4 s | the edges written out beside a branch-free interior; 0.25 → 0.23 ms a chunk without coverage |
| `terrain.ts` §`retracedRows`, every point against every stretch | 1.5 of each hairpin case's 2.4 s | stretches filed by 8 m cell |
| `landform.ts` §`groundTop`, every item against every row, through a closure | 0.7 of each frame-drawing case's 1.7 s | rows skipped by run-of-eight boxes, no closure |
| `landform.test.ts`'s walk over every triangle for each metre of a ray | 331 of the file's 495 s | triangles looked up by cell; `surfaceTop` allocates nothing per triangle |

Each gives the answer it gave: `land-class.test.ts` §"the chamfer, cell by cell" holds `chamfer` to
the passes with a test per cell, `landform.test.ts` §"this file's own lookup" holds the cells to the
walk, and the rest is held by the tests that were already there (`out-and-back.test.ts` for the
retrace, `arrangement-unchanged.test.ts` and #2099's for the boxes). Two cases are also split in
two, doing no less: each hairpin walk meets at the step nearest the apex, and each of `people.test.ts`'s
#1619 claims is a case beside its control. No timeout, no stop and no worker count moved.

Readings after, on the branch (`gh workflow run nightly.yml --ref`):

| Run | Commit | CPU | coverage | `landform.test.ts` | Red cases |
|---|---|---|--:|--:|---|
| [42279690792](https://github.com/openzigs/onyourleft/actions/runs/42279690792) | f4e83683 (the loops) | EPYC 7763 | 1 448 | 282 | the radius-12 m hairpin walk 5.2 s, the crossroads 5.2 s, `corridor-wiring` 5.1 s, `lap-race-wiring`'s recorded ride at its own 10 s |
| [42287054864](https://github.com/openzigs/onyourleft/actions/runs/42287054864) | 10c5c741 (and the splits) | Xeon 6973P-C | 1 015 | 176 | none: every job of the run green |
| [42292364270](https://github.com/openzigs/onyourleft/actions/runs/42292364270) | 0bb1373f (10c5c741 and this section) | Xeon Platinum 8370C | 1 444 | 288 | the 32x ride 5.0 s, `corridor-wiring` 5.1 s |

⚠️ **None of these readings is a row of the table above**, and neither are the four before it: each
is past that table's 60 % bound (1 080 s), which `nightly-split.test.ts` would turn red, and the
answer that section gives, two coverage jobs, is not #1688's to make. The table still holds the
2026-10-29 figures, so that case is green on a bound the job no longer keeps: the slowest reading
since is 1 798 s, and the slowest after #1688 is 1 448 s. ⚠️ Since #2285 the table
`nightly-split.test.ts` reads is §"Two coverage jobs — #2285"'s, of the split's own runs.

**What is left.** The job's time is now the suite's whole work over the runner's two cores, not
one file: on the 7763 the Vitest run summed 3 374 s of case time against 4 320 s before, and
`near-tree-fade.test.ts` (455 s) is its slowest file. A case's time on the 7763 under coverage is
about four times its time alone on a development Mac under coverage, so a case that takes more than
about a second there is near the 5 s timeout on that runner. The two still red on the third
reading, and the cases nearest them, all draw whole frames — scenery, ground and the standing of
every item on it — with no one loop the larger part: `corridor-wiring.test.tsx`'s late read and the
32x ride (each two whole rides compared, so not split as the hairpin walks were),
`lap-race-wiring`'s recorded ride (9.6 s of its own 10 s on the 8370C) and the bot-and-ghost
hairpin walks (their own 30 s). What would move them is a cheaper `sceneFrame` as a whole, or a
change to this job's shape — the two coverage jobs this section's table already calls for, or
fewer Vitest workers on the two-core runner — and those are the owner's to choose.

##### The slow game files and two graph walks — #4701

The nightly runs of 2026-12-22 and 2026-12-23 were red on cases past their limit under coverage,
in eleven game files and the two walks of the module graph. Each now does less work, and **no
limit moved and no case was dropped**. What was cut, by its shape, so that the next one is read
against it:

- **Frames nobody reads.** The open-world files ride to the first junction in longer frames
  (`turned-off-road`, `junction-surface`, `junction-corner`, `offered-ways`' dense town, both
  `capture-*-wiring` files) and keep the frames their cases read as they were. ⚠️ Not from a start
  nearer the junction: the road behind a route's start is not drawn, so what the case reads is not there.
- **A whole frame for one part of it.** `turnaround-markings` builds the corridor alone, and a case
  holds that corridor to the frame's own.
- **The same place asked again.** `close-passes-ground`, `ways-out-villages`, `rail-track`.
- **A case that is a ride.** `close-passes-ground`, `footway-surfaces` and `ways-out-villages` split
  the ride by stretch or by lap, each with its own count that it was not vacuous. ⚠️ A lap is
  ridden straight through: what is held from the frame before is part of what is tested.
- **The way there, in the first case.** `u-turn-press` and `junction-corner` ride to the press or to
  the first watched frame in a hook, which has 10 s, and the watched stretch is three cases, not two.
- **Warm-up inside the timed case.** `landform-levelling` warms up in a hook. Its timing was already
  a ratio of two builds on the thread's own time, so it is judged under coverage as it was.
- **The ground under a point**, in the product: `landform.ts` §`groundHeightsUnder` reads a box for
  each pair of rows and each quad before its triangles. `landform-boxes.test.ts` holds the answers
  to a walk over every triangle. Since #4709 the pairs a point may lie between are found by
  halving (§`rowLimits`), whichever way the road runs: a box alone skips rows only on a road that
  runs north or east. `landform-rows.test.ts` holds every answer to the reading before, bit for bit.
  Since #4749 a pair of rows has a box for each side, and the side a point is not on is left out by
  one test. At a road's end the rows past it lie on one another, and only a point within 1 cm of
  that one cross-section pays for it: a frame's own points do not, and a frame there costs less
  than one mid-road. ⚠️ **Profile it on more than one heading**:
  `pnpm run scene:profile -- --heading 0,20,45` from `apps/web` (`tools/scene-profile/`) rides the
  made-up street grid and lists each function's own time, `--to end` rides to the road's end, and
  its first line says which way the road ran. A road due north is the cheapest there is for a box
  square to the axes: #4709's row scan measured 0.26 ms a frame on it, 0.87 ms turned 20° and
  1.44 ms at 45°. Since #4768 a share is of the profile without the profiler's own calls and idle
  time, so two rides' shares compare; a function is one line, by its script, line and column; and
  `--length` takes no road under 2 200 m, the shortest that holds the town.
  Since #4768 too, a ground's four tables are made once a build and not once a reading
  (§`groundTables`, `landform-tables.test.ts`): a frame reads its one ground four to eight times,
  and making them again was 27 to 37 µs a frame. They are kept only while the mesh's `lease` is
  the last build's, so ⚠️ **a copy of a ground that is to be written drops the lease**.
- **Parsing a file that cannot match.** The two walks read a file's imports only if its text holds
  one of the names, or a backslash that could spell one.

On a development Mac under coverage, with two workers, the slowest case of those files is 1.6 s and
the slowest hook 3.0 s, where they were 3.8 s and 8.2 s. On the nightly's slowest runner, the EPYC
7763, `u-turn-press` was still at 4.9 s and `junction-corner` at 4.3 s on this change's first run,
which is why the two ride there in a hook since. Its second run put the third coverage job on a
slower 7763 still, and three files #4701 does not name went past 5 s there (`ride-group`,
`turnaround-coast`, `moving-cars-scene`), with `solo-draft-wiring`, `turnaround-grade`,
`realistic-choice` and `stage-chooser-imports` at 4.6 s to 5.0 s: those seven were cut too, by the
same means. ⚠️ **A synchronous hook is timed as well**: its 10 s is for all of it, so two long
set-ups take a `beforeAll` each.

#### Two coverage jobs — #2285

⚠️ **Five since [#3341](https://github.com/openzigs/onyourleft/issues/3341)** (§"Five coverage jobs
— #3341" below): the game half outgrew its stop. This section is the two-job split as #2285 made it.

⚠️ **The nightly coverage report is three jobs since
[#2285](https://github.com/openzigs/onyourleft/issues/2285)**, and a reviewer who remembers one
`coverage` job running `test:coverage` is reading the old file. `coverage-1` (`Nightly tests under
coverage (1 of 2)`) runs `test:coverage:shard-1`, `coverage-2` runs `test:coverage:shard-2`, and
`coverage` (`Nightly coverage report`) downloads what each wrote, runs `test:coverage:merge` and
publishes the summary and the HTML as the one job did. The owner's ruling (2026-11-06): two jobs on
the standard runner, and never a longer timeout, stop or cap. Each half keeps the one job's
30-minute stop; the merge's is 15 minutes. `report` needs all three.

**How the run is divided.** By path: the first half is every file under `apps/web/src/game/` (225
of the run's 1 048 on 2026-11-07), the second every other file. From the logs of the one job's runs
[42292364270](https://github.com/openzigs/onyourleft/actions/runs/42292364270) and
[42279690792](https://github.com/openzigs/onyourleft/actions/runs/42279690792), each file's case
time as the reporter prints it: `apps/web/src/game/` held **1 780 and 1 813 s** of 3 329 and
3 374 s, and every other file 1 549 and 1 561 s. Its three heaviest files are game files
(`near-tree-fade.test.ts` 433–455 s, `landform.test.ts` 282–288 s, `near-field-street.test.ts`
226–248 s), and each runs in one worker whichever half it is in.

⚠️ **Not by Vitest project, as the required run's two parts are (§"Two Vitest shards — #2154").**
With a `--project` filter, Vitest's v8 provider keeps only the selected projects' roots in the
report (`coverage.DM_a_rWm.js`: "If --project filter is set pick only roots of resolved
projects"), so what one package's tests run in another vanishes. Measured: `--project store` and
`--project domain` as two halves, merged, came to 5 900 covered lines where the two in one run
came to 6 009 — `hpke-testing.ts` alone fell from 128 lines to 22, because the store's tests run it.
Selected by PATH (`packages/store/` and `packages/domain/`) the merged halves equal the one run file
for file: 1 086 files, 6 099 covered lines each. Over the whole suite, locally: the merged halves
and `pnpm run test:coverage` each reported 1 102 files with identical totals for every file, and
63 091 against 63 082 covered lines, the difference being which timing cases each run had red on
a machine at a load average of 50. `check:test-split` (its rule 6) refuses `--project` in a half,
and fails a half over no file and a file of the run in no half or in two.

**The merge.** Each half's script ends with Vitest's blob reporter, `--outputFile.blob=` its own
file, `coverage-blobs/coverage-<n>.json`: the half's results and its coverage. The half uploads it
as `coverage-blob-<n>` (`if: ${{ !cancelled() }}`, `if-no-files-found: error`, kept a day), and the
merge downloads each by name into `coverage-blobs/`, so a half that uploaded nothing fails its
download and the report is not merged from the other half alone. The blobs were 4.9 and 6.3 MB as
artefacts and the merge 30 to 37 s. Vitest writes a blob whatever the run's result, and the merge
replays every case, so its step is red when a half was and the two reporting steps after it still
run.

⚠️ **The one job published no report on a night with a red case.** Vitest's
`coverage.reportOnFailure` is false by default, so a `test:coverage` with a failure writes no
`coverage/`, and `Publish the coverage summary` printed `cannot read coverage/coverage-summary.json`
(job 128148778382 of run 42292364270). Every night since 2026-11-04 was red, so none had a table.
The merge writes the report from the blobs whatever their results: run
[42305447868](https://github.com/openzigs/onyourleft/actions/runs/42305447868), with three red
cases across its halves, published the table (`All files` 91.7 % of statements).

**Two workers in the game half — measured, and this change's, not the ruling's.** The split alone
did not make the whole-ride cases pass. On the first reading, run 42305447868, both halves landed on
an EPYC 7763, and `coverage-1` failed on `lap-race-wiring.test.tsx`'s recorded ride at 10.02 s of
its own 10 s and the 32x ride at 5.02 s of 5 s — the one job's figures on that CPU (10.03 s on run
42279690792): a case's time is its share of the runner, not the job's length. The runner is two
cores of two threads (§"Two Vitest shards — #2154") and Vitest starts three workers, so two share a
core. With `VITEST_MAX_WORKERS: '2'` on that step:

| CPU | Workers | Run | lap race | 32x ride | corridor late read | `coverage-1` |
|---|--:|---|--:|--:|--:|--:|
| EPYC 7763 | 3 | [42305447868](https://github.com/openzigs/onyourleft/actions/runs/42305447868) | 10.02 s ✗ | 5.02 s ✗ | — | 818 s |
| EPYC 7763 | 2 | [42310244934](https://github.com/openzigs/onyourleft/actions/runs/42310244934) | 6.66 s | 3.23 s | 3.83 s | 809 s |
| EPYC 9V74 | 3 | [42305870958](https://github.com/openzigs/onyourleft/actions/runs/42305870958) | 7.61 s | 3.10 s | — | 632 s |
| EPYC 9V74 | 2 | [42308095771](https://github.com/openzigs/onyourleft/actions/runs/42308095771) | 5.06 s | 2.19 s | 2.49 s | 602 s |

Two thirds of the time a case, and the half no longer. The two-worker runs are of branches
`experiment/issue-2285-two-workers-*`, which ran only the three coverage jobs of this change's
workflow with the worker count set. `coverage-2` keeps Vitest's three: none of its cases has passed a
timeout under coverage, and with two it took 925 and 939 s on the 7763 (runs 42310240508 and
42310198640) against 780 s with three. ⚠️ No timeout moved: a worker count is a share of the CPU,
not a stop, and putting the third worker back is one line of `nightly.yml`.

**Measured** on this change's own runs, each figure the job's own seconds from the Actions API as
§"Coverage in a job of its own — #1701" defines them. ⚠️ Since #3341 this is **not** the table
`nightly-split.test.ts` reads: that is §"Five coverage jobs — #3341"'s, which has a column for each
of the five parts; this one is #2285's, kept as it was measured.

| Run | Event | heavy | coverage-1 | coverage-2 | coverage | browser-2 | browser-3 | browser-4 | browser-5 |
|---|---|--:|--:|--:|--:|--:|--:|--:|--:|
| [42312238591](https://github.com/openzigs/onyourleft/actions/runs/42312238591) | `pull_request` | 456 | 454 | 733 | 29 | 337 | 319 | 261 | 195 |
| [42312234419](https://github.com/openzigs/onyourleft/actions/runs/42312234419) | `workflow_dispatch` | 558 | 795 | 742 | 36 | 244 | 319 | 265 | 171 |
| [42312237550](https://github.com/openzigs/onyourleft/actions/runs/42312237550) | `workflow_dispatch` | 549 | 607 | 785 | 27 | 568 | 367 | 367 | 147 |
| [42318412519](https://github.com/openzigs/onyourleft/actions/runs/42318412519) | `workflow_dispatch` | 406 | 766 | 495 | 34 | 585 | 319 | 273 | 251 |
| [42318409493](https://github.com/openzigs/onyourleft/actions/runs/42318409493) | `workflow_dispatch` | 421 | 615 | 756 | 28 | 545 | 326 | 323 | 237 |
| [42318592284](https://github.com/openzigs/onyourleft/actions/runs/42318592284) | `pull_request` | 696 | 669 | 684 | 38 | 488 | 266 | 262 | 200 |

The first three are of commit 3ffa4ac5, and in each every job was green but `coverage-2` and
`coverage`, red on one case alone: this table's own, before it had these columns. **The last three
have both halves and the merge green**: the first two, of 62adbeb8 (this table added), with every
job of the run green; the third, of 23560e97 (62adbeb8 with `main` merged), with `browser-2` red on
#1623's winter case in `realistic.browser.spec.ts` (its 150 s `waitForFunction` on an EPYC 7763), a
job this change does not touch. Two of the dispatches ran on `experiment/issue-2285-reading-b`, a
second name for the same commit, so that two could run at once. The stops are 1 800 s for `heavy`
and both halves, 900 s for `coverage` and 1 200 s for each browser shard, so the slowest readings
are 39 %, 44 %, 44 %, 4 %, 49 %, 31 %, 31 % and 21 % of them. The CPUs, in column order:

- 42312238591: EPYC 9V45, 9V45, 9V74, Xeon 6973P-C, 9V74, EPYC 7763, 9V74, 9V74.
- 42312234419: EPYC 9V74, **EPYC 7763** (the lap race 6.39 s, the 32x ride 2.97 s, the late read
  3.34 s), Xeon Platinum 8370C, EPYC 7763, 9V45, 7763, 9V74, Xeon 6973P-C.
- 42312237550: EPYC 9V74, 9V74, **EPYC 7763**, 9V45, 7763, Xeon Platinum 8370C, 7763, 9V45.
- 42318412519: EPYC 9V45, **Xeon Platinum 8370C** (6.33, 3.02 and 3.22 s: the 32x ride and the
  late read were #1688's last red cases there, at 5.0 and 5.1 s), 9V45, 9V74, 7763, 7763,
  Xeon Platinum 8573C, 7763.
- 42318409493: EPYC 9V45, 9V74, 9V74, 9V74, 7763, 7763, 7763, 9V74.
- 42318592284: EPYC 7763, Xeon Platinum 8573C, 9V74, 7763, 7763, Xeon Platinum 8573C, 9V74, 9V74.

Before this commit, the one job took 1 015 to 1 798 s (§"Cheaper cases under coverage — #1688");
the split's first reading, with three workers in both halves, took 818 and 780 s on the 7763.

⚠️ **When a row brings a half within reach of 60 % of its stop**, move a directory between the
halves — a filter in the first half's script and its `--exclude` in the second's, which
`check:test-split` holds as one partition — or add a third half: a `test:coverage:shard-3` script
ending in its own blob, a `coverage-3` job copied from `coverage-2`, its download in `coverage` and
its id in that job's `needs` and in `report`'s, and a column here. Not a longer stop.

#### Five coverage jobs — #3341

⚠️ **Six, and one beside them, since [#5173](https://github.com/openzigs/onyourleft/issues/5173)** (the next
section). This one is the five-part split as #3341 made it, with its measurements.

⚠️ **The nightly coverage run is five parts and a merge since
[#3341](https://github.com/openzigs/onyourleft/issues/3341)**, and a reviewer who remembers
`coverage-1` as the whole of `apps/web/src/game/` is reading the old file. Nothing else about
§"Two coverage jobs — #2285" changed: each part is a `test:coverage:shard-<n>` script on a runner of
its own, ending in its own blob; `coverage` downloads every blob and merges them; `report` needs every
job; no stop, cap or timeout moved, and the parts keep the one job's 30 minutes.

**Why.** The game half outgrew its stop. On 2026-11-27 it took 1 029 to 1 607 s of its 1 800 s
over the nine finished runs from 46012309174 to 46083357344, `main`'s scheduled run
[45998119783](https://github.com/openzigs/onyourleft/actions/runs/45998119783) was cancelled at the
stop, and the other half took 739 to 1 193 s. **What grew is breadth, not one file**: the game had
225 test files on 2026-11-07 and has 422, 198 of them added since. The new `open-world/` directory
(44 files from 2026-11-20) is 206 to 305 s of case time on its own, and the slowest files added since
are `drawn-line.test.ts` (166 s on an EPYC 9V74), `open-world/u-turn-press.test.tsx` (131 s),
`route-street-names-passes.test.ts` (106 s, made cheaper by #3361), `turnaround-coast.test.ts` (65 s)
and `lap-race/model-race.test.ts` (52 s). The oldest heavy files are where they were:
`near-tree-fade.test.ts` 365 s, `landform.test.ts` 173 s, `near-field-street.test.ts` 156 s.

**How the run is divided.** By path, as before, and by measured time rather than by count of files:

| Part | Job | Selects | Workers |
|---|---|---|--:|
| `test:coverage:shard-1` | `coverage-1` | game files whose names start with a, i, j, k, n, o, q or u (`near-*`, `open-world/`) | 2 |
| `test:coverage:shard-2` | `coverage-2` | game files starting with b, d or l (`drawn-line`, `delivery*`, `landform`, `lap-race*`) | 2 |
| `test:coverage:shard-3` | `coverage-3` | game files starting with any other letter | 2 |
| `test:coverage:shard-4` | `coverage-4` | every `apps/web` file outside `src/game/` | 3 |
| `test:coverage:shard-5` | `coverage-5` | `apps/instance`, `apps/mobile` and each package, named one by one | 3 |

A game filter is `src/game/<letter>`: Vitest matches a filter as a substring of the file's path
inside its project, lower-cased, so `src/game/g` takes `GameView.test.tsx` and `src/game/o` takes
all of `open-world/`. The letters come from each file's case time plus about 0.9 s per file for its
import, environment and setup, over the 420 game
files of run 46078613709's EPYC 9V74 log: about 940, 950 and 975 s of worker time. The fifth part
names each package because a path filter is read inside a project's own root, and `packages/` alone
selects nothing; a package added later is in no part, and `check:test-split` (its rule 6) turns red
until it is named. Two workers in every game part, as `coverage-1` had since #2285.

**Four parts first, and why not.** The first reading divided the game in two by letter (a to m and
r, then the rest) and kept the rest as two parts. On an EPYC 7763 the first game part took 1 057 s
(run [46097868936](https://github.com/openzigs/onyourleft/actions/runs/46097868936)), 23 s inside the
60 % below (1 080 s), while the web and outside-web parts took 339 to 496 s. Its case time was
1 263 to 1 673 s of worker time against the other game part's 940 to 1 350 s, so the two were not
as even as the one log they were chosen from said; and even an even pair is about 900 s each on
the 7763, with the game growing by about ten files a day. Three game parts is what fits.

**Measured** on this change's own runs, each figure the job's own seconds from the Actions API as
§"Coverage in a job of its own — #1701" defines them, one column per job. `nightly-split.test.ts`
read this table until #5173's took its place.

| Run | Event | heavy | coverage-1 | coverage-2 | coverage-3 | coverage-4 | coverage-5 | coverage | browser-2 | browser-3 | browser-4 | browser-5 |
|---|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| [46100495188](https://github.com/openzigs/onyourleft/actions/runs/46100495188) | `workflow_dispatch` | 785 | 770 | 692 | 655 | 487 | 500 | 42 | 335 | 156 | 199 | 283 |
| [46100497329](https://github.com/openzigs/onyourleft/actions/runs/46100497329) | `workflow_dispatch` | 627 | 390 | 700 | 546 | 397 | 496 | 39 | 510 | 186 | 343 | 240 |
| [46100499027](https://github.com/openzigs/onyourleft/actions/runs/46100499027) | `workflow_dispatch` | 707 | 517 | 539 | 544 | 509 | 369 | 37 | 510 | 157 | 260 | 319 |

The three are of commit 20318f61: 65a89af8 (this split) with one experiment-only change, the
`report` job turned off, so that a measurement run on a branch opens no nightly issue. They ran on
`experiment/issue-3341-reading-a` to `-c`, three names for one commit, so that three could run at
once. In each, `coverage-4` was red on this table's own case alone, before it had these columns,
and `coverage` with it, since the merge replays every part's cases; the merged report still counted
all 1 503 files (`All files` 92.91 % of statements, against 92.87 % from the two halves of run
46083357344 the night before). Also red, and not this change's: in 46100495188, `coverage-1` on an
EPYC 7763 had `near-tree-fade.test.ts`'s cull case run 367 s of its own 300 s and
`open-world/offered-ways.test.tsx`'s `beforeAll` 10 s of its 10 s; in 46100499027, `browser-5` on
`realistic-lap-race.browser.spec.ts` with `browser.newContext: Failed to find browser context` (also
in 46097866602). Those are a case's share of the CPU, the class §"Two coverage jobs — #2285" names,
and each part's two workers are #2285's.

The stops are 1 800 s for `heavy` and every part, 900 s for `coverage` and 1 200 s for each browser
shard, so the slowest readings are 44 %, 43 %, 39 %, 36 %, 28 %, 28 %, 5 %, 43 %, 16 %, 29 % and
27 % of them; the game parts' slowest, 770 and 700 s, were on the EPYC 7763. The CPUs of the five
parts, in order:

- 46100495188: EPYC 7763, 7763, Xeon Platinum 8370C, EPYC 9V74, 7763.
- 46100497329: EPYC 9V45, 7763, 9V74, 9V45, 7763.
- 46100499027: EPYC 9V74 for all five.

⚠️ **When a row brings a part within reach of 60 % of its stop**, move a letter between the game
parts, or a filter between the parts outside the game, which `check:test-split` holds as one
partition; or add a part: a `test:coverage:shard-<n>` script ending in its own blob, a `coverage-<n>`
job copied from its neighbour, its download in `coverage` and its id in that job's `needs` and in
`report`'s, and a column in the table. Not a longer stop.

#### Six coverage jobs and one beside them — #5173

⚠️ **Six coverage parts, two workers in every one, and a `beside` job since
[#5173](https://github.com/openzigs/onyourleft/issues/5173)**, and a reviewer who remembers five
parts with three workers in the last two is reading the old file. The merge, `report` and every stop,
cap and timeout are #3341's.

**Why.** `main`'s scheduled run was red on one case or another past its own time limit. Most were
slow cases, not slow runners: `lap-race-lapped`'s one ride took 5.75 to 6.61 s of its 5 s on four
kinds of CPU, and many more took over 4 s of 5 on an EPYC 7763. A
case is made cheaper, never given longer (#1688): a sweep over independent things is a case for each;
a ride whose frames follow from one another is ridden in parts by successive cases
(`apps/web/src/testing/in-parts.ts`); a scan of the whole tree is a case for each 600 kB of it
(`scan-parts.ts`), so no case grows with the tree.

**Two workers, not one and not three.** Read on one commit (run 52969287908): one worker made a
case about 7 % faster than two and nearly doubled the job. Three share two cores (#2285).

**The heaviest files leave the counters.** `test:coverage:beside` runs 40 files with no coverage, the
ones that cover nothing another file does not ([`coverage.md`](coverage.md) has the measurement and how
to add one): 1 480 s of case time under coverage on the 7763, about 300 s of job without it.
`check:test-split` (its rule 7) holds every file in exactly one of the parts and it.

| Part | Job | Selects |
|---|---|---|
| `test:coverage:shard-1` | `coverage-1` | game files whose names start with a, h to k, n, o, q or u |
| `test:coverage:shard-2` | `coverage-2` | game files starting with b, d or l |
| `test:coverage:shard-3` | `coverage-3` | game files starting with c, e, f, g, m or p |
| `test:coverage:shard-4` | `coverage-4` | game files starting with r, s, t or v to z |
| `test:coverage:shard-5` | `coverage-5` | every `apps/web` file outside `src/game/`, `tools/` and `browser/` |
| `test:coverage:shard-6` | `coverage-6` | `apps/web`'s `tools/` and `browser/`, `apps/instance`, `apps/mobile` and each package, named one by one |
| `test:coverage:beside` | `beside` | the 40 files, each by its whole path and `--exclude`d from its part |

**The realistic page's cases** waited for a second of frames under a second each at 1280×720, in
software, and one passed its own time on the 7763. They load the page at 320×180
(`SIXTEENTH_PAGE`), as the others did already; a draw call or a triangle does not depend on the size. The Delivery round's two
loads are shared by eight cases (`shared-load.ts`), a case a thing read, and the frozen village's by
two: the freeze, and the walk down the rungs.

**Measured** on this change's own runs, as §"Coverage in a job of its own — #1701" defines the
figures. **This is the table `nightly-split.test.ts` reads** (between the `nightly-measurements`
markers), one column per job.

<!-- nightly-measurements:start -->
| Run | Event | heavy | coverage-1 | coverage-2 | coverage-3 | coverage-4 | coverage-5 | coverage-6 | beside | coverage | browser-2 | browser-3 | browser-4 | browser-5 |
|---|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| [52983272520](https://github.com/openzigs/onyourleft/actions/runs/52983272520) | `workflow_dispatch` | 761 | 590 | 479 | 762 | 674 | 541 | 611 | 230 | 45 | 250 | 293 | 207 | 207 |
| [52983282067](https://github.com/openzigs/onyourleft/actions/runs/52983282067) | `workflow_dispatch` | 421 | 655 | 569 | 707 | 640 | 789 | 640 | 228 | 45 | 314 | 234 | 211 | 263 |
| [52983291188](https://github.com/openzigs/onyourleft/actions/runs/52983291188) | `workflow_dispatch` | 434 | 490 | 585 | 483 | 545 | 775 | 595 | 179 | 51 | 168 | 348 | 228 | 326 |
<!-- nightly-measurements:end -->

The three are of commit 7a3dabceb with one experiment-only change, the `report` job turned off, so
that a measurement run on a branch opens no nightly issue. Each was red on one case only,
`nightly-split.test.ts` reading this table before it had these rows, which `coverage` says again as it
merges. The slowest part is `coverage-5`, 789 s on an EPYC 7763: 44 % of its 1 800 s. They ran on every
CPU this file has met but the Xeon 6973P-C. After them the frozen village's walk became a
case of its own, on the same load, and two coverage cases were made shorter.

⚠️ **Before a case is added to a file that rides, look at its time under coverage on CI, not
here.** The 7763 takes about 2.7 times what a quiet Mac does, so a case over about 0.9 s under
`--coverage` there is over half of its limit in the run.

#### 23m39s of 25 — #1051

⚠️ **Four days after #866's 887 s the job was back at 1 400 s on the 7763**, and PR #1047's run
([37131982824](https://github.com/openzigs/onyourleft/actions/runs/37131982824)) took 1 419 s of its
1 500 s stop. Thirteen green `main` runs from 2026-10-02 22:09 to 2026-10-03 17:31 UTC, with the CPU
`Record the runner's CPU` printed for each (step seconds; the job is `started_at` to
`completed_at`):

| Run | CPU | Job | `Checks, concurrently` | Accessibility | Vitest with coverage | Browser gate |
|---|---|--:|--:|--:|--:|--:|
| [37070950955](https://github.com/openzigs/onyourleft/actions/runs/37070950955) | EPYC 7763 | 1424 | 220 | 49 | 458 | 656 |
| [37077843274](https://github.com/openzigs/onyourleft/actions/runs/37077843274) | EPYC 7763 | 1414 | 214 | 49 | 446 | 664 |
| [37079780914](https://github.com/openzigs/onyourleft/actions/runs/37079780914) | Xeon 6973P-C | 1015 | 141 | 31 | 308 | 501 |
| [37084931010](https://github.com/openzigs/onyourleft/actions/runs/37084931010) | EPYC 9V74 | 1140 | 171 | 36 | 346 | 551 |
| [37087015700](https://github.com/openzigs/onyourleft/actions/runs/37087015700) | EPYC 7763 | 1409 | 213 | 48 | 443 | 666 |
| [37120739683](https://github.com/openzigs/onyourleft/actions/runs/37120739683) | EPYC 7763 | 1411 | 212 | 49 | 442 | 669 |
| [37122320624](https://github.com/openzigs/onyourleft/actions/runs/37122320624) | EPYC 7763 | 1435 | 210 | 50 | 457 | 672 |
| [37126496645](https://github.com/openzigs/onyourleft/actions/runs/37126496645) | EPYC 9V45 | 928 | 138 | 28 | 260 | 467 |
| [37130959007](https://github.com/openzigs/onyourleft/actions/runs/37130959007) | EPYC 7763 | 1446 | 218 | 50 | 456 | 675 |
| [37131982824](https://github.com/openzigs/onyourleft/actions/runs/37131982824) (#1047's PR) | EPYC 7763 | 1419 | 216 | 49 | 445 | 669 |
| [37133519300](https://github.com/openzigs/onyourleft/actions/runs/37133519300) | EPYC 9V74 | 1415 | 218 | 48 | 436 | 670 |
| [37136194554](https://github.com/openzigs/onyourleft/actions/runs/37136194554) | EPYC 9V45 | 958 | 139 | 29 | 275 | 482 |
| [37140800605](https://github.com/openzigs/onyourleft/actions/runs/37140800605) | EPYC 9V74 | 1135 | 169 | 38 | 343 | 549 |

**Seven of the thirteen are at 1 409–1 446 s, 59 to 91 s from the stop** — every 7763 and one 9V74
(which is #841's "9V74 is not one speed" again). The 9V45 and the Xeon land at 928–1 015 s.

**What grew since #866's 887 s, on the same CPU** (the 7763; 36637978753 against 37131982824, both
logs read for this):

| Step | #866 | #1047 | Growth | Where it went |
|---|--:|--:|--:|---|
| Browser gate | 338 s | 669 s | +331 s | 902 → 1 213 tests. 311 new tests added 386 s of case time (`ride` +180: #940's chooser, #1011's tiles; new `sections`, `look`, `controls`, `confirm-dialog`, `room`). And the **887 tests both runs share got 1.49× slower** (513 → 767 s of case time): a harness load is about 0.45 s now where it was 0.27 s (`ride.browser.spec.ts`' overlay cases, 270 → 460 ms), the page now loading ~1.46 MB in ~73 requests. Two workers, so wall time is about half the case time |
| Vitest with coverage | 296 s | 445 s | +149 s | 546 → 656 files; summed test time 499 → 846 s. `instance` alone 15 → 167 s (subprocess and real-tick files: `instance.test.ts` 38.7 s, `operator/commands.test.ts` 19.6 s, `room/node/router.test.ts` 12.3 s, `tools/tunnel-soak.test.ts` 10.4 s), `web` 408 → 585 s (`realistic-textures` 32 → 59 s, new `billboards` 20 s, `instance/sync` 12.7 s, `analysis-safety` 2 → 11 s) |
| `Checks, concurrently` | 178 s | 216 s | +38 s | CPU-bound; `lint` is the long pole (178 → 216 s), `check-repo-rules` 128 → 154 s, its suite 161 → 190 s, `check-env-example` 76 → 95 s |
| Accessibility | 38 s | 49 s | +11 s | 46 → 50 files |

**What #1051 cut, keeping every check in the required job** (the owner's instruction of
2026-10-03: measure first; deduplicate and share, move nothing to nightly):

- **`check-repo-rules.sh` and `check-env-example.sh` fork far fewer processes.** Both are bash
  walks of ~2 000 files and spent their time starting `sed`, `grep`, `head` and `basename` per
  file, on a step whose 26 commands share two cores. `is_exempt` reads `.spdx-exempt` once (it
  re-read it for every source file), `spdx_of` is one `sed` (was three processes), REL001's
  name match is bash's own `[[ =~ ]]` (was `basename` and `grep`), the binary sniff lost its
  fourth process, and `check-env-example.sh` finds the files that mention `process.env` or
  `meta.env` with ONE `grep -l` over the whole list before running its per-file matchers — a
  superset of all three spellings by construction. Every finding is unchanged: both scripts were
  run old and new over this tree and over planted violations with identical output, and the
  fixture suites pass (`check-repo-rules.test.sh` gains a case that an exemption is the whole
  path, not a prefix or a suffix — the read-once match's two newlines, each mutation-tested).
  Locally: `check-repo-rules.sh` 38 → 22 s, `check-env-example.sh` 24 → 1.4 s.
- **The read-only cases of `ride.browser.spec.ts` and `rideview.browser.spec.ts` share one load**
  (`apps/web/browser/shared-load.ts`, #456's move made reusable): a case that only measures asks
  for its page by key and gets the one the previous case with that key loaded. Every control, and
  every case that changes the page, still loads its own. Locally the shared cases take 2–4 ms
  where each took a load: 93 cases in `ride` served by 13 loads, 34 in `rideview` by 9.
  ⚠️ **It is module state, not a worker-scoped fixture, and that is the lesson of #1075's first
  run** ([37155138130](https://github.com/openzigs/onyourleft/actions/runs/37155138130)):
  Playwright gives a file that declares a worker fixture of its own a worker group of its own, so
  the two specs were queued after every other `chromium` file, ran beside the `game` group that
  `playwright.config.ts` §`projects` queues last, and its `?shadow-map` load ran out of its 70 s.
  Anything added to a spec that changes its worker hash moves it in the queue.

**What it bought on the runner — n = 1 per CPU, so read it as a sample, not a figure.** On #1075's
first run, on an EPYC 7763
([37155138130](https://github.com/openzigs/onyourleft/actions/runs/37155138130), red in the browser
gate for the reason above), `Checks, concurrently` took **200 s against 210–220 s** on the seven
7763 runs above: `check-repo-rules` 154 → 104 s, its suite 190 → 154 s, `check-env-example` 95 →
6 s, `lint` (the long pole) 216 → 200 s. The green run
([37157396306](https://github.com/openzigs/onyourleft/actions/runs/37157396306)) landed on an
Intel Xeon Platinum 8573C, a CPU none of the thirteen used, at 1 277 s (165 s concurrent, 383 s
Vitest, 608 s browser gate, `ride` 198 s of case time against 253 s and `rideview` 65 s against
80 s on the 7763). **#1051 does not take the job back under 20 minutes on the 7763 by itself**:
the cuts that would are the table below, and every one of them is the owner's.

**What the measurement points at next, each OWED A RULING before it moves** (none moves in #1051;
seconds are the 7763's, from 37131982824):

| Candidate | Saves | Why it is not a safety gate — or why it stays |
|---|--:|---|
| Run the 50 `.a11y.test.` files ONCE: `test:coverage` stops running them and `test:a11y` stays the named gate (a dedup, not a move; needs `check:test-split` to know a third run, and the coverage report loses what only they execute, as #852 did) | ~43 s (86 s of case time under coverage, two workers) | accessibility stays required and blocking |
| `pre-ride.browser.spec.ts` §"#940 — the notices are never hidden…" to nightly | ~42 s (84 s of case time) | a layout sweep of the pre-ride chooser; #940's own "Ride is on the screen" cases stay. ⚠️ It is the notices-never-obscured check, so it may count as a safety sentence — the owner's call |
| `realistic-textures.test.ts` to nightly (#866's realistic rule) | ~30 s (59 s summed) | the opt-in realistic world's KTX2 pipeline, the same class #866 moved for the browser |
| `reflow.browser.spec.ts`' dark-palette walks to nightly | ~22 s (45 s of its 89 s) | #672 put them back on purpose; the light walk stays |
| The `instance` subprocess files (`instance.test.ts`, `operator/commands.test.ts`, `tunnel-soak.test.ts`) to nightly, or a faster spawn | ~35 s (69 s summed) | `/source`, migrate-refusal and SIGTERM are AGPL §13 and data-safety claims — probably stays; a faster fixture is the better cut |
| `check-repo-rules.test.sh`' last case, "this repository passes its own rules" | one whole `check-repo-rules` run of CPU in the concurrent step (49 s of wall time there in 37131982824, under contention) | it re-runs exactly the `check-repo-rules` command beside it in the same step |

#### The owner's rulings, and what #1076 cut

[#1076](https://github.com/openzigs/onyourleft/issues/1076) carried the table above to the owner,
who ruled on 2026-10-03 ([the issue comment](https://github.com/openzigs/onyourleft/issues/1076#issuecomment-5974417148)).
A reviewer who reads the table above as still open is reading it before that day.

| Candidate | Ruling | What landed |
|---|---|---|
| The `.a11y.test.` files once | **approved** | `test:coverage` `--exclude`s `'**/*.a11y.test.*'` (single-quoted: the script goes through `sh`), and the `Accessibility` step is their only CI run. `check:test-split` knows a third run, `test:a11y`, and fails a file in no run or in two — an accessibility test outside `--project web` is in none, and goes red there. The coverage report no longer counts what only these files execute (§5) |
| #940's "notices are never hidden" chooser describe | **not approved — stays required** | nothing |
| `realistic-textures.test.ts` to nightly | **approved** | in `test:uninstrumented` and excluded from `test:coverage`; the nightly workflow runs it |
| `reflow.browser.spec.ts`' dark walks to nightly | **approved; the light walks stay required** | the walk is one function and two describes, `the light palette` and `the dark palette — #672, nightly since #1076`, the second tagged `@nightly` and listed in `browser/nightly.ts`. A third palette in `tokens.ts` §`THEMES` fails the spec at load |
| The `instance` process-starting files | **approved: faster, not moved** | measured first: a spawned `node src/main.ts` is `/ready` in about 0.4 s and a CLI call takes about 0.2 s locally, so start-up was not where the time went — real ticks and the room core's 10 s race countdown were. `startInstance` takes an optional `defaultCountdownMs` (unset in `serve.ts`, so a running instance still counts down ten seconds) and the race-by-code case in `instance.test.ts` runs a one-second countdown, asserting the `countdown` message's `startsInMs` so the option is seen to apply: 16.3 → 7.2 s locally. `router.test.ts`' dead-worker case opens its four rooms at once rather than waiting a tick for each: 5.5 → 2.2 s. `instance.test.ts` as a file: 33 → 20 s locally |
| `check-repo-rules.test.sh`' "this repository passes its own rules" | **approved** | removed; `check-repo-rules.sh` itself runs in the same step |

And the two follow-ups from #1075's review: `check-env-example.sh`'s prefilter carries `|| true`
(a no-match batch's exit 123 can no longer end a `set -e` walk; its suite runs the checker under
`bash -e` to hold it), and `shared-load.ts` attaches a screenshot of the page a failing shared case
read — the `page` fixture's own failure screenshot is of a page that case never touched.

**What it bought on the runner — n = 1, on the EPYC 7763 #1076 names**: PR #1077's run
([37162466197](https://github.com/openzigs/onyourleft/actions/runs/37162466197)) took **1 296 s,
204 s clear of the 1 500 s stop**, against 1 409–1 446 s on the seven 7763 `main` runs above.
`Checks, concurrently` 189 s (210–220 s before #1075, 200 s on #1075's own 7763 run), Accessibility
49 s (unchanged: it is now the only run of those files), Vitest with coverage **369 s** (436–458 s),
browser gate **645 s** (656–675 s). One sample: the runner's speed varies by more than a minute on
one CPU model (§4c above), so read it as one green job clear of the stop, not as a figure. The
nightly run on the same pull request, with the dark walk and `realistic-textures.test.ts` in it,
took 6m50s ([37162466198](https://github.com/openzigs/onyourleft/actions/runs/37162466198)).

**#1077's second sample on the 7763** ([#1078](https://github.com/openzigs/onyourleft/issues/1078)):
[37163632225](https://github.com/openzigs/onyourleft/actions/runs/37163632225), the same pull
request a commit later, printed `AMD EPYC 7763` and took **1 317 s, 183 s clear of the stop**
(`Checks, concurrently` 203 s, Accessibility 51 s, Vitest with coverage 373 s, browser gate 647 s).
So the 7763 after #1076 is **n = 2: 1 296 s and 1 317 s**, both green. ⚠️ **Read strictly, #1076's
criterion — "a green job at least 180 s clear of the stop" — is met by both, and the second by 3 s**:
the margin #1076 bought is about 180–200 s, not more, and a spec or step added to the job spends it
from there.

#### 23m50s of 25 — #1128

⚠️ **Two days after #1077's 1 296–1 317 s the job was at 1 430 s on the 7763**: PR #1125's run
([37244296171](https://github.com/openzigs/onyourleft/actions/runs/37244296171)) took 23m50s of its
25 minutes. Twelve green runs on the EPYC 7763 between #1077 and #1128, read from each run's
`Record the runner's CPU` step (step seconds; the job is `started_at` to `completed_at`):

| Run | CPU | Job | `Checks, concurrently` | Accessibility | Vitest with coverage | Browser gate |
|---|---|--:|--:|--:|--:|--:|
| [37176493041](https://github.com/openzigs/onyourleft/actions/runs/37176493041) | EPYC 7763 | 1385 | 198 | 52 | 379 | 716 |
| [37177623210](https://github.com/openzigs/onyourleft/actions/runs/37177623210) | EPYC 7763 | 1347 | 191 | 50 | 370 | 696 |
| [37211838052](https://github.com/openzigs/onyourleft/actions/runs/37211838052) | EPYC 7763 | 1350 | 187 | 51 | 371 | 700 |
| [37227357870](https://github.com/openzigs/onyourleft/actions/runs/37227357870) | EPYC 7763 | 1360 | 195 | 53 | 375 | 698 |
| [37227420467](https://github.com/openzigs/onyourleft/actions/runs/37227420467) | EPYC 7763 | 1346 | 188 | 51 | 370 | 698 |
| [37228081373](https://github.com/openzigs/onyourleft/actions/runs/37228081373) | EPYC 7763 | 1366 | 192 | 52 | 376 | 706 |
| [37228793888](https://github.com/openzigs/onyourleft/actions/runs/37228793888) | EPYC 7763 | 1380 | 194 | 52 | 378 | 713 |
| [37231658727](https://github.com/openzigs/onyourleft/actions/runs/37231658727) | EPYC 7763 | 1443 | 192 | 52 | 376 | 709 |
| [37231733576](https://github.com/openzigs/onyourleft/actions/runs/37231733576) | EPYC 7763 | 1379 | 190 | 51 | 385 | 711 |
| [37236523581](https://github.com/openzigs/onyourleft/actions/runs/37236523581) | EPYC 7763 | 1364 | 188 | 52 | 376 | 705 |
| [37240230931](https://github.com/openzigs/onyourleft/actions/runs/37240230931) | EPYC 7763 | 1385 | 196 | 53 | 380 | 716 |
| [37244296171](https://github.com/openzigs/onyourleft/actions/runs/37244296171) | EPYC 7763 | 1430 | 202 | 54 | 387 | 742 |

On the other CPUs the job took 887–978 s (EPYC 9V45), 1 065–1 371 s (EPYC 9V74) and 1 078–1 316 s
(Xeon 8573C). **The growth is the browser gate**, +50 to +95 s of step time against #1077's 645 s
and 647 s; Vitest, the concurrent step and Accessibility are flat. Playwright's summed case time
went from 1 103 s to 1 203–1 292 s: about 58 s of it new cases (#1091's card carry about 19 s,
#1074's motion spec about 22 s, #1079's Save-workout fold about 10 s, #1082's Home facts about
4.5 s, #1109's side camera about 1.4 s), and the rest the cases already there running about 10 %
slower, most of it in the `reflow.html` walks (`controls-first` +15 s, `ride` +12 s,
`list-detail` +10 s, `reflow` +8.5 s, `sections` +8 s, `links` +6.7 s, `look` +5.6 s) — likely,
not confirmed, #1074's `startTransition` navigation. ⚠️ **A `reflow.html` walk is mostly
waiting**: each route it visits waits at least `reflow-harness.tsx` §`QUIET_MS` (250 ms) of no DOM
change and two frames, about 36 routes a walk.

**What #1128 cut, keeping every check in the required job and moving nothing to nightly** (the
owner's plan of 2026-10-04):

- **One light phone walk for two specs.** `reflow.browser.spec.ts`' light walk at 390×844 and
  `controls-first.browser.spec.ts`' light phone walk opened the same page with the same query in
  the same palette, over both fixtures. `controls-first`'s walk now hands each route's one
  measurement to `browser/reflow-faults.ts` §`reflowFaults` as well as to #666's rules (its two
  cases are named `… and every route reflows (#660)`, and the #660 faults are reported with
  `expect.soft` beside #666's), and `reflow`'s light walk skips that viewport. The dark reflow walk
  (nightly) still walks all three. About 18 s of case time on the 7763.
- **Twenty-seven of `shell.browser.spec.ts`' read-only cases read a shared load**
  (`shared-load.ts`), keyed by page, viewport and palette, the load checking the page is that size
  and in that palette. Every case that scrolls, focuses, presses, strips a style, screenshots or
  reads a request still loads its own. Locally the spec went from 33.7 s to 28.3 s on one worker.
- **The `chromium` project runs on THREE workers, and the `game` project after it, alone** —
  `test:browser` is two Playwright runs in the one step, each with its own stop
  (`playwright.config.ts` §`CHROMIUM_PART_MS` 720 s, `GAME_PART_MS` 85 s), the game run starting
  whatever the first run's result (but not after a failed build) and the step failing if either
  did (`nightly-split.test.ts` holds the script to the constants). ⚠️ **The two stops summed to
  `GATE_BUDGET_MS`' 840 s until #1128's review, and a reviewer who remembers that is reading the old
  file**: 840 s did not fit inside the job (below), so the game's is 85 s, about 1.2 times its
  slowest green 71 s, the `chromium` run's is 720 s (690 s until a 7763 took 625 s), and the STEP
  has a bound of its own (§"What bounds the browser gate's step"). ⚠️ **A third worker for the whole
  gate was measured first and failed**: the game group started beside the last `chromium` specs and
  the plain and `?shadow-map` loads ran out of their 60 s and 70 s (run
  [37248143495](https://github.com/openzigs/onyourleft/actions/runs/37248143495), 7763, red).
  Alone, they load in 25 s and 41 s on the 7763, as before. Three workers make each case about
  22 % slower (summed case time 1 244 → 1 515 s) and the `chromium` run shorter (about 687 s on
  two workers to 594 s on three), because the third overlaps the walks' waiting.

| | Run | CPU | Job | `Checks, concurrently` | Accessibility | Vitest with coverage | Browser gate |
|---|---|---|--:|--:|--:|--:|--:|
| Three workers, whole gate | [37248143495](https://github.com/openzigs/onyourleft/actions/runs/37248143495) | EPYC 7763 | 1347, red | 198 | 53 | 381 | 672 |
| The two cuts, two workers | [37249637942](https://github.com/openzigs/onyourleft/actions/runs/37249637942) | EPYC 7763 | 1416 | 206 | 55 | 393 | 718 |
| The two cuts and the split | [37251288275](https://github.com/openzigs/onyourleft/actions/runs/37251288275) attempt 1 | EPYC 9V45 | 850 | 126 | 32 | 223 | 436 |
| | [37251288275](https://github.com/openzigs/onyourleft/actions/runs/37251288275) attempt 2 | EPYC 9V74 | 1074 | 153 | 40 | 302 | 542 |
| | [37254251351](https://github.com/openzigs/onyourleft/actions/runs/37254251351) attempt 1 | EPYC 9V74 | 1071 | 151 | 40 | 300 | 543 |
| | [37254251351](https://github.com/openzigs/onyourleft/actions/runs/37254251351) attempt 4 | EPYC 9V45 | 906 | 142 | 33 | 246 | 450 |
| | [37254251351](https://github.com/openzigs/onyourleft/actions/runs/37254251351) attempt 5 | EPYC 7763 | **1347** | 197 | 54 | 385 | **669** |
| The same, merged with `main` at #1129 | [37261811267](https://github.com/openzigs/onyourleft/actions/runs/37261811267) attempt 1 | EPYC 9V45 | 851 | 118 | 31 | 228 | 440 |
| | [37261811267](https://github.com/openzigs/onyourleft/actions/runs/37261811267) attempt 2 | EPYC 9V74 | 1076 | 156 | 40 | 304 | 537 |
| | [37261811267](https://github.com/openzigs/onyourleft/actions/runs/37261811267) attempt 3 | Xeon 8573C | 1237 | 175 | 48 | 335 | 638 |
| | [37261811267](https://github.com/openzigs/onyourleft/actions/runs/37261811267) attempt 5 | EPYC 7763 | **1301** | 187 | 52 | 374 | **647** |
| The same, at 034925f2 | [37269334621](https://github.com/openzigs/onyourleft/actions/runs/37269334621) attempt 1 | EPYC 9V45 | 823 | 115 | 30 | 221 | 424 |
| | [37269334621](https://github.com/openzigs/onyourleft/actions/runs/37269334621) attempt 2 | EPYC 7763 | **1362** | 195 | 53 | 382 | **672** |
| The same with the step bound, at 5b0d8618 | [37274106339](https://github.com/openzigs/onyourleft/actions/runs/37274106339) attempt 1 | Xeon 8573C | 1041 | 145 | 40 | 285 | 532 |
| | [37274106339](https://github.com/openzigs/onyourleft/actions/runs/37274106339) attempt 2 | EPYC 7763 | **1409** | 212 | 56 | 396 | **699** |
| The `chromium` stop at 720 s, d96ba0f2 | [37278024081](https://github.com/openzigs/onyourleft/actions/runs/37278024081) attempt 1 | EPYC 9V74 | 1296 | 188 | 50 | 367 | 651 |
| | [37278024081](https://github.com/openzigs/onyourleft/actions/runs/37278024081) attempt 2 | EPYC 7763 | **1337** | 198 | 54 | 381 | **660** |

**What it bought — n = 5 on the 7763, so samples and not a figure**: 1 347 s, 1 301 s, 1 362 s,
1 409 s and 1 337 s (median 1 347) against 1 346–1 443 s (median 1 373) on the twelve runs above,
the browser gate 669 s, 647 s, 672 s, 699 s and 660 s against 696–742 s. ⚠️ **#1128's "at least
180 s clear" is met by one of the five (199 s) and not by the other four (153 s, 138 s, 91 s and
163 s)**: the fourth ran on a
slow 7763 (its concurrent step 212 s and Vitest 396 s, both the slowest here, which this PR does not
touch), so read the gain as about 20–70 s of job, which a spec added to the gate spends again. The cuts
that would buy more are the owner's (the questions on PR #1131: `QUIET_MS`, and nightly
candidates). ⚠️ **Three failures on PR #1131's heads, none of them a check this PR changed**: the
`sections` case read About as fewer than two columns twice (37254251351 attempt 2, 37261811267
attempt 4), and once on two workers on another branch
([37247091721](https://github.com/openzigs/onyourleft/actions/runs/37247091721), 1 in about 86
runs), so three workers made it more frequent rather than caused it.
[#1132](https://github.com/openzigs/onyourleft/issues/1132) found the cause — React 19.3 holds a
transition's commit for About's unloaded logo, and the harness called the fallback settled — and
`reflow-harness.tsx` §`untilViewShown` now waits for the view. And
37254251351 attempt 3 was cancelled at 25 minutes with its browser gate unfinished, on a 9V45 —
the next section.

#### What bounds the browser gate's step — #1128's review

⚠️ **Run [37254251351](https://github.com/openzigs/onyourleft/actions/runs/37254251351) attempt 3
ran past both of the gate's own stops**: the step started 425 s into the job and was still running
at 25 minutes, where 690 + 150 s and the builds should have ended it by about 1 275 s. Its log
(`gh api …/jobs/111595373510/logs`) ends at 02:52:53, inside the Vitest step, **86 s before the gate
began** (02:54:19, from `…/attempts/3/jobs`), and the job's `completed_at` is 30 minutes after its
start, so the runner stopped sending its log and then took five minutes to answer the cancel. That
reads as the runner itself, not anything the step runs, and **no command inside a runner can bound
that** — but it is a reading, not a finding, and it was 1 in 14 attempts on three workers. What a
command CAN leave unbounded — either `vite build`, a `webServer` that never answers, a worker or a
browser that does not exit after a `--global-timeout`, the second run starting after the first
overran — is bounded since the review from OUTSIDE: the step runs
`timeout --verbose --kill-after=10s 765s pnpm run test:browser` (`playwright.config.ts`
§`GATE_STEP_MS`) with `timeout-minutes: 13` behind it, and `nightly-split.test.ts` holds the
workflow to both. GNU `timeout` signals its whole process group and says so
(`timeout: sending signal TERM to command ‘pnpm’`), then KILLs it; the step goes red, named, and
the coverage steps still run. ⚠️ **Measured locally, it does not take Playwright's two `vite
preview` servers with it**: Playwright starts them in a process group of their own, so they were
left running (their stdio were sockets to the dead runner, not the step's output, so the step still
ended in 60 s). On CI the runner removes them at the end of the job.

**The arithmetic, on the 7763.** The gate's step started **650 to 707 s** into the job on eight
runs (`gh api …/attempts/N/jobs`; 37261811267 attempt 5 at 650 s, `main`'s
[37250669777](https://github.com/openzigs/onyourleft/actions/runs/37250669777) at 707 s, the final
head's 37269334621 attempt 2 at 683 s, 37274106339 attempt 2 at 703 s, 37278024081 attempt 2 at 670 s), and the coverage publish, upload and post steps after it
took 4 s.

| | seconds |
|---|---|
| the latest start | 707 |
| the wrapper, 765 s, and its kill, 10 s | 775 |
| the coverage steps after it | 4 |
| **inside the job's 1 500** | **1 486** |

`timeout-minutes: 13` (780 s) ends it by 1 487 s plus the runner's own few seconds of cancelling.
⚠️ **Since #651 the wrapper is 825 s, the step's stop 14 minutes and the job's 30, and this table
is the old arithmetic**: §"Thirty minutes — #651" has today's.
⚠️ **765 s is only 1.09 times the slowest green step** (699 s, 37274106339 attempt 2) — short of the
1.15 every other stop here keeps, and nothing widens it inside 25 minutes, because the job leaves no
more: the room is the owner's cuts (PR #1131's questions), not a longer stop. Inside it,
`CHROMIUM_PART_MS` 720 s is 1.15 times the slowest green `chromium` run (625 s with its servers,
37274106339 attempt 2) and `GAME_PART_MS` 85 s about 1.2 times the slowest green game run (71 s);
with the two builds (10 s) they come to **815 s, 50 s more than the wrapper** — so a `chromium` run
that uses all of its 720 s leaves the game run 35 s, and the wrapper, not the game's stop, names
that. ⚠️ **Nothing re-checks the 14 s** but
`nightly-split.test.ts`, which holds 707 + 780 + 4 under the job's stop: a step added before the
gate, or a slower 7763, eats it first.

#### Four describes to nightly and `QUIET_MS` 100 ms — #1137

[#1137](https://github.com/openzigs/onyourleft/issues/1137) carried PR #1131's two questions to the
owner, who ruled on 2026-10-05: **lower `reflow-harness.tsx` §`QUIET_MS` from 250 ms to 100 ms**, to
be kept only if the flaky rate does not rise, and **move four layout and motion describes to
nightly** (§"The nightly job" above: #941's card-shape margins, #1072's card carry, #945's
cross-fade, #1014's two-column sections, each with its accessibility or safety half kept required).

**Flakiness, measured both ways.** Locally (a Mac, 12 cores, eight `yes` processes beside the run,
three workers, `--repeat-each 6`), `reflow`, `controls-first` and `sections` in the `chromium` and
`nightly` projects — 60 cases a repeat: at 100 ms **720 of 720 passed** over two runs (2 241 s and
1 996 s of case time, 12.8 and 11.5 min); at 250 ms **360 of 360 passed** (3 166 s, 18.4 min), and a
first 250 ms run that `GATE_BUDGET_MS`' 840 s stopped had passed its 185. No failure and no retry
either way (`retries: 0`). On the runner: eight attempts of PR #1138's run, **every case green on
every attempt** (no flaky failure). 100 ms took about 30–37 % off those three specs' case time
locally; on the 7763 the `reflow.html` specs' case time fell by about 140 s, of which the
moved describes are about 85 s. **`QUIET_MS` 100 ms is kept.**

| | Run | CPU | Job | `Checks, concurrently` | Accessibility | Vitest with coverage | Browser gate |
|---|---|---|--:|--:|--:|--:|--:|
| **Before**, `main` after #1131 | [37285410833](https://github.com/openzigs/onyourleft/actions/runs/37285410833) | EPYC 7763 | 1333 | 193 | 54 | 384 | 661 |
| **After**, PR #1138 at b6ae773 | [37288932952](https://github.com/openzigs/onyourleft/actions/runs/37288932952) attempt 1 | EPYC 9V45 | 929 | 149 | 34 | 249 | 462 |
| | attempt 2 | EPYC 7763 | **1329** | 196 | 54 | 391 | **646** |
| | attempt 3 | EPYC 7763 | **1301** | 195 | 53 | 384 | **626** |
| | attempt 4 | EPYC 7763 | **1302** | 192 | 54 | 384 | **630** |
| | attempt 5 | EPYC 7763 | **1308** | 195 | 53 | 382 | **631** |
| | attempt 6 | Xeon 6973P-C | 908 | 135 | 34 | 252 | 452 |
| | attempt 7 | Xeon 8573C | 1075 | 151 | 42 | 298 | 547 |
| | attempt 8 | EPYC 9V74 | 1281 | 185 | 50 | 367 | 631 |

**On the 7763, n = 4 after: 1 329, 1 301, 1 302 and 1 308 s** — 171, 199, 198 and 192 s clear of
the 1 500 s stop, the first short of #1137's 180 — with the browser gate
626–646 s against 647–699 s on #1131's five and 661 s on `main`. So #1137's criterion — a green job
180 s clear on the 7763 on at least three runs — is met by three of the four. ⚠️ **The gain is
smaller than the case seconds moved**: about 140 s of case time left the `chromium` run, and the
gate's step fell about 30 s. The `chromium` project runs each spec FILE in one worker (no
`fullyParallel`), so its wall time is set by how the files pack onto three workers, and the
largest files (`list-detail`, `controls-first`, `links`) decide the tail; the rest of the job
(the concurrent step, Accessibility and Vitest with coverage, about 630 s on the 7763) this does not
touch. The margin is therefore about 180–200 s and no more, as #1076's was: a spec or step added to
the job spends it from there.

#### Thirty minutes — #651

⚠️ **By 2026-10-12 a correct pull request could not be relied on to pass the required check.** Five
jobs on the EPYC 7763 were cancelled by `timeout-minutes: 25` with no test red — two on `main`
(38055121023, 38077296663) and PR #1277's run three times (38196648879) — and the green ones there ended
2 to 41 s inside the stop. (⚠️ **Corrected by #1280, from #1279's review**: this section said four
jobs and "twice", and its table had no attempt 3, which had finished before #1279's own run began
and whose gate started latest of all, at 841 s.) Sixteen runs on `main` from 2026-10-10 13:16 to 2026-10-12 02:30 UTC, and
#1277's three, with the CPU each printed (step seconds; the job is `started_at` to `completed_at`;
"gate starts" is how far into the job the `Browser gate` step began):

| Run | CPU | Job | `Checks, concurrently` | Accessibility | Vitest with coverage | Gate starts | Browser gate |
|---|---|--:|--:|--:|--:|--:|--:|
| [38196080162](https://github.com/openzigs/onyourleft/actions/runs/38196080162) | EPYC 7763 | 1474 | 214 | 59 | 497 | 809 | 658 |
| [38183688472](https://github.com/openzigs/onyourleft/actions/runs/38183688472) | EPYC 7763 | 1498 | 218 | 60 | 497 | 815 | 679 |
| [38175301433](https://github.com/openzigs/onyourleft/actions/runs/38175301433) | EPYC 7763 | 1464 | 214 | 58 | 490 | 803 | 655 |
| [38082178257](https://github.com/openzigs/onyourleft/actions/runs/38082178257) | EPYC 7763 | 1459 | 211 | 59 | 486 | 795 | 658 |
| [38072816087](https://github.com/openzigs/onyourleft/actions/runs/38072816087) | EPYC 7763 | 1487 | 219 | 59 | 489 | 807 | 673 |
| [38071667023](https://github.com/openzigs/onyourleft/actions/runs/38071667023) | EPYC 7763 | 1467 | 210 | 58 | 482 | 789 | 674 |
| [38077296663](https://github.com/openzigs/onyourleft/actions/runs/38077296663) | EPYC 7763 | 1507, **cancelled** | 223 | 61 | 497 | 824 | 679, cut short |
| [38055121023](https://github.com/openzigs/onyourleft/actions/runs/38055121023) | EPYC 7763 | 1520, **cancelled** | 222 | 59 | 497 | 819 | 694, cut short |
| [38196648879](https://github.com/openzigs/onyourleft/actions/runs/38196648879) attempt 1 (#1277) | EPYC 7763 | 1522, **cancelled** | 226 | 60 | 508 | 835 | 679, cut short |
| attempt 2 | EPYC 7763 | 1506, **cancelled** | 223 | 61 | 510 | 833 | 670, cut short |
| attempt 3 (added by #1280) | EPYC 7763 | 1519, **cancelled** | 226 | 61 | 512 | 841 | 672, cut short |
| [38080586706](https://github.com/openzigs/onyourleft/actions/runs/38080586706) | EPYC 9V74 | 1408 | 200 | 55 | 462 | 759 | 644 |
| [38171323444](https://github.com/openzigs/onyourleft/actions/runs/38171323444) | Xeon 8573C | 1386 | 196 | 53 | 448 | 740 | 640 |
| [38187800463](https://github.com/openzigs/onyourleft/actions/runs/38187800463) | Xeon 8573C | 1204 | 174 | 48 | 396 | 653 | 547 |
| [38075501743](https://github.com/openzigs/onyourleft/actions/runs/38075501743) | Xeon 6973P-C | 1011 | 144 | 38 | 321 | 536 | 470 |
| [38172521840](https://github.com/openzigs/onyourleft/actions/runs/38172521840) | EPYC 9V45 | 999 | 148 | 38 | 318 | 535 | 459 |
| [38078919277](https://github.com/openzigs/onyourleft/actions/runs/38078919277) | EPYC 9V45 | 957 | 149 | 36 | 306 | 523 | 429 |
| [38057483381](https://github.com/openzigs/onyourleft/actions/runs/38057483381) | EPYC 9V45 | 923 | 138 | 35 | 294 | 497 | 422 |
| [38059256139](https://github.com/openzigs/onyourleft/actions/runs/38059256139) | EPYC 9V45 | 918 | 132 | 33 | 286 | 477 | 437 |

**Two clusters still: 918–1 011 s (EPYC 9V45, Xeon 6973P-C) and 1 386–1 522 s (EPYC 7763, 9V74, one
Xeon 8573C), with the other 8573C run between them at 1 204 s.** Eleven of the nineteen landed on the
7763. The steps not in the table are about 45 s together on the 7763 (38196080162: 39 s before the
gate — set-up, the install, `check:capacitor`, the notices checker, their suites — and 7 s after).

**What grew in the seven days since #1137, on the same CPU** (37288932952 attempt 2 against
38196080162, both logs read): the job 1 329 → 1 474 s.

| Step | #1137 | now | Growth | Where it went |
|---|--:|--:|--:|---|
| Vitest with coverage | 391 s | 497 s | +106 s | 618 → 695 files; summed test time 736 → 1 004 s. 83 new files are 152 s of it and the files both runs share grew 117 s. `instance` 169 → 348 s (65 → 90 files: `operator/model-key` 24.6 s, `auth/recovery-addresses` 19.6 s, `tools/replan-round-trip` 17.8 s, all new; `instance.test.ts` 30 → 41 s), `web` 472 → 550 s (`instance/sync` 14 → 26 s) |
| `Checks, concurrently` | 196 s | 214 s | +18 s | `lint` is still the long pole and is the step's whole length (214 s); `format:check` and the browser install 161 s, `typecheck` 150 s, `build` 135 s, `check-repo-rules`' suite 132 s |
| Browser gate | 646 s | 658 s | +12 s | 1 172 → 1 216 `chromium` tests, 9.5 → 9.7 min on three workers; `game` 61 tests, 1.2 → 1.1 min |
| Accessibility | 54 s | 59 s | +5 s | 51 → 58 files |

**The browser gate by spec, on the 7763** (38196080162; summed case seconds, three workers, so the
`chromium` run's 579 s is about a third of their 1 518 s): `ride` 320 (383 cases, and Playwright
names it the slow file at 5.4 min), `shell` 140, `rideview` 113, `list-detail` 109,
`controls-first` 102, `links` 87, `ride-targets` 72, `button-hierarchy` 61, `reflow` 52, and
twenty-six more under 40 s each. The `game` run after it took 66 s for its 61 cases.

**The candidates, in the order §"Where the time comes from next" lists them, and what is left of
each.** 1 (heavy Vitest files outside coverage, #852) and 2 (the nightly job, #866, #1076, #1137)
are done, and each further move under 2 is the owner's ruling, one describe at a time; 3 (a larger
runner) is §8's. Four more were looked at for this:

| Candidate | Measured | Why it is not what this pull request does |
|---|---|---|
| Vitest with no coverage in the required job, the report nightly — ⚠️ **done by #1280, on the owner's ruling of 2026-10-12, and measured on the runner there: 106–133 s** | Locally, Node 24, two workers, `test:coverage`'s own file list: **210 s with coverage, 162 s without** (n = 1 each), 23 % less. Not measured on the runner when this was written; 23 % of the 7763's 482–510 s is about 115 s, and #651's comment of 2026-10-05 had estimated 150–250 s, so the saving was bounded by two estimates and not known | It would leave the 7763 at about 1 350–1 410 s, 90–150 s clear of 25 minutes and not the 180 asked for, so the stop moves either way. And it takes the coverage table out of every pull request's run summary, which ADR 0005 decision C keeps so a reviewer sees an untested branch: the owner's to rule on, as #651's comment of 2026-10-05 put it |
| Vitest's `threads` pool in place of `forks` | The same run: **205 s against 210 s** | no gain |
| A faster fixture for the `instance` files | 170 s of case time locally over 90 files; the 60 slowest cases are 74 s of it, led by two race cases of about 7 s that run real ticks | no one fixture holds the time: it is ninety files each a little slow, and what they wait on is what they assert |
| Shard the work over several jobs and have a job named `Repository rules` fail unless every shard passed — ⚠️ **approved by the same ruling and done by [#1285](https://github.com/openzigs/onyourleft/issues/1285): §"Shards — #1285"** | not measured then; 723–772 s to the required check on the 7763 since | it would roughly halve the wall time on standard, free runners and nothing would be removed, but §4 says to extend the one job and add no second, so it is a change to that rule and the owner's to make |

**So the stop is what moved, to 30 minutes, with every stop inside it.**
`nightly-split.test.ts` holds each line of this to the workflow and `playwright.config.ts`:

| | seconds |
|---|--:|
| the latest the gate's step has started on the 7763 (38196648879 attempt 3; ⚠️ 835 and attempt 1 until #1280 corrected it) | 841 |
| the wrapper, `GATE_STEP_MS` 825 s (765 s until now), and its kill, 10 s | 835 |
| so the step's own `timeout-minutes: 14` (13 until now), 840 s, ends it by | 1 681 |
| the coverage steps after it | 4 |
| **inside the job's 1 800** | **1 685** |

⚠️ **That is 115 s, not the 121 s first written, and it was the margin that ran out first** — the
one #1279's review priced and this section had not. Everything that grew sits BEFORE the gate, so
its start moves at about the rate the job does: 707 s at #1128's reading, 841 s here, about 18 s a
day, under a week of 115 s. Past it a hung gate on the 7763 is cut by the job's stop and names
nothing, which is #651's original defect. **Since #1280 these figures are history**: the start is
674–699 s and the table that binds is §"Coverage out of the required job — #1280"'s.

- **The job's stop is 278 s clear of the slowest job with nothing red** (1 522 s), and 302–341 s
  clear of the six green 7763 runs. The test fails under 180 s.
- **`GATE_STEP_MS` 825 s is 1.19 times the longest the step has run** (694 s, a step the job's stop
  cut short, so a floor; the slowest that finished took 679 s) — it was 1.09 times at 765 s.
- **The wrapper now holds both Playwright stops and the builds**: `CHROMIUM_PART_MS` 720 s,
  `GAME_PART_MS` 85 s and about 10 s of `vite build` are 815 s (⚠️ about 14 s outside the two runs, so 819 s and 6 s to spare — #1279's review, corrected by #1280: the builds about 5 s, Playwright's web servers until 11 s in, and 3 s between the runs). At 765 s a `chromium` run that used
  all of its 720 s left the game run 35 s. Neither Playwright stop moved: the `chromium` run took
  579 s and the game run 66 s on 38196080162, against 625 s and 71 s when they were set.
- **`GATE_BUDGET_MS` (840 s) and the per-load budgets did not move.** `GATE_BUDGET_MS` bounds the
  nightly run inside `nightly.yml`'s own 30 minutes, and `game.browser.spec.ts`
  §`paysForTheRealisticLoad` is that run's arithmetic.

⚠️ **Thirty is a stop, and the job will reach it too**: it grew 145 s in a week with no step
added, about 21 s a day, so 278 s is about two weeks at that rate. The next answer is one of the
last two rows of the candidates table, and both are rulings.

#### Coverage out of the required job — #1280

⚠️ **The required job takes no coverage since #1280, and a reviewer who looks for the coverage
table in a pull request's run summary is reading the old file.** The owner's ruling of 2026-10-12
([the comment on #1280](https://github.com/openzigs/onyourleft/issues/1280#issuecomment-6124801110)): the
`Tests` step runs `test:required` — `test:coverage`'s files with no `--coverage` — and the nightly
workflow runs `test:coverage` and publishes the table and the HTML artefact. **No test left the
required job**; `check:test-split` fails if the two scripts' excludes differ, so the nightly report
is of exactly the files every pull request runs. What a pull request lost: the table in its run
summary, the `coverage-report` artefact, and the text table in the step's log. A contributor who
wants the figure for a branch runs `pnpm run test:coverage` locally, or dispatches the nightly
workflow on it (`gh workflow run nightly.yml --ref <branch>`).

**Measured first, on a throwaway pull request** (#1282, closed unmerged; branch
`spike/issue-1280-no-coverage-measure`): run
[38243281606](https://github.com/openzigs/onyourleft/actions/runs/38243281606), three attempts on one head, the step running
`pnpm run test:coverage --coverage.enabled=false` (695 files passed). Step seconds from the
Actions API, re-read for this pull request; the CPU as each attempt's `Record the runner's CPU`
step printed it. **This was the table `nightly-split.test.ts` read until #1285**: its `Job` and `Gate starts`
columns were the two bounds' measurements.

| Run | CPU | Job | `Checks, concurrently` | Accessibility | Vitest, no coverage | Gate starts | Browser gate |
|---|---|--:|--:|--:|--:|--:|--:|
| 38243281606 attempt 1 | EPYC 7763 | 1374 | 220 | 60 | 376 | 699 | 671 |
| 38243281606 attempt 2 | EPYC 7763 | 1337 | 212 | 58 | 364 | 674 | 658 |
| 38243281606 attempt 3 | EPYC 9V45 | 945 | 159 | 36 | 235 | 463 | 478 |
| 38254309376 (#1286, this change itself) | EPYC 7763 | 1341 | 217 | 58 | 364 | 679 | 659 |
| 38257018344 (#1286's final head; added by #1285) | EPYC 7763 | 1391 | 221 | 61 | 374 | 697 | 690 |

The last two rows are the change as built — `pnpm run test:required`, not the spike's flag — on
its own pull request: 459 s clear of the stop on the first run and 409 s on the final head, whose
gate's stop ended 259 s inside it. ⚠️ **`nightly-split.test.ts` no longer reads this table**
(#1285): the job it measured is three shards now, and the table it reads is §"Shards — #1285"'s.

- **On the EPYC 7763, n = 2: the Vitest step took 364 s and 376 s against 482–497 s with coverage
  on the six green `main` runs above — 106 to 133 s saved.** The job took 1 337 s and 1 374 s
  against 1 459–1 498 s, 85 to 161 s less, which includes the runner's variance in the other
  steps. That is close to #1279's estimate of about 115 s and under #651's of 150–250 s.
- **On the EPYC 9V45, n = 1**, the job (945 s) is inside that cluster's with-coverage range
  (918–1 011 s), so nothing can be said of it from the job total.
- ⚠️ **The baseline is `main` from 2026-10-10 to 2026-10-12, not the measured head's own commit.**

**The margins #1280 asked for, which `nightly-split.test.ts` held from that table until #1285**
(⚠️ corrected by #1285 from #1286's review: the slowest job was the final head's 1 391 s, not
1 374 s, so 409 s clear and not 426):

| | seconds |
|---|--:|
| the slowest job measured | 1 391 |
| **clear of the job's 1 800 (the test failed under 300)** | **409** |
| the latest the gate's step has started | 699 |
| its own `timeout-minutes: 14`, 840 s, ends it by | 1 539 |
| what runs after it (the Docker logout and the post steps; it was the coverage steps too) | 4 |
| **inside the job's 1 800 (the test failed under 180)** | **257** |

⚠️ **This bought about a week, and #1285 is what followed.** At the 21 s a day the job grew in the
week to 2026-10-12, 409 s reaches 300 in about five days, and at 18 s a day the gate's 257 s reaches
180 in about four. Neither bound can see that happen: a Vitest case cannot ask the Actions API how
long the job took, so both compare the workflow against the rows above, and they are exactly as old
as the newest row. **When a new row turns either red, the answer is shards under one job still
named `Repository rules` ([#1285](https://github.com/openzigs/onyourleft/issues/1285), approved by
the same ruling)** — not a longer stop, and not a smaller number in the test. ⚠️ `ubuntu-latest`
moves to Ubuntu 26 from 2026-10-19, which can move every figure here with no change in this
repository: re-read a run after it and add the row.

**What the nightly job costs with the report in it.** `Nightly heavy checks` took 322 to 521 s on
its four scheduled runs from 2026-10-09 to 2026-10-12, and the coverage run was 482–510 s as a step
of the required job on the 7763, so about 1 030 s of its own 1 800 at worst. **Measured, n = 1**:
run [38254309339](https://github.com/openzigs/onyourleft/actions/runs/38254309339) (#1286's, an
EPYC 7763) took **1 018 s** — `Tests outside coverage` 57 s, `Nightly browser checks` 426 s,
`Tests under coverage` 497 s (695 files passed), the summary 0 s and the upload 3 s — so 782 s
inside its stop. Its `coverage-report` artefact held `coverage-summary.json`, which the renderer
turns into the table (all files: 90.62 % of statements, 85.31 % of branches).

#### Shards — #1285

⚠️ **`Repository rules` is four jobs since #1285, and a reviewer who remembers "extend the one job;
a second job could not block a merge" is reading the old file.** The owner's ruling of 2026-10-12
([the comment on #1280](https://github.com/openzigs/onyourleft/issues/1280#issuecomment-6124801110),
and [#1285](https://github.com/openzigs/onyourleft/issues/1285)) is an exception to that rule on one
condition, which is the whole design: three jobs do the work side by side, each on a standard
runner of its own, and a fourth — the only one named `Repository rules` — `needs` all three and
fails unless every one of them succeeded. A shard reports under its own context (`Checks`, `Tests`,
`Browser gate`), which `main` does not require; **a red shard blocks a merge only through the
fourth job.**

**What makes the fourth job a gate**, each held by `nightly-split.test.ts` §"the required check is
one job over every shard":

- **Its `needs:` names every other job in the workflow.** A job left out still runs and still goes
  red, under a context nothing requires. So a new gate goes **inside** a shard; a new job is a new
  shard and must be added to `needs:`, and the test fails on one that is not.
- **`if: always()`.** Without it the job is skipped when a shard fails, and **GitHub counts a
  skipped required check as passing.**
- **Its verdict is `scripts/check-shard-results.sh` over `toJSON(needs)`** (§4a): anything but
  `success` fails — `failure`, `cancelled` (a shard past its own stop, or a cancelled run) and
  `skipped` (a shard given an `if:` that was false) — and so does no shard at all. Its suite runs
  in the `checks` shard. No `continue-on-error` anywhere in the file: on a job it reports a failure
  to `needs` as `success`. **One exception since [#3615](https://github.com/openzigs/onyourleft/issues/3615)**:
  `SKIP_ALLOWED` names `ios` when the `changes` job succeeded and said `false`, and then a skipped
  `ios`, and only that, passes (§"The iOS shard — #1756"); and, since #4676, the eleven Vitest and
  browser shards (ten until #5305) on a pull request (§"The full tests run in the merge queue — #4676"). **And one `abandoned`
  since [#3924](https://github.com/openzigs/onyourleft/issues/3924)**: `NEVER_ACQUIRED` names `ios`
  on a merge-queue run whose `ios` no runner ever took, and then its `abandoned`, and only that,
  passes (§"The iOS shard — #1756").
- **The name.** Exactly one job is named `Repository rules`, and the workflow is.
- **No other condition can switch a gate off.** The verdict step has no `if:`, `shell:` or
  `continue-on-error`, the only `if:` lines in `rules.yml` are the aggregating job's `always()` and,
  since #3615, the `ios` shard's own and, since #4676, the ten test shards'
  `github.event_name != 'pull_request'`, and
  `pull_request:` has no path filter; the test fails on each. A superseded pull-request run
  (`cancel-in-progress`) is expected to report `Repository rules` as failure on the old commit
  rather than cancelled, since the job runs `always()`; reasoned, not observed.

**Shown red on the runner, not only in the suite** (throwaway pull request #1291, closed unmerged;
branch `spike/issue-1285-shards-red`):

| Run | What the shards did | `Repository rules` |
|---|---|---|
| [38261820992](https://github.com/openzigs/onyourleft/actions/runs/38261820992) | all three `if: false`, so all **skipped** | **failure**, `SHARD001` three times; the pull request `BLOCKED` |
| [38262275064](https://github.com/openzigs/onyourleft/actions/runs/38262275064) | `checks` a step that exits 1 (**failure**); `tests` a `sleep 200` under `timeout-minutes: 1` (**cancelled** — that is what a job past its stop reports); `browser` **skipped** | **failure**, naming each of the three with its result |

**Where each step of the one job runs now.** Nothing left the required check, moved to nightly, is
retried or became optional; `nightly-split.test.ts` holds the list of commands, each in exactly one
shard.

| Step of the one job, in its order | Now |
|---|---|
| Check out the repository; Set up Node; Enable pnpm through corepack; Install dependencies | every shard (the fourth job checks out and nothing more) |
| Concurrency runner tests | `checks` |
| Record the runner's CPU | every shard — each is its own runner |
| Drop the unrelated Chrome apt source | `browser`, before the install it is for |
| Log in to Docker Hub; Log out of Docker Hub | gone since #1231's GHCR mirror: the `instance image` pull is anonymous, from `ghcr.io` |
| Checks, concurrently — 25 of its 26 commands | `checks`, the same step |
| …its 26th, `playwright install --with-deps chromium` | `browser`, a step of its own, `Install the pinned Chromium` |
| Accessibility (`check:a11y-suite`, `test:a11y`) | `tests` |
| Capacitor generated files; Capacitor gate checker tests | `checks` |
| Third-party notices checker tests; Third-party notices | `checks` |
| Tests (`test:required`) | `tests` |
| Browser gate (`timeout … 825s pnpm run test:browser`) | `browser` |
| *(new)* `check-shard-results.test.sh` | `checks`, the 26th command of the concurrent step |
| *(new)* `check-shard-results.sh` | the job named `Repository rules` |

- ⚠️ **No shard waits for `pnpm run build`**, which the one job ran before Vitest and the browser
  gate. Neither needs it: `test:browser` runs its own two `vite build`s, and the nightly workflow
  has run `test:coverage` and its half of the browser gate with no build since #866 and #1280.
- **`check:test-split` is unchanged and still holds that every test file runs exactly once**: it
  asks Vitest what `test:a11y`, `test:required` and `test:uninstrumented` select. The first two are
  the `tests` shard's two steps, in one job, and the third is nightly. **The Vitest suite itself is
  not divided between jobs** — it is not the long pole, and a second selection to keep disjoint is
  a second way to drop a file.
- **Vitest still has a runner to itself**, which #651 measured it needs (run 36323764725, red on
  both halves beside the browser gate): that is now the shape rather than an ordering.

**Measured** on throwaway pull request #1290 (closed unmerged; branch
`spike/issue-1285-shards-measure`, the change as built with a seeded table) and on this change's
own pull request. Seconds from the Actions API. `Wall` is the run's `run_started_at` to the
`Repository rules` job's `completed_at`, so it includes queueing; each shard's figure is its job's
`started_at` to `completed_at`; the CPU is what each shard's `Record the runner's CPU` printed.
⚠️ **This was the table `nightly-split.test.ts` reads until #1362**, which split the `browser` shard
in two: the table it reads is §"Two browser shards — #1362" now, in the same shape (`Wall`, `Gate
starts` and one column per shard, named for the job), and this one is the record of three shards.

| Run | Wall | `checks` on | checks | `tests` on | tests | `browser` on | browser | Gate starts | Gate step |
|---|--:|---|--:|---|--:|---|--:|--:|--:|
| [38262894650](https://github.com/openzigs/onyourleft/actions/runs/38262894650) attempt 1 (#1290) | 567 | Xeon 6973P-C | 168 | EPYC 9V45 | 299 | EPYC 9V74 | 551 | 37 | 510 |
| attempt 2 | 772 | EPYC 7763 | 279 | EPYC 9V74 | 438 | **EPYC 7763** | 757 | 39 | 714 |
| attempt 3 | 669 | EPYC 9V74 | 240 | EPYC 7763 | 461 | Xeon 8573C | 652 | 39 | 610 |
| attempt 4 | 721 | EPYC 7763 | 250 | EPYC 7763 | 455 | EPYC 9V74 | 703 | 35 | 666 |
| attempt 5 | 723 | EPYC 7763 | 256 | EPYC 7763 | 458 | **EPYC 7763** | 705 | 38 | 663 |
| [38270763442](https://github.com/openzigs/onyourleft/actions/runs/38270763442) (#1292, this change itself) | 751 | EPYC 9V74 | 252 | EPYC 7763 | 448 | **EPYC 7763** | 736 | 48 | 685 |

- **From the run starting to `Repository rules` reporting: 567 to 772 s on the six runs, against
  the one job's 1 341–1 391 s on the 7763.** The check takes as long as its slowest shard plus about
  12 s for the fourth job, and the slowest shard is always `browser`.
- **With the `browser` shard on the EPYC 7763: 772 s, 723 s and 751 s** (attempts 2 and 5 and
  this change's own first run; 12m52s, 12m03s and 12m31s). n = 3, each inside the 900 s #1285
  asked for, by 128 s at worst.
- **Each shard on the EPYC 7763**: `checks` 250, 256 and 279 s; `tests` 448, 455, 458 and 461 s
  (the accessibility gate 59–61 s and the suite 372–381 s, as in the one job); `browser` 705, 736
  and 757 s (the gate's step 663, 685 and 714 s, starting 38–48 s in).
- ⚠️ **Three shards are three draws of a runner**, so "a run on the 7763" no longer means one
  thing: attempt 5 is the only one with all three there. What matters for the wall is where
  `browser` landed, and that column is marked.

**Every stop, restated for this shape.** A stop has to be clear of what it stops; `nightly-split.test.ts`
holds the first three rows at five minutes or more from the table above, and the gate's rows from
the workflow and `playwright.config.ts`.

| Stop | Is | Slowest green measured | Clear |
|---|--:|--:|--:|
| `checks`, the job's `timeout-minutes: 12` | 720 s | 279 s (EPYC 7763) | 441 s |
| `tests`, `timeout-minutes: 15` | 900 s | 461 s (EPYC 7763) | 439 s |
| `browser`, `timeout-minutes: 25` | 1 500 s | 757 s (EPYC 7763) | 743 s |
| `rules`, `timeout-minutes: 5` | 300 s | 9 s | |
| the step `Install the pinned Chromium`, `timeout-minutes: 10` (new) | 600 s | 24 s | |
| the step `Browser gate`: `timeout` for `GATE_STEP_MS` 825 s, its kill 10 s, and `timeout-minutes: 14` behind them | 840 s | 714 s | 1.16 times, by the wrapper |
| `CHROMIUM_PART_MS`, the `chromium` run's `--global-timeout` | 720 s | 632 s | 1.14 times |
| `GAME_PART_MS`, the `game` run's | 85 s | 68 s | 1.25 times |
| `GATE_BUDGET_MS`, the config's backstop and the nightly run's stop | 840 s | | not below 720 + 85 |

- **The gate's stop ends inside its job with nothing measured at all.** Before it the shard spends
  about 14 s (the checkout, Node, pnpm, the install) and then the browser install, which has a stop
  of its own: 20 + 600 + 840 + 4 s is **1 464 s, inside 1 500**. That is why the shard's stop is 25
  minutes and not 20. From the latest start measured (48 s) it is 48 + 840 + 4 = 892 s, **608 s
  inside** (the test fails under 180). A hang in the install or the gate therefore ends as a red,
  named step, never as a cancelled job — which `rules` would report red but could not name.
- **None of `GATE_STEP_MS`, `CHROMIUM_PART_MS`, `GAME_PART_MS`, `GATE_BUDGET_MS` or `GATE_STEP_MS`'s
  14 minutes moved.** The wrapper still holds both Playwright stops and what the step spends
  outside them (720 + 85 + 14 = 819 s of 825).
- ⚠️ **The `chromium` stop is 88 s above the slowest green run in a shard (632 s, 38262894650
  attempt 2), 1.14 times and not the 1.15 it was set at** (625 s then). Nothing in this change made
  the run slower that can be shown: the same step took 655–690 s in the one job on the same CPU and
  663, 685 and 714 s here, n = 3. It is the stop that will be reached first; raising it also means
  raising the wrapper, the step's 14 minutes and `GATE_BUDGET_MS`, which is the nightly run's stop
  too, so it is left for its own change and stated here.
- ⚠️ **`Install the pinned Chromium` is ten minutes because five went red on its first run.** Run
  [38261783717](https://github.com/openzigs/onyourleft/actions/runs/38261783717): the runner's
  Ubuntu mirror served 22 MB of font packages at about 40 kB/s, the step was cut at 313 s, and the
  required check went red on a pull request with nothing wrong. In the one job the same slowness
  would have been absorbed by the job's margin; ten minutes gives it back. Alone the step takes
  22–24 s (it took 161 s beside the concurrent checks).
- **Vitest's 5 s case timeout, the game loads' budgets and every per-case stop are untouched**: each
  shard has a whole runner, as each step had before.

**What it costs, and what is next.**

- **A run holds four runners instead of one**, and standard runners on a public repository are
  free (§8) but not unlimited at once. ⚠️ **Queueing is inside `Wall`, and it is the part this
  repository does not control**: on run 38261783717 the three shards waited 61 s, 82 s and 92 s for
  a runner while two of this change's own runs and CodeQL were in flight; on the five attempts in
  the table each waited 2–4 s, and on this change's own first run `checks` waited 50 s.
- ⚠️ **The required check now takes as long as the `browser` shard**, about 12 to 13 minutes on
  the 7763, and that shard is one step. It grew about 12 s in the week to 2026-10-12 (§"Thirty
  minutes — #651"). **When a new row brings `Wall` near 900 s, the answer is to divide the gate**:
  the `game` project into a shard of its own (66–68 s on the 7763, and it already runs alone), or
  Playwright's `--shard` over the `chromium` project — each a new job in `needs:`, and each a
  change to `test:browser`, which §4a documents as one command. Not a longer stop, and not a check
  moved to nightly without the owner's ruling.
- **The bounds are as old as the newest row**, as #1280's were: a Vitest case cannot ask the Actions
  API. ⚠️ `ubuntu-latest` moves to Ubuntu 26 from 2026-10-19; re-read a run after it and add the row.
- **If the required check ever fails to report** — a pull request that shows `Repository rules` as
  *Expected — waiting for status to be reported* with every shard finished — the workflow is at
  fault, not the pull request: revert #1285's commit to `.github/workflows/rules.yml` (`git revert`,
  one pull request, which the reverted one-job workflow then gates itself).

#### Two browser shards — #1362

⚠️ **The browser gate is two jobs since [#1362](https://github.com/openzigs/onyourleft/issues/1362),
`browser-1` and `browser-2`, and a reviewer who remembers one `browser` shard is reading the old
file.** Run [38656925947](https://github.com/openzigs/onyourleft/actions/runs/38656925947) (#1346, a
docs-only pull request, the `browser` shard on an EPYC 7763) stopped its `chromium` run at
`--global-timeout 720000` — "Timed out waiting 720s for the test suite to run", 1 355 passed, 8
skipped, **1 did not run** — and the required check went red with nothing wrong. The suite had grown
to 1 364 cases in that run.

**How close it sat, the last ten green runs on `main` before this change** (2026-10-13 to -15; the
`chromium` run is the figure Playwright printed after it, and the second column is the `Browser
gate` step's start to that line, from the job's log):

| Run | `browser` on | `chromium` run | step start to its end |
|---|---|--:|--:|
| [38484765330](https://github.com/openzigs/onyourleft/actions/runs/38484765330) | EPYC 9V74 | 9.5 m | 575 s |
| [38489351349](https://github.com/openzigs/onyourleft/actions/runs/38489351349) | EPYC 9V74 | 11.4 m | 688 s |
| [38490502814](https://github.com/openzigs/onyourleft/actions/runs/38490502814) | EPYC 9V74 | 9.5 m | 576 s |
| [38598735374](https://github.com/openzigs/onyourleft/actions/runs/38598735374) | **EPYC 7763** | 11.5 m | 697 s |
| [38648216140](https://github.com/openzigs/onyourleft/actions/runs/38648216140) | Xeon 6973P-C | 8.5 m | 517 s |
| [38655491312](https://github.com/openzigs/onyourleft/actions/runs/38655491312) | **EPYC 7763** | 11.8 m | 712 s |
| [38660995186](https://github.com/openzigs/onyourleft/actions/runs/38660995186) | **EPYC 7763** | 11.7 m | 710 s |
| [38662344957](https://github.com/openzigs/onyourleft/actions/runs/38662344957) | Xeon 8573C | 9.9 m | 601 s |
| [38663707515](https://github.com/openzigs/onyourleft/actions/runs/38663707515) | **EPYC 7763** | 11.6 m | 701 s |
| [38664714115](https://github.com/openzigs/onyourleft/actions/runs/38664714115) | EPYC 9V45 | 7.7 m | 469 s |

- **On the EPYC 7763 the `chromium` run took 11.5 to 11.8 minutes, 690 to 708 s of its 720 s: 96 to
  98 % of the stop**, with 1 349 to 1 356 cases passing. The stop, `CHROMIUM_PART_MS`, had been set
  at 1.15 times 625 s (#1128) and was 1.14 times 632 s at #1285; the suite then grew to within 12 to
  30 s of it, and the red run is that margin running out. On the other CPUs it took 7.7 to 11.4 m.

**What changed.** The `chromium` project is divided with Playwright's `--shard`, by test file in
file order, between two scripts: `test:browser:shard-1` (`--shard 1/2`, 903 cases in 26 files on
this change's base, every file from `bend` to `ride`) in the job `browser-1`, and
`test:browser:shard-2` (`--shard 2/2`, 461 cases in 8 files, `rideview` to `theme`) and then the
`game` run, alone as since #1128, in `browser-2`. `test:browser` is unchanged and is still the whole
gate in one command, locally. **No stop moved**: each half's `chromium` run keeps 720 s and three
workers, the game run 85 s, the step's wrapper 825 s and its 14 minutes, each job's 25 minutes and
the browser install's ten. Nothing left the gate, moved to nightly, or is retried.

`nightly-split.test.ts` holds that each `test:browser:shard-N` runs in exactly one job, under the
wrapper; that each is `test:browser`'s `chromium` run with `--shard N/total` added and nothing else
changed; that exactly one runs the `game` run, unchanged, and fails when either run did; that no
job runs the whole `test:browser` as well; and, through §"Shards — #1285"'s tests, that `rules`
needs both and each has a column below. Playwright's `--shard` puts every test group in exactly one
shard, and the scripts name every shard of the total, so no case is in none or in two.

**Measured** on this change's own pull request, three attempts of one run. Columns as in §"Shards —
#1285"; `Gate starts` is the later of the two shards' `Browser gate` step starts, and the two `step`
columns are each shard's `Browser gate` step. ⚠️ **The `tests` column is from a run whose `tests`
shard was red on the one case that reads this table, before this table existed**; every other case
passed and its duration is the suite's. **This is the table `nightly-split.test.ts` reads**: a row
added here moved every bound, a cell that is not a whole number fails the test, and a shard with no
column fails it too. ⚠️ **Since #1720 the table it reads is §"Three browser shards — #1720"'s**, and
this one is the record.

| Run | Wall | `checks` on | checks | `tests` on | tests | `browser-1` on | browser-1 | `browser-2` on | browser-2 | Gate starts | browser-1 step | browser-2 step |
|---|--:|---|--:|---|--:|---|--:|---|--:|--:|--:|--:|
| [38725274938](https://github.com/openzigs/onyourleft/actions/runs/38725274938) attempt 1 (#1363) | 501 | EPYC 9V74 | 215 | EPYC 7763 | 489 | EPYC 9V74 | 477 | EPYC 7763 | 303 | 38 | 439 | 263 |
| attempt 2 | 512 | EPYC 7763 | 292 | EPYC 7763 | 495 | EPYC 9V74 | 488 | EPYC 7763 | 302 | 40 | 447 | 262 |
| attempt 3 | 621 | Xeon 6973P-C | 179 | EPYC 7763 | 507 | **EPYC 7763** | 603 | EPYC 9V45 | 207 | 37 | 564 | 172 |

- **The halves are not even, and that is `--shard`'s rule rather than a choice.** It divides by
  case count, whole files at a time, and `ride.browser.spec.ts` (423 cases, about 430 s of summed
  case time on the 7763) is one file in one worker, so `browser-1` holds about three quarters of
  the `chromium` time. **`browser-1` on the EPYC 7763: its `chromium` run 9.3 m (558 s) of 720, 1.29
  times** (attempt 3, n = 1), against 690 to 708 s for the whole run on the same CPU. On the EPYC
  9V74 it took 7.2 and 7.3 m. **`browser-2` on the 7763: its `chromium` half 3.1 m and the game
  run 1.1 to 1.2 m**, a 262 to 263 s step.
- **From the run starting to `Repository rules` reporting: 501 to 621 s, against 723 to 772 s with
  one browser shard on the 7763 (§"Shards — #1285").** The longest shard is now `tests` (489 to
  507 s, all three on the 7763) unless `browser-1` lands on the 7763.
- **A run holds five runners instead of four** while it lasts; standard runners on a public
  repository are free (§8).
- ⚠️ **What is next, when a row brings `browser-1` near its stop**: the `ride.browser.spec.ts` file
  is the floor of any `--shard` split, since one file is one worker; dividing it into files, or a
  third shard (`--shard N/3`, a third script and job, each in `needs:`), is the move. Not a longer
  stop, and not a check moved to nightly without the owner's ruling. **Done by #1414: the file is
  five files** (§"Five ride files — #1414" below).

#### Five ride files — #1414

⚠️ **`ride.browser.spec.ts` is five files since
[#1414](https://github.com/openzigs/onyourleft/issues/1414)**, and a reviewer who remembers one is
reading the old tree. Run [39044020832](https://github.com/openzigs/onyourleft/actions/runs/39044020832)
(#1412) stopped `browser-1`'s `chromium` run at its 720 s, and with that run's slow case fixed
`browser-1` still took most of its stop while `browser-2` took a quarter of its own:

| Run | `browser-1` on | its cases | its `chromium` run | `browser-2` on | its `chromium` run | game run |
|---|---|--:|--:|---|--:|--:|
| [39045053119](https://github.com/openzigs/onyourleft/actions/runs/39045053119) | EPYC 7763 | 1 013 | 10.1 m | EPYC 7763 | 3.1 m | 1.1 m |
| [39045325469](https://github.com/openzigs/onyourleft/actions/runs/39045325469) | Xeon 8573C | 1 051 | 10.8 m | EPYC 7763 | 3.1 m | 1.1 m |
| [39052886735](https://github.com/openzigs/onyourleft/actions/runs/39052886735) | EPYC 9V74 | 1 051 | 8.4 m | EPYC 7763 | 3.0 m | 1.1 m |
| [39057149617](https://github.com/openzigs/onyourleft/actions/runs/39057149617) | Xeon 8370C | 1 099 | **11.3 m** | EPYC 9V45 | 2.1 m | 41 s |

**Why the halves were that uneven.** `--shard` divides the `chromium` project by case COUNT, whole
test groups at a time, and puts a group in the shard where its first case falls; with
`fullyParallel` off, a file is one group and runs in one worker. `ride.browser.spec.ts` was 609
cases on this change's base, starting at case 490 of 1 560: so all of it went to `browser-1`, and in
one worker it ran six minutes (6.2 m of 10.8 in run 39045325469, "Slow test file"), queued behind
the slower-per-case files before it. Count is a poor proxy for time here: the cases before it
summed about 880 s of case time, `browser-2`'s 461 about 440 s. A third shard would not have helped:
`--shard 1/3` ends at case 520, after the file starts, so it goes whole to the first third.

**What changed.** The file is divided by section, with no case changed, into
`ride.browser.spec.ts` (the stage, 238 cases), `ride-notices` (66), `pre-ride` (101),
`ride-workout` (36) and `ride-room` (168), and what more than one reads is the module
`ride-stage.ts`; `ride.browser.spec.ts`'s header says which section went where. The case list is
the same 609 titles before and after (`playwright test --list`, compared as sorted titles). The
shards then hold 825 cases in 28 files (`bend` to `ride-targets`) and 735 in 10 (`ride-workout` to
`theme`), so the stage and `ride-workout` move to `browser-2` and no single file is more than about
two minutes of one worker. Nothing else moved: no stop, no worker count, no script, no job, nothing
to nightly; `shared-load.ts` still loads once per key within each file, which is why
`fullyParallel` (one group per CASE, so one load per case) was not the move.

**Measured** on this change's own pull request, two attempts of run
[39070960361](https://github.com/openzigs/onyourleft/actions/runs/39070960361), the same columns as
the table above:

| Attempt | `browser-1` on | its cases | its `chromium` run | `browser-2` on | its cases | its `chromium` run | game run |
|---|---|--:|--:|---|--:|--:|--:|
| 1 | EPYC 9V45 | 825 | 5.1 m | Xeon 8370C | 735 | 4.7 m | 1.3 m |
| 2 | **EPYC 7763** | 825 | **7.8 m** | **EPYC 7763** | 735 | 4.6 m | 1.2 m |

- **`browser-1` on the EPYC 7763: 7.8 m (468 s) of its 720 s, 4.2 minutes clear**, against 10.1 m on
  the same CPU before (run 39045053119). `browser-2` on the 7763: 4.6 m of 720 s, then the game run.
- ⚠️ **Still uneven, and for the same reason**: by count `browser-1` ends at `ride-targets`, and its
  files are slower per case than `browser-2`'s. When a row brings `browser-1` within about three
  minutes of its stop, the next move is a third shard (`--shard N/3`, a script and a job, each in
  `needs:`), which with no file over about two minutes now divides the time as well as the count.

#### Three browser shards — #1720

⚠️ **The browser gate is three jobs since [#1720](https://github.com/openzigs/onyourleft/issues/1720),
`browser-1` to `browser-3`, each running the spec files its script names, and a reviewer who
remembers `--shard 1/2` is reading the old file.** `--shard` divided by case count, and `browser-1`
had grown to 924 to 928 cases and about two thirds of the `chromium` time: on `main` its `chromium`
run took 618 s of its 720 s stop on an EPYC 7763 (1.16 times), 418 s on a 9V45 and 512 s on a 9V74,
and on PR #1716 633, 499 and 643 s. The config's own minimum is 1.15 times (#1603).

**How the files were divided.** From the log of `main` run
[40200968492](https://github.com/openzigs/onyourleft/actions/runs/40200968492), the slower of the
two latest green runs, each spec file's time in its worker: the first case's start to the last
case's end, as the list reporter prints them (`rideview` 303 s, `ride` 241 s, `pre-ride` 189 s,
`ride-room` 186 s, `ride-workout` 175 s, `list-detail` 157 s, and 38 more files under 145 s; 2 700 s
in all). The files were then assigned to three shards to make the slowest finish earliest,
simulating what Playwright does with them: files in path order, each to the first of three
workers to come free, and the `game` run's 75 s after the third shard's part. The simulated
`chromium` parts were 327, 328 and 251 s (and 75 s of game run) against the 624 s that run's
`browser-1` took.

| Script | Job | Spec files | Cases at #1720 |
|---|---|--:|--:|
| `test:browser:shard-1` | `browser-1` | 18 (`rideview`, `ride`, `pre-ride`, `shell` …) | 887 |
| `test:browser:shard-2` | `browser-2` | 18 (`list-detail`, `controls-first`, `corridor` …) | 439 |
| `test:browser:shard-3` | `browser-3` | 12 (`ride-room`, `ride-workout`, `links` …), then the `game` run | 434, then 64 |

⚠️ **Since [#1648](https://github.com/openzigs/onyourleft/issues/1648) `browser-3` names 13 files**:
`shell-demo.browser.spec.ts`, the demo's eight cases and the costliest of them a realistic-world
climb, went to the shard with the most room, `browser-3` (its `chromium` part 3.1 to 4.6 m of
720 s on #1720's runs below). The table keeps #1720's counts as the record.
**And 14 since [#1816](https://github.com/openzigs/onyourleft/issues/1816)**:
`ride-delivery.browser.spec.ts`, three cases that ride a Delivery round in the real game stage (one
of them on Playwright's clock, about 25 s on a Mac), beside `ride-room.browser.spec.ts`.
**And `browser-1` names `realistic-lap-race.browser.spec.ts` since [#1972](https://github.com/openzigs/onyourleft/issues/1972)**:
three cases, one stylised load each (about 4 s on a Mac), beside the other realistic-page specs.

`playwright test --list` over each script's arguments gives 887 + 439 + 434 cases in 14 + 18 + 12
files, the 1 760 cases in 44 files of the whole `chromium` project (the other four listed files
hold only `@nightly` describes). **No stop moved**: each part keeps 720 s and three workers, the
game run 85 s, the wrapper 825 s and its 14 minutes, each job its 25 minutes and the browser
install its ten. Nothing left the gate, moved to nightly, or is retried. `test:browser` is
unchanged, the whole gate in one command, locally.

**A file filter is a pattern over the path**, which is how Playwright 1.66 reads a positional
argument (`forceRegExp`, case-insensitive, against the absolute path). Each is written
`/<name>.browser.spec.ts`, with the slash, because `room.browser.spec.ts` alone also selects
`ride-room.browser.spec.ts`.

`nightly-split.test.ts` holds that each script is the whole gate's `chromium` run with file filters
after it and nothing else (no `--shard`, no option), that each filter selects at least one spec,
that **every spec the `chromium` project reads is selected by exactly one script** — so a spec in
none, in two, or renamed out of its list is a red case, as is a filter that selects two files —
that the game spec is in no list and the `game` run in exactly one script, and through §"Shards —
#1285"'s tests that `rules` needs all three and each has a column in the table below.

**Measured** on this change's own pull request, run
[40223475813](https://github.com/openzigs/onyourleft/actions/runs/40223475813), attempts 2 to 4.
Columns as in §"Shards — #1285" (job seconds, `started_at` to `completed_at`; `Wall` is the attempt
starting to `Repository rules` completing); `Gate starts` is the latest of the three shards'
`Browser gate` step starts, and each `step` column that shard's `Browser gate` step. This was the
table `nightly-split.test.ts` reads until #2154 divided the `tests` shard in two: the table it reads
is §"Two Vitest shards — #2154"'s now, in the same shape, and this one is the record. ⚠️ The `tests`
column is from runs whose `tests` shard was red on the one case that reads this table, before it
existed; every other case passed.

| Run | Wall | `checks` on | checks | `tests` on | tests | `browser-1` on | browser-1 | `browser-2` on | browser-2 | `browser-3` on | browser-3 | Gate starts | browser-1 step | browser-2 step | browser-3 step |
|---|--:|---|--:|---|--:|---|--:|---|--:|---|--:|--:|--:|--:|--:|
| 40223475813 attempt 2 | 491 | EPYC 9V45 | 223 | EPYC 9V74 | 476 | **EPYC 7763** | 424 | EPYC 9V45 | 295 | EPYC 9V74 | 388 | 34 | 389 | 258 | 352 |
| attempt 3 | 525 | EPYC 7763 | 315 | EPYC 9V74 | 509 | Xeon 8573C | 413 | **EPYC 7763** | 435 | EPYC 9V45 | 260 | 36 | 377 | 397 | 229 |
| attempt 4 | 653 | EPYC 9V74 | 320 | EPYC 7763 | 636 | **EPYC 7763** | 514 | **EPYC 7763** | 401 | Xeon 8573C | 389 | 51 | 459 | 360 | 344 |

**Each part's `chromium` run against its 720 s stop** (Playwright's own `passed (…)` figure; the
`game` run after `browser-3`'s part against its 85 s):

| Attempt | `browser-1` | `browser-2` | `browser-3` | `game` run |
|---|--:|--:|--:|--:|
| 1 | 6.5 m on the EPYC 7763, 1.85 times | 4.5 m on a 9V74, 2.67 times | 4.3 m on a Xeon 8573C, 2.79 times | 1.1 m |
| 2 | 6.4 m on the EPYC 7763, 1.88 times | 4.2 m on a 9V45, 2.86 times | 4.6 m on a 9V74, 2.61 times | 1.1 m |
| 3 | 6.1 m on a Xeon 8573C, 1.97 times | 6.5 m on the EPYC 7763, 1.85 times | 3.1 m on a 9V45, 3.87 times | 39 s |
| 4 | **7.5 m on the EPYC 7763, 1.60 times** | 5.9 m on the EPYC 7763, 2.03 times | 4.5 m on a Xeon 8573C, 2.67 times | 1.1 m |

- **Every part kept at least 1.60 times its stop on four attempts**, against 1.12 to 1.16 times for
  `browser-1` on the EPYC 7763 before. On the 7763 `browser-1` took 6.4 to 7.5 m and `browser-2`
  5.9 to 6.5 m: the two heavy parts now finish within about a minute of each other there, and
  `browser-3` with its game run is the shortest. The `game` run is unchanged: 85 s is still #1128's
  1.2 times its slowest green run, and this change did not move it.
- ⚠️ **The `tests` shard's stop is 16 minutes since this change**, not 15: these rows are the first
  since that shard grew (604 to 635 s on the last five green `main` runs, 636 s in attempt 4), and
  636 s is 264 s inside 15 minutes, short of the five `nightly-split.test.ts` holds every stop
  clear of. It is a stop on a hang, not a budget (§"Shards — #1285"), so it moved rather than the
  test's five minutes.
- ⚠️ **Attempt 1 is not in the bounds table, as #1285 left out its own slow-mirror run.** Its
  `Install the pinned Chromium` took 566 s in `browser-2` and 570 s in `browser-3` (17 to 34 s on
  every other attempt): the Ubuntu 26.04 runner's mirror, inside the step's own ten-minute stop.
  So its `Browser gate` steps started 580 and 585 s in and `Repository rules` reported 934 s after
  the attempt began; with it, the `Gate starts` bound (three minutes inside the job) and the
  `Wall` bound (under 900 s) would be red on a mirror this repository does not control. The parts
  themselves were the table's first row above. `nightly-split.test.ts`'s unmeasured bound, the
  install at its ten minutes plus the gate's 14, still ends inside the job's 25.
- ⚠️ **Attempt 4's `browser-2` was red on one case**: `motion.browser.spec.ts`'s "a ride route
  asked for while a menu fade is animating ends the fade" saw Ride commit 497 ms after it was asked
  for, against its 200 ms. On the other seven runs read (two of `main`, four attempts here, each the
  file's seven such readings) the same reading was 5 to 54 ms, so it was one stall rather than the
  new neighbours' steady load; the case did not fail in the 40 failed `Repository rules` runs before
  this change. Its timing sensitivity is the case's own, and this change neither retried nor
  loosened it.

⚠️ **Where a new spec file goes**: into the list of the shard whose last measured `chromium` part
was shortest, in the same pull request; `nightly-split.test.ts` is red until it is in one. When a
row of the table brings any part within 1.4 times of its 720 s stop, re-read the per-file times
from that run's log and re-divide the files, or add a fourth script and job (in `needs:`, with a
column here). Not a longer stop, and not a check moved to nightly without the owner's ruling.

#### Two Vitest shards — #2154

⚠️ **The Vitest suite is two jobs since [#2154](https://github.com/openzigs/onyourleft/issues/2154),
`tests-1` and `tests-2`, and a reviewer who remembers one `tests` shard is reading the old file.**
The one job took 739 to 954 s of its 960 s stop on `main` on 2026-11-04 (887, 901 and 954 s on the
EPYC 7763; 739 and 821 s on a 9V74), and on run
[41911049968](https://github.com/openzigs/onyourleft/actions/runs/41911049968) it was cancelled at
the stop with every one of its 20 113 tests green, which turned `Repository rules` red on two pull
requests at once. **Its stop did not move**: both jobs keep `timeout-minutes: 16`, because a stop is
a bound on a hang and not a budget (§"Shards — #1285").

**How the suite was divided.** From the log of `main` run
[41886972871](https://github.com/openzigs/onyourleft/actions/runs/41886972871) (the 954 s one, on
the EPYC 7763), each file's case time as the reporter prints it, summed by Vitest project: of
1 940 s in 983 files, the `web` project held **1 170 s in 606 files** and every other project **770 s
in 377** (`instance` 608 s, `store` 75 s, `physics` 39 s, the rest under 21 s each). The two
heaviest files are `web`'s — `landform.test.ts` 273 s and `near-tree-fade.test.ts` 140 s — and each
runs in one worker whichever job it is in. So:

| Script | Job | What it adds to `test:required` | Files |
|---|---|---|--:|
| `test:required:shard-1` | `tests-1` | `--project web` | 606 |
| `test:required:shard-2` | `tests-2`, after the `Accessibility` step | `--project '!web'` | 377 |

The accessibility gate (`check:a11y-suite` and `test:a11y`, 87 files of the `web` project, 64 to
88 s on those `main` runs) went beside the smaller part. **Divided by project, not with Vitest's
`--shard`**: `--shard` sorts the files by a hash of their path and cuts the list into equal COUNTS,
so it cannot be balanced by time, and `vitest list` does not apply it, so `check:test-split` could
not see what each part selects. A project filter is a selection `vitest list` reports, and `!web`
(Vitest's negated project filter) puts a NEW project in `tests-2` without an edit anywhere.
`pnpm run test:required` is unchanged and is still the whole run locally; each part is `pnpm run
test:required --project …`, so a part cannot keep an exclude the whole run does not.

**What holds it.** `check:test-split` (rule 5 in its header) fails a part that is not `pnpm run
test:required` followed only by `--project <pattern>` pairs, fewer than two parts, a gap in their
numbering, a part that selects no file, and a file the required run selects that is in no part or
in two; on this change it printed `the required run's 983 are 606 in test:required:shard-1, 377 in
test:required:shard-2`, and each job's own run reported 606 (`tests-1`) and 377 (`tests-2`) test
files, beside the Accessibility step's 87. `nightly-split.test.ts` holds that each part runs in a
job of its own with no concurrent step and no browser, that the accessibility gate is in exactly
one of them, that `rules` needs both, and — from the table below — that each job's stop is five
minutes clear of its slowest measured run.

**Measured** on this change's own pull request: run
[41920250892](https://github.com/openzigs/onyourleft/actions/runs/41920250892), attempts 4 to 6, and
run [41934894471](https://github.com/openzigs/onyourleft/actions/runs/41934894471), the first with
every shard green.
Columns as in §"Three browser shards — #1720". This was the table `nightly-split.test.ts` reads
until #2376 added two browser shards: the table it reads is §"Five browser shards — #2376"'s now,
in the same shape, and this one is the record. ⚠️ The first three rows are from runs whose `tests-1` shard was red on
the one case that reads this table, before it had their columns; every other case passed.

| Run | Wall | `checks` on | checks | `tests-1` on | tests-1 | `tests-2` on | tests-2 | `browser-1` on | browser-1 | `browser-2` on | browser-2 | `browser-3` on | browser-3 | Gate starts | browser-1 step | browser-2 step | browser-3 step |
|---|--:|---|--:|---|--:|---|--:|---|--:|---|--:|---|--:|--:|--:|--:|--:|
| 41920250892 attempt 4 | 553 | EPYC 9V45 | 314 | Xeon 8573C | 536 | EPYC 9V74 | 389 | EPYC 9V74 | 433 | EPYC 9V74 | 415 | EPYC 9V74 | 415 | 41 | 394 | 371 | 374 |
| attempt 5 | 843 | Xeon 6975P-C | 258 | **EPYC 7763** | 567 | Xeon 8370C | 384 | EPYC 9V45 | 334 | EPYC 9V45 | 387 | EPYC 9V74 | 825 | 430 | 300 | 344 | 392 |
| attempt 6 | 716 | **EPYC 7763** | 379 | EPYC 9V74 | 547 | EPYC 9V45 | 279 | EPYC 9V74 | 563 | **EPYC 7763** | 481 | EPYC 9V45 | 346 | 236 | 323 | 439 | 315 |
| 41934894471 attempt 1 | 769 | **EPYC 7763** | 373 | Xeon 8370C | 586 | **EPYC 7763** | 411 | EPYC 9V45 | 283 | Xeon 6975P-C | 384 | **EPYC 7763** | 508 | 48 | 250 | 332 | 466 |

- **`tests-1` took 536 to 586 s, 374 s inside its 960 s stop at the slowest (a Xeon 8370C; 567 s
  on the EPYC 7763), and `tests-2` 279 to 411 s (the slowest on the 7763)**, against the one job's
  887 to 954 s on the 7763. Over all seven readings `tests-1` took 438 to 586 s and `tests-2` 275
  to 411 s. `tests-1` is now the longest shard on
  some runs, so it is what bounds `Wall` when the browser shards land on fast CPUs.
- ⚠️ **Attempts 1 to 3 are not in the table, as #1720 left out its slow-mirror attempt.** Each
  waited for runners — the longest wait between a job being created and starting was 428 s, 468 s
  and 564 s, and ten workflow runs were queued across the repository when it was read during
  attempt 3 — so `Wall` was 1 305, 1 291 and 1 019 s and the
  `Wall` bound (under 900 s) would be red on a queue this repository does not control. Their shards
  themselves: `tests-1` 438 s (Xeon 6973P-C), 466 s (Xeon 8573C) and 443 s (EPYC 9V74), `tests-2`
  275, 309 and 397 s. Attempts 4 to 6 waited 3 to 123 s, and run 41934894471 up to 294 s (its `Wall` 769 s).
- ⚠️ **In attempt 5 `browser-3`'s `Install the pinned Chromium` took 412 s**, and in attempt 1
  `browser-2`'s about 340 s: the Ubuntu mirror again, inside the step's ten-minute stop. That is
  the 430 s `Gate starts`, still 226 s inside the three minutes `nightly-split.test.ts` holds.
- **No stop moved and nothing left the required check**: every test file runs in exactly one of
  `tests-1`, `tests-2` and the Accessibility step on every pull request, as before in one job.

⚠️ **When a row of this table brings either Vitest shard within five minutes of its stop**, re-read
the per-project times from that run's log and move a project between the parts (a part may name
several, `--project a --project b`), or add a third part and job (in `needs:`, with a column
here). Not a longer stop.

⚠️ **The runner is two cores, not four, and that is what bounds all of this.** `ubuntu-latest`
reports four vCPUs, and `lscpu` on it reads `Thread(s) per core: 2`, `Core(s) per socket: 2` (run
36333257690, an AMD EPYC 7763). So a fourth Vitest worker made the suite no faster — 336 s to
334 s — while its summed test time rose from 676 s to 807 s and one case passed its timeout, and
Playwright kept its default of two workers until #1128, which measured a third for the `chromium`
project alone (§"23m50s of 25 — #1128" above): the Vitest half is CPU-bound, but a
browser-gate case that walks `reflow.html` mostly waits for the DOM to go quiet, and a third worker
overlaps that waiting. Otherwise the job is CPU-bound from end to end: running more
things at once moves time around, and only doing less work removes it. #651 measured what the
browser gate's game loads spent their time on and removed the probes each load ran for nobody
(§4f); it split the near-field rides into files of their own and started the heaviest Vitest files
first, measured no gain (346 s against 336 s — the suite is not waiting on a tail), and reverted
both.

If CI ever needs a step this file does not list, **this
file is wrong and gets fixed in the same PR**; CI must not accumulate private knowledge, because
that is how a contributor's local green becomes CI's red with no explanation.

⚠️ **There are exactly two steps that are not §4a commands** (three from #1231's stop-gap login to its GHCR mirror; since #1285 `Record the runner's CPU` is in every shard and the apt-source step in `browser`), and since #1128's review one §4a
command is run under a wrapper: `Browser gate` is `timeout --verbose --kill-after=10s 825s pnpm run
test:browser` (765 s until #651), for the reason §"What bounds the browser gate's step" gives — locally the command is
the same without it. The first, since #866, is `Record
the runner's CPU` — `lscpu`, filtered to the model and the core count — because two CPU models at
different speeds serve `ubuntu-latest` and a duration means nothing without it (#864); it gates
nothing. The second is this one:
`sudo rm -f /etc/apt/sources.list.d/google-chrome.*`, before the browser install — which since
#651 means before `Checks, concurrently`, the step the browser install runs in.
It is recorded here rather than left as private CI knowledge, which is what the paragraph above
forbids. `playwright install --with-deps` runs `apt-get update` across **every** source the runner
image configures, and the image configures Google's own Chrome apt repository for the Chrome it
ships. On 2026-09-09 that repository served a `Release` file regenerated at 17:16 UTC beside a
`Packages.gz` last modified at 09:41; apt refused the mismatch (`Hash Sum mismatch`), the install
exited 100, and it failed **byte-identically on a re-run** rather than settling. Nothing in this
repository uses that source: the browser is the one the lockfile pins, fetched from Playwright's
own CDN, and `--with-deps` takes its shared libraries from Ubuntu's archives. Removing it
therefore makes CI trust **less** than it did, which is why it is a safe answer to an outage and
not a workaround with a cost. It is a no-op the day Google's index is consistent again, and
deleting the step is a one-line revert if the trade is ever judged wrong. ⚠️ Since #2207 no step in
`rules.yml` runs apt (§"The browser install — #2207"), and since #2209 none in `nightly.yml`, so
there it is a no-op kept as a guard; `demo-video.yml` still asks apt for ffmpeg and still needs it.

From #1231's stop-gap of 2026-10-09 to its GHCR mirror there was a third, `Log in to Docker Hub`
(with a `Log out of Docker Hub` at the end of the job), reading a read-only Docker Hub token, the
repository secret `DOCKERHUB_TOKEN`, and the repository variable `DOCKERHUB_USERNAME`. Both steps
are gone: the base image is pulled anonymously from `ghcr.io` (§"Its pull-rate limit DID apply
here"), so the job holds no secret. Since #3776 the `dhi` job of `mirror-base-image.yml` is the one
place that reads the token, and `WF002` keeps it so. Since the owner's ruling of 2026-12-05 on #3803
it reads `DOCKERHUB_TOKEN` and `DOCKERHUB_USERNAME` as the secrets of the GitHub environment
`dhi-mirror`, which only `main` can deploy to, with no `vars.` fallback; the repository-level copies
are deleted once a mirror run with the environment has passed.

> ⚠️ **The workflow's `name:` and its last job's `name:` are both `Repository rules`, and `main`
> requires a status check whose context is exactly that string.** Rename either and the required
> check never reports, which makes every subsequent pull request unmergeable — including the one
> doing the renaming. Since #1285 that job only fails unless every shard (`checks`, `tests`,
> `browser`) succeeded. Put a new gate inside a shard; a job it does not `needs` reports under a
> different context and its failure would not block a merge (§"Shards — #1285").

⚠️ **The paragraphs from here to the end of this section are the one job's history, to #1285.**
"That same job", its `timeout-minutes` of 10, 15, 20, 25 and 30, and "a second job could not block
a merge" describe the workflow as it was; §"Shards — #1285" has what replaced them.

**The browser gate (#63) is in that same job, and it is the step that most looks like it wants its
own.** It installs a ~170 MB Chromium and then runs for about three seconds, which is exactly the
shape a separate job exists for — and it stays here anyway, because a second job reports under a
different context and could not block a merge. A gate that cannot block is not a gate. The job's
`timeout-minutes` moved from 10 to 15 to give the download room; that number is a stop on a hung
job, not a budget. ⚠️ **It is 20 since
[#423](https://github.com/openzigs/onyourleft/issues/423), and a reviewer who remembers 15 is reading
the old file.** A stop has to be clear of the thing it stops: main was taking 9 to 13 minutes, and the
first run of #423's pull request ran for **14m19s** with nothing hung — 41 seconds from being killed. The
browser gate is what grew (6.8 minutes on main, 8.0 with the ride-stage and Ride-screen specs).
⚠️ **It is 25 since [#682](https://github.com/openzigs/onyourleft/issues/682), and a reviewer who
remembers 20 is reading the old file.** Thirteen green runs on `main` on 2026-09-28 (36370135206 to
36405580515, job `started_at` to `completed_at`, which excludes queueing) took **699 s to 1 128 s**,
in two clusters — 699–888 s and 1 005–1 128 s — and the slower one is an AMD EPYC 7763, two cores
of two threads: no `main` run prints its CPU, but #651's `lscpu` read it so and so did a temporary
step on #682's own pull request, for a 1 113 s job (run 36412215912). The slowest, 36405580515, was
**18m48s — 72 s from twenty minutes**. Run 36396660625's 28 minutes of wall clock was 11m36s of
waiting for the concurrency group before its job was created and a 16m45s job. Twenty-five leaves a
green job 372 s clear and pays for the browser gate's own stop to grow with it (below); it is still
a stop and not a budget.
⚠️ **It is 30 since [#651](https://github.com/openzigs/onyourleft/issues/651), and a reviewer who
remembers 25 is reading the old file.** Four jobs were cancelled at 25 minutes with no test red —
§"Thirty minutes — #651" has the runs, the arithmetic for every stop inside it, and why it was the
last resort.
⚠️ **Since [#456](https://github.com/openzigs/onyourleft/issues/456) the cases in
`game.browser.spec.ts` share ONE load of their harness, and a reviewer who remembers "every case
reloads a harness that takes ten seconds" is reading the old file.** They did reload it, and that was
the whole critical path: 43 cases at 9.1 s each, run in one worker, came to 6.0 to 7.3 minutes of a
browser gate that took 271 to 449 s, in a job that ran 8m40s to 13m44s on `main`. The harness does
all of its work in one `run()` and publishes one object, so a worker-scoped fixture now loads it
once per query (`''`, `?shadow-map`, `?realistic`, `?realistic&trees` and, since #1947, `?realistic&town`) and every case reads that result, with every assertion
unchanged. On #456's pull request that made the game spec 32 s, the browser gate 88 s and the job
**7m44s**. The browser gate's slowest spec is now `ride.browser.spec.ts` at about 45 s of case time,
and the job's largest step is Vitest with coverage at about 150 s. ⚠️ **What this does NOT change**:
a failing case makes Playwright replace its worker, so the case after it loads the page again. A red
run costs more than a green one (49 s against 13 s locally, with nine cases red). A new case that
reads the shared result costs almost nothing. A new case that drives its own page still costs a
load, so add it to the harness's one run where the claim allows.
⚠️ **Since [#607](https://github.com/openzigs/onyourleft/issues/607) the `?realistic` load is paid
in a `beforeAll` with a 150 s budget of its own** (`game.browser.spec.ts`
§`paysForTheRealisticLoad`), and a reviewer who remembers it timed against the first case's 60 s is
reading the old file. It took 33 to 48 s on green CI runs and over 60 s on two red ones, and each red
case replaced the worker, so every later realistic case reloaded and timed out in turn until the job
was cancelled at 20 minutes. A failed `beforeAll` marks the rest of its describe "did not run"
instead, which was measured both ways round. A new case that needs a slow load of its own takes the
same shape rather than a longer global `timeout`.
⚠️ **Since [#644](https://github.com/openzigs/onyourleft/issues/644) #617's three tree cases read a
load of their own, `game.html?realistic&trees`, under the same hook and budget, and a reviewer who
remembers them reading `?realistic` is reading the old file.** #617 put their probes inside the
shared realistic run and took it from 33–48 s to **182 s** on the runner — 117.7 s of it the trees —
past its 150 s, which turned `main` red. Their own load also asserts the realistic world drew
(`trees.drawnWorld`), which the shared load had asserted for them. Every phase of a harness run is
printed as it ends (`game-harness.ts` §`phaseEnds`) and never asserted; read those lines before
raising a budget.
⚠️ **Since [#1947](https://github.com/openzigs/onyourleft/issues/1947) the mapped town's cases
(#1549 to #1665) and the near field (#545, #1835) read a load of their own, `game.html?realistic&town`
(`game.browser.spec.ts` §`paysForTheTownLoad`, `TOWN_LOAD_BUDGET_MS`), and a reviewer who remembers
them reading `?realistic` is reading the old file.** They had grown the `?realistic` `beforeAll` to its
275 s budget on the AMD EPYC 7763; on their own the two loads read about 151–156 s and 169–170 s there.
`?realistic` publishes the town's fields as their `NO_*` defaults, so a case pointed at the wrong load
goes red. As #644's did, the new load asserts the realistic world loaded and drew (`loaded`,
`drawnWorld`, in the describe's `measuredBy`), which the shared load had asserted for them.
⚠️ **Since [#4736](https://github.com/openzigs/onyourleft/issues/4736) #4709's two street-arrival
cases read `?realistic&town` too**, and the `?realistic` load draws at a sixteenth of the pixels the
frames a probe only settles a view on or counts (`game-harness.ts` §`drawnUnread`) and takes its two
published frame means over fifteen frames (§`REALISTIC_TIMING_FRAMES`). It had read 254 s of its
275 s on the AMD EPYC 7763 and read 180 s and 184 s after; the town's load read 108 s and then
126 s and 131 s of its 225 s. Neither budget moved (`game.browser.spec.ts` §`REALISTIC_LOAD_BUDGET_MS`). Before adding a
probe to either load, ask whether a pixel of each frame it draws is read back.
⚠️ **And #2663's `worldArrivalProbe` is gone from `?realistic`** (23 s to 24 s of it on the 7763):
its case reads the first frames of the two views `streetArrivalProbe` already builds on
`?realistic&town`, built holding the world as a ride's view is since #4362. What went with it is
stated there: no browser case asks `prepare` of a view that has already drawn one world and is then
handed the other. A view that draws the stylised world and then takes the realistic rung, unprepared,
is still drawn by one: the demo's (`src/demo/stage.ts`, held by `demo-world.browser.spec.ts`).
**What that left on the 7763** ([#4791](https://github.com/openzigs/onyourleft/issues/4791)): **157 s**
in the first nightly run after it to draw one (run 51625732189), as the arithmetic had it, and
154 to 178 s in the fifteen that drew one by 2026-12-25, 178 s in a red run's second load and 171 s at
most in a green one. That is 65 % of the 275 s at the slowest, inside two thirds of it (183 s). It is
growing: 157 s on December 24 and 170 s a day later (run 51867994704), 6 s of it in the shade's phase
(9.1 s to 15.2 s) and the rest a second or less a phase. `?realistic&town` read 128 to 147 s of its
225 s in the same runs. `main`'s own nightly after it drew a Xeon 8573C: 143 s and 118 s.
⚠️ **`open-world.browser.spec.ts` §"#4736" is REQUIRED and loads the realistic world's files**
(`open-world.html?world=realistic&build=parts` and `&build=dress`): the real `GameView` on the real
renderer with the build of a held ride's view made to fail, and the stage's pixels read back. What is
drawn is the simple world, and only `dress` builds a realistic view whole. On a Mac they took 2.4 s
and 3.4 s a case; **in the merge queue on the EPYC 7763, 27.7 to 32.4 s and 18.4 to 21.9 s** of their
60 s, over the seventeen runs that drew one on 2026-12-24 and 25 (29.0 s and 20.6 s in the first). The
first stood at half its limit, so since #4791 it fails before the sky is prefiltered and not after
(`open-world-harness.tsx` §`FAILS_AT_ASK`): 3.4 to 4.7 s became 2.3 to 2.5 s on a Mac. **The first
four queue runs since** ([#4910](https://github.com/openzigs/onyourleft/issues/4910)), `parts` and
then `dress`, with the range of the runs before on the same processor:

| Processor | Run | `parts` | before | `dress` | before |
| --- | --- | --- | --- | --- | --- |
| Xeon 6975P-C | 51882417019, 51893757203 | 9.0 s, 8.7 s | 15.4 to 16.9 s | 12.2 s, 11.9 s | 10.8 to 11.8 s |
| Xeon 8573C | 51890250094 | 11.6 s | 22.4 to 28.2 s | 13.9 s | 14.7 to 16.7 s |
| EPYC 9V74 | 51882419212 | 13.5 s | 18.9 to 27.4 s | 14.4 s | 11.3 to 18.2 s |

So `dress`, which was not changed, is now the slower of the two. **None of them drew a 7763**: the
case's own report line says how old the page was at each stage (`pageMs`), so the queue's log has the
reading when one does. That page gives up at 45 s and reports what it has, so a ride that
draws nothing fails on its own message and not on the limit.
⚠️ **Since [#651](https://github.com/openzigs/onyourleft/issues/651) every load has a budget of
its own, every describe pays for the load it reads, the game spec runs LAST, and the whole gate
has a `globalTimeout`** — a reviewer who remembers the plain page and `?shadow-map` loaded inside a
case's 60 s, or "at most three budgets, inside the job's twenty", is reading the old file. That
sentence counted the budgets and not the job, and was false. The budgets are 50 s for the plain
page, 65 s for `?shadow-map`, 120 s for `?realistic` and 120 s for `?realistic&trees` — each at least
1.5 times what its load took alone on the slower runner — and a cross-worker ledger
(`game.browser.spec.ts` §`loadLedger`) makes a hung load cost ONE of them per run, with every other
describe that reads it failing at once in its hook and naming the describe that paid. The
arithmetic that fits all four hanging inside the gate's own 580 s (`playwright.config.ts`
§`GATE_BUDGET_MS`), and the gate inside the job's twenty, is `game.browser.spec.ts`
§`paysForTheRealisticLoad`, with the local run that demonstrated it. ⚠️ **Those figures are
#651's and are the old file since [#682](https://github.com/openzigs/onyourleft/issues/682).** A
day later green loads on the slower runner reached 39 s, 45 s, 111 s and 105 s — 78 %, 69 %, 93 %
and 88 % of their budgets — and a green gate took 547 s of its 580 (run 36405580515), so the budgets
are **60 s, 70 s, 165 s and 160 s** and the gate's stop **840 s**, each about 1.5 times the slowest
green figure. ⚠️ **`?realistic`'s is 275 s since [#1574](https://github.com/openzigs/onyourleft/issues/1574)**,
1.5 times the 182 s it now takes whole on the EPYC 7763; the measurement and the nightly's new
worst case (795 s of 840) are `game.browser.spec.ts` §`REALISTIC_LOAD_BUDGET_MS` and
§`paysForTheRealisticLoad`.
If every game load hangs, and `realistic.browser.spec.ts`' page with them:

| | seconds |
|---|---|
| the four budgets, 60 + 70 + 165 + 160 | 455 |
| 21 describes failing, each replacing the worker, and the two servers starting (#651's figure) | 30 |
| the rest of the gate before the game spec's first load, slowest green (36395959573, 36405580515) | 245 |
| `realistic.browser.spec.ts`' instruments case waiting its own 150 s where green took at most 66 s | 84 |
| **inside the gate's 840** | **814** |

and the gate's step starts at most 592 s into the job and builds for 9 s (36395959573), so 840 s
ends it by **1 441 s — 59 s inside the job's 1 500**, with only the coverage publish and upload after
it. ⚠️ **That was #682's arithmetic and it is false now, and a reviewer who remembers it is reading
the old file**: by #1128 the step started 650 to 707 s in on the 7763, so 707 + 10 + 840 s is
**1 557 s, 57 s past the job's stop**, and the table above is the NIGHTLY run's worst case, not the
required gate's. What bounds the required step since #1128's review is §"What bounds the browser
gate's step — #1128's review". ⚠️ **Nothing re-checks either margin** (26 s and 59 s): a spec added to the gate eats the first
and a step added before it eats the second. Before #682 the second was **19 s** once the 9 s build
the old sum left out is counted (592 + 9 + 580 against 1 200). ⚠️ **That 84 s assumes the
instruments case's FIRST load is the one that hangs**, and until #736's review nothing here said so. If the first load is green and its control load hangs instead, the case takes
about 180 s where green took 66 s — **114 s**, and the column sums to **844 s, 4 s past the gate's
840**. The table keeps 84 because the linear sum over-counts: that spec runs on the `chromium`
project in one of the two workers, so while it waits the other worker carries on through the
remaining specs and then takes the game group (`playwright.config.ts` §`projects`: nothing waits for
`chromium` to finish), and its wait overlaps the rest of the gate and the game loads rather than
adding to them in a line. ⚠️ **That overlap is reasoned, not measured**: no run has hung every game
load and that control load together, and if one did and the overlap were smaller than 4 s, the gate
would stop itself at 840 s with the last game describe interrupted — still inside the job, still
naming what was running. ⚠️ **A Vitest hang is bounded by nothing short of the job's own stop**, and
a sentence #736 first wrote here said it ended the step by about 892 s — a reviewer who remembers
that is reading this pull request's first draft. Vitest cannot stop a synchronous case:
`@vitest/runner` 4.1.11's `withTimeout` arms a timer that cannot fire while the case holds the
thread, and otherwise compares the elapsed time only once the case RETURNS. The #545 near-field
rides and the FIT fuzz arm are both synchronous, so a genuine hang in the Vitest step runs until the
job's 1 500 s cancel, which names nothing. The per-case timeouts turn a slow-down red, not a hang —
and even a slow-down is not bounded by one of them: the nine near-field rides run one after another
in one file, so a cull that slows every ride can cost up to 9 × 230 s = 2 070 s before the last goes
red. That is not new with #682: 9 × 120 s after a start about 222 s in already overran twenty
minutes. ⚠️ And the two default loads
no longer run the same probes: each case reads one load's copy, so each load runs only what its
own cases read (`game-harness.ts` §`SHADOW_MAP_LOAD`) — measured on the runner, that was 12.6 s of
the plain page's 34 and about 16 s of `?shadow-map`'s 55 spent for nobody. A new case on either
load reads a field the OTHER load no longer measures at its "nothing measured" value, which fails
rather than passes; move the probe, do not read across.
⚠️ **What #651 bought, and what it did not.** It asked for a green job of 12 minutes or less. On
`main` before it, green runs took 1005 s, 1009 s and 1039 s on an AMD EPYC 7763 runner and 723 s on
a faster runner whose CPU no run printed; on #651's pull request, on the 7763, 933 s (run 36337270885): 141 s of
concurrent checks, 28 s of `test:a11y`, 347 s of Vitest with coverage and 390 s of browser gate.
**It is not twelve minutes on that runner, and what is left to cut is a gate or its instrumentation**:
removing or weakening a gate, or running the heaviest files outside coverage — and coverage is
reported, not gated (§5), so that last one would change what the report says rather than what
fails. #651 did none of them. The
job is CPU-bound on two cores (above), Vitest with coverage alone is 347 s of the 933, and its two
largest files — the #545 near-field rides at 216 s and the FIT fuzz at 99 s — are slowed about
three times by coverage's instrumentation of their hot loops (2.8 times for the rides, measured as
CPU time locally; 3.3 times for the fuzz, `decode-fuzz.test.ts`'s own measurement). Which runner a job lands
on is not something this repository can choose without paying for a larger one, which §8 forbids.

⚠️ **A Vitest case's timeout is judged against its time under coverage ON CI, and since
[#682](https://github.com/openzigs/onyourleft/issues/682) no case runs above half of it.** The
measurement needs nothing added: Vitest's default reporter prints, beneath its file, every case
slower than 300 ms, so every job log already holds per-case times for the `Tests and coverage
report` step (⚠️ since #1280 that step is `Tests`, with no coverage, and the times under coverage are in the NIGHTLY job's `Tests under coverage` step: a timeout is still judged against the slower of the two, which is the nightly one). Read over thirteen green `main` runs on 2026-09-28 (36370135206 to 36405580515),
eighteen cases ran at 45 % or more of their timeout (#682 asks for 50 %; the five points are
margin on one day's sample), fifteen of them on Vitest's default 5 s — the slowest,
`no-network.test.ts`' MediaPipe scan, at **4.8 s, 96 %** — and #682's own cull sweep, given 15 s by
#651, had fallen to 38 %. Seventeen of them now carry an explicit timeout of about three times their
slowest CI figure, with the figures and the run ids beside it; none of them is a
performance claim, and none of their assertions or inputs changed. The #545 near-field rides went
from 120 s to 230 s (75.2 s, 63 %) and the FIT fuzz from 180 s to 300 s (96.6 s, 54 %). A new case
that is slow under coverage takes the same shape: measure it in a CI log, write the numbers beside
it, never trim what it sweeps. ⚠️ **One in-test timing bound is also near its line and is NOT
changed here**: `racing-line.test.ts`' 1 000 km solve asserts under 30 s and took 12.2 s to 27.2 s
on the same runs (36374954481), which is an assertion rather than a timeout and so is its own
issue, [#734](https://github.com/openzigs/onyourleft/issues/734). ⚠️ **Since #734 that case asserts no
seconds at all**, and a reviewer who remembers "under 30 s" is reading the old file: it times a
1 000 km solve against a 100 km solve of the same road in the same process and holds the RATIO
under 25 (linear is 10), so the runner and coverage's counters divide out, and the solve itself is
about a third cheaper under coverage, to the bit (`racing-line.test.ts` §"its cost").

⚠️ **[#1262](https://github.com/openzigs/onyourleft/issues/1262) read the instance project the
same way, and since #1280 that is TWO logs per figure.** The required `Tests` shard runs without
coverage and the nightly `Tests under coverage` step with it, so a case's slowest figure is the
larger of the two, and on the instance it is usually the nightly one (the three-athlete manifest
case: 5 834 ms on `main`, 11 139 ms under coverage). Method, repeatable: take the `Tests` job log
of the last ten green `main` runs of `Repository rules` (38319197297 to 38598735374,
2026-10-12 to 2026-10-14) and the job log of the last ten nightly runs (38277973590 to
38537249148; three of them red on `web` only, so their instance and `web/src/instance` figures
stand), each with the CPU its `Record the runner's CPU` step printed; parse every case line
Vitest prints beneath its file (every case over 300 ms); join each case to its declared timeout
— the case's own argument, else its describe's, else the 5 s default — by reading the test
file's syntax tree rather than by eye, because a templated title (`Recover, ${column}: …`) and
a timeout held in a constant are both missed by a grep. Thirteen cases in the two projects stood
at 45 % or more: twelve on the 5 s default (up to 74 %: two `devices.test.ts` loops that had
timed out on 38051597022 and 38071560352, `side-picture-round-trip.test.ts`' drawn picture),
and the three-athlete manifest case at 74 % of the 15 s #1253 gave it. Each now carries about
three times its slowest figure with the figures and run ids beside it; no assertion or input
changed, and each new timeout was set to 1 ms once to see the case it names time out. Below the
line and NOT changed: `moderation-port.test.ts`' "pages past 50" at 42 % of its 15 s (6 265 ms,
nightly 38492085167, EPYC 9V74), and four cases at 40–43 % of 5 s. ⚠️ **What this does not
read is a hook**: `beforeEach`/`beforeAll` time is printed nowhere, and its 10 s default is
unmeasured here. `busy-retry.test.ts`' "database is locked" (38072953538, attempt 1) was the
test's own lock-holding thread, the one connection in the suite with no busy timeout, meeting
the store's connection rebuilding the WAL index (SQLITE_BUSY_RECOVERY, 261): not the store's
retry, which every store connection's busy timeout covers. The file says so beside `HOLDER`.

⚠️ **The browser is pinned by the lockfile, not by the install command.** `@playwright/test`
**1.66.0** ships Chromium revision **1259**, and `playwright install chromium` fetches whatever the
installed Playwright names. Bumping Playwright therefore changes the browser under the gate, which
is a thing to do deliberately and to re-run the gate after — the same posture as the fixture-corpus
generator in `packages/fit`. ⚠️ **These two numbers move together and are the reason this bump is
not a routine one.** #206 took 1.56.0 → 1.63.0, which took Chromium **1194 (141.0.7390.37) → 1243
(153.0.8010.12)** — twelve major browser versions in one version bump, read from each release's own
`browsers.json` rather than from the changelog. The gate was re-run on the new browser before that
merge and stayed green. The 1.63.0 → 1.66.0 bump took Chromium **1243 (153.0.8010.12) → 1259
(160.0.8195.19)**, read the same way. A future bump updates this paragraph in the same pull request; a Dependabot
bump that leaves it saying 1.56.0 is the drift §4c forbids.

It runs on `ubuntu-latest`, holds `permissions: contents: read`, and pins `actions/checkout` and
`actions/setup-node` to full commit SHAs with the `gh api` command that produced each in a comment.
All of that is §8 rules rather than preference. Node comes from `.nvmrc` and pnpm from
`packageManager` via corepack, so the runner cannot drift from a contributor. Since Node 26
([#1597](https://github.com/openzigs/onyourleft/issues/1597)) corepack itself is installed from npm
at a pinned version first, because Node stopped shipping it with v25. There is deliberately
**no dependency cache**: it would mean another action to pin and a writable cache in every job's
dependency path, to save seconds on a workspace this size.

**This pipeline has been proved to go red**, which is the whole of what
[#24](https://github.com/openzigs/onyourleft/issues/24) was for. #100 did it for the bare-clone
script rules; the toolchain steps were demonstrated on 2026-09-07 in a throwaway pull request
(#180, closed unmerged) carrying one defect per commit, each chosen to pass every earlier step so
the failure lands on the step under test:

| Defect | Failed at | Run |
|---|---|---|
| a floating promise (`tsc` allows it, `@typescript-eslint/no-floating-promises` does not) | **Lint** | [34116473625](https://github.com/openzigs/onyourleft/actions/runs/34116473625) |
| a `string` assigned to a `number` (type-aware ESLint passes it — assignment compatibility is `tsc`'s job) | **Typecheck** | [34116588471](https://github.com/openzigs/onyourleft/actions/runs/34116588471) |
| an assertion that is simply false | **Tests and coverage report** | [34116723271](https://github.com/openzigs/onyourleft/actions/runs/34116723271) |

Two things that demonstration settled beyond the criterion. The coverage steps **ran anyway** in
the two failing runs, reported the missing report, and did **not** fail the job — §4c's `if:
always()` design, observed rather than asserted. And a defect that trips an *earlier* step proves
nothing about a later one, which is why each was verified locally against every preceding step
before being pushed.

**The coverage report is real, and that is a separate claim from any threshold.** Measured the
same day on `main`: the suite reports 6408/6616 statements (96.85%); removing
`apps/web/src/transfer/export-activity.test.ts` and re-running moves that file from 54/54 to
50/54 and the total to 6404/6616 (96.79%). It drops by four rather than to zero because
`TransferView.test.tsx` exercises the same code — which is the more useful half of the result:
coverage is attributed to what actually executes, not to a filename that looks related.

⚠️ **#24's own wording for this asks for something §5 forbids.** The criterion reads *"the
coverage gate is enforced and demonstrated to fail below threshold"*, and it **predates §5 and
does not govern**: §5 bans a percentage floor outright, and §4b reframes what is owed as the
demonstration above. Read §5, not that criterion.

⚠️ **`rules.yml` is not the only workflow, and this section used to read as though it were.**
[`.github/workflows/release.yml`](../../.github/workflows/release.yml) — **`Android release`** — arrived
with [#207](https://github.com/openzigs/onyourleft/pull/207) and is described here because §4c's own
rule is that CI must not accumulate knowledge this file does not carry.

| | |
|---|---|
| Triggers | a pushed tag matching `v*`, and `workflow_dispatch` |
| Job | `Build and publish the APK` |
| What it does | decodes an upload key **if this repository has one**, assembles the APK and the App Bundle in one Gradle invocation, **verifies the packaged APK and the `.aab`** (signed, not the debug certificate, target API at least `REL002`'s floor; the bundle's with `jarsigner`, `keytool` and a SHA-256-pinned bundletool, #958), uploads both as workflow artefacts (`android-apk`, `android-aab`), publishes **only the APK** to a GitHub Release on a tag, and removes the key before anything else runs. ⚠️ The `.aab` never goes to Play from CI: that needs a service-account credential, a separate decision ([`apps/mobile/RELEASE.md`](../../apps/mobile/RELEASE.md) §11) |
| Permissions | ⚠️ `contents: write` — **the only workflow here that is not read-only**, because writing a Release needs it |

⚠️ **It has run, and this paragraph used to say it never had** — a reviewer who remembers "treat
every claim about its behaviour as untested" is reading the old file.
[#95](https://github.com/openzigs/onyourleft/issues/95) exercised it: two `workflow_dispatch` runs on
2026-09-16 assembled a **signed release APK** on a GitHub-hosted runner
([35160018484](https://github.com/openzigs/onyourleft/actions/runs/35160018484),
[35162828363](https://github.com/openzigs/onyourleft/actions/runs/35162828363)), and the three
`ANDROID_*` **secrets** are set. ⚠️ **This paragraph used to say "the four `ANDROID_*` secrets"
are set, and a reviewer who remembers that is reading the old file.**
`ANDROID_KEY_ALIAS` is not one of them since
[#338](https://github.com/openzigs/onyourleft/issues/338): Actions redacts every occurrence of a
secret's **value**, and this one is the word `upload`, which rendered the pinned
`actions/upload-artifact` as `actions/***-artifact` — taking an action's own name out of the audit
trail §8 pins it for. The workflow reads `vars.ANDROID_KEY_ALIAS` instead. ⚠️ **The variable IS
set and the secret IS deleted — both on 2026-09-17 — and a reviewer who remembers "that variable
is NOT set yet and the secret is NOT deleted yet, so the next release run fails at the signing
step" is reading the old file** (corrected 2026-09-30 by #955, read with `gh variable list`,
`gh secret list` and `gh run list --workflow release.yml`). The variable was set at 09:05:22 UTC.
The dispatch run straight after
([35203263648](https://github.com/openzigs/onyourleft/actions/runs/35203263648)) failed at
*Assemble* — the keystore then held no key under the alias the variable names — and after
`ANDROID_KEYSTORE_BASE64` was set again at 10:56:12 the next one
([35213089600](https://github.com/openzigs/onyourleft/actions/runs/35213089600), `main`,
`workflow_dispatch`) signed, verified *"Signed as required, targeting API 36."*, and printed the
same certificate digest as 2026-09-16's run, with no `***` in the signing step's name or in
`actions/upload-artifact`. ⚠️ **That the variable alone would not have been enough is NOT
measured** — that the runner masks every secret in the job's map whether the workflow reads it or
not is read off GitHub's documented behaviour. Both changes were made before any run read them, so
the variable-set, secret-present half never ran, and a reviewer who remembers this paragraph saying
"both halves were needed" as a finding is reading #955's first draft.
[`apps/mobile/RELEASE.md`](../../apps/mobile/RELEASE.md) §9 is why and §10 holds the results.
**It has run on three release tags since**, `v0.9.0`, `v0.10.0` and `v0.11.0`, and each run published
its GitHub Release, so the step at its end has run too —
[`apps/mobile/RELEASE.md`](../../apps/mobile/RELEASE.md) §1 is the table of what has been run.

⚠️ **A green `assembleRelease` is not a signed APK, and until #95 nothing here noticed the
difference.** Injected signing properties AGP ignores produce `app-release-unsigned.apk` and a
successful build, which `fail_on_unmatched_files` accepted — so a tag would have published an
uninstallable artefact with every step green. The `Verify the artefact` step reads the packaged file
with `apksigner` and `aapt2` instead: signed, not the Android debug certificate, and targeting at
least the same API level `REL002` names. It was demonstrated to go red by deleting the injected
properties on a throwaway branch
([35163073011](https://github.com/openzigs/onyourleft/actions/runs/35163073011), `DOES NOT VERIFY`).
⚠️ And a **tag** with no `ANDROID_KEYSTORE_BASE64` now fails rather than falling through to
`assembleDebug`: the fork-friendly fallback is right for a manual run and wrong for the one path
that publishes.

⚠️ **It is not a required check and cannot block a merge**, which is right for a tag-triggered job
and is also why its action pins drifted behind `rules.yml`'s without anything noticing —
`actions/checkout` sat on v5.0.0 there while `rules.yml` was on v7.0.1. Each pin carries the
`gh api …/commits/<tag> --jq .sha` line that produced it, and **a bump must move the comment with
the SHA**: a Dependabot bump changes only the pin, which leaves the comment naming a different
commit than the one running.

[`.github/workflows/ios-release.yml`](../../.github/workflows/ios-release.yml) — **`iOS release`**
([#1778](https://github.com/openzigs/onyourleft/issues/1778), [#1779](https://github.com/openzigs/onyourleft/issues/1779)) — on `workflow_dispatch` only, on
`macos-latest`, with `contents: read`: archives the iOS app unsigned with a build number of the run
number × 100 + the attempt, signs it in
`xcodebuild -exportArchive` with the App Store Connect API key in secrets (`ASC_API_KEY_P8`,
`ASC_KEY_ID`, `ASC_ISSUER_ID`, `APPLE_TEAM_ID`), deletes the key in an `if: always()` step, reads the
signed app back (`apps/mobile/tools/ios-ci.mjs signed-ipa`: Apple Distribution, an entitlement
allow-list with no HealthKit, the bundle ID, the version, the build number, and no `NSAccessorySetup…`
key, which ADR 0120 D-2 rules out), keeps the `.ipa` as the
`ios-ipa` artefact, and uploads that `.ipa` to App Store Connect with `xcrun altool`, the key written
for that step alone and deleted in another `if: always()` step. The upload is all it publishes. Not a required check: `apps/mobile/src/ios/release-pipeline.test.ts`
reads it and runs its scripts on every pull request. [`apps/mobile/RELEASE.md`](../../apps/mobile/RELEASE.md)
§14 is how to run it and what it has proved.

Repository-level security scanning — CodeQL default setup, secret scanning with push protection, and
Dependabot alerts and security updates — is **already enabled on the repository** and needs no
workflow step. Adding one would duplicate it.

[`.github/workflows/demo-video.yml`](../../.github/workflows/demo-video.yml) — **`Demo video`**
([#1655](https://github.com/openzigs/onyourleft/issues/1655)) — on `workflow_dispatch` it runs
`demo:video:check` and then renders the three demo presets on `ubuntu-latest`, uploading each as an
artefact. On a pull request it runs only when the video tooling or the demo code it renders (`apps/web/src/demo/**`,
`apps/web/tools/demo/**` and the files they import from the gate) changes, and then runs only the
checks. It installs `ffmpeg` with `apt-get` because the runner image has none. It is not a required
check and uses no secret. [`docs/demo-video.md`](../demo-video.md) describes it.

[`.github/workflows/demo-release.yml`](../../.github/workflows/demo-release.yml) — **`Demo route release`**
([#1932](https://github.com/openzigs/onyourleft/issues/1932), ADR 0056 D-4.2) — on `workflow_dispatch`
from `main` only, it bakes the demo's preset routes from the published archive, builds the demo, and
publishes a GitHub release of each route's `.bin`, `routes.json` and `LICENCE-ODbL.txt`
(`tools/demo/demo-release.ts`). ⚠️ **It has no pull-request trigger, on purpose**: it bakes
OpenStreetMap data, which a pull request's checks never do (ADR 0056 D-9). The `bake` job holds
`contents: read`; only `publish`, which checks out nothing, holds `contents: write`, with the run's
`GITHUB_TOKEN`. Since [#2275](https://github.com/openzigs/onyourleft/issues/2275) `bake`'s bake step
also holds the archive's read-only R2 token, from the Environment `basemap-archive` (§"The basemap
archive's read token — #2275" below); no other step and no other job holds a secret. It is not a
required check; `tools/demo/demo-release.test.ts` holds its trigger, runners, pins, permissions and
that one secret in the required suite.
Since [#2264](https://github.com/openzigs/onyourleft/issues/2264) a third job, `pages`, deploys the
demo output `bake` built to GitHub Pages after `publish`; it alone holds `pages: write` and
`id-token: write`, checks out nothing, and fails until the owner enables Pages with _GitHub Actions_
as its source. [`docs/demo-embedding.md`](../demo-embedding.md) gives the release URLs and the
Pages URL.

[`.github/workflows/web-app-release.yml`](../../.github/workflows/web-app-release.yml) — **`Browser
copy release`** ([#5059](https://github.com/openzigs/onyourleft/issues/5059),
[ADR 0123](../adr/0123-a-copy-of-the-app-that-opens-in-a-browser.md) D-5) — on `workflow_dispatch`
from `main` only, it builds a tagged release's browser copy, adds the files earlier releases' open
pages may still ask for, and keeps it as the run's artifact. ⚠️ **It uploads nothing and holds no
secret**: [`instance.md`](instance.md) section 5 lets no workflow hold a deploy credential, and
`deploy.test.sh` refuses this one by name. The maintainer uploads the artifact. It has no pull-request
trigger and no tag trigger, on purpose. It is not a required check and **has never run**;
`tools/web-app/web-app-release.test.ts` holds its trigger, runner, pins and lack of secrets, and runs its
input check over a repository of its own. [`docs/web-app.md`](../web-app.md) is the maintainer's page.

[`.github/workflows/roadmap.yml`](../../.github/workflows/roadmap.yml) — **`Roadmap board sync`**
([#1348](https://github.com/openzigs/onyourleft/issues/1348)) — runs
[`scripts/sync-roadmap.py`](../../scripts/sync-roadmap.py) at 04:41 UTC nightly and on
`workflow_dispatch` (with a `dry-run` input), to keep the
[roadmap board](https://github.com/orgs/openzigs/projects/1) in step with the issues. ⚠️ **It has
no pull-request trigger of either kind, on purpose**: it mints a GitHub App token that can write
every project in the org, from a private key held in the Environment `roadmap`, which only `main`
may deploy to. It is not a required check. **Its tests run in the required check anyway**:
`scripts/check-repo-rules.test.sh` runs `python3 -I scripts/sync-roadmap.test.py` as one of its
cases, because that suite is already a step of `Checks, concurrently` and a new step would mean
editing `rules.yml`. The script is standard-library Python, so the runner's `python3` is all it
needs. Until `ROADMAP_APP_CLIENT_ID` is set the job skips, green, with a notice. What the script
writes, the App's setup and the views are in [`docs/roadmap-board.md`](../roadmap-board.md).
[#1201](https://github.com/openzigs/onyourleft/issues/1201) stays the written plan; the board
mirrors it.

[`.github/workflows/pr-moves-issue-to-now.yml`](../../.github/workflows/pr-moves-issue-to-now.yml) —
**`Roadmap: issue to Now`** ([#4175](https://github.com/openzigs/onyourleft/issues/4175)) — runs on
`pull_request` (`opened`, `reopened`, `ready_for_review`) with the default `GITHUB_TOKEN` at
`issues: write` and nothing else, and gives every open, non-epic issue the pull request names
`priority: now`. It checks out nothing: it fetches
[`scripts/pr-moves-issue-to-now.py`](../../scripts/pr-moves-issue-to-now.py) as it is on the pull
request's base commit, anonymously, and the script reads the event payload file, so no title or body
is put into a `run:` line. A fork's pull request skips with a notice. It is not a required check;
`scripts/check-repo-rules.test.sh` runs its tests, which also hold the workflow's trigger,
permissions, runner and `run:` lines. The rule is in [`docs/roadmap-board.md`](../roadmap-board.md).

#### The instance's tests write to memory — #2398

⚠️ **`tests-2` went red on cases of the `instance` project that take about 0.1 s alone**, past
Vitest's 5 s timeout, on `main` (run 42540622721) and on pull requests that did not touch
`apps/instance` (run 42551494214, seven files at once inside 40 s). **The cause was the disk, not
the CPU.** Every instance test that opens a store writes a real SQLite file under `os.tmpdir()`,
in WAL mode at SQLite's default `synchronous = FULL`, so every commit is an `fsync`; on the runner
that reaches the disk, and a slow moment of the disk stalls every worker at once. In that window
the three workers held three ordinary instance files and nothing else — no file that forks a
process, no other project — on four vCPUs, and cases that take about 0.1 s alone took over 5 s;
the `main` failure (`notice-retention.test.ts`, on a 9V45) had the same shape. Measured on #2398:
macOS with every `fsync` forced to the drive (`PRAGMA fullfsync`) took the eight files that timed
out from 6 s to 145 s of wall time while user CPU went from 17.5 s to 21.8 s; in a Linux container
on four CPUs the same files took 161.5 s of summed case time with `/tmp` on disk and 39.0 s on
tmpfs, and the whole of `test:required:shard-2` 434 s with 15 failed cases (1 141 s of `instance`
case time) against 182 s with none (316 s). On the runners themselves (a throwaway workflow on a
branch that was then deleted, run 42555647120 and 42556608805), `test:required:shard-2` passed
**20 times in a row** with the change: five jobs of four runs, on two EPYC 7763s, two Xeon 8573Cs
and a Xeon 8370C, with `instance` case time 403 to 537 s a run (512 to 537 s on the 7763s). Two
control jobs of two runs without it took 637 to 640 s on an EPYC 7763 and 458 to 464 s on a 9V45. The control's four runs had no timeout: a quiet disk costs about a fifth, and it is the
disk's slow moments, which no runner can be picked for, that turned it into a red check.

**So the `instance` project's `setupFiles` give each test file a directory of its own on
`/dev/shm`**, which Node's `os.tmpdir()` then answers, and remove it after the file
(`apps/instance/src/testing/temporary-directory.ts`). **No timeout moved and the store did not
change**: its pragmas are the ones a running instance has; an `fsync` on tmpfs simply returns.
Only a tmpfs with at least 1 GiB free on which a file may be run qualifies — Docker mounts a
container's `/dev/shm` `noexec` and 64 MiB, and `home-deploy.test.ts` runs scripts it writes there
— and anything else, macOS included, stays on disk as before. On a GitHub-hosted Linux runner
`temporary-directory.test.ts` fails if `/dev/shm` stops qualifying, so the fix cannot switch itself
off with every test green.

#### The basemap archive's read token — #2275

`tiles.openzigs.com` answers a GitHub-hosted runner's range request with **HTTP 403**
(run 42269980561): the zone's firewall events show Cloudflare **Bot Fight Mode** challenging the
runners' network, and on the Free plan it is zone-wide and cannot be skipped for one path. Two
things read the archive from a runner: the `Demo route release` bake and the nightly drift check
(`apps/web/tools/demo/preset-bake-archive.test.ts`, [#2268](https://github.com/openzigs/onyourleft/issues/2268)).
On the owner's ruling of 2026-11-07 they read the **same object** through R2's S3 API instead, with a
signed, ranged `GetObject` (`apps/web/tools/demo/r2-archive.ts`, signed by the instance's own SigV4,
`apps/instance/src/blob/s3-signature.ts`). The zone keeps Bot Fight Mode, the records keep naming the
public URL, and a run with none of the four variables set — every local run — reads the public URL
as before.

| Secret (and the variable `demo:bake` reads) | What it is |
|---|---|
| `OYL_BASEMAP_R2_ACCOUNT_ID` | the Cloudflare account id, 32 hex digits: the endpoint is `https://<id>.r2.cloudflarestorage.com` |
| `OYL_BASEMAP_R2_BUCKET` | the bucket behind `tiles.openzigs.com`; the object key is the archive URL's path |
| `OYL_BASEMAP_R2_ACCESS_KEY_ID` | the R2 API token's access key id |
| `OYL_BASEMAP_R2_SECRET_ACCESS_KEY` | the R2 API token's secret access key |

- **The token** is an R2 API token with **Object Read only**, scoped to the basemap bucket alone. It
  cannot write, list another bucket or reach the zone. The owner creates it and sets the four values;
  the maintainer never handles them.
- **Where they live**: as secrets of the Environment **`basemap-archive`**, whose deployment branches
  are **`main` only** — the `roadmap` Environment's shape. **Not as repository secrets**: a
  repository secret is readable by a workflow on any branch of this repository, an Environment's only
  by a job that may deploy to it.
- **Who gets them**: `demo-release.yml`'s `bake` job, which takes the Environment, and only in its
  `Bake the preset routes` step; and `nightly.yml`'s `heavy` job, which takes it on `main` alone
  (`environment: ${{ github.ref == 'refs/heads/main' && 'basemap-archive' || '' }}`), and only in its
  `Tests outside coverage` step, which sets `OYL_DEMO_BAKE_ARCHIVE_CHECK` on `main` alone too, and
  since #4846 its stored light step, which `main` alone runs. The
  installs run before, without them. A pull request's run of the nightly — a fork's or not — takes no
  Environment, so it holds no token and the check skips, as it did before #2275.
  `nightly-split.test.ts` and `demo-release.test.ts` fail a workflow that hands a secret to any other
  step.
- **No value reaches a log**: Actions masks each secret, and the code never prints one. A missing or
  half-set group is refused by the variable's name (`r2-archive.ts` §`r2ArchiveAccess`), and a read's
  failure is a status or a kind with no URL in it, since the account id is in the endpoint's host.
- ⚠️ **Until the four are set the nightly is red** at the archive check: the bake falls back to the
  public URL and is answered 403, and the run's failure says `read through https`.

#### Five browser shards — #2376

⚠️ **The browser gate is five jobs since [#2376](https://github.com/openzigs/onyourleft/issues/2376),
`browser-1` to `browser-5`, and a reviewer who remembers three is reading the old file.** On
2026-11-08 `browser-2`'s `chromium` part reached its 720 s stop twice ("Timed out waiting 720s for
the test suite to run"), once on #2374's pull request and once in merge-queue run
[42511044605](https://github.com/openzigs/onyourleft/actions/runs/42511044605), which took #2353 out
of the queue. Over the ten green runs read for this change (`main` and the merge queue, that day)
`browser-1`'s part took 654 to 690 s on the slower runners, `browser-2`'s 708 to 714 s and
`browser-3`'s up to 672 s, each against the same 720 s. **No stop moved**: each part keeps 720 s and
three workers, the game run 85 s, the wrapper 825 s and its 14 minutes, each job its 25 minutes and
the browser install its ten. Nothing left the gate, moved to nightly, or is retried.

**How it was divided.** Each spec file's time in its worker was read from those ten runs' logs (the
first case's start to the last case's end, as the list reporter prints them), and a simulation of
Playwright's queue over them — files in path order, each to the first of three workers to come free —
came within 2 % of every run's own `passed (…)` figure, about 6 to 14 s under it. Taking every file
at the SLOWEST time measured for it, the `chromium` project is about 5 500 s of worker time:

- **Three shards cannot hold it** under 70 % of 720 s (504 s): a ninth of it is over 600 s. And one
  file, `ride.browser.spec.ts`, took 598 to 637 s in its one worker on the EPYC 7763, a 9V74 and a
  Xeon 8573C, most of a stop on its own in any shard. **So it is two files**, divided by section
  with nothing changed inside a case (#1414's way): the overlay and stacked stage, the moving time
  and a standing notice stay, and `ride-conditions.browser.spec.ts` takes the rest — a workout eased
  (#585), sounds on, a side camera (#551), a notice put away (#437), the cull, safe areas, #439's
  insets, #1441's gesture bar, a laptop's window and the end steps (356 and 334 s at the slowest,
  estimated from the cases' own times). `playwright test --list --project chromium` gives the same
  2 397 titles before and after, compared sorted as `file › describe › title` with the second
  file's name read as the first's.
- **Four shards were tried first, and were not enough.** Drawn to finish together they simulated
  at 455 to 459 s, and on this change's first run (run
  [42520003996](https://github.com/openzigs/onyourleft/actions/runs/42520003996) attempt 1)
  `browser-1`'s part took **486 s on the EPYC 7763**, 67.5 % of its stop, because
  `ride-laps.browser.spec.ts` took 359 s against the 341 s it had before. A Xeon 8573C runs these
  files about 4 % slower than the 7763 and the Xeon 8370C about 15 %, so that part would pass 504 s
  on either. Twelve workers cannot beat a twelfth of 5 500 s, 458 s; fifteen can come down to a
  fifteenth, 367 s.
- **Five shards**, the lists drawn by a search over assignments that makes the slowest simulated
  part as short as it can be at the slowest figures, then the next slowest, and so on:

| Script | Job | Spec files (of them nightly-only) | Cases | Slowest files (s, slowest measured) | Simulated part, slowest / median figures |
|---|---|--:|--:|---|--:|
| `test:browser:shard-1` | `browser-1` | 6 | 513 | `ride-room` 448, `ride-conditions` 334, `controls-first` 217 | 448 / 349 s |
| `test:browser:shard-2` | `browser-2` | 18 (1) | 458 | `pre-ride` 197, `links` 169, `ride-notices` 111 | 369 / 283 s |
| `test:browser:shard-3` | `browser-3` | 16 (1), then the `game` run | 252 | `list-detail` 210, `shell-demo` 181, `corridor` 122 | 369 / 258 s |
| `test:browser:shard-4` | `browser-4` | 15 | 557 | `shell` 276, `ride-hud-layout` 261, `ride-workout` 240 | 367 / 308 s |
| `test:browser:shard-5` | `browser-5` | 8 (3) | 617 | `ride-laps` 370, `ride` 356, `rideview` 297 | 370 / 316 s |

`browser-1`'s 448 s is `ride-room.browser.spec.ts` in one worker, the slowest it was measured (on
an EPYC 7763 beside `ride` and `rideview`). The nightly-only files are the five realistic specs that
hold only `@nightly` describes, in the lists so that every spec is in exactly one.

⚠️ **The demo's two specs are in a shard with no spec that opens the ride harness**, and that is a
constraint on the search, not its outcome. `shell-demo.browser.spec.ts` and
`demo-world.browser.spec.ts` draw the realistic world on the CPU, and beside one a ride-harness case
waiting its 10 s for the race standings (`ride-harness.tsx` §`PATIENCE_MS`) ran out of it twice while
this was measured, each on an EPYC 7763 in the demo's shard: `ride-laps.browser.spec.ts` §"#2080 …
at large text — a landscape tablet" (18.8 s, run
[42531749107](https://github.com/openzigs/onyourleft/actions/runs/42531749107), the mutation probe
below) and, with `ride-room` moved there instead, `ride-room.browser.spec.ts` §"#1356 … the control
— the smallest corners layout" (16.4 s, run
[42532792084](https://github.com/openzigs/onyourleft/actions/runs/42532792084) attempt 3). Before
#2376 `ride-room` and the demo shared `browser-3` on every run read and it did not happen, which is
what order in a list can hide. `nightly-split.test.ts` holds the constraint from each spec's code
(`ride.html`, `openRide`, `sharedRide`) and, since
[#2394](https://github.com/openzigs/onyourleft/issues/2394), from the code of every local module it
imports for its values, followed as far as the imports go, so a NEW spec that rides goes red in the
demo's list, through a helper such as `ride-stage.ts` or `ride-corridor.ts` too. It cannot see a page
name built at run time, and a case says so. `shell-demo.browser.spec.ts` is still in `browser-3`'s list and the `game` run still
after its part. The cases are 513 + 458 + 252 + 557 + 617 = 2 397, the whole `chromium` project
(`playwright test --list` over each script's file filters). ⚠️ **A NEW spec file goes into the list of the shard whose
newest row below is furthest inside 504 s**, in the same pull request, or `nightly-split.test.ts`
is red.

**Measured** on this change's own pull request, run
[42536504988](https://github.com/openzigs/onyourleft/actions/runs/42536504988), attempts 1 to 3 on
the lists above: each part's `chromium` run against its 720 s stop (Playwright's own `passed (…)`
figure; the `game` run after `browser-3`'s part against its 85 s):

| Attempt | `browser-1` | `browser-2` | `browser-3` | `browser-4` | `browser-5` | `game` run |
|---|--:|--:|--:|--:|--:|--:|
| 1 | 438 s on the EPYC 7763, 61 % | 366 s on the EPYC 7763, 51 % | 270 s on an EPYC 9V74, 38 % | 366 s on the EPYC 7763, 51 % | 366 s on the EPYC 7763, 51 % | 56 s |
| 2 | 438 s on the EPYC 7763, 61 % | 354 s on the EPYC 7763, 49 % | 270 s on an EPYC 9V74, 38 % | 264 s on an EPYC 9V45, 37 % | 228 s on an EPYC 9V45, 32 % | 58 s |
| 3 | 456 s on the EPYC 7763, 63 % | 252 s on an EPYC 9V45, 35 % | 210 s on an EPYC 9V45, 29 % | 354 s on a Xeon 8573C, 49 % | 282 s on an EPYC 9V74, 39 % | 39 s |

**Every part of every attempt is under 70 % of its stop: the slowest is 456 s, 63 %**, `browser-1`,
whose one worker runs `ride-room.browser.spec.ts`. Every other part took 210 to 366 s, 29 to 51 %.
Against the three-shard gate on the same CPUs that day (§ above): `browser-1` 654 to 690 s,
`browser-2` 708 to 714 s. ⚠️ Attempt 3's `browser-4` was red on one case,
`motion.browser.spec.ts` §"#945 … ends the fade, so Ride is pressed as itself" (436 ms against
200), which is not this change's: it failed the same way on `main` and in the merge queue in runs
[42380224256](https://github.com/openzigs/onyourleft/actions/runs/42380224256),
[42384528723](https://github.com/openzigs/onyourleft/actions/runs/42384528723),
[42396964437](https://github.com/openzigs/onyourleft/actions/runs/42396964437) and
[42416283406](https://github.com/openzigs/onyourleft/actions/runs/42416283406). Its part still ran
whole, so its times are in the table.

This was the table `nightly-split.test.ts` reads, columns as in §"Three browser shards — #1720",
until #3019 added a third Vitest shard: the table it reads is §"Three Vitest shards — #3019"'s now,
in the same shape with a `tests-3` column, and this one is the record.

| Run | Wall | `checks` on | checks | `tests-1` on | tests-1 | `tests-2` on | tests-2 | `browser-1` on | browser-1 | `browser-2` on | browser-2 | `browser-3` on | browser-3 | `browser-4` on | browser-4 | `browser-5` on | browser-5 | Gate starts | browser-1 step | browser-2 step | browser-3 step | browser-4 step | browser-5 step |
|---|--:|---|--:|---|--:|---|--:|---|--:|---|--:|---|--:|---|--:|---|--:|--:|--:|--:|--:|--:|--:|
| 42536504988 attempt 1 | 821 | **EPYC 7763** | 400 | EPYC 9V74 | 495 | **EPYC 7763** | 474 | **EPYC 7763** | 475 | **EPYC 7763** | 404 | EPYC 9V74 | 365 | **EPYC 7763** | 403 | **EPYC 7763** | 406 | 25 | 447 | 376 | 337 | 375 | 377 |
| attempt 2 | 616 | **EPYC 7763** | 409 | **EPYC 7763** | 600 | Xeon 8573C | 406 | **EPYC 7763** | 471 | **EPYC 7763** | 388 | EPYC 9V74 | 358 | EPYC 9V45 | 291 | EPYC 9V45 | 255 | 23 | 445 | 364 | 335 | 270 | 233 |
| attempt 3 | 503 | EPYC 9V45 | 288 | EPYC 9V74 | 487 | EPYC 9V74 | 377 | **EPYC 7763** | 487 | EPYC 9V45 | 283 | EPYC 9V45 | 276 | Xeon 8573C | 390 | EPYC 9V74 | 314 | 26 | 463 | 259 | 257 | 360 | 290 |

**The lists before these, as the record.** Each was measured on this pull request and changed for
the reason given above: the four shards (run 42520003996 attempt 1: `browser-1` 486 s on the EPYC
7763, 67.5 %); the first five lists, with `ride-room` alone in `browser-1` and `ride-laps` beside the
demo (run [42522620509](https://github.com/openzigs/onyourleft/actions/runs/42522620509) attempts 1
to 5 and run 42530045200: every part under 70 %, the slowest 480 s, 67 %, `browser-1` on the 7763);
and those with the two swapped (run 42532792084 attempts 1 to 3: the slowest 456 s, 63 %, and
`ride-room` red beside the demo in attempt 3). ⚠️ The demo and a ride-harness case are not a new
pairing: on `main` before this change `browser-3` held both, and in merge-queue run
[42384528723](https://github.com/openzigs/onyourleft/actions/runs/42384528723) the same
`ride-room` case went red on an EPYC 7763 while the demo's climb ran beside it (15:14:17 to
15:15:08, the red case at 15:14:43). Attempts whose runs waited for runners (`Wall` 1 562, 1 651 and
1 121 s, the longest wait between a job being created and starting up to 1 138 s, beside the
nightly workflow's own jobs for the same push) are left out of every figure here but the parts'
own times, as #2154 left out its queued attempts.

**The required check goes red when any browser shard does.** Run
[42531749107](https://github.com/openzigs/onyourleft/actions/runs/42531749107), on a commit since
dropped from the branch, added one case `expect(1, 'deliberately broken').toBe(2)` to one spec in
each shard's list (`capture`, `logo`, `moderation`, `frame`, `bend`, on the first five lists):
each of `browser-1` to `browser-5` reported that case `✘` and went red, `checks`, `tests-1` and
`tests-2` stayed green, and `Repository rules` failed with one line a shard,
`SHARD001: the shard 'browser-N' ended as 'failure', not 'success'`, for N = 1 to 5. The jobs and
`needs:` it ran under are the ones on this branch; only the lists moved since.

⚠️ **When a row of this table brings a part past 504 s**, re-read the per-file times from that
run's log and draw the lists again the same way, divide the file that is the floor (one file is
one worker: `ride-room.browser.spec.ts`, 448 s at its slowest, is the largest now), or add a sixth
shard (a script, a job, a column here, the job in `needs:`). Not a longer stop.

**Re-read on 2026-12-10 for [#2394](https://github.com/openzigs/onyourleft/issues/2394)**, each spec
file's time in its worker read from the list reporter's lines as above, on three `main` and
merge-queue runs:

| Run | `ride-room` (`browser-1`) | Next slowest file | `browser-1` part | Slowest part |
|---|--:|---|--:|---|
| [48496264086](https://github.com/openzigs/onyourleft/actions/runs/48496264086) (merge queue) | 484 s on the EPYC 7763, 67 % | `controls-first` 362 s | 8.9 m | `browser-1`, 8.9 m |
| [48494146015](https://github.com/openzigs/onyourleft/actions/runs/48494146015) | 479 s on the EPYC 7763, 67 % | `controls-first` 367 s | 8.9 m | `browser-5`, 9.9 m |
| [48498339307](https://github.com/openzigs/onyourleft/actions/runs/48498339307) (`main`) | 476 s on an EPYC 9V74, 66 % | `controls-first` 360 s | 8.8 m | `browser-1`, 8.8 m |

- **Every file is under 70 % of its part's 720 s** (504 s). `ride-room.browser.spec.ts` is still the
  largest, at 66 to 67 %, and it is 36 s from the line. It is not divided here. The parts are another
  matter: `browser-1` took 8.8 to 8.9 m (73 to 74 %). `ride-room` is the fourth file of its list in
  path order, so it starts only when one of the three workers frees. `browser-5` took 9.9 m (82 %)
  once. The 70 % target
  that #2376 drew the lists to no longer holds for the parts. The 720 s stop does.
- ⚠️ **What is next for `ride-room`**: when a row puts it past 504 s, divide it by section at
  §"a race's voice button on its line — #875" (#1414's way, nothing changed inside a case). Its case
  time on run 48496264086 was 288 s for §"#1347" to §"#1407" and 191 s for §"#875" to §"#2286". Then
  draw the lists again from per-file times, as above: in `browser-1`'s path order the second file
  would run after `ride-room`'s first half in the same worker and gain nothing. With
  `browser-3` closed to it (the demo's constraint), that means a sixth shard if no other part has
  the room.
- `motion.browser.spec.ts` §"#945 … while a menu fade is animating", red in the four runs named in
  the table above, was fixed by #2239 (merged 2026-11-09 as #2250). The cause: the case asked for
  Ride by setting `location.hash` and left the browser's own `hashchange` to a later task. On a
  stalled renderer Chromium drew a frame before that task ran, the case's 600 ms window closed on
  that one frame, and Ride's commit came with nothing watching. The case now fires `hashchange` in
  the asking task and counts the fade in frames, not milliseconds. All ten of the describe's cases
  passed on each of the last 31 runs that ran `browser-4` (`main`, merge queue and pull requests,
  48470109369 to 48501118130, 2026-12-10). `playwright.config.ts` sets `retries: 0`, so a green run
  is a pass, not a retry.

#### Three Vitest shards — #3019

⚠️ **The Vitest suite is three jobs since [#3019](https://github.com/openzigs/onyourleft/issues/3019),
`tests-1` to `tests-3`, and a reviewer who remembers two is reading the old file.** On 2026-11-22
`tests-1`, then the whole `web` project, was cancelled at its 16-minute stop on four runs in about an
hour, each still finishing passing files: `main` push run
[45025284661](https://github.com/openzigs/onyourleft/actions/runs/45025284661), #3017's run
[45028243993](https://github.com/openzigs/onyourleft/actions/runs/45028243993), merge-queue run
[45031261166](https://github.com/openzigs/onyourleft/actions/runs/45031261166), which took #2845 out
of the queue, and an earlier queue entry for #2987. **Not one slow test**: between queue run
[45024363392](https://github.com/openzigs/onyourleft/actions/runs/45024363392) (its `Tests` step 595 s
on a Xeon 6975P-C) and run 45031261166, every one of the 870 files both ran was about 1.5 to 1.7 times
slower (`near-tree-fade.test.ts` 133 s to 212 s, `landform.test.ts` 59 to 85 s, `drawn-line.test.ts`
49 to 83 s), and the job took 9 to 12 minutes that morning and 15.7 to 16.2 on the last eight runs.
`tests-2` took 7 to 8 minutes on the same runs. **No stop moved**: each job keeps
`timeout-minutes: 16`, and no case timeout changed.

**How `web` was divided: by path, as the nightly coverage run already is** (§"Two coverage jobs —
#2285"). From 45024363392's log, `src/game/` held 789 s of the project's 1 225 s of case time, in 340
of its 870 files, and the other 530 files carry most of the per-file import and environment cost
(jsdom views, the instance's ports), so:

| Script | Job | What it adds to `test:required` | Files |
|---|---|---|--:|
| `test:required:shard-1` | `tests-1` | `--project web src/game/` | 340 |
| `test:required:shard-2` | `tests-2`, after the `Accessibility` step | `--project '!web'` | 500 |
| `test:required:shard-3` | `tests-3` | `--project web --exclude 'src/game/**'` | 531 |

⚠️ **The first division tried was the 240 files directly in `src/game/`**, estimated from case time
alone at about half the project. On this change's first run (run
[45037972454](https://github.com/openzigs/onyourleft/actions/runs/45037972454)) its `Tests` step took
291 s against `tests-3`'s 465 s, whose 631 files spent 403 s of summed import and environment time to
the 240's 146 s. `src/game/`'s subdirectories (`lap-race`, `delivery`, `hud`, `open-world`,
`world-data`, `circuits`: 100 files, 177 s of case time there) moved to `tests-1`, and that is the
division above. That run waited up to 678 s for runners (`Wall` 1 234 s) and is not in the table.

**What holds it.** `check:test-split` rule 5 accepts path filters and `--exclude <glob>` pairs after
a part's `--project` pairs since this change, and still fails a part with no `--project`, any other
flag (`--coverage` among them), a part over no file, and a file the required run selects that is in
no part or in two. It printed `the required run's 1371 are 340 in test:required:shard-1, 500 in
test:required:shard-2, 531 in test:required:shard-3`, and each job's own run reported 340, 500 and
531 test files. A NEW `web` test file is in one of the two `web` parts by where it is, and a new
Vitest project in `tests-2`, with no edit. `nightly-split.test.ts` is unchanged: it holds that each
part runs in a job of its own with no concurrent step and no browser, that the accessibility gate is
in exactly one, that `rules` needs every shard, and — from the table below — that each job's stop is
five minutes clear of its slowest measured run.

**`lint` is a shard of its own since this change too**, because recording these readings showed
that `checks` was the next job to come within five minutes of its stop. With `lint` inside `Checks,
concurrently` it took 405 to 446 s of its 720 s stop on this pull request (run 45040053938, 446 s
on a Xeon 8573C) and 336 to 510 s on `main` and in the merge queue the same day, and `lint` was the
step's long pole (392 s of 446). `lint` and its runner's suite (`scripts/lint.test.sh`) are now the
`lint` job, with the `checks` job's 12-minute stop, in `needs:`; `Checks, concurrently` runs the
other thirty-two commands. Nothing else moved and no stop moved.

**Measured** on this change's own pull request, run
[45048678852](https://github.com/openzigs/onyourleft/actions/runs/45048678852), attempts 1 to 3, the
`tests-3` shard red on the one case that reads this table, before it had its `lint` and `tests-3`
columns; every other case passed but one (below), and each duration is the whole part's. Columns as
in §"Three browser shards — #1720". This was the table `nightly-split.test.ts` reads until #3548
added a fourth Vitest shard: the table it reads is §"Four Vitest shards — #3548"'s now, in the same
shape with a `tests-4` column, and this one is the record.

| Run | Wall | `checks` on | checks | `lint` on | lint | `tests-1` on | tests-1 | `tests-2` on | tests-2 | `tests-3` on | tests-3 | `browser-1` on | browser-1 | `browser-2` on | browser-2 | `browser-3` on | browser-3 | `browser-4` on | browser-4 | `browser-5` on | browser-5 | Gate starts | browser-1 step | browser-2 step | browser-3 step | browser-4 step | browser-5 step |
|---|--:|---|--:|---|--:|---|--:|---|--:|---|--:|---|--:|---|--:|---|--:|---|--:|---|--:|--:|--:|--:|--:|--:|--:|
| 45048678852 attempt 1 | 599 | EPYC 9V74 | 239 | EPYC 9V74 | 206 | Xeon 6975P-C | 395 | EPYC 9V74 | 416 | Xeon 6975P-C | 274 | EPYC 9V74 | 407 | **EPYC 7763** | 492 | **EPYC 7763** | 456 | EPYC 9V74 | 518 | Xeon 6975P-C | 269 | 26 | 381 | 464 | 428 | 494 | 239 |
| attempt 2 | 552 | Xeon 8573C | 257 | Xeon 6975P-C | 203 | EPYC 9V74 | 447 | **EPYC 7763** | 521 | EPYC 9V45 | 293 | EPYC 9V74 | 403 | **EPYC 7763** | 536 | Xeon 6975P-C | 325 | EPYC 9V45 | 439 | **EPYC 7763** | 425 | 28 | 379 | 507 | 304 | 411 | 392 |
| attempt 3 | 602 | EPYC 9V45 | 230 | **EPYC 7763** | 257 | **EPYC 7763** | 586 | EPYC 9V45 | 344 | **EPYC 7763** | 411 | **EPYC 7763** | 509 | EPYC 9V74 | 406 | **EPYC 7763** | 461 | **EPYC 7763** | 547 | EPYC 9V74 | 310 | 25 | 483 | 380 | 432 | 519 | 285 |

- **The slowest Vitest job took 586 s, 374 s inside its 960 s stop** (`tests-1` on the EPYC 7763,
  attempt 3). `tests-1` took 395 to 586 s, `tests-2` 344 to 521 s and `tests-3` 274 to 411 s; the
  parts' own runs reported 345, 503 and 533 test files (`main` had gained eight since this branch's
  base, where `check:test-split` counts 340, 500 and 531). `checks` took 230 to 257 s and `lint` 203
  to 257 s, each at least 463 s inside its 720 s stop.
- **On run 45040053938, before `lint` moved**, the same three Vitest parts took 390 to 579 s
  (`tests-1`), 343 to 548 s (`tests-2`) and 385 to 422 s (`tests-3`) over its three unqueued attempts
  (1, 5 and 6), and 382 to 579 s, 343 to 548 s and 343 to 429 s over all six. ⚠️ Its attempts 2 to 4
  waited for runners — the longest wait between a job being created and starting was 484 s, 424 s
  and 709 s, with merge-queue runs for #2996 and #2997 in progress during attempt 4 — so `Wall` was
  1 009, 927 and 1 148 s and the `Wall` bound (under 900 s) would be red on a queue this repository
  does not control; they are left out as #2154 left out its queued attempts.
- `tests-1` is the heaviest part on the EPYC 7763 (574 to 586 s on it), the slower CPU, so it is the
  column to watch: it holds `near-tree-fade.test.ts` (133 s to 212 s on the 2026-11-22 readings),
  `landform.test.ts` and `drawn-line.test.ts`, each in one worker whichever job it is in. The `web`
  project's two parts together are more runner time than its one job was (566 + 393 s of `Tests`
  steps in attempt 3), because each runner imports and sets up its own files: what was bought is that
  neither part is the whole project's wall time.
- ⚠️ **Attempt 3's `tests-1` was red on one case**, `moving-hazards.test.ts` § "every moving hazard
  is avoidable" › "leaves a clear lane at every speed from the slowest avoidable to the fastest"
  (5 046 ms against Vitest's 5 s, on the EPYC 7763), which is not this change's: on the two-job
  layout it took 4 707 to 5 180 ms on the EPYC 7763 on `main` and in the merge queue that day, red at
  5 180 ms in run 45041215310. [#3036](https://github.com/openzigs/onyourleft/issues/3036) is that
  case. Its part still ran whole, so its time is in the table.
- **Two more runners per required run**: ten shard jobs and `rules`, each a standard `ubuntu-latest`
  runner, free on this public repository (CLAUDE.md §8). On a deep queue a run waits for more
  runners, which is what the left-out attempts above measured.
- **No stop moved and nothing left the required check**: every test file still runs in exactly one
  of `tests-1`, `tests-2`, `tests-3` and the Accessibility step, every command `checks` ran runs in
  exactly one shard, and `Repository rules` needs every shard under the same name.

⚠️ **When a row of this table brings a Vitest shard within five minutes of its stop**, re-read the
per-file times from that run's log and move files between the parts by path or project, or add a
fourth part and job (a script, a job in `needs:`, a column here). Not a longer stop.

#### Four Vitest shards — #3548

⚠️ **The Vitest suite is four jobs since [#3548](https://github.com/openzigs/onyourleft/issues/3548),
`tests-1` to `tests-4`, and a reviewer who remembers three is reading the old file.** On 2026-11-30
`tests-1`, every `web` file under `src/game/`, was cancelled at its 16-minute stop on three runs: `main`
push run [46399728562](https://github.com/openzigs/onyourleft/actions/runs/46399728562) and
merge-queue runs [46455150668](https://github.com/openzigs/onyourleft/actions/runs/46455150668) and
[46466413814](https://github.com/openzigs/onyourleft/actions/runs/46466413814), each of which took a
pull request out of the queue. **Not a hang.** All three logs were retrievable afterwards (the
`BlobNotFound` #3548 met was a log not yet stored): the first two had printed all 459 of the part's
files passing, the last within a second of the cancel and before Vitest's summary, and the third had
printed 423 and was still finishing files in the last second (`simulation-follow.test.ts` at
17:06:35, the cancel at 17:06:36). **What changed is the part's size**: `src/game/` held 340 files at
#3019 and 459 now. Over the 36 runs of `rules.yml` between 05:54 and 17:10 UTC that day, `tests-1` took 442
to 958 s where it finished (709 s the median) against 341 to 602 s for `tests-2` and 314 to 568 s
for `tests-3`, and its slowest, `main` push run
[46366514256](https://github.com/openzigs/onyourleft/actions/runs/46366514256) on the EPYC 7763,
printed `Duration 935.71s (transform 33.31s, setup 21.24s, import 439.09s, tests 2159.37s, environment
95.61s)`. **No stop moved**: each job keeps `timeout-minutes: 16`, and no case timeout changed.

**How `src/game/` was divided: by file name.** From merge-queue run
[46455361862](https://github.com/openzigs/onyourleft/actions/runs/46455361862)'s log (`tests-1` 956 s on
the EPYC 7763, 2 155 s of summed case time), the files directly in `src/game/` named `l` to `z` held
1 200 s of case time in 206 files, among them the slowest (`near-tree-fade.test.ts` 235 s,
`rail-track.test.ts` 106 s, `route-street-names-passes.test.ts` 104 s), and the rest — its seven
subdirectories (152 files, 567 s) and the top-level files `a` to `k` and `GameView.test.tsx` — 955 s
in 253. Each file's import is about a second on top of its case time on that runner (445 s over
459 files), which is why the part with fewer seconds of cases has more files:

| Script | Job | What it adds to `test:required` | Files |
|---|---|---|--:|
| `test:required:shard-1` | `tests-1` | `--project web src/game/ --exclude 'src/game/[l-z]*.test.*'` | 253 |
| `test:required:shard-2` | `tests-2`, after the `Accessibility` step | `--project '!web'` | 532 |
| `test:required:shard-3` | `tests-3` | `--project web --exclude 'src/game/**'` | 575 |
| `test:required:shard-4` | `tests-4` | `--project web src/game/ --exclude 'src/game/*/**' --exclude 'src/game/[!l-z]*.test.*'` | 206 |

⚠️ **Each name glob ends in `.test.*` on purpose.** `src/game/[l-z]*` would also name the
directories `open-world` and `world-data`, and a matcher that prunes a directory it excludes would
drop both from `tests-1` while `tests-4`'s `src/game/*/**` drops them too: two subdirectories in no
part. `check:test-split` would say so, but the globs do not lean on it. A NEW file directly in
`src/game/` is in `tests-4` if its name starts with `l` to `z` and in `tests-1` otherwise (an
upper-case first letter, as `GameView.test.tsx`, is not in `[l-z]`), and a new subdirectory is in
`tests-1`; none needs an edit. `check:test-split` printed `the required run's 1566 are 253 in
test:required:shard-1, 532 in test:required:shard-2, 575 in test:required:shard-3, 206 in
test:required:shard-4`, and its rule 5 needed no change: these are path filters and `--exclude`
pairs, the shape it already accepts.

**Measured** on this change's own pull request, run
[46474480276](https://github.com/openzigs/onyourleft/actions/runs/46474480276), attempts 1 to 3, the
`tests-3` shard red on the one case that reads this table, before it had its `tests-4` column
(`the table has a "tests-4" column`); every other case passed and each duration is the whole part's.
Columns as in §"Three browser shards — #1720". This was the table `nightly-split.test.ts` reads
until #3874 gave `bare-clone` and `vps` columns: the table it reads is §"The bare-clone and VPS
shards — #3874"'s now, in the same shape, and this one is the record.

| Run | Wall | `checks` on | checks | `lint` on | lint | `tests-1` on | tests-1 | `tests-2` on | tests-2 | `tests-3` on | tests-3 | `tests-4` on | tests-4 | `browser-1` on | browser-1 | `browser-2` on | browser-2 | `browser-3` on | browser-3 | `browser-4` on | browser-4 | `browser-5` on | browser-5 | Gate starts | browser-1 step | browser-2 step | browser-3 step | browser-4 step | browser-5 step |
|---|--:|---|--:|---|--:|---|--:|---|--:|---|--:|---|--:|---|--:|---|--:|---|--:|---|--:|---|--:|--:|--:|--:|--:|--:|--:|
| 46474480276 attempt 2 | 626 | **EPYC 7763** | 314 | EPYC 9V74 | 376 | **EPYC 7763** | 478 | EPYC 9V74 | 439 | **EPYC 7763** | 569 | EPYC 9V45 | 314 | EPYC 9V74 | 458 | EPYC 9V45 | 371 | EPYC 9V45 | 317 | EPYC 9V45 | 535 | EPYC 9V74 | 334 | 19 | 436 | 350 | 299 | 516 | 315 |
| attempt 3 | 838 | EPYC 9V45 | 217 | **EPYC 7763** | 307 | EPYC 9V74 | 344 | **EPYC 7763** | 564 | EPYC 9V74 | 444 | EPYC 9V45 | 319 | **EPYC 7763** | 531 | **EPYC 7763** | 535 | **EPYC 7763** | 514 | EPYC 9V74 | 580 | EPYC 9V45 | 281 | 23 | 508 | 510 | 461 | 556 | 260 |
| attempt 4 | 781 | EPYC 9V45 | 203 | **EPYC 7763** | 328 | **EPYC 7763** | 472 | EPYC 9V74 | 433 | Xeon 8573C | 482 | **EPYC 7763** | 535 | EPYC 9V74 | 449 | EPYC 9V74 | 441 | Xeon 8370C | 478 | Xeon 8573C | 702 | **EPYC 7763** | 439 | 23 | 430 | 422 | 456 | 678 | 412 |

- **The slowest Vitest job took 569 s, 391 s inside its 960 s stop** (`tests-3` on the EPYC 7763,
  attempt 2). The two parts of `src/game/` took 344 to 478 s (`tests-1`) and 314 to 535 s
  (`tests-4`), 472 to 478 s and 535 s on the EPYC 7763, where the one part took up to 958 s the same
  day; in attempt 4 both ran on the 7763, 472 and 535 s. `tests-2` took 433 to 564 s and `tests-3`
  444 to 569 s, so **`tests-3` is the column to watch now**, not `tests-1`. Each part's own run
  reported 253, 532, 575 and 206 test files.
- ⚠️ **Attempt 1 is left out**: its `ios` job was never given a macOS runner (no runner name, no
  step) and was cancelled after 912 s, so its `Wall`, 924 s, is a wait for a runner, and it is left
  out as #2154 left out its queued attempts. Its Vitest parts ran whole and agree with the rows
  above: `tests-1` 454 s on a Xeon 8370C, `tests-4` 508 s on the EPYC 7763, `tests-2` 407 s and
  `tests-3` 321 s.
- `browser-4` took 702 s in attempt 4 on a Xeon 8573C (its `Browser gate` step 678 s of the 825 s
  its wrapper allows), the most of any browser part here and 798 s inside its 1 500 s stop. No
  browser spec moved in this change.
- **One more runner per required run**: eleven shard jobs (twelve with `ios`) and `rules`, each
  Linux job a standard `ubuntu-latest` runner, free on this public repository (CLAUDE.md §8). The
  `web` project's game files now import and set up on two runners rather than one: `tests-1` and
  `tests-4` spent 241 + 216 s of summed import time in attempt 4 against the one part's 439 s on
  run 46366514256, so the division buys wall time, not runner time.
- **No stop moved and nothing left the required check**: every test file still runs in exactly one
  of `tests-1` to `tests-4` and the Accessibility step, and `Repository rules` needs every shard
  under the same name.

⚠️ **When a row of this table brings a Vitest shard within five minutes of its stop**, re-read the
per-file times from that run's log and move files between the parts by path, name or project, or add
a fifth part and job (a script, a job in `needs:`, a column here). Not a longer stop.

#### The iOS shard — #1756

`ios` is the one job in `rules.yml` that is not on `ubuntu-latest`: it builds `apps/mobile/ios/`
unsigned for the iOS Simulator and launches it, which only a macOS runner can do. It is a shard like
the others, in `Repository rules`'s `needs:`, so a red `ios` fails the required check under that name.

- **It runs only on a change that asks for it**
  ([#3615](https://github.com/openzigs/onyourleft/issues/3615), the owner's decision of 2026-12-01,
  narrowed by his of 2026-12-22 on [#4676](https://github.com/openzigs/onyourleft/issues/4676)).
  On 2026-12-01 the `macos-latest` pool left the job unassigned until GitHub gave up on it, about
  fifteen minutes after it was queued, on two pushes to `main`, three pull-request runs and merge-queue
  run [46749846091](https://github.com/openzigs/onyourleft/actions/runs/46749846091), which threw a
  passing pull request out of the queue. **What cancels it is GitHub's hosted-runner assignment, not
  a setting here**: the job's annotation reads *"The job was not acquired by Runner of type hosted
  even after multiple attempts"* beside the notice *"Due to capacity constraints, jobs targeting macOS
  arm64 runners may experience longer queue times"*; it has no runner name and no step, and it ran
  from 21:31:43 to 21:46:45. Its `timeout-minutes: 25` counts only once a runner has it, the
  `concurrency` group never cancels a merge-queue or `main` run, and the merge queue's
  `check_response_timeout_minutes` is 60. No repository setting moves the fifteen minutes, so the
  answer is to ask for a macOS runner less often.
- **The filter is the `changes` job** (`Change filter`, `ubuntu-latest`, seconds) and
  [`scripts/ios-affected.sh`](../../scripts/ios-affected.sh), which `ios` `needs` and runs on only
  when it wrote exactly `ios=true`. It diffs, with `--no-renames` so that a file moved out of the
  app counts as the deletion it is, against the test merge's first parent on a pull request (the
  base it merges into, not its own history), the queue's `base_sha` on a merge group (the
  entry ahead of it or `main`, so its own change alone) and `github.event.before` on a push to `main`. **What it cannot read builds**:
  another event, a base of zeros or none, a base it cannot fetch, a diff that fails.
- **The rule, and why.** A change asks for the build when it touches `apps/mobile/**` (Markdown
  included: `built-app` reads `RELEASE.md`'s export-compliance answer); the install, which is the root
  `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `.npmrc`, `.nvmrc`, and the `package.json` of
  `apps/web` and of each package; `rules.yml`, `ios-release.yml` and the filter itself. Nothing else.
  ⚠️ **`apps/web/` and `packages/` source, the root tsconfigs and `ASSETS.toml` asked for it until
  #4676 and do not now**, although `cap sync` copies the web build in. The accepted cost: an iOS-only
  break from web code is found by that night's build, not before the merge. `nightly.yml` builds the
  app too and is not in the rule, because a pull request that changes it runs its own `ios` job.
- **How a skip is reported.** The `iOS simulator build` check shows as skipped; the `changes`
  job's log and run summary say `iOS simulator build: SKIPPED.` with how many paths changed and why
  none counted; and `Repository rules` prints `ios: skipped, as allowed`. It passes because the
  aggregating job sets `SKIP_ALLOWED: ios` only when `changes` **succeeded** and wrote `false`. A
  failed or cancelled `ios` still fails the check, so does a skipped one on any other answer, and a
  filter that failed fails it too, being in `needs:`. `check-shard-results.test.sh` and
  `ios-affected.test.sh` run in `checks`; `nightly-split.test.ts` pins the job's `if:`, its `needs`,
  the filter's inputs and the one `SKIP_ALLOWED` line.
- **A job no runner took passes in the merge queue**
  ([#3924](https://github.com/openzigs/onyourleft/issues/3924), the owner's conditions of
  2026-12-08: no weaker gate for a real iOS failure, no raised timeout). The pool's fifteen-minute
  give-up recurred on changes that *can* affect the app: merge-queue runs
  [47890008611](https://github.com/openzigs/onyourleft/actions/runs/47890008611),
  [47895158568](https://github.com/openzigs/onyourleft/actions/runs/47895158568) and
  [48170528377](https://github.com/openzigs/onyourleft/actions/runs/48170528377) each threw a
  passing pull request out of the queue, every time with the same annotation, runner id 0 and no
  step. **The checks page and the API call that job `cancelled`, but `toJSON(needs)` gives the
  verdict `abandoned`**, a result GitHub does not document (every one of those runs, and this
  pull request's own run 48181803917, logged `ios: abandoned`). Before its verdict the `rules` job
  runs [`scripts/never-acquired.sh`](../../scripts/never-acquired.sh), which, **on `merge_group`
  only** and only when `needs.ios.result` is `abandoned`, lists this run attempt's jobs from the API
  (`actions: read`, that job's alone) and writes `shards=ios` when `iOS simulator build` is
  `cancelled` with runner id 0 (or none) and zero steps. The verdict reads it as `NEVER_ACQUIRED`
  and passes that `abandoned`, printing `ios: abandoned before any runner took it, as allowed`, and
  the lookup leaves a warning on the run. Why it holds the gate: none of the app ran, so nothing of it
  failed; and the queue only takes a pull request whose own run passed `Repository rules`, where the
  same filter decides and an `abandoned` `ios` fails, so the pull request that asked for the build
  had built it. ⚠️ **#4676 left that true for `ios` and for no other shard**: a pull request does not
  run the test shards, so the queue's run is their first, and one no runner took there must fail.
  What still fails: a failed `ios`; a `cancelled` one (a build a runner took
  and stopped at its `timeout-minutes`, or a run someone cancelled); an `abandoned` one on a pull
  request or a push to `main`, where a re-run is the answer; and a record the lookup cannot read,
  which names nothing. Not observed: whether a queue run that someone cancels while `ios` is still
  queued reports `abandoned` too. If it does, that run passes, and the pull request's own run had
  still built the app. `never-acquired.test.sh` runs in `checks`;
  `nightly-split.test.ts` pins the step's inputs, its place before the verdict, the one
  `NEVER_ACQUIRED` line and the job's permissions.
- **The app is still built every night.** `nightly.yml`'s `ios` job runs these steps line for line
  (`nightly-split.test.ts` fails when the two differ) on every scheduled and dispatched run, with no
  condition, and its `report` job opens the nightly issue when it goes red. `ios-release.yml` builds
  the app on every run. A break the rule did not foresee is seen the next morning.

- **Runner: exactly `macos-latest`.** It is a standard hosted runner, free on this public
  repository. `macos-latest-large`, `macos-latest-xlarge`, `macos-26-xlarge` and every other `-large`
  or `-xlarge` label are larger runners and are charged (CLAUDE.md §8); `nightly-split.test.ts`
  ("runs every job on the standard runner") and `apps/mobile/tools/ios-ci.test.mjs` go red on any
  other label.
- **This departs from "CI builds no Android"**: that line is about a job that would build a signed
  or store artefact. This one builds a Debug app for the simulator with `CODE_SIGNING_ALLOWED=NO`,
  signs nothing, holds no secret and uploads nothing.
- **Xcode is selected** by `DEVELOPER_DIR`, not taken from the image's default, and
  `ios-ci.mjs xcode` fails by name when the image no longer carries it.
- **An asset-compiler warning fails** (#1759). `actool` reports a missing required icon size only as
  a warning and exits 0, and `xcodebuild` builds on through it, so `ios-ci.mjs catalog` compiles
  `Assets.xcassets` itself and fails on any warning or error; then compiles a copy with the iPad
  Pro's 83.5 pt icon taken out and fails unless `actool` names it, so the step cannot go quietly
  blind. `built-app` reads every icon size and the launch background in each appearance back from
  the built `Assets.car` through `assetutil`.
- **The Swift packages are cached and their resolution retried**
  ([#3565](https://github.com/openzigs/onyourleft/issues/3565)). Resolving them downloads
  `Capacitor.xcframework.zip` and `Cordova.xcframework.zip` from `capacitor-swift-pm`'s GitHub
  release. On 2026-11-30 that host refused both with HTTP 618 (the status
  `release-assets.githubusercontent.com` gives when it refuses the signed redirect's token, which
  lives 300 s) in two merge-queue runs in a row, while another runner fetched them in the same
  minute and GitHub's status page showed no incident. So `actions/cache` restores
  `$RUNNER_TEMP/ios-packages`, keyed on `Package.resolved`, CapApp-SPM's `Package.swift` and the
  selected Xcode, with no `restore-keys`; `ios-ci.mjs resolve` resolves into it, up to three
  attempts 30 s apart; and the build passes `-disableAutomaticPackageResolution` beside
  `-onlyUsePackageVersionsFromResolvedFile`, so it fetches nothing itself. A pin that does not exist
  fails all three attempts. This is the one dependency cache in `rules.yml`, against §"no dependency
  cache" above, because it is there for a download the job cannot otherwise survive, not for
  seconds: it is saved only by a job that succeeded, and a pull request's entry is visible to that
  pull request alone. `ios-ci.test.mjs` fails a build that could fetch, a cache keyed without
  `Package.resolved` or with a partial key, and three steps that name different directories.
  **Proved both ways** on [#3573](https://github.com/openzigs/onyourleft/pull/3573)'s first run,
  [46548281281](https://github.com/openzigs/onyourleft/actions/runs/46548281281), a cache miss:
  attempt 1 got the same `badResponseStatusCode(618)` for both frameworks, attempt 2 resolved them
  30 s later, and the job passed. The throwaway [#3574](https://github.com/openzigs/onyourleft/pull/3574)
  (closed unmerged) pinned `capacitor-swift-pm` to revision `000…0`, and run
  [46548329654](https://github.com/openzigs/onyourleft/actions/runs/46548329654) failed at
  `Resolve the Swift packages` after three attempts.
- **Swift unit tests run in the simulator** ([#1763](https://github.com/openzigs/onyourleft/issues/1763)).
  After the launch, `ios-ci.mjs swift-tests apps/mobile/ios/App/RideRestoration` runs that local
  package's XCTest suite (CoreBluetooth state restoration's decisions) with `xcodebuild test` on the
  same iPad simulator. It fails on a non-zero exit, on a missing `** TEST SUCCEEDED **`, and on a
  summary that names any failure or fewer cases than `SWIFT_TESTS_MINIMUM`, which
  `ios-ci.test.mjs` holds to the number of `func test…()` the suite writes, so a run that found no
  test is red. The package has no dependency, so the step fetches nothing.
- **Its stop is `timeout-minutes: 25`**, and `nightly-split.test.ts` holds it at least five minutes
  (300 s) clear of the slowest figure in the table below, read the same way as the shard table above
  (a cell that is not a whole number, or fewer than three rows, fails the test).

**Measured**, the three runs of this pull request ([#3419](https://github.com/openzigs/onyourleft/pull/3419))
where the `iOS simulator build` job succeeded, each duration the job's `startedAt` to `completedAt`
on the commit named. The workflow differed between them (the simulator's boot moved relative to the
build in `efcd04f82` and again in `81378bc27`), so the spread is the job being reworked, not runner
noise; the figure the stop is held against is the slowest. The runner's CPU was not read.

<!-- ios-measurements:start -->
| Run | Commit | ios |
|---|---|--:|
| [46165807873](https://github.com/openzigs/onyourleft/actions/runs/46165807873) | `8a9f0c6a2` | 771 |
| [46167777877](https://github.com/openzigs/onyourleft/actions/runs/46167777877) | `efcd04f82` | 405 |
| [46170107556](https://github.com/openzigs/onyourleft/actions/runs/46170107556) | `81378bc27` | 199 |
<!-- ios-measurements:end -->

The slowest, 771 s, is 729 s inside the 1 500 s stop. ⚠️ **When a row of this table brings `ios`
within five minutes of its stop**, find the slow step in that run's log; do not lengthen the stop.

#### The full tests run in the merge queue — #4676

⚠️ **Since [#4676](https://github.com/openzigs/onyourleft/issues/4676) no pull request runs `tests-1`
to `tests-4` or `browser-1` to `browser-7` (`-6` until #5305), whatever it changes**, and a reviewer who remembers them on
a pull request is reading the old file. The owner's decision of 2026-12-22: every pull request ran
nearly all of `rules.yml` twice, on itself and again in the queue, and the wait for runners had become
the main delay.

| | Pull request | Merge queue | Push to `main` (until #4676: everything, again) | Nightly (`nightly.yml`) |
|---|---|---|---|---|
| `checks`, `lint`, `bare-clone`, `vps`, `changes` | yes | yes | only when the queue did not pass the commit | no |
| `tests-1` to `-4`, `browser-1` to `-7` | **no** (until #4676: when the change could affect them, #3767) | yes, every change | only when the queue did not pass the commit | the same Vitest files again under coverage, and the `@nightly` browser checks |
| `ios` | when the filter asks for it (§"The iOS shard — #1756") | the same | only when the queue did not pass the commit, and by the filter | always |
| The box's git package, saved for every branch | no | no | yes (`after-merge.yml`) | no |
| The nightly's own jobs | when it, or what only it tests, changed (until #4676: many shared files too) | no | no | yes |

**Before you push, run what the pull request will not** (§4a), and quote it in the pull request's body:

- the Vitest files of what you changed and of what uses it, and `pnpm run test` for a change that is
  wide or that you cannot bound;
- `pnpm run test:a11y` for a route, a view or a token, and the browser specs of a layout, map, game or
  offline change (`pnpm run test:browser`, or the one spec);
- the tests that read a document, a script or a workflow you changed (`ASSETS.toml`, anything directly
  under `docs/`, `ios-release.yml`): **a pull request that breaks one is green and is thrown out of the
  queue.** The two that pin `rules.yml` and `nightly.yml` are the exception: `pnpm run test:workflows`,
  a step of `lint`, runs them on every pull request, and the queue's shards run them again.
- For a change to web code that could break only the iOS app, `gh workflow run nightly.yml --ref
  <branch>` builds it before the merge (red, it opens the nightly issue as any night's run does).

⚠️ **A stacked pull request runs no Vitest or browser test at all until it targets `main`**: its base
has no merge queue. Its tests first run when it, or the pull request below it, is queued for `main`.

⚠️ **The `main merge queue` ruleset is now the only thing that runs those tests before `main`.** While
it is off, or for a merge that goes past it, a green `Repository rules` merges with none of them run,
and the first run is `after-merge.yml`'s, on `main`. Do not switch it off to land something faster.

What is missed there is found in the queue: the pull request leaves it, the entries behind it are
tested again without it, and `main` never sees it.

- **How it is written.** The nine jobs (ten since #4797, which added `browser-6`; eleven since #5305, `browser-7`) have
  `if: github.event_name != 'pull_request'` and `needs`
  nothing, so no other job's failure can skip them in the queue. The aggregating job's `SKIP_ALLOWED`
  names them, one by one, only when the event is `pull_request` and `changes` succeeded. Under
  `merge_group` and `push` that half is empty, so a skipped test shard fails the required check there;
  a failed or cancelled one fails it on every event; and a skipped `checks`, `lint`, `bare-clone`, `vps`
  or `changes` fails it everywhere.
- **How a skip is reported.** The ten checks show as skipped, and `Repository rules` prints each as
  `skipped, as allowed`.
- **What holds it.** `nightly-split.test.ts` pins the ten `if:`s, that they need nothing, that the
  other shards have no condition, and the `SKIP_ALLOWED` line; `check-shard-results.test.sh`, in
  `checks` and so on every pull request, holds what that list passes and what it does not.
- **A pull request may not vouch for a queue commit.** GitHub matches the required check by name on a
  commit, not by event, and the queue's commits are public while it tests them, so a pull request with
  one as its head could put an untested green `Repository rules` on it. Whether GitHub would merge on
  that was not tried. The last step of the `rules` job,
  [`scripts/not-queue-commit.sh`](../../scripts/not-queue-commit.sh), fails when the head is the tip of
  a `gh-readonly-queue/` branch, or when it cannot read them (re-run it). It does not stop someone with
  write access who runs an edited `rules.yml` from another base branch, and its refusal is a red check
  on that commit, which may drop the entry: queue it again.
- **What went.** From [#3767](https://github.com/openzigs/onyourleft/issues/3767) to #4676 a second
  filter, `web-affected.sh`, chose which pull requests ran the nine. No pull request does now, so it
  decided nothing and it is deleted with its suite.

#### After a merge — #4676

⚠️ **A push to `main` no longer runs `rules.yml` again**, and a reviewer who looks for a full run on
each commit of `main` is reading the old file: the full run of that commit is the **merge queue's**. The
queue builds the merge commit, tests it and puts that very commit on `main`. Read on 2026-12-22 for the
last fourteen pushes: each SHA had a `merge_group` run, which had ended before the push.
[`.github/workflows/after-merge.yml`](../../.github/workflows/after-merge.yml) is what a push runs:

- **`proved`** runs [`scripts/queue-proved.sh`](../../scripts/queue-proved.sh), which writes
  `proved=true` only for a completed `merge_group` run of `rules.yml`, on a queue ref for `main`, on
  exactly this SHA, that concluded `success`.
- **`everything`** calls all of `rules.yml` unless the answer is exactly `true`. So a commit that
  reached `main` past the queue still gets everything, and so does one whose lookup failed or could not
  be read. ⚠️ So does one whose queue run ended `failure` although the required check passed: an `ios`
  no runner took (#3924). On the push nothing excuses it, which is where that missing build is made up.
  A called run's checks read `Everything / …`.
- **`box-git`** saves the box's git package (§"The box's git package, cached — #3884"). GitHub shows a
  cache saved on a queue ref to that entry alone, so only a run on `main` can save one that pull
  requests restore. The other cache, the iOS Swift packages, is saved from `main` by the nightly `ios`
  job under the same key; between a change of its pins and that night a build downloads them.
- **A group per commit.** `rules.yml`'s concurrency group on a push is the SHA. It was the branch, and
  GitHub cancels a waiting run when a newer one joins its group, so quick merges left commits with a
  cancelled run (four of the last eight pushes read that day).
- **What it does not see.** When the queue lands several entries at once, only the last one's run is
  looked up. That run holds the others' changes, and each of them passed the required check itself; an
  `ios` excused on an earlier entry is made up by the nightly build, not here.
- **Nothing read the old run's result**: no workflow triggers on `workflow_run`, no script looks up a
  run on `main`, and the release, demo and image workflows start from a tag, by hand or by their own paths.
- `queue-proved.test.sh` runs in `checks`; `nightly-split.test.ts` pins the call, its condition, the
  caches and that `rules.yml` has no `push:` of its own.

#### Commit identity — #3205

Every other gate reads the **tree**. A commit's author, committer and trailers are not in it, and a
push publishes them on this public repository all the same: one commit put a private machine's
hostname into a `Co-authored-by:` trailer here, and it had to be scrubbed from history. On the
owner's request of 2026-11-25 the `checks` shard runs `scripts/check-commit-identity.mjs` as a step
of its own, `Commit identity`, and fails when any commit in the range carries a private term in its
author or committer name or email, any trailer, or its message.

- **The range**: a pull request's `base.sha..head.sha`, a merge-queue entry's
  `base_sha..head_sha`, a push's `before..after`; the last 50 commits when `before` is all zeros
  (a first push), not a commit the clone holds, or the push was forced. The checkout is one commit
  deep, so the step first runs `git fetch --filter=tree:0 --unshallow`: commit objects only, under
  a second on this repository (5 737 commits on 2026-11-25).
- **The match is Metis's private-vocabulary gate's**: lowercase; a term of five or more
  alphanumerics matches as a substring once non-alphanumerics are stripped from both; a shorter
  one only as a whole token, split at non-alphanumerics and camelCase. No pattern is built from a
  term.
- **The list is never in the repository**: it is the repository secret `PRIVATE_TERMS`, one term a
  line, `#` a comment. The suite uses invented words. A hit prints the SHA and the field
  (`author email`, `Co-authored-by trailer`, `trailer 2 (key not shown)` for a key git's own list
  does not name) and never the term or the text, because this log is public.
- **The one secret in `Repository rules`**, in that step's `env` alone and before the install, so
  no dependency's code has run in the job when it is read. It is a word list, not a credential.
  `nightly-split.test.ts` fails a second `secrets.` reference anywhere in the file, and the step
  moving after the install.
- **No list**: a fork's pull request is given no secrets, and Dependabot's runs only Dependabot's,
  so there it prints `private-terms secret not available: identity check skipped` (a warning
  annotation too) and passes. On a push, a queue entry or a pull request from this repository,
  `REQUIRE_PRIVATE_TERMS` makes it a failure: there a missing secret means the check was disarmed.
  ⚠️ **Until the owner sets the secret**, every such run is red at this step.
- **The step reads the pull request's payload**, which §"The merge queue — #2198" otherwise
  forbids, because only the payload tells a fork from this repository. Each read falls back to the
  queue's field or sits behind `event_name != 'pull_request'`; `nightly-split.test.ts` holds both.
- **Locally**: `PRIVATE_TERMS_FILE=<your copy> node scripts/check-commit-identity.mjs --base
  origin/main --head HEAD` (§4a). It read the whole history of `main` clean on 2026-11-25.

#### Secret paths added in the range — #3738

`REL003` reads the tip's index, and a secret path added in one commit and deleted in the next is in
the history all the same, which a merge commit keeps. The step after `Commit identity`, `Secret paths
added in the range`, runs `bash scripts/check-secret-paths.sh range "$RANGE_BASE" "$RANGE_HEAD"` and
fails on any path in `scripts/hosted-secret-paths.txt` that **any** commit of the range adds (`git
log -m --no-renames --diff-filter=A`), merges included.

- **The range is `Commit identity`'s**, read the same way, and on a push falls back on the same
  conditions to the last 50 commits that add a path (`-n` counts after `--diff-filter=A`), so at
  least the last 50 commits and usually more. Since [#3761](https://github.com/openzigs/onyourleft/issues/3761)
  only on a push: under a pull request or a merge-queue entry (`GITHUB_EVENT_NAME`, the runner's own)
  the base is always known, and one that does not resolve exits 2. It reads the pull request's payload as that step does, each read falling back
  to the queue's field; `nightly-split.test.ts` holds both and allows the two steps alone.
- **It fetches again**: `Commit identity` fetched commit objects only (`tree:0`), and the names a
  commit adds are in its trees. `git fetch --refetch --filter=blob:none` brings every commit and tree
  without blobs, about 10 MB for this repository (6 641 commits and 41 000 trees on 2026-12-04).
  `--refetch` because a negotiated fetch would see the commits already here and send no trees.
- **It fails closed**: a head it cannot read, a base it cannot read outside a push, a shallow clone
  (a walk stops at the boundary; `Commit identity` unshallows first, #3761), or a list or matcher it
  cannot load, exits 2.
- The same script is the `pre-commit` and `pre-push` hooks in `.githooks/`, on once per clone with
  `git config core.hooksPath .githooks` (`CONTRIBUTING.md`). There it also runs `REL004`'s content
  rule (#3726) over the staged copy and each pushed commit's files. This step does not: it fetched
  no blobs, and `REL004` reads the tip in `Checks, concurrently`. A new branch's push is read against
  the tracking refs of the remote it goes to, not every remote's (#3761), named exactly: a push to a
  URL or path, `m*` included, matches no tracking ref and reads the whole pushed history (#3780).
  A name in a tree that holds a `/` is refused in both walks: git never writes one, and `git fsck`
  calls it `fullPathname` (#3780). The hooks run only where
  a clone has turned them on, which `check-repo-rules.sh` notes outside CI when it has not.

#### Browser shard 4's headroom — #3544

⚠️ **`ride-hud-layout.browser.spec.ts` is three files since
[#3544](https://github.com/openzigs/onyourleft/issues/3544), and `ride-workout` and `controls` changed
shard; a reviewer who remembers one HUD layout file and the lists in §"Five browser shards — #2376"
is reading the old ones.** On 2026-11-30 `browser-4`'s `chromium` part took 450 to 720 s over the 31
jobs read, and reached its 720 s stop three times with one #3495 case not run (runs
[46374795678](https://github.com/openzigs/onyourleft/actions/runs/46374795678) on a Xeon 8370C,
[46427840334](https://github.com/openzigs/onyourleft/actions/runs/46427840334) and
[46478605014](https://github.com/openzigs/onyourleft/actions/runs/46478605014) on an EPYC 9V74). The
cause was one file: `ride-hud-layout.browser.spec.ts`, 293 cases in one worker, took **384 to 615
s** once #3495 had added its group-ride cases. No list of whole files can hold a 615 s file inside
80 % of 720 s (576 s).

**What changed.** The file is divided by section with nothing changed inside a case, as #2376
divided `ride.browser.spec.ts`, and what more than one reads is `browser/ride-hud-faults.ts`.
`playwright test --list --project chromium` gives the same 2 913 titles before and after, compared
sorted as `file › title` with the new files' names read as the old one's. **No stop moved**, and
nothing left the gate or was retried.

| File | Sections | Cases | Part |
|---|---|--:|---|
| `ride-hud-layout.browser.spec.ts` | #2079, #2383 | 142 | `browser-4` |
| `ride-hud-panels.browser.spec.ts` | #2387, #2417, #2434, #2593 | 137 | `browser-4` |
| `ride-hud-group.browser.spec.ts` | #3495 | 14 | `browser-5` |
| `ride-workout.browser.spec.ts` | (moved) | 76 | `browser-4` → `browser-5` |
| `controls.browser.spec.ts` | (moved; no ride harness, no time bound) | 34 | `browser-5` → `browser-3` |

**A file's time is not its own: it depends on what runs beside it**, and the old file hid that.
Its #2387 to #3495 sections came last, after about 300 s, when `browser-4`'s other two workers had
mostly finished, so they ran nearly alone: on an EPYC 7763 #2593 took 51 s and #3495 139 s there.
Beside two other ride-harness files the same cases took 106 and 166 s in `browser-4`'s company and
125 and 232 s in `browser-5`'s. #2079's took about the same in any company (258 to 266 s on an EPYC
9V74). The queue simulation of §"Five browser shards — #2376" (files in path order, each to the
first of three workers free) came within about 2 % of every job read that day, and cannot see this.
So the lists were chosen by measuring, and three were measured on this change's pull request and
dropped:

| List | Run | What went wrong |
|---|---|---|
| two files; the second in `browser-5`, `rideview` to `browser-3` | [46489914273](https://github.com/openzigs/onyourleft/actions/runs/46489914273) | the second 460 s on a Xeon 8573C beside `ride-laps` and `ride`; `rideview` 320 s beside the demo, `browser-3` 522 s (72 %) on an EPYC 9V74 |
| two files; the second in `browser-5` | [46499084121](https://github.com/openzigs/onyourleft/actions/runs/46499084121) | `browser-4` 300, 456 and 462 s (attempts 1 to 3), but `browser-5` **564 s** on an EPYC 7763 (attempt 4, 78 %), the second file 538 s of it in one worker |
| two files, both in `browser-4`, `ride-workout` to `browser-5` | [46512699998](https://github.com/openzigs/onyourleft/actions/runs/46512699998) | `browser-4` 414 and 480 s, then **582 s** on an EPYC 9V74 (attempt 3, 81 %), the second file 481 s |
| two files, the second in `browser-4` and the first in `browser-5` | [46519092159](https://github.com/openzigs/onyourleft/actions/runs/46519092159) | `browser-4` **564 s** on an EPYC 7763 (78 %), the second file 463 s in one worker |

With those runs' contended times on the 7763, a search over which of the larger files of `browser-3`
to `browser-5` sit where (the demo's part takes no ride-harness file and no file with a time bound:
`map`'s first-paint deadlines, `motion`'s fade) gave this list, two moves and three files: 403, 453
and 464 s simulated for `browser-3`, `-4` and `-5`. ⚠️ `browser-2` is the part nearest its stop that
day: 582 s on a Xeon 8370C in run
[46423369868](https://github.com/openzigs/onyourleft/actions/runs/46423369868), 81 %, and it is the
next list to draw again.

**Measured** on this change's pull request, run
[46522549829](https://github.com/openzigs/onyourleft/actions/runs/46522549829) on these lists:
`browser-4` alone in attempts 2 and 3, `browser-5` alone in attempt 4. Each part's `chromium` run
against its 720 s stop (Playwright's own `passed (…)` figure):

| Attempt | `browser-1` | `browser-2` | `browser-3` | `browser-4` | `browser-5` |
|---|--:|--:|--:|--:|--:|
| 1 | 486 s on an EPYC 9V74, 68 % | 360 s on a Xeon 6975P-C, 50 % | 282 s on an EPYC 9V45, 39 % | 330 s on an EPYC 9V45, 46 % | 396 s on an EPYC 9V74, 55 % |
| 2 | | | | 312 s on an EPYC 9V45, 43 % | |
| 3 | | | | **492 s on a Xeon 8370C, 68 %** | |
| 4 | | | | | 348 s on a Xeon 6975P-C, 48 % |

**`browser-4` kept at least 32 % of its stop on three runs in a row**, the slowest 492 s on the
Xeon 8370C, the CPU that took the old list to its stop (720 s, run 46374795678): there
`ride-hud-layout` took 307 s, `ride-hud-panels` 326 s and `shell` 336 s, each in a worker of its
own. `ride-hud-group`'s 14 cases took 216 s in `browser-5` on the EPYC 9V74. ⚠️ No run of these
lists landed on an EPYC 7763; the simulation above gives 453 s there for `browser-4` and 464 s for
`browser-5`.

#### The bare-clone and VPS shards — #3874

⚠️ **`check:repo`'s nine commands and the hosted box's shell suites are two shards of their own
since [#3874](https://github.com/openzigs/onyourleft/issues/3874), `bare-clone` and `vps`, and a
reviewer who remembers them in `Checks, concurrently` is reading the old file.** Each hosted-deploy
suite (#3728, #3732, #3730, #3849) was one more entry in that step, and on 2026-12-06 the `checks`
job took 613 to 676 s of its 720 s stop on `main`. **No stop moved**: every job keeps its
`timeout-minutes`, and nothing left the required check.

**Before**, the last three `main` push runs, read from `run-concurrently.sh`'s own summary (whole
seconds from a command's start to its output closing, with forty-nine commands on the runner's four
CPUs, two cores of two threads):

| Run | CPU | `checks` | `Checks, concurrently` | `vps checklist tests` | `check-repo-rules tests` | `vps bootstrap tests` | `format:check` |
|---|---|--:|--:|--:|--:|--:|--:|
| [47713544023](https://github.com/openzigs/onyourleft/actions/runs/47713544023) | **EPYC 7763** | 662 | 608 | 538 | 607 | 374 | 409 |
| [47716449718](https://github.com/openzigs/onyourleft/actions/runs/47716449718) | EPYC 9V74 | 613 | 563 | 563 | 488 | 307 | 320 |
| [47730355479](https://github.com/openzigs/onyourleft/actions/runs/47730355479) (dd12ea6ad) | EPYC 9V45 | 676 | 625 | 624 | 498 | 332 | 320 |

The six VPS entries summed to 1 500 s of the 5 463 s its forty-nine entries summed to on run
47730355479, and its two long
poles, the checklist suite and check-repo-rules' fixture suite, are each one bash process after
another: a part of the step that no number of CPUs shortens.

**What was tried on this change's pull request**, each layout measured before the next:

| Layout | Run | What it showed |
|---|---|---|
| the six VPS entries to a `vps` shard | [47746258143](https://github.com/openzigs/onyourleft/actions/runs/47746258143) | `checks` 420 s on an EPYC 9V45, exactly five minutes inside its stop: check-repo-rules' fixture suite, now its long pole, took 373 s. `vps` 404 s on the EPYC 7763, the checklist suite 394 s of it |
| one no-install shard, the VPS suites and the fixture suite | [47748193988](https://github.com/openzigs/onyourleft/actions/runs/47748193988) | `checks` 234 s, but the shard 456 s on the EPYC 7763: the checklist suite 448 s beside the fixture suite (319 s), 54 s slower than beside the VPS suites alone. Two long single-process suites on two cores slow each other |
| **`bare-clone` (`check:repo`) and `vps`, a runner each** | [47750447675](https://github.com/openzigs/onyourleft/actions/runs/47750447675) | the rows below |

Neither new shard installs anything: they run bash, coreutils, git, gpg, jq and shellcheck from the
runner image, so each is a checkout, the CPU line and its concurrent step, and in `vps` the
box-git cache step (§"The box's git package, cached — #3884"); `nightly-split.test.ts` fails any
other action in either (#3879). **`vps` is not offline**: since #3871 `with-box-git.sh` fetches
Ubuntu 24.04's git package from Ubuntu's archive (signature-checked, no root, three tries), and
since #3884 only on a cache miss. The suites themselves ask no network. `bare-clone` is
`check:repo` command for command, as a contributor runs it on a bare clone. A command that comes
to need Node fails there by name. `run-concurrently.test.sh` stays in `checks`, which `Repository
rules` needs as it needs these two.

**Measured** on this change's own pull request, run 47750447675, attempts 1 to 3, the `tests-3`
shard red on the one case that reads this table, before it had its `bare-clone` and `vps` columns
(`the table has a "bare-clone" column`); every other case passed and each duration is the whole
job's. Columns as in §"Three browser shards — #1720". **This is the table `nightly-split.test.ts`
reads**: a row added here moves every bound, a cell that is not a whole number fails the test, and a
shard with no column fails it too. ⚠️ Since #4797 the browser parts are read from a table of their
own, in §"Seven browser shards — #5305", as `ios` is from its own: the `browser-*` columns and `Gate
starts` here are the record of the five lists that section replaced. Since #4800 `vps` has no column
here either: nothing read it once `vps` had the table of its own in §"The VPS shard's time — #4786".

<!-- shard-measurements:start -->
| Run | Wall | `checks` on | checks | `lint` on | lint | `bare-clone` on | bare-clone | `tests-1` on | tests-1 | `tests-2` on | tests-2 | `tests-3` on | tests-3 | `tests-4` on | tests-4 | `browser-1` on | browser-1 | `browser-2` on | browser-2 | `browser-3` on | browser-3 | `browser-4` on | browser-4 | `browser-5` on | browser-5 | Gate starts | browser-1 step | browser-2 step | browser-3 step | browser-4 step | browser-5 step |
|---|--:|---|--:|---|--:|---|--:|---|--:|---|--:|---|--:|---|--:|---|--:|---|--:|---|--:|---|--:|---|--:|--:|--:|--:|--:|--:|--:|
| 47750447675 attempt 1 | 668 | Xeon 6973P-C | 238 | EPYC 9V45 | 326 | **EPYC 7763** | 282 | EPYC 9V74 | 363 | EPYC 9V74 | 495 | **EPYC 7763** | 639 | Xeon 8573C | 494 | **EPYC 7763** | 554 | EPYC 9V74 | 476 | **EPYC 7763** | 572 | **EPYC 7763** | 532 | Xeon 6975P-C | 434 | 27 | 534 | 450 | 552 | 510 | 403 |
| attempt 2 | 850 | Xeon 8573C | 310 | EPYC 9V74 | 336 | **EPYC 7763** | 270 | EPYC 9V74 | 384 | EPYC 9V74 | 472 | **EPYC 7763** | 630 | EPYC 9V74 | 420 | Xeon 8573C | 553 | Xeon 6975P-C | 415 | Xeon 8573C | 560 | **EPYC 7763** | 519 | EPYC 9V74 | 498 | 28 | 530 | 383 | 534 | 499 | 480 |
| attempt 3 | 692 | Xeon 6975P-C | 228 | Xeon 8573C | 332 | EPYC 9V74 | 241 | EPYC 9V45 | 279 | **EPYC 7763** | 622 | Xeon 6975P-C | 407 | **EPYC 7763** | 531 | EPYC 9V45 | 420 | EPYC 9V74 | 446 | EPYC 9V45 | 408 | EPYC 9V74 | 412 | **EPYC 7763** | 623 | 21 | 402 | 426 | 387 | 389 | 599 |
<!-- shard-measurements:end -->

- **`checks` took 228 to 310 s, 410 s inside its 720 s stop at the slowest**, against 613 to 676 s
  before; its long poles are now `format:check` (177 to 251 s) and `typecheck` (164 to 229 s).
- **`vps` took 404 s on the EPYC 7763 (attempt 1), 363 s on an EPYC 9V74 and 266 s on a Xeon
  6975P-C, the slowest 316 s inside its stop**, and the checklist suite was 250 to 397 s of it every
  time. #3863 divides that suite in three (`--part`) and adds two suites of its own, all `vps` entries;
  `nightly-split.test.ts` fails a suite of `apps/instance/deploy/vps/` that runs anywhere else,
  and requires the checklist suite as exactly its parts (three then; five, read from the suite, since
  #4786: §"The VPS shard's time — #4786"). Its `host` part keeps nearly all of today's inside cases, which took 416 of the
  suite's 448 s on run 47748193988, so dividing it does not by itself shorten the job.
- **`bare-clone` took 241 to 282 s**, check-repo-rules' fixture suite 230 to 272 s of it.
- **Two more runners per required run**: fourteen shard jobs with `ios`, and `rules`, each Linux job
  a standard `ubuntu-latest` runner, free on this public repository (CLAUDE.md §8). Neither new job
  installs, so the runner time added is two checkouts; the work itself moved, it did not grow.
- `tests-2` (622 s) and `tests-3` (639 s), each on the EPYC 7763, are the Vitest parts nearest their
  stops here, 338 and 321 s inside 960 s. No Vitest or browser file moved in this change.
- `Wall` reached 850 s in attempt 2 because `iOS simulator build` took 816 s; `ios` is not in this
  table (§"The iOS shard — #1756") and the bound on `Wall` is 900 s.

⚠️ **When a row of this table brings `bare-clone` within five minutes of its stop**, divide its long
suite or move an entry to the other no-install shard. Not a longer stop. **`vps` is read from the
table of its own** in §"The VPS shard's time — #4786" since #4786: the column it had here still said
404 s on the day the job took 713, and #4800 took it out.

#### The VPS shard's time — #4786

⚠️ **On 2026-12-24 `vps` was stopped at its twelve minutes with every suite green**, in the merge
queue, under a pull request that touched none of them: run
[51553177935](https://github.com/openzigs/onyourleft/actions/runs/51553177935), on the EPYC 7763. The
job had taken 528 to 660 s in the four runs before, so any slower machine did it again. **No stop
moved, no case was dropped and no script that runs on the box changed**
([#4786](https://github.com/openzigs/onyourleft/issues/4786)): the suites start fewer processes, and
the long one runs as three.

**Where the time went**, from `run-concurrently.sh`'s summary of the stopped run (whole seconds from a
command's start to its output closing, eleven commands on two cores of two threads):

| Entry | s | Cases |
|---|--:|--:|
| `vps checklist tests` (`check.test.sh --part host`) | 713 | 172 |
| `vps deploy tests` | 370 | 267 |
| `vps bootstrap tests` | 358 | 147 |
| `vps runbooks tests` | 358 | 103 |
| `vps checklist outside tests` | 317 | 144 |
| `vps checklist backup tests` | 241 | 65 |
| shellcheck, restore drill, release, alerting, off-box backup | 54 to 72 each | 350 |

- **The step is as long as its longest entry, and that was one bash process running 172 cases in
  turn.** It was still at 3.2 s a case for its last 344 s, when every other suite had finished and it
  had the machine to itself: more CPUs would not have shortened it.
- **None of the suites waits for anything.** Each of the six longest was run alone, and its CPU time
  was its wall time or more, all but a tenth of the deploy suite's. The waits the scripts do have were already as short as a suite can set them:
  `deploy.sh`'s wait for `/ready` at 2 s (one probe, one sleep), `bootstrap.sh`'s proof wait at 0, and
  `check.sh`'s TLS bound at 1 s in the one case that is about it. Nothing was shortened in a script.
- **The time is processes.** Every case runs the real script against fakes on `PATH`. One run of
  `check.sh`'s lines before the backup's starts about 1 500 processes, the fakes about a hundred times,
  and each of those was a `bash`, a `basename` and a `cat`. On top of that the checklist suite built
  its all-good fixture again for every case, some 400 processes more, a `put` a file. `deploy.sh` is
  run about 380 times and `bootstrap.sh` 76 by their suites; `runbooks.test.sh` runs its derivation 54
  times, each over all of `apps/instance/src`, which is `awk` and not processes, and is as it was.

**What changed**, in the suites alone:

1. **`check.test.sh` builds each all-good fixture once** and gives every later case a copy
   (`fresh`): the builder's files as they were before any case touched them, copied without `-p` so
   each file is as new as the builder would have made it. Processes started by one part run alone in
   a Linux container, by the kernel's fork counter, on `main` and with this and the next change:
   `host` 344 874 to 246 802, `backup` 43 059 to 12 562, `outside` 108 386 to 74 456.
2. **The fakes of `check.test.sh` and `bootstrap.test.sh` read their own name by expansion**
   (`${0##*/}`), not a `basename` process.
3. **`--part host` is three parts**: `host` (the host's own lines, 66 cases), `stack` (the compose
   stack's and alerting's, 76) and `cap` (the connection cap's, 32). Five entries, where there were
   three; a part starts from what the one before it leaves in the shell, so the whole suite and the
   five parts run each case alike. `nightly-split.test.ts` reads the parts from the suite's own
   calls of `part`, so a part added there and run by no job is a red case.

**1 248 cases before, 1 252 after**, by `passed` line of the stopped run and of this change's first
run: every case of the stopped run is in the new one by name, with four new ones (two for each
fixture: a copy is the builder's files byte for byte, and what a case does to its copy reaches no
later case). Two names differ, and that is a defect the copy uncovered: the three cases
`outside: /<path> answers something else than 404` had all tested `/setup` since they were written,
because the fixture builder's own loop used the same variable and ran again inside theirs. They now
test `/metrics`, `/admin` and `/setup`, and the builder's variable is its own.

**Measured** on this change's pull request
([#4794](https://github.com/openzigs/onyourleft/pull/4794)): the `VPS shell suites` job of run
[51570532926](https://github.com/openzigs/onyourleft/actions/runs/51570532926), attempts 1 to 5, each
the job's `started_at` to `completed_at`, on the machine the attempt drew; none was left out and none
was run again for a better one. **This is the table `nightly-split.test.ts` reads for `vps`**, as it
reads the shared one for the other shards: a cell that is not a whole number fails it, and so do
fewer than five rows.

<!-- vps-measurements:start -->
| Run | `vps` on | vps | Longest entry | Its s |
|---|---|--:|---|--:|
| [51570532926](https://github.com/openzigs/onyourleft/actions/runs/51570532926) attempt 1 | Xeon 6975P-C | 220 | `vps deploy tests` | 201 |
| attempt 2 | Xeon Platinum 8370C | 305 | `vps deploy tests` | 292 |
| attempt 3 | Xeon Platinum 8573C | 261 | `vps deploy tests` | 247 |
| attempt 4 | EPYC 9V74 | 308 | `vps deploy tests` | 290 |
| attempt 5 | EPYC 9V74 | 308 | `vps deploy tests` | 296 |
| [51865216278](https://github.com/openzigs/onyourleft/actions/runs/51865216278), #4901's | **EPYC 7763** | 366 | `vps deploy tests` | 353 |
<!-- vps-measurements:end -->

- **`vps` took 220 to 308 s on those five, 412 s inside its 720 s stop at the slowest**, against 528 to 713 s and
  stopped. The longest entry is now the deploy suite's every time, a
  suite this change did not touch, and the others end close behind it: on attempt 1 the seven long
  entries ended between 117 and 201 s, where the stopped run's ended between 241 and 713.
- **Two bounds are held on this table by `nightly-split.test.ts`.** #4786's: no reading above two
  thirds of the stop, 480 s, on at least five readings (`keeps the slowest of the vps shard's
  measured runs within two thirds of its stop`). And every shard's: five minutes clear of the stop,
  which at twelve minutes is 420 s and so the tighter of the two. It was no help on the day because
  it read the shared table's `vps` column, last measured at 404 s; it reads this table now. Add a row
  when the job is measured again; do not replace one.
- **On the EPYC 7763, the machine of the stopped run, 366 s**: 354 s inside the stop, and 54 s inside
  the tighter bound of 420 s. No attempt above drew one; the last row is the run of
  [#4901](https://github.com/openzigs/onyourleft/pull/4901), a day later, which did (#4791). It had
  been projected near 340 s from the 9V74's.

**A run says how near its stop it came** (#4800), as a browser part's does (§"Seven browser shards —
#5305") and by the same way: a line in the log, and past the bound one `::warning` annotation, which
the run's summary page shows while the run is still green. The step sets `WARN_PAST_S: 420`, the
five-minute bound above read on the step's own time (the job runs some 11 to 19 s longer), and
`scripts/run-concurrently.sh` ends with `The step took 296 s, its longest command 'vps deploy
tests'; it warns past 420 s — #4800.` It is in bash because this shard installs nothing, and it
never fails a run: the stop does. `nightly-split.test.ts` holds the figure to the job's stop, and
`run-concurrently.test.sh` the line and the annotation.

**`vps` still runs on every pull request, whatever it changes.** #4786 asked whether it should run
only for a change that can reach what it tests, by the `changes` filter. It does not, for three
reasons. What the suites read is wider than their folder: `runbooks.test.sh` reads every `.ts` under
`apps/instance/src` and `docs/self-hosting/vps-runbooks.md`, `deploy.test.sh` reads every file under
`.github/workflows/` and `scripts/check-image-layers.sh`, and the job itself reads
`scripts/run-concurrently.sh`, `scripts/with-box-git.sh` and its pin. The job is no longer the long
one of a pull request's run (`checks` and `lint` take as long), so skipping it would shorten nothing
and the runner is free. And a filter is one more way for the required check to pass with a shard not
run. If it is ever wanted, that list has to be derived by a test rather than typed, and the verdict
has to tell "skipped on purpose" from "did not run" as it does for `ios` (`SKIP_ALLOWED`).

⚠️ **When a run warns, or a row of this table brings `vps` within five minutes of its stop**, the next step is a second no-install job on
a runner of its own, not a longer stop and not a narrower case: the checklist suite's five parts in
one job and every other suite in the other, about half the work each, both needed by `Repository
rules`. Dividing an entry further will not help by then: the entries already fill the runner.

#### The box's git package, cached — #3884

Since #3871 the `vps` shard runs the deploy and release suites through `scripts/with-box-git.sh`,
which fetches Ubuntu 24.04's git package from Ubuntu's archive. That fetch failed two required runs
on #3880, a pull request that touches neither suite (the last of three attempts read the three
`InRelease` files and printed no error, so the wrapper never had a version to download). **Since [#3884](https://github.com/openzigs/onyourleft/issues/3884) the
pinned version's `.deb` is cached** (`actions/cache`, pinned by SHA, keyed on
`scripts/with-box-git.pin`, no `restore-keys`), and the wrapper finds it through
`WITH_BOX_GIT_CACHE`.

- **A cached file is never used unverified.** With the archive's signed index readable it must hash
  to that index's `SHA256:`; with it unreadable, or listing no git, to the hash in the pin file. A
  file that fails either is refused and deleted. A miss with the archive down fails closed with the
  message it always had.
- **A pin the signed index contradicts fails the run**, so a wrong pin is red in the pull request
  that makes it. When the archive's git is newer than the pin, the run uses the newer one, says
  `update scripts/with-box-git.pin` as a `::warning::` annotation on the run (#3879;
  `run-concurrently.sh` passes a `::warning::` line through, labelled, and no other workflow
  command), and caches nothing until the pin is updated. When it is OLDER (`dpkg
  --compare-versions`; only the `noble` release pocket readable, say), the cached package verified
  against the pin is used first, as with the archive down (#3879); with none, the older git is
  used, said as a `::warning::` annotation, and not cached (#4188).
- **An accepted risk** (#3879, from #3888's security review; reworded by #4188): `actions/cache`
  unpacks the cache archive into `$RUNNER_TEMP/box-git` before the wrapper verifies the file in it,
  and it restores with `tar -P`, so a crafted archive could write outside that directory, over the
  checked-out wrapper and pin. The risk rests on who can write the archive: only runs on `main`
  write the cache scope that other runs restore (a pull request or a fork saves into its own), and
  no workflow in this repository is triggered by an issue, a comment or `workflow_run`, so nothing
  untrusted reaches code running on `main`. The `ios` shard's Swift package cache carries the same
  risk. Restoring into a scratch path first would add a step and protect against nothing a pull
  request can do.
- `bash scripts/with-box-git.test.sh` holds each path with fake `apt-get`, `apt-cache`, `dpkg` and
  `dpkg-deb`, and runs in `checks` (`vps` runs the hosted box's suites alone);
  `nightly-split.test.ts` holds the cache step's key, the variable and that suite's place. Nothing
  else moved: `contents: read`, `persist-credentials: false`, no secret, no stop raised.
- **Ubuntu's archive is a dependency of a required check**
  ([#3875](https://github.com/openzigs/onyourleft/issues/3875)). `Repository rules` needs `vps`, and
  `vps` runs the deploy and release suites through the wrapper. A cache hit that matches the pin
  needs no archive. A miss needs it: a pin change, the first run after the cache entry was evicted
  (GitHub removes an entry no run has read for 7 days), or a new runner architecture. A miss with the
  archive down fails both suites, so **no pull request can merge until the archive answers**. What
  to do: read the `vps` log. `with-box-git: Ubuntu 24.04's git package could not be fetched from
  Ubuntu's archive` is the outage, not the change; re-run the failed `vps` job once the archive
  answers again (Canonical posts outages at status.canonical.com). Do not take the suites out of the
  wrapper or out of `vps` to get a merge through: the box's git 2.43 is what caught #3871. A pull
  request that changes the pin waits for the archive whatever happens, since nothing else can check a
  new pin.

#### Six browser shards — #4797

⚠️ **Seven since [#5305](https://github.com/openzigs/onyourleft/issues/5305)**: the lists that CI
runs, the table `nightly-split.test.ts` reads, where a new spec file goes and what to do when a run
warns are in §"Seven browser shards — #5305". This section is the record of the six.

⚠️ **The browser gate is six jobs since [#4797](https://github.com/openzigs/onyourleft/issues/4797),
`browser-1` to `browser-6`, and a reviewer who remembers five, or the lists of §"Five browser shards
— #2376" and §"Browser shard 4's headroom — #3544", is reading the old file.** On 2026-12-24
`browser-5`'s `chromium` run reached its 720 s stop on an EPYC 7763 with 941 cases passed, 39 not
run and none failed (merge-queue run [51571294941](https://github.com/openzigs/onyourleft/actions/runs/51571294941)), and put a pull request that changes
nothing in that part out of the queue. **No stop moved**: each part keeps 720 s and three workers,
the game run 85 s, the wrapper 825 s and its 14 minutes, each job its 25 minutes and the browser
install its ten. No file was divided and no case changed; nothing left the gate, moved to nightly
or is retried. `playwright test --list --project chromium` over each script's file filters gives
the same 3 468 titles before and after, compared sorted as `file › title`, and they are the whole
`chromium` project.

**Before**, each part's `chromium` run (Playwright's own `passed (…)` figure) on the two slowest
CPUs, over the 34 merge-queue runs from 51399824041 to 51572061618 (2026-12-23 and -24, 170 jobs):

| Part | On an EPYC 7763 | Of its 720 s | On a Xeon 8370C |
|---|--:|--:|--:|
| `browser-1` | 522 to 564 s (11 runs) | 73 to 78 % | 558 s (1 run) |
| `browser-2` | 552 to 612 s (9) | 77 to 85 % | 588 s (1) |
| `browser-3` | 486 to 510 s (7) | 68 to 71 % | 504 to 522 s (4) |
| `browser-4` | 480 to 504 s (6) | 67 to 70 % | none drawn |
| `browser-5` | 636 to 720 s (10) | 88 to 100 % | 654 s (1) |

On those runs the Xeon 8370C ran every file of over 150 s within 8 % of the EPYC 7763's time, 3 %
slower at the median, not the 15 % that #2376 read, so the 7763 stands for both below.

**Why five parts cannot hold it.** Each spec file's time in its worker (the first case's start to
the last case's end, from the list reporter's lines, as #2376 read them), at the slowest reading on
either CPU, sums to about 7 800 s. Fifteen workers average 520 s of that, 72 %, and the best five
lists a search found had every part at 538 to 549 s (75 to 76 %) at those times, with 24 files
moved and nothing to spare for a file that grows. Eighteen workers average 433 s.

**What decides a part's time is when its long file starts, and what runs beside it.**

- Playwright takes the files in path order, each to the first of three workers to come free. That
  queue, simulated from each job's own per-file times, came within 4 % of all 170 jobs' spans and
  within 20 s of every file's start. In the old lists the long file often sorted late:
  `browser-5`'s `rideview` started at about 275 s on the 7763, behind `ride-chrome`,
  `ride-hud-group`, `ride-laps`, `ride-workout` and `ride`; `browser-2`'s `pre-ride` at about 215 s;
  `browser-3`'s `list-detail` at about 170 s; and `browser-1`'s `ride-room` when `open-world`
  ended, which was 21 s until the morning of 2026-12-24 and 72 s after. **So in each new list at
  most two files of more than a few seconds sort before its longest.**
- A file's time is not its own (§"Browser shard 4's headroom — #3544"), and the gain is largest
  when a file runs alone. `rideview` took 375 to 391 s on the 7763 in the old `browser-5`, where
  its last 200 s ran with the other two workers idle, and 513 s beside `shell`, `ride`,
  `street-map` and `sidecamera` (below), where only its last 100 s did. `ride-room` took 470 to
  526 s on the 7763 in the old `browser-1` with three workers busy to the end, and 436 s in the new
  one, whose other two workers are done at about 380 s. **So `browser-1` and `browser-5` are each
  one long file and two workers that finish well before it, on purpose**: they are not the parts
  with room for a new file.

**The lists.** Seventeen of the 79 spec files moved; the rest stay where they were.

| Script | Job | Spec files | Cases | Longest files (s on the 7763, readings below) | Came from another part |
|---|---|--:|--:|---|---|
| `test:browser:shard-1` | `browser-1` | 5 | 472 | `ride-room` 436, `controls-first` 368, `ride-targets` 209 | none (`open-world` and `ride-conditions` left) |
| `test:browser:shard-2` | `browser-2` | 16 | 379 | `ride-hud-group` 265, `ride-laps` 264, `ride-notices` 167, `delivery` 166 | `ride-chrome`, `ride-hud-group`, `ride-laps` (5) |
| `test:browser:shard-3` | `browser-3` | 26, then the `game` run | 497 | `links` 216, `shell-demo` 169, `corridor` 134, `controls` 123 | `links`, `look`, `zones` (2), `open-world` (1), `sidecamera` (4) |
| `test:browser:shard-4` | `browser-4` | 16 | 587 | `list-detail` 417, `ride-hud-panels` 284, `ride-hud-layout` 280 | `list-detail` (3) |
| `test:browser:shard-5` | `browser-5` | 9 | 967 | `rideview` 469, `shell` 340, `ride` 253 | `shell` (4) |
| `test:browser:shard-6` | `browser-6` | 7 | 566 | `pre-ride` 309, `ride-workout` 304, `ride-conditions` 280 | `lap-race-hud`, `metric-numerals`, `pre-ride`, `ride-chooser`, `sections` (2), `ride-conditions` (1), `ride-workout` (5) |

The cases are 472 + 379 + 497 + 587 + 967 + 566 = 3 468. Counted again on 2026-12-24, `browser-3`
has 499 (#4736 added two, 3 470 in all) and `browser-4` has 590: 3 473. The demo's two specs are still in
`browser-3` with no spec that reaches the ride harness, and the `game` run still follows its part
(`nightly-split.test.ts` holds both, as before).

**The browser copy's spec is in `browser-4`** ([#5059](https://github.com/openzigs/onyourleft/issues/5059)):
`web-app`, fourteen cases, 30 s alone on a Mac, two builds of the app among it. It sorts last, so it
starts when a worker comes free. **Not read on a runner**: `browser-4` was at 69 % of its stop on the
EPYC 7763, and 45 to 75 s more in one of its three workers is an estimate.

**The map host's spec is in `browser-6`** ([#5060](https://github.com/openzigs/onyourleft/issues/5060)):
`map-host`, five cases, 15 s alone in one worker on a Mac. **Not read on a
runner.**

**The tutorial film's cases are two files, in two parts.** On an EPYC 7763, the `chromium` run of
`browser-6` took 426 to 450 s in six queue runs of 2026-12-27 and -28 without `tutorial` (#5009),
and 522 s in the one with it (run 52391478399), 106 s of that being its seven cases. `browser-2`
took 450 to 462 s in five runs. #5010's eleven cases are in a file of their own, `tutorial-cards`,
in `browser-2`. **An estimate, not a reading**: 115 to 145 s for them on that CPU, scaled from a
Mac, and so 520 to 575 s for the part, 72 to 80 % of its stop. All eighteen cases in either part
would take it further. On the faster runners `browser-2` took 294 to 408 s without them.

**Two lists were measured and dropped first**, each on the measuring branch described below:

| Lists | Run | What went wrong |
|---|---|---|
| the six above, but `list-detail` in `browser-5` beside `rideview`, and `shell`, `street-map` and `sidecamera` where they were | [51577719625](https://github.com/openzigs/onyourleft/actions/runs/51577719625) | no part of it drew a 7763 but `browser-6`. `browser-5` took 389 s on an EPYC 9V45, and `rideview` 372 s of it against 241 to 294 s on that CPU before, with `list-detail` (338 s) busy beside it nearly to its end: the same share more on a 7763 is past 500 s |
| `list-detail` to `browser-4` and `shell` to `browser-5`, with `street-map` and `sidecamera` | [51582021673](https://github.com/openzigs/onyourleft/actions/runs/51582021673) | `browser-5` **534 s on the EPYC 7763, 74 %**, and 499 s on a Xeon 8573C: `rideview` 513 and 480 s, alone only for its last 100 s on the 7763. `street-map` went back to `browser-4` and `sidecamera` to `browser-3` |

**Measured.** No pull request runs the browser parts (§"The full tests run in the merge queue —
#4676"), so the readings are from a branch, `measure/issue-4797`, deleted since, whose one extra
file was a workflow that ran on a push to it: on run 51577719625 it called all of `rules.yml`, so
those are the six jobs themselves, and on runs 51582021673 and [51586476744](https://github.com/openzigs/onyourleft/actions/runs/51586476744) it ran the six
jobs' own steps, command for command, as a matrix, six at a time. `browser-1`, `-2` and `-6` have
had the lists above since the first of those runs: their readings 1 to 3 are run 51582021673's and
reading 4 is run 51577719625's. `browser-3`, `-4` and `-5` are run 51586476744's four readings, on
the lists above. Each part's `chromium` run against its 720 s stop, as `near-stop-reporter.ts`
printed it; the `game` run after `browser-3`'s part against its 85 s:

| Reading | `browser-1` | `browser-2` | `browser-3` | `browser-4` | `browser-5` | `browser-6` | `game` run |
|---|--:|--:|--:|--:|--:|--:|--:|
| 1 | 414 s on a Xeon 8573C, 57 % | 308 s on a Xeon 6975P-C, 42 % | 456 s on the **EPYC 7763**, 63 % | 405 s on an EPYC 9V74, 56 % | 372 s on an EPYC 9V74, 51 % | 357 s on an EPYC 9V74, 49 % | 61 s |
| 2 | 444 s on the **EPYC 7763**, 61 % | 455 s on the **EPYC 7763**, 63 % | 434 s on a Xeon 8573C, 60 % | 352 s on an EPYC 9V45, 48 % | 434 s on an EPYC 9V74, 60 % | 326 s on a Xeon 6975P-C, 45 % | 59 s |
| 3 | 360 s on an EPYC 9V74, 50 % | 355 s on a Xeon 8573C, 49 % | 486 s on the **EPYC 7763**, 67 % | 497 s on the **EPYC 7763**, 69 % | 479 s on the **EPYC 7763**, 66 % | 359 s on an EPYC 9V74, 49 % | 63 s |
| 4 | 322 s on an EPYC 9V45, 44 % | 354 s on an EPYC 9V74, 49 % | 314 s on an EPYC 9V45, 43 % | 497 s on the **EPYC 7763**, 69 % | 491 s on the **EPYC 7763**, 68 % | 440 s on the **EPYC 7763**, 61 % | 36 s |

**Every part was read on the EPYC 7763 at least once, and the slowest is 497 s, 69 %**
(`browser-4`, twice). On that CPU: `browser-1` 444 s (522 to 564 s before), `browser-2` 455 s
(552 to 612), `browser-3` 456 and 486 s (486 to 510), `browser-4` 497 s twice (480 to 504),
`browser-5` 479 and 491 s (636 to 720), `browser-6` 440 s. All 36 jobs of the three runs that ran
a browser part were green. ⚠️ No reading landed on a Xeon 8370C; see "Before" for how it compares.
⚠️ The `game` run took 61 and 63 s of its 85 s on the 7763, 71 and 74 %: this change does not
touch it, and it was the run nearest its stop until §"The game run's headroom — #4808".

**This was the table `nightly-split.test.ts` read for the six parts** (since #5305 it reads the one
in §"Seven browser shards — #5305"): the whole job's
seconds (`browser-N`, held five minutes inside the job's stop), the latest the gate's step started
(`Gate starts`), and the `chromium` run's seconds (`browser-N chromium`, held inside 80 % of 720 s,
576 s).

| Reading | Gate starts | `browser-1` on | browser-1 | browser-1 chromium | `browser-2` on | browser-2 | browser-2 chromium | `browser-3` on | browser-3 | browser-3 chromium | `browser-4` on | browser-4 | browser-4 chromium | `browser-5` on | browser-5 | browser-5 chromium | `browser-6` on | browser-6 | browser-6 chromium |
|---|--:|---|--:|--:|---|--:|--:|---|--:|--:|---|--:|--:|---|--:|--:|---|--:|--:|
| 1 | 28 | Xeon 8573C | 457 | 414 | Xeon 6975P-C | 346 | 308 | **EPYC 7763** | 558 | 456 | EPYC 9V74 | 444 | 405 | EPYC 9V74 | 413 | 372 | EPYC 9V74 | 395 | 357 |
| 2 | 27 | **EPYC 7763** | 482 | 444 | **EPYC 7763** | 498 | 455 | Xeon 8573C | 534 | 434 | EPYC 9V45 | 383 | 352 | EPYC 9V74 | 472 | 434 | Xeon 6975P-C | 359 | 326 |
| 3 | 33 | EPYC 9V74 | 408 | 360 | Xeon 8573C | 393 | 355 | **EPYC 7763** | 589 | 486 | **EPYC 7763** | 536 | 497 | **EPYC 7763** | 520 | 479 | EPYC 9V74 | 398 | 359 |
| 4 | 28 | EPYC 9V45 | 358 | 322 | EPYC 9V74 | 395 | 354 | EPYC 9V45 | 382 | 314 | **EPYC 7763** | 542 | 497 | **EPYC 7763** | 530 | 491 | **EPYC 7763** | 477 | 440 |

**A run says how near its stop it came.** `apps/web/browser/near-stop-reporter.ts` is a reporter
of every run the config makes, beside `list` and `not-run-reporter.ts`. Each run with a stop ends
with one line, `The chromium run took 497 s of its 720 s stop, 69 % — #4797.`, and from 80 % (576 s
of a part's 720 s, 68 s of the game run's 85 s) it also files one `::warning` annotation on
Actions, which the run's summary page shows while the run is still green. It never fails a run:
the stop does that, and `not-run-reporter.ts` names what it cut off. The old `browser-5` would have
warned on each of the ten EPYC 7763s it drew in the runs read above, nine of them green.

#### Seven browser shards — #5305

⚠️ **The browser gate is seven jobs since [#5305](https://github.com/openzigs/onyourleft/issues/5305),
`browser-1` to `browser-7`, and a reviewer who remembers six, or the lists of §"Six browser shards —
#4797", is reading the old file.** On 2027-01-02 `browser-6`'s `chromium` run reached its 720 s stop
on a Xeon 8370C with 685 cases passed, 57 not run and none failed (merge-queue run
[53229161659](https://github.com/openzigs/onyourleft/actions/runs/53229161659)), and put the pull request that added 30 cases to
`rider-preview` out of the queue. **No stop moved**, and nothing left the gate, moved to nightly, is
skipped or is retried. `playwright test --list --project chromium` over each script's file filters
gives the same 3 725 titles before and after, compared sorted without the file's name (53 are in a
new file), and they are the whole `chromium` project. (`main`, merged in after the readings below,
adds one to `admin-passkeys` in `browser-3`: 507 there, 3 726 in all.)

**Before**, each part's `chromium` run on the two slowest CPUs, over 22 merge-queue runs from
53200932083 to 53230994622 (132 jobs):

| Part | On an EPYC 7763 | Of its 720 s | On a Xeon 8370C |
|---|--:|--:|--:|
| `browser-1` | 437 to 448 s (5 runs) | 61 to 62 % | 462 s (1 run) |
| `browser-2` | 536 to 571 s (4) | 74 to 79 % | 589 s (1) |
| `browser-3` | 484 to 492 s (4) | 67 to 68 % | none drawn |
| `browser-4` | 585 to 609 s (4) | 81 to 85 % | none drawn |
| `browser-5` | 485 to 512 s (3) | 67 to 71 % | 540 s (1) |
| `browser-6` | 671 to 697 s (3) | 93 to 97 % | 679 and 720 s (2) |

So three of the six were past 80 % on a slow CPU, and dividing one file could not mend it. #4797's
queue simulation, from each job's own per-file times, came within 13 s of all 132 jobs' readings.

**The lists.** Six whole files moved and `rider-preview` is two files; `browser-1`, `-3` and `-5`
are as they were.

| Script | Job | Spec files | Cases | Longest files (s on the EPYC 7763, slowest reading below) | What changed |
|---|---|--:|--:|---|---|
| `test:browser:shard-1` | `browser-1` | 5 | 475 | `ride-room` 441, `controls-first` 381, `ride-targets` 211 | nothing |
| `test:browser:shard-2` | `browser-2` | 16 | 382 | `ride-laps` 291, `ride-hud-group` 276, `ride-notices` 175, `delivery` 174 | `tutorial-cards` left |
| `test:browser:shard-3` | `browser-3` | 26, then the `game` run | 506 | `links` 207, `shell-demo` 149, `corridor` 130, `controls` 125 | nothing |
| `test:browser:shard-4` | `browser-4` | 17 | 467 | `list-detail` 437, `ride-hud-panels` 317, `street-map` 142 | `ride-hud-layout` left |
| `test:browser:shard-5` | `browser-5` | 9 | 988 | `rideview` 489, `shell` 345, `ride` 261 | nothing |
| `test:browser:shard-6` | `browser-6` | 9 | 536 | `pre-ride` 426, `ride-hud-layout` 364, `rider-preview` 330 | `ride-hud-layout` came (4); the files of `browser-7` but `tutorial-cards` left |
| `test:browser:shard-7` | `browser-7` | 6 | 371 | `ride-workout` 336, `ride-conditions` 307, `rider-preview-loading` 270 | `ride-conditions`, `ride-upright-tablet`, `ride-workout`, `tutorial`, `rider-preview-loading` (6), `tutorial-cards` (2) |

**The file that is two.** `rider-preview` was 82 cases in one worker. It is divided by section with
nothing changed inside a case, #1414's way: the page while the picture is on its way (53 cases) is
`rider-preview-loading.browser.spec.ts`, the rest (29) stays, and what both read is
`browser/rider-preview-page.ts`.

**One list was measured and dropped first**: `rider-preview` whole in `browser-7`, beside
`ride-conditions`, `ride-hud-layout`, `tutorial` and `tutorial-cards`. `browser-7` took **602 and
577 s on the EPYC 7763**, with `rider-preview` 593 s of the first in its one worker. The queue's
logs had put it at 510 s at most: a file's time is not its own, and here it ran beside two long
ride files from its first second. No list could have brought that part inside 576 s, which is why
the file was divided.

**Measured** on a branch, `measure/issue-5305-browser-7`, deleted since, whose one extra file was a
workflow that ran on a push to it: the parts' own steps, command for command, as a matrix, at most
eight at a time. `browser-1` to `-5` are run [53234083665](https://github.com/openzigs/onyourleft/actions/runs/53234083665)'s four readings;
`browser-6` and `-7` are run [53237000005](https://github.com/openzigs/onyourleft/actions/runs/53237000005)'s ten, on the lists above. Each part's `chromium` run, as
`near-stop-reporter.ts` printed it; the `game` run is after `browser-3`'s part, against its 85 s:

| Reading | `browser-1` | `browser-2` | `browser-3` | `browser-4` | `browser-5` | `browser-6` | `browser-7` | `game` run |
|---|--:|--:|--:|--:|--:|--:|--:|--:|
| 1 | 381 s, EPYC 9V74 | 350 s, EPYC 9V74 | 438 s, Xeon 8573C | 506 s, **EPYC 7763** | 488 s, Xeon 8573C | 524 s, **EPYC 7763** | 485 s, **EPYC 7763** | 41 s |
| 2 | 351 s, EPYC 9V74 | 488 s, **EPYC 7763** | 364 s, Xeon 6973P-C | 521 s, **EPYC 7763** | 490 s, **EPYC 7763** | 398 s, EPYC 9V74 | 339 s, Xeon 6975P-C | 32 s |
| 3 | 324 s, Xeon 6975P-C | 328 s, EPYC 9V45 | 348 s, EPYC 9V45 | 459 s, Xeon 8573C | 496 s, **EPYC 7763** | 504 s, **EPYC 7763** | 480 s, **EPYC 7763** | 27 s |
| 4 | 389 s, EPYC 9V45 | 427 s, Xeon 8573C | 402 s, EPYC 9V74 | 394 s, EPYC 9V74 | 381 s, EPYC 9V74 | 506 s, **EPYC 7763** | 514 s, **EPYC 7763** | 36 s |
| 5 | | | | | | 502 s, **EPYC 7763** | 388 s, EPYC 9V74 | |
| 6 | | | | | | 365 s, EPYC 9V45 | 380 s, EPYC 9V74 | |
| 7 | | | | | | 337 s, Xeon 6975P-C | 345 s, Xeon 6975P-C | |
| 8 | | | | | | 468 s, Xeon 8573C | 380 s, EPYC 9V74 | |
| 9 | | | | | | 455 s, Xeon 8573C | 345 s, Xeon 6975P-C | |
| 10 | | | | | | 356 s, EPYC 9V45 | 345 s, Xeon 6975P-C | |

**On the EPYC 7763 the slowest reading of a part this changed is 524 s, 73 %** (`browser-6`):
`browser-2` 488 s (536 to 571 before), `browser-4` 506 and 521 s (585 to 609), `browser-6` 502 to
524 s (671 to 697), `browser-7` 480 to 514 s. `browser-1` and `-3` drew none there; their lists did
not change, and the queue's readings above stand for them. ⚠️ **No reading landed on a Xeon 8370C.**
In "Before" it was at most 6 % slower than the slowest EPYC 7763 of the same part, which would be
about 555 s for `browser-6`: an estimate. All 48 jobs of the two runs were green.

**This is the table `nightly-split.test.ts` reads for the browser parts**: the whole job's
seconds (`browser-N`, held five minutes inside the job's stop), the latest the gate's step started
(`Gate starts`), and the `chromium` run's seconds (`browser-N chromium`, held inside 80 % of 720 s,
576 s). Each part has its four slowest readings, except that `browser-1`, `-3` and `-5`, whose lists
did not change, have the merge queue's two slowest on those two CPUs (runs 53220554454 and
53229454561, 53230994622 and 53217730369, 53224407512 and 53230548681) and the two slowest above. A
row added here moves every bound, a cell that is not a whole number fails the test, and a part with
no column fails it too.

<!-- browser-measurements:start -->
| Reading | Gate starts | `browser-1` on | browser-1 | browser-1 chromium | `browser-2` on | browser-2 | browser-2 chromium | `browser-3` on | browser-3 | browser-3 chromium | `browser-4` on | browser-4 | browser-4 chromium | `browser-5` on | browser-5 | browser-5 chromium | `browser-6` on | browser-6 | browser-6 chromium | `browser-7` on | browser-7 | browser-7 chromium |
|---|--:|---|--:|--:|---|--:|--:|---|--:|--:|---|--:|--:|---|--:|--:|---|--:|--:|---|--:|--:|
| 1 | 32 | Xeon 8370C | 503 | 462 | EPYC 9V74 | 391 | 350 | **EPYC 7763** | 581 | 492 | **EPYC 7763** | 552 | 506 | Xeon 8370C | 582 | 540 | **EPYC 7763** | 574 | 524 | **EPYC 7763** | 556 | 514 |
| 2 | 33 | **EPYC 7763** | 497 | 448 | **EPYC 7763** | 529 | 488 | **EPYC 7763** | 572 | 487 | **EPYC 7763** | 566 | 521 | **EPYC 7763** | 550 | 512 | **EPYC 7763** | 548 | 506 | **EPYC 7763** | 524 | 485 |
| 3 | 29 | EPYC 9V45 | 428 | 389 | EPYC 9V45 | 363 | 328 | Xeon 8573C | 521 | 438 | Xeon 8573C | 504 | 459 | **EPYC 7763** | 536 | 496 | **EPYC 7763** | 545 | 504 | **EPYC 7763** | 519 | 480 |
| 4 | 33 | EPYC 9V74 | 431 | 381 | Xeon 8573C | 474 | 427 | EPYC 9V74 | 486 | 402 | EPYC 9V74 | 431 | 394 | **EPYC 7763** | 531 | 490 | **EPYC 7763** | 544 | 502 | EPYC 9V74 | 425 | 388 |
<!-- browser-measurements:end -->

⚠️ **A NEW spec file goes into `browser-2`, `-3`, `-4`, `-6` or `-7`: the one whose slowest
`chromium` cell above is smallest**, in the same pull request, or `nightly-split.test.ts` is red.
Never a spec that reaches the ride harness into `browser-3`, and not into `browser-1` or
`browser-5`, each one long file and two workers that finish well before it, on purpose (§"Six
browser shards — #4797"). ⚠️ **Every part is at 64 to 75 % on a slow CPU, so there is no part with room for a
long file**: a spec of more than about a minute there is a reason to add an eighth part, not
to draw seven lists again.

⚠️ **When a run warns, or a row brings a part past 576 s**, what to do depends on which run it is.
**The `game` run** is one spec file whose cases take milliseconds, so there is nothing to draw
again: its time is its two page loads. The log has a `harness phase:` line for each part of each
load; make the longest cheaper (§"The game run's headroom — #4808"). **A `nightly` part**: if a case
failed, start there, because one failed case can pay for its file's page loads again (§"The game spec
alone in its shard — #4701"). If none did, shard 1 is the game spec alone, so make its longest
`harness phase:` cheaper; from any other part move a describe to the part with the fewest loads, or
add a part (§"Four nightly browser shards — #1698"). **A `chromium` run**: read each
file's time in its worker from that run's log and draw the lists again the same way, by measuring. If one file is the floor,
divide it by section with nothing changed inside a case (#1414's way): `ride-room` at §"a race's
voice button on its line — #875", as §"Five browser shards — #2376" sets out, and `rideview`,
which is 498 cases in one worker, are the two longest. Or add an eighth part: a script, a job
copied from `browser-7`, the job in `needs:` and in `SKIP_ALLOWED`, and its columns here. Not a
longer stop.

#### The game run's headroom — #4808

⚠️ **The `game` run takes 43 s of its 85 s on the EPYC 7763, 50 %, since
[#4808](https://github.com/openzigs/onyourleft/issues/4808), and a reviewer who remembers 61 to 63 s
is reading the old file.** On a Xeon 8370C it had taken 1.1, 1.1 and 1.2 minutes (merge-queue runs
51556032240, 51574061373 and 51587392118), at least 69 s of the 85 in the last, 81 %. **The stop did
not move, and the 74 cases and what they assert are the same.**

**Where the time went.** Nearly all of it is the two loads of `game.html`, by their own
`harness phase:` lines; the 74 cases together are under a second. On those runs the plain load took
33 to 34 s and `?shadow-map` 30 to 31 s on the 8370C, against 30 and 27 s on the 7763. Two things in
them were drawn for nobody:

- **Frames no pixel of which is read**: the two sweeps of 95 frames on each load, which are read for
  how many frames they drew and what those allocated, and the probes that count indices and draw
  calls. They are drawn at a sixteenth of the pixels now (`game-harness.ts` §`atASixteenth`,
  §`COUNTED_SIZE`), as #4736 did for the realistic loads.
- **Samples of means that are published and never bounded**: the water's and the settlement's at 60
  frames a mean, the shadow map's and the presence check's at 30. They take 15
  (§`PUBLISHED_MEAN_FRAMES`). The shading's keeps its 30, which its case asserts.

**Measured** on a branch, `measure/issue-4808`, deleted since, whose one extra file was a workflow
that ran the `game` project over the old harness and the new one in turn on the same machine
(run [51632417554](https://github.com/openzigs/onyourleft/actions/runs/51632417554)). "Warm" is a run
after another, as in `browser-3`, where it follows that part's `chromium` run; "cold" is the first
browser run of the job:

| Machine | Jobs | Before, warm | After, warm | After, cold |
|---|--:|--:|--:|--:|
| Xeon 8370C | 2 | 67 to 68 s, 78 to 80 % | 46 s, 53 to 54 % | 51 s, 59 to 60 % |
| **EPYC 7763** | 4 | 60 to 62 s, 70 to 73 % | 42 to 43 s, 49 to 50 % | 48 to 50 s, 56 to 58 % |
| EPYC 9V74 | 9 | 48 to 71 s, 56 to 83 % | 34 to 49 s, 39 to 57 % | 37 to 56 s, 44 to 65 % |
| Xeon 8573C | 3 | 58 to 60 s, 67 to 70 % | 41 to 42 s, 48 to 49 % | 46 to 47 s, 53 to 55 % |
| Xeon 6973P-C, 6975P-C | 4 | 43 to 46 s, 50 to 53 % | 31 to 33 s, 36 to 38 % | 35 to 37 s, 41 to 43 % |
| EPYC 9V45 | 6 | 35 to 44 s, 40 to 51 % | 25 to 31 s, 29 to 36 % | 29 to 35 s, 33 to 41 % |

All 28 jobs' 112 runs were green (the run's two attempts, 14 jobs each). ⚠️ The slowest machine of
all was one of the nine EPYC 9V74s, not a Xeon 8370C: 71 s before, 83 %, where the others of its kind
took 48 to 59. So a machine's name does not bound its time.

⚠️ **A probe added to `game.html` is paid for here.** Draw what nothing reads at `COUNTED_SIZE`,
take a mean nothing bounds with `publishedMean` and hold its `timedFrames` in the case, and give the
phase its own `phaseEnds` line.
