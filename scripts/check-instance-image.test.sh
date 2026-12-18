#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Tests for scripts/check-instance-image.sh -- #841.
#
# Each case copies the checker into a throwaway git repository beside a
# Dockerfile, and runs it with a fake `docker`, `curl` and `sleep` first on
# PATH -- the way check-third-party-notices.test.sh substitutes `pnpm`. The
# checker has no test-only seam: it finds the fakes exactly as it finds the
# real tools, so every rule under test is the committed one. No Docker is
# needed, and nothing waits: the fake `sleep` returns at once, so the 30 s
# health deadline costs nothing.
#
# The fake `docker` answers from files a case writes under ${tmp}/fake/, and
# appends every call it receives to ${tmp}/fake/calls, so a case can say what
# the checker ASKED as well as what it concluded.
#
# #3778: the fake `docker buildx build` writes the --metadata-file a real one
# does. Left alone it is a faithful build's: provenance whose materials are
# exactly the ghcr.io/openzigs/dhi/ references in the Dockerfile it was given.
# A case that writes ${tmp}/fake/metadata gets that file instead, and the real
# scripts/check-build-provenance.sh and mirror-dhi-image.sh read it (IMG012).
#
# Needs only bash, coreutils and git, so it could run on a bare clone; it is
# not in `check:repo` because the checker it tests is not either.
#
# Run: bash scripts/check-instance-image.test.sh

set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CHECK="${SCRIPT_DIR}/check-instance-image.sh"

pass=0
fail=0
tmp=""
out=""
code=0
commit=""

cleanup() { [ -n "${tmp}" ] && rm -rf "${tmp}"; }
trap cleanup EXIT

ok() { pass=$((pass + 1)); printf 'ok   %s\n' "$1"; }
bad() {
  fail=$((fail + 1))
  printf 'FAIL %s\n' "$1"
  printf '%s\n' "${out}" | sed 's/^/     | /'
}

# #1231, #3778: the base image is a Docker Hardened Image on the project's
# GHCR mirror, ghcr.io/openzigs/dhi/, so the fixture's is too. HUB is the same
# name and digest anywhere else, which IMG008 refuses.
DIGEST='sha256:0e0ff40c39bc087845bfb27465a0df4ea419520094bc35842ff83dd8cbe6f9b6'
PINNED="ghcr.io/openzigs/dhi/node:26.14.0-debian13@${DIGEST}"
HUB="node:26.14.0-debian13@${DIGEST}"

# new_fixture -- a repository holding the checker and a Dockerfile, and fakes
# that, left alone, answer the way a healthy image does.
new_fixture() {
  cleanup
  tmp="$(mktemp -d)"
  mkdir -p "${tmp}/repo/scripts" "${tmp}/repo/apps/instance" "${tmp}/bin" "${tmp}/fake"
  cp "${CHECK}" "${tmp}/repo/scripts/check-instance-image.sh"
  cp "${SCRIPT_DIR}/check-image-layers.sh" "${tmp}/repo/scripts/check-image-layers.sh"
  cp "${SCRIPT_DIR}/check-build-provenance.sh" "${tmp}/repo/scripts/check-build-provenance.sh"
  cp "${SCRIPT_DIR}/mirror-dhi-image.sh" "${tmp}/repo/scripts/mirror-dhi-image.sh"
  printf 'FROM %s\nCMD ["node", "src/main.ts"]\n' "${PINNED}" > "${tmp}/repo/apps/instance/Dockerfile"
  git -C "${tmp}/repo" init --quiet
  git -C "${tmp}/repo" add -A
  git -C "${tmp}/repo" -c user.name=t -c user.email=t@example.invalid commit --quiet -m fixture
  commit="$(git -C "${tmp}/repo" rev-parse HEAD)"

  # The image's HEALTHCHECK as `docker inspect` renders it: every argument
  # after the first ("CMD"), one per line.
  printf 'node\n-e\nfetch('"'"'http://127.0.0.1:8787/health'"'"').then(() => process.exit(0))\n' \
    > "${tmp}/fake/healthcheck"
  printf '0\n' > "${tmp}/fake/image-present"  # 0: not held locally, so it is pulled
  printf '0\n' > "${tmp}/fake/pull"
  printf '0\n' > "${tmp}/fake/build"
  printf '0\n' > "${tmp}/fake/run"
  printf '0\n' > "${tmp}/fake/migrate"
  printf '{"status":"ready","checks":{}}' > "${tmp}/fake/ready"
  printf '1\n' > "${tmp}/fake/healthy-after"   # the probe answers on this attempt; 0 = never
  printf 'true\n' > "${tmp}/fake/running"
  printf '0\n' > "${tmp}/fake/curl"
  printf '{"url":"https://github.com/openzigs/onyourleft/tree/%s"}' "${commit}" > "${tmp}/fake/source"
  : > "${tmp}/fake/calls"
  printf '0\n' > "${tmp}/fake/exec-count"
  # #3776: the user the image runs as, as `docker inspect` renders .Config.User.
  printf 'node\n' > "${tmp}/fake/user"
  # #2786: what `docker save` prints, in its shape -- one layer of ordinary
  # files and a config with no secret in it. image_with puts a path in it.
  image_with srv/apps/instance/src/main.ts

  cat > "${tmp}/bin/docker" <<'FAKE'
#!/usr/bin/env bash
fake="${OYL_FAKE_DIR}"
printf 'docker %s\n' "$*" >> "${fake}/calls"
case "$1" in
  image)
    case "$2" in
      inspect) [ "$(cat "${fake}/image-present")" = 1 ] ;;
      rm) exit 0 ;;
    esac ;;
  pull) exit "$(cat "${fake}/pull")" ;;
  buildx)
    [ "$2" = build ] || exit 99
    printf 'env BUILDX_METADATA_PROVENANCE=%s\n' "${BUILDX_METADATA_PROVENANCE:-}" >> "${fake}/calls"
    code="$(cat "${fake}/build")"
    [ "${code}" = 0 ] || exit "${code}"
    shift 2
    dockerfile='' metadata=''
    while [ "$#" -gt 0 ]; do
      case "$1" in
        -f) dockerfile="$2"; shift ;;
        --metadata-file) metadata="$2"; shift ;;
      esac
      shift
    done
    [ -n "${metadata}" ] || exit 0
    if [ -f "${fake}/metadata" ]; then
      cp "${fake}/metadata" "${metadata}"
    else
      grep -ohE 'ghcr\.io/openzigs/dhi/[a-z0-9._-]+:[A-Za-z0-9._-]+@sha256:[0-9a-f]{64}' "${dockerfile}" | sort -u |
        sed -E 's#^ghcr\.io/openzigs/dhi/([^:]+):([^@]+)@sha256:(.*)$#{"uri":"pkg:docker/ghcr.io/openzigs/dhi/\1@\2?digest=sha256:\3\&platform=linux%2Famd64","digest":{"sha256":"\3"}}#' |
        jq -s '{"buildx.build.provenance": {"buildType": "https://mobyproject.org/buildkit@v1", "materials": .}}' > "${metadata}"
    fi
    exit 0 ;;
  save) cat "${fake}/image.tar" ;;
  volume) exit 0 ;;
  run)
    case "$*" in
      *' migrate'*) exit "$(cat "${fake}/migrate")" ;;
    esac
    code="$(cat "${fake}/run")"
    [ "${code}" = 0 ] && : > "${fake}/started"
    exit "${code}" ;;
  inspect)
    case "$*" in
      *Healthcheck*) cat "${fake}/healthcheck" ;;
      *Config.User*) cat "${fake}/user" ;;
      *State.Running*) cat "${fake}/running" ;;
      *) [ -f "${fake}/started" ] ;;
    esac ;;
  exec)
    count=$(( $(cat "${fake}/exec-count") + 1 ))
    printf '%s\n' "${count}" > "${fake}/exec-count"
    after="$(cat "${fake}/healthy-after")"
    [ "${after}" != 0 ] && [ "${count}" -ge "${after}" ] ;;
  port) printf '127.0.0.1:49999\n' ;;
  logs) printf 'the container log line\n' ;;
  rm) exit 0 ;;
  *) printf 'fake docker: unexpected %s\n' "$*" >&2; exit 99 ;;
esac
FAKE
  cat > "${tmp}/bin/curl" <<'FAKE'
#!/usr/bin/env bash
printf 'curl %s\n' "$*" >> "${OYL_FAKE_DIR}/calls"
code="$(cat "${OYL_FAKE_DIR}/curl")"
if [ "${code}" = 0 ]; then
  case "$*" in
    */ready*) cat "${OYL_FAKE_DIR}/ready" ;;
    *) cat "${OYL_FAKE_DIR}/source" ;;
  esac
fi
exit "${code}"
FAKE
  printf '#!/usr/bin/env bash\nexit 0\n' > "${tmp}/bin/sleep"
  chmod +x "${tmp}/bin/docker" "${tmp}/bin/curl" "${tmp}/bin/sleep"
}

set_fake() { printf '%s\n' "$2" > "${tmp}/fake/$1"; }

# image_with PATH... -- the archive the fake `docker save` prints holds these files.
image_with() {
  local image="${tmp}/fake/image"
  rm -rf "${image}" && mkdir -p "${image}/layer" "${image}/archive/blobs/sha256"
  for path in "$@"; do
    mkdir -p "$(dirname "${image}/layer/${path}")" && printf 'x\n' > "${image}/layer/${path}"
  done
  tar -cf "${image}/archive/blobs/sha256/layer" -C "${image}/layer" .
  # The layer's diff_id, which check-image-layers.sh compares with its bytes.
  local diff_id
  diff_id="$(python3 -c 'import hashlib, sys; print(hashlib.sha256(open(sys.argv[1], "rb").read()).hexdigest())' \
    "${image}/archive/blobs/sha256/layer")"
  printf '{"config":{"Env":["NODE_ENV=production"]},"rootfs":{"type":"layers","diff_ids":["sha256:%s"]}}' "${diff_id}" \
    > "${image}/archive/blobs/sha256/config"
  printf '[{"Config":"blobs/sha256/config","Layers":["blobs/sha256/layer"]}]' > "${image}/archive/manifest.json"
  tar -cf "${tmp}/fake/image.tar" -C "${image}/archive" .
}

run_check() {
  out="$(OYL_FAKE_DIR="${tmp}/fake" PATH="${tmp}/bin:${PATH}" bash "${tmp}/repo/scripts/check-instance-image.sh" 2>&1)"
  code=$?
}

assert_exit() {
  if [ "${code}" -eq "$2" ]; then ok "$1"; else bad "$1 (exit ${code}, wanted $2)"; fi
}
assert_says() {
  if grep -qF -- "$2" <<< "${out}"; then ok "$1"; else bad "$1 (no '$2')"; fi
}
assert_asked() {
  if grep -qF -- "$2" "${tmp}/fake/calls"; then ok "$1"; else bad "$1 (never asked '$2')"; fi
}
assert_not_asked() {
  if grep -qF -- "$2" "${tmp}/fake/calls"; then bad "$1 (asked '$2')"; else ok "$1"; fi
}

# --- Green, and what it asked on the way -----------------------------------------

new_fixture
run_check
assert_exit 'a healthy image that names its commit passes' 0
assert_says 'and says which commit' "/source names ${commit}"
assert_asked 'builds with the commit the tree is at' "--build-arg OYL_INSTANCE_COMMIT=${commit}"
assert_asked 'builds with buildx, writing a metadata file (#3778)' 'docker buildx build --quiet --load --metadata-file '
assert_asked 'with the full provenance in it (#3778)' 'env BUILDX_METADATA_PROVENANCE=max'
assert_asked 'from the repository root, with the instance'"'"'s Dockerfile (#780)' \
  "-f ${tmp}/repo/apps/instance/Dockerfile -t onyourleft-instance:check-"
assert_asked 'runs the migrate step in the image on the volume, before the server' \
  'node src/operator/cli.ts migrate'
assert_asked 'asks /ready through the published port' 'http://127.0.0.1:49999/ready'
assert_asked 'removes the volume' 'docker volume rm -f onyourleft-instance-check-'
assert_asked 'pulls the base image it read out of the Dockerfile' "docker pull --quiet ${PINNED}"
assert_asked 'runs the image'"'"'s OWN healthcheck, not a probe of its own' \
  "docker exec onyourleft-instance-check-"
execs="$(grep -F 'docker exec' "${tmp}/fake/calls")"
if grep -qF "node -e fetch('http://127.0.0.1:8787/health')" <<< "${execs}"; then
  ok 'the probe is the HEALTHCHECK command, argument for argument'
else
  bad 'the probe is the HEALTHCHECK command, argument for argument'
fi
assert_asked 'asks /source through the published port' 'http://127.0.0.1:49999/source'
assert_asked 'removes the container' 'docker rm -f onyourleft-instance-check-'
assert_asked 'removes the image' 'docker image rm -f onyourleft-instance:check-'

new_fixture
set_fake image-present 1
run_check
assert_exit 'a base image already held passes' 0
assert_not_asked 'and is not pulled again, so a developer needs no network' 'docker pull'

new_fixture
set_fake healthy-after 5
run_check
assert_exit 'a container that becomes healthy on the fifth probe passes' 0

# --- IMG001 ------------------------------------------------------------------------

new_fixture
set_fake build 1
run_check
assert_exit 'an image that does not build fails' 1
assert_says 'as IMG001' 'IMG001 apps/instance/Dockerfile did not build.'
assert_asked 'and still removes what it made' 'docker image rm -f onyourleft-instance:check-'

# --- IMG012 (#3778; #3803's second review) ------------------------------------------
# BuildKit's provenance of the build, read by the real
# scripts/check-build-provenance.sh against the fixture's pins. Its own suite
# has the cases; these prove the image check runs it and stops on it.

material() {
  printf '{"uri":"pkg:docker/%s?digest=%s&platform=linux%%2Famd64","digest":{"sha256":"%s"}}' \
    "$1" "${DIGEST}" "${DIGEST#sha256:}"
}

new_fixture
printf '{"buildx.build.provenance":{"materials":[%s,%s]}}' \
  "$(material ghcr.io/openzigs/dhi/node@26.14.0-debian13)" "$(material busybox@1)" > "${tmp}/fake/metadata"
run_check
assert_exit 'a build whose provenance names an image off the mirror fails' 1
assert_says 'as IMG012' 'IMG012 the build resolved an image that is not a verified Docker Hardened Image pin'
assert_says 'naming the image BuildKit resolved' "BPV003 the build resolved pkg:docker/busybox@1?digest=${DIGEST}"
assert_not_asked 'and nothing is run from the image' 'node src/operator/cli.ts migrate'

new_fixture
printf '{"containerimage.digest":"%s"}' "${DIGEST}" > "${tmp}/fake/metadata"
run_check
assert_exit 'a build with no provenance in its metadata fails' 1
assert_says 'as IMG012, unread' 'BPV001'

new_fixture
printf '{"buildx.build.provenance":{"materials":[%s]}}' \
  "$(material ghcr.io/openzigs/dhi/node@26.14.0-debian13)" > "${tmp}/fake/metadata"
run_check
assert_exit 'a build whose provenance names only the pinned base passes' 0
# #3729 (#3803's third review): what the provenance held is in the log.
assert_says 'and keeps the checker'"'"'s line for it in the log' \
  "check-build-provenance: resolved ${PINNED}, a verified pin"

# #3729: a base the Dockerfile names that the provenance leaves out fails.
new_fixture
printf 'FROM %s AS build\nFROM %s\nCMD ["node", "src/main.ts"]\n' "${PINNED}" \
  "ghcr.io/openzigs/dhi/node:26.14.0-debian13-dev@${DIGEST}" > "${tmp}/repo/apps/instance/Dockerfile"
printf '{"buildx.build.provenance":{"materials":[%s]}}' \
  "$(material ghcr.io/openzigs/dhi/node@26.14.0-debian13)" > "${tmp}/fake/metadata"
run_check
assert_exit 'a build whose provenance leaves out a base the Dockerfile names fails' 1
assert_says 'as IMG012, naming the base' \
  "IMG012 apps/instance/Dockerfile builds from ghcr.io/openzigs/dhi/node:26.14.0-debian13-dev@${DIGEST}, but the build's provenance does not name it"

# --- IMG009 (#2786) ---------------------------------------------------------------

new_fixture
image_with srv/apps/instance/src/main.ts srv/apps/instance/deploy/home/.env
run_check
assert_exit 'an image with a deploy'"'"'s .env in a layer fails' 1
assert_says 'as IMG009' 'IMG009 the image carries an env file'
assert_says 'with the path the layer check found' 'srv/apps/instance/deploy/home/.env'
assert_not_asked 'and runs nothing from it' 'node src/operator/cli.ts migrate'
assert_asked 'and still removes what it made' 'docker image rm -f onyourleft-instance:check-'

new_fixture
run_check
assert_asked 'a clean image is read layer by layer through docker save' 'docker save onyourleft-instance:check-'

# --- IMG002 ------------------------------------------------------------------------

new_fixture
set_fake run 1
run_check
assert_exit 'a container that does not start fails' 1
assert_says 'as IMG002' 'IMG002 the container did not start.'

new_fixture
printf 'curl\n-f\nhttp://127.0.0.1:8787/\n' > "${tmp}/fake/healthcheck"
run_check
assert_exit 'a HEALTHCHECK that does not ask /health fails' 1
assert_says 'as IMG002, naming what it asks' "IMG002 the image's HEALTHCHECK does not fetch /health: curl -f http://127.0.0.1:8787/"

new_fixture
: > "${tmp}/fake/healthcheck"
run_check
assert_exit 'an image with no HEALTHCHECK fails' 1
assert_says 'as IMG002, saying there is none' "IMG002 the image's HEALTHCHECK does not fetch /health: (none)"

new_fixture
set_fake healthy-after 0
run_check
assert_exit 'a container that never answers /health fails' 1
assert_says 'as IMG002, with the deadline' 'IMG002 /health did not answer inside the container within 30 s.'
if [ "$(cat "${tmp}/fake/exec-count")" = 30 ]; then ok 'after asking once a second for the whole deadline'; else bad "after asking once a second for the whole deadline (asked $(cat "${tmp}/fake/exec-count"))"; fi
assert_says 'and prints what the container said' 'the container log line'

new_fixture
set_fake healthy-after 0
set_fake running false
run_check
assert_exit 'a container that exits before /health answers fails' 1
assert_says 'as IMG002, at once' 'IMG002 the container exited before /health answered.'
if [ "$(cat "${tmp}/fake/exec-count")" = 1 ]; then ok 'without waiting out the deadline'; else bad 'without waiting out the deadline'; fi

# --- IMG003 ------------------------------------------------------------------------

new_fixture
set_fake curl 7
run_check
assert_exit '/source that does not answer fails' 1
assert_says 'as IMG003' 'IMG003 /source did not answer through the published port.'

new_fixture
printf '{"url":"https://github.com/openzigs/onyourleft/tree/main"}' > "${tmp}/fake/source"
run_check
assert_exit '/source naming main rather than the commit fails' 1
assert_says 'as IMG003, with the commit it wanted' "IMG003 /source does not name ${commit}"

new_fixture
printf '{"url":"https://github.com/someone-else/onyourleft/tree/%s"}' "${commit}" > "${tmp}/fake/source"
run_check
assert_exit '/source naming the commit in another repository fails' 1
assert_says 'as IMG003' 'IMG003 /source does not name'

# --- IMG004 ------------------------------------------------------------------------

new_fixture
set_fake pull 1
run_check
assert_exit 'a base image the mirror will not serve fails' 1
assert_says 'as IMG004, naming the image rather than the Dockerfile' "IMG004 the base image ${PINNED} could not be pulled"
assert_says 'and naming the registry it asked (#1231)' 'That is ghcr.io'
assert_says 'and saying it is not this tree' 'not a defect in apps/instance'
assert_not_asked 'without trying to build' 'docker build'

# --- IMG006 and IMG007 (#780, #791) ---------------------------------------------

new_fixture
set_fake migrate 1
run_check
assert_exit 'a migrate step that fails in the image fails' 1
assert_says 'as IMG006, naming the command' 'IMG006 the migrate step (node src/operator/cli.ts migrate) failed in the image.'
assert_not_asked 'and starts no server on an un-migrated volume' '--detach'

new_fixture
printf '{"status":"not_ready","checks":{"database":false}}' > "${tmp}/fake/ready"
run_check
assert_exit 'an image whose store did not open fails' 1
assert_says 'as IMG007, with what /ready said' 'IMG007 /ready is not ready: {"status":"not_ready"'

# --- IMG005 ------------------------------------------------------------------------

new_fixture
printf 'FROM node:24.21.0-bookworm-slim\n' > "${tmp}/repo/apps/instance/Dockerfile"
run_check
assert_exit 'a base image pinned by tag alone fails' 1
assert_says 'as IMG005, naming it' 'IMG005 apps/instance/Dockerfile'"'"'s base image is not pinned by digest: node:24.21.0-bookworm-slim'
assert_not_asked 'without pulling a mutable tag' 'docker pull'

# #864: a last line with no newline after it was never read.
new_fixture
printf 'FROM %s AS build\nFROM node:22' "${PINNED}" > "${tmp}/repo/apps/instance/Dockerfile"
run_check
assert_exit 'an unpinned final FROM with no newline after it fails' 1
assert_says 'as IMG005, naming it' 'not pinned by digest: node:22'

new_fixture
printf '# no base image\n' > "${tmp}/repo/apps/instance/Dockerfile"
run_check
assert_exit 'a Dockerfile with no FROM fails' 1
assert_says 'as IMG005, saying so' 'IMG005 apps/instance/Dockerfile'"'"'s base image is not pinned by digest: (no FROM line)'

# Every FROM, in every spelling Docker reads (#852). The check used to read the
# first line starting `FROM`, so each of these passed it.
OTHER='ghcr.io/openzigs/dhi/node:26.14.0-debian13-dev@sha256:1111111111111111111111111111111111111111111111111111111111111111'

new_fixture
printf 'FROM %s AS build\nFROM node:24-bookworm-slim\n' "${PINNED}" > "${tmp}/repo/apps/instance/Dockerfile"
run_check
assert_exit 'a second stage built from a tag fails' 1
assert_says 'as IMG005, naming the second base' 'not pinned by digest: node:24-bookworm-slim'

new_fixture
printf 'from node:24-bookworm-slim\n' > "${tmp}/repo/apps/instance/Dockerfile"
run_check
assert_exit 'a lowercase from with a tag fails' 1
assert_says 'as IMG005, naming it' 'not pinned by digest: node:24-bookworm-slim'

new_fixture
printf '  FROM --platform=linux/amd64 node:24-bookworm-slim AS run\n' > "${tmp}/repo/apps/instance/Dockerfile"
run_check
assert_exit 'an indented FROM with --platform and a tag fails' 1
assert_says 'as IMG005, naming the image rather than the option' 'not pinned by digest: node:24-bookworm-slim'

new_fixture
printf 'FROM node AS node\n' > "${tmp}/repo/apps/instance/Dockerfile"
run_check
assert_exit 'a stage named like its unpinned image fails' 1
assert_says 'as IMG005, reading the image and not the alias' 'not pinned by digest: node'

new_fixture
printf 'FROM\n' > "${tmp}/repo/apps/instance/Dockerfile"
run_check
assert_exit 'a FROM with no image fails' 1
assert_says 'as IMG005, saying so' 'not pinned by digest: (a FROM line with no image)'

new_fixture
# The literal $BUILDPLATFORM is the Dockerfile's, not this shell's.
# shellcheck disable=SC2016
printf 'FROM --platform=$BUILDPLATFORM %s AS Build\nfrom %s as test\nFROM build AS run\nFROM scratch\nFROM TEST\n' \
  "${PINNED}" "${OTHER}" > "${tmp}/repo/apps/instance/Dockerfile"
run_check
assert_exit 'every FROM pinned, with stage references and scratch, passes' 0
assert_asked 'pulls the first base' "docker pull --quiet ${PINNED}"
assert_asked 'and the second' "docker pull --quiet ${OTHER}"
assert_not_asked 'and not a stage by its name' 'docker pull --quiet build'
assert_not_asked 'nor scratch' 'docker pull --quiet scratch'

new_fixture
printf 'FROM scratch\n' > "${tmp}/repo/apps/instance/Dockerfile"
run_check
# #3778: the walk pulls nothing for it, and IMG012 then refuses it: with no
# pin listed, no image the build resolved can be a verified one, and the
# instance is never built from nothing (REL005 refuses scratch as well).
assert_not_asked 'a Dockerfile built only from scratch pulls nothing' 'docker pull'
assert_exit 'and fails, since nothing it builds from is a verified pin' 1
assert_says 'as IMG012' 'BPV002 no Docker Hardened Image pin was listed'

# --- IMG008 (#1231, #3778) ---------------------------------------------------------
# Every base image is a Docker Hardened Image pulled from the project's GHCR
# mirror, ghcr.io/openzigs/dhi/ (#3778): never from Docker Hub, whose pull limit
# and auth outages turned the required check red on 2026-10-09, and never from
# the Docker Hub copies once mirrored beside it (ghcr.io/openzigs/node). Pinned
# or not is IMG005's question, asked first.

for hub in "${HUB}" "docker.io/library/${HUB}" "index.docker.io/library/${HUB}" \
  "registry-1.docker.io/library/${HUB}" "ghcr.io/someone-else/${HUB}" \
  "ghcr.io/openzigs.example/${HUB}" "ghcr.io/openzigs${HUB}" \
  "ghcr.io/openzigs/${HUB}" "ghcr.io/openzigs/library/${HUB}" "ghcr.io/openzigs/dhi-${HUB}" \
  "ghcr.io/openzigs/dhi${HUB}" "ghcr.io/openzigs/DHI/${HUB}"; do
  new_fixture
  printf 'FROM %s\n' "${hub}" > "${tmp}/repo/apps/instance/Dockerfile"
  run_check
  assert_exit "a base image from outside the mirror fails: ${hub%%@*}" 1
  assert_says 'as IMG008, naming it' "IMG008 apps/instance/Dockerfile's base image is not from the project's mirror (ghcr.io/openzigs/dhi/): ${hub}"
  assert_not_asked 'without pulling it' 'docker pull'
done

new_fixture
printf 'FROM %s AS install\nFROM %s\n' "${PINNED}" "${HUB}" > "${tmp}/repo/apps/instance/Dockerfile"
run_check
assert_exit 'a second stage back on Docker Hub fails' 1
assert_says 'as IMG008, naming the second base' "from the project's mirror (ghcr.io/openzigs/dhi/): ${HUB}"

new_fixture
printf 'FROM --platform=linux/amd64 %s AS run\n' "${HUB}" > "${tmp}/repo/apps/instance/Dockerfile"
run_check
assert_exit 'a Docker Hub base behind an option fails' 1
assert_says 'as IMG008, naming the image rather than the option' "(ghcr.io/openzigs/dhi/): ${HUB}"

new_fixture
printf 'FROM %s AS install\nFROM install\n' "${PINNED}" > "${tmp}/repo/apps/instance/Dockerfile"
run_check
assert_exit 'the Dockerfile'"'"'s own shape, both stages from the mirror, passes' 0

# And the committed one: this suite fails, not only the image check, the day
# apps/instance/Dockerfile goes back to a Docker Hub FROM.
new_fixture
cp "${SCRIPT_DIR}/../apps/instance/Dockerfile" "${tmp}/repo/apps/instance/Dockerfile"
run_check
assert_exit 'the committed apps/instance/Dockerfile passes IMG005 and IMG008' 0
assert_asked 'and its build stage is pulled from the DHI mirror' 'docker pull --quiet ghcr.io/openzigs/dhi/node:26.14.0-debian13-dev@sha256:'
assert_asked 'and so is its final stage' 'docker pull --quiet ghcr.io/openzigs/dhi/node:26.14.0-debian13@sha256:'

# --- IMG010 and IMG011 (#3776) ----------------------------------------------------
# The final stage runs on a Docker Hardened Image: no shell, so no RUN in it,
# and a non-root user. A RUN in an EARLIER stage is that stage's base's business.

new_fixture
printf 'FROM %s AS install\nRUN mkdir /data\nFROM %s\nCOPY --from=install /data /data\nCMD ["node"]\n' \
  "${PINNED}" "${PINNED}" > "${tmp}/repo/apps/instance/Dockerfile"
run_check
assert_exit 'a RUN in the build stage only passes' 0

new_fixture
printf 'FROM %s AS install\nRUN true\nFROM %s\nCOPY --from=install /srv /srv\nRUN mkdir /data && chown node:node /data\nUSER node\n' \
  "${PINNED}" "${PINNED}" > "${tmp}/repo/apps/instance/Dockerfile"
run_check
assert_exit 'a RUN in the final stage fails' 1
assert_says 'as IMG010, naming its line' 'IMG010 apps/instance/Dockerfile:5: a RUN in the final stage'
assert_not_asked 'before anything is pulled or built' 'docker build'

new_fixture
printf 'FROM %s\n  run echo hi\n' "${PINNED}" > "${tmp}/repo/apps/instance/Dockerfile"
run_check
assert_exit 'an indented lower-case run in a one-stage Dockerfile fails' 1
assert_says 'as IMG010' 'IMG010 apps/instance/Dockerfile:2:'

# The committed Dockerfile with a RUN put back in its final stage: the mutation
# #3776 names, made on the real file rather than a fixture.
new_fixture
cp "${SCRIPT_DIR}/../apps/instance/Dockerfile" "${tmp}/repo/apps/instance/Dockerfile"
printf 'RUN mkdir -p /data/blobs\n' >> "${tmp}/repo/apps/instance/Dockerfile"
run_check
assert_exit 'the committed Dockerfile with a RUN appended to its final stage fails' 1
assert_says 'as IMG010' 'IMG010 apps/instance/Dockerfile:'

for user in '' root 0 0:0 nobody; do
  new_fixture
  set_fake user "${user}"
  run_check
  assert_exit "an image whose user is '${user}' fails" 1
  assert_says 'as IMG011' 'IMG011 the image runs as'
  assert_not_asked 'and nothing is run from it' 'node src/operator/cli.ts migrate'
done
for user in node 1000 1000:1000; do
  new_fixture
  set_fake user "${user}"
  run_check
  assert_exit "an image whose user is '${user}' passes" 0
done
new_fixture
run_check
assert_asked 'the user is read from the built image' "docker inspect --format {{.Config.User}} onyourleft-instance:check-"

printf '\n%d passed, %d failed\n' "${pass}" "${fail}"
[ "${fail}" -eq 0 ]
