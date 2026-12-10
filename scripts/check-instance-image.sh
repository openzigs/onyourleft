#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# check-instance-image.sh — the instance's Docker image builds, and /health
# answers INSIDE the container (#767).
#
# Builds `apps/instance/Dockerfile` with the commit the tree is at — from the
# REPOSITORY ROOT since #780, which the Dockerfile's own allowlist
# (`Dockerfile.dockerignore`) cuts down to what the image is made of — runs
# the deploy's migrate step in it against a fresh volume, starts it on that
# volume, and waits for the image's own HEALTHCHECK — which fetches /health
# from inside the container — to report `healthy`. Then it asks /source from
# outside, through the published port, and requires the answer to carry the
# commit the image was built with (AGPL-3.0 §13, ADR 0036 D-6); and /ready,
# which is `ready` only when the store opened — so an image whose runtime
# dependencies (Kysely) are missing fails here (#780). The container, the
# volume and the image are removed whatever happens.
#
# Why the HEALTHCHECK and not only a request from outside: #767's criterion is
# that /health answers inside the container, and a port that answers from the
# host could be something else listening on it. The container's own probe
# cannot be.
#
# Needs Docker and the network (the base image is pulled by digest the first
# time), so it is NOT in `check:repo`, the bare-clone set.
#
# ⚠️ **The one outside service it needs is the base image's registry** (#841),
# and that is the project's own GHCR mirror, not Docker Hub. The base image is
# pulled whenever this machine does not already hold it -- on every CI run,
# because a runner starts empty. On 2026-10-09 Docker Hub turned the required
# check red three times (a `toomanyrequests` pull limit, then auth timeouts),
# so the Dockerfile names the mirror (#1231). Since #3778 the bases are Docker
# Hardened Images, and the mirror is ghcr.io/openzigs/dhi/, which
# `.github/workflows/mirror-base-image.yml`'s `dhi` job fills from dhi.io
# (scripts/mirror-dhi-image.sh); IMG008 keeps every base there. The digest pin
# is what makes a copy safe to trust, and scripts/verify-dhi-pins.sh, beside
# this in the required check, verifies each pin's signature.
# What is left is an OUTAGE of ghcr.io, and that is what IMG004 names: the pull
# is its own step, before the build, so a registry that is down reads as the
# registry being down rather than as a Dockerfile that stopped building.
# docs/agents/ci.md §4c records the decision to keep this in the required job
# anyway.
#
# Rules:
#   IMG001  the image does not build
#   IMG002  the container never reports healthy
#   IMG003  /source does not name the commit the image was built from
#   IMG004  the base image could not be pulled (the registry, not this tree)
#   IMG005  the Dockerfile's base image is not pinned by digest
#   IMG006  the migrate step (`node src/operator/cli.ts migrate`) failed in the image
#   IMG007  /ready is not `ready`: the store did not open, or a room worker is down
#   IMG008  a base image is not a Docker Hardened Image from the project's GHCR
#           mirror, ghcr.io/openzigs/dhi/ (#1231, #3778)
#   IMG009  a layer of the image holds an env file, a secrets folder, or a
#           setuid, setgid or capability file (#4112), or its configuration
#           sets a secret (scripts/check-image-layers.sh, #2786)
#   IMG010  the final stage has a `RUN`: it is to run on a Docker Hardened
#           Image, which has no shell to run one with (#3776)
#   IMG011  the image runs as root: its user must be `node`, uid 1000, the
#           owner of /data and of the deploy's secrets directory (#3776)
#   IMG012  BuildKit's provenance of the build names an image that is not a
#           verified Docker Hardened Image pin, or cannot be read
#           (scripts/check-build-provenance.sh, #3778)
#
# Its own suite, with a fake `docker` on PATH and no Docker needed:
#   bash scripts/check-instance-image.test.sh
#
# Run: bash scripts/check-instance-image.sh

set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TAG="onyourleft-instance:check-$$"
NAME="onyourleft-instance-check-$$"
VOLUME="onyourleft-instance-check-$$"
METADATA="$(mktemp)"
# How long the container has to report healthy. The HEALTHCHECK's own interval
# is 30 s with a 5 s start period; this asks every second instead of waiting on
# it, by running the image's own probe with `docker exec`.
DEADLINE_SECONDS=30
# The one place a base image may come from (#1231, IMG008): since #3778 the
# Docker Hardened Images mirrored there, not the Docker Hub copies beside them.
MIRROR='ghcr.io/openzigs/dhi/'

cleanup() {
  docker rm -f "${NAME}" >/dev/null 2>&1 || true
  docker volume rm -f "${VOLUME}" >/dev/null 2>&1 || true
  docker image rm -f "${TAG}" >/dev/null 2>&1 || true
  rm -f "${METADATA}"
}
trap cleanup EXIT

fail() {
  printf 'check-instance-image: %s\n' "$1" >&2
  if docker inspect "${NAME}" >/dev/null 2>&1; then
    printf -- '--- the container said:\n' >&2
    docker logs "${NAME}" >&2 2>&1 || true
  fi
  exit 1
}

commit="$(git -C "${ROOT}" rev-parse HEAD)" || fail 'could not read the commit with git.'

# The base images, read out of the Dockerfile rather than written down twice.
# A tag is mutable, so a base image that is not pinned by digest is a finding
# of its own (CLAUDE.md §8's reason for pinning every action to a commit).
#
# EVERY `FROM`, not the first (#852): a second stage built from a tag would
# pass a check that read one line. Docker reads the instruction without regard
# to case and lets options come before the image, so `from`, leading
# whitespace and `FROM --platform=... <image>` are all read. A stage that
# names an EARLIER stage (`FROM build AS run`) or `scratch` pulls nothing and
# is not a base image. Anything this cannot read -- a `FROM` split over a line
# continuation, an image from an `ARG` -- has no digest to show and fails,
# which is the direction a check should fail in. A last line with no newline
# after it is read too (#864): `read` returns non-zero on it while still
# filling `line`, so a bare `while read` skipped an unpinned final `FROM`.
#
# #3776: the same walk notes the line of each `RUN` in the stage it is in, so
# a `RUN` in the FINAL stage is IMG010 -- before any pull or build, because on
# a shell-less base the build's own error would only say that /bin/sh is not
# there. A `RUN` in an earlier stage builds on that stage's base, which may
# have a shell (the `-dev` variant does).
bases=()
stages=' '
from_lines=0
final_run=''
line_number=0
while IFS= read -r line || [ -n "${line}" ]; do
  line_number=$((line_number + 1))
  read -r -a words <<< "${line}"
  [ "${#words[@]}" -gt 0 ] || continue
  instruction="$(printf '%s' "${words[0]}" | tr '[:upper:]' '[:lower:]')"
  if [ "${instruction}" = run ]; then
    final_run="${final_run:-${line_number}}"
    continue
  fi
  [ "${instruction}" = from ] || continue
  final_run=''
  from_lines=$((from_lines + 1))
  index=1
  while [ "${index}" -lt "${#words[@]}" ] && [[ "${words[${index}]}" == --* ]]; do
    index=$((index + 1))
  done
  image="${words[${index}]:-}"
  lowered="$(printf '%s' "${image}" | tr '[:upper:]' '[:lower:]')"
  # Only an EARLIER stage counts: `FROM node AS node` names the image.
  earlier="${stages}"
  if [ "$(printf '%s' "${words[$((index + 1))]:-}" | tr '[:upper:]' '[:lower:]')" = as ] &&
    [ -n "${words[$((index + 2))]:-}" ]; then
    stages+="$(printf '%s' "${words[$((index + 2))]}" | tr '[:upper:]' '[:lower:]') "
  fi
  [ "${lowered}" = scratch ] && continue
  if [ -n "${lowered}" ]; then
    case "${earlier}" in
      *" ${lowered} "*) continue ;;
    esac
  fi
  case "${image}" in
    *@sha256:*) ;;
    *) fail "IMG005 apps/instance/Dockerfile's base image is not pinned by digest: ${image:-(a FROM line with no image)}" ;;
  esac
  # #1231: from the mirror, never from Docker Hub -- whose bare `node:...` is
  # Docker Hub too -- and since #3778 from its dhi/ path, never the Docker Hub
  # copies once mirrored beside it (`ghcr.io/openzigs/node`). The slash is part
  # of the prefix, so a look-alike (`ghcr.io/openzigs.example/`,
  # `ghcr.io/openzigs/dhi-node`) is not the mirror.
  case "${image}" in
    "${MIRROR}"*) bases+=("${image}") ;;
    *) fail "IMG008 apps/instance/Dockerfile's base image is not from the project's mirror (${MIRROR}): ${image}" ;;
  esac
done < "${ROOT}/apps/instance/Dockerfile"
[ "${from_lines}" -gt 0 ] ||
  fail "IMG005 apps/instance/Dockerfile's base image is not pinned by digest: (no FROM line)"
[ -z "${final_run}" ] ||
  fail "IMG010 apps/instance/Dockerfile:${final_run}: a RUN in the final stage, whose Docker Hardened Image base has no shell to run it; do it in the build stage and COPY the result (#3776)."
for base in ${bases[@]+"${bases[@]}"}; do
  if ! docker image inspect "${base}" >/dev/null 2>&1; then
    docker pull --quiet "${base}" >/dev/null ||
      fail "IMG004 the base image ${base} could not be pulled. That is ${base%%/*}, the project's mirror (an outage, no network, or the image not yet mirrored -- the dhi job of .github/workflows/mirror-base-image.yml), not a defect in apps/instance -- re-run once it answers."
  fi
done

# #3778 (#3803's second review): the build records its provenance, and every
# image in it must be a verified pin. REL005 and the walk above read the
# Dockerfile's spelling; this reads BuildKit's account of what the solve
# actually resolved -- every FROM, COPY --from=, RUN --mount from= and
# # syntax= image, however it was written -- so a form a bash reader misses
# cannot pull an image past the required check. BUILDX_METADATA_PROVENANCE=max
# puts the SLSA provenance, with every material, in the --metadata-file; it is
# read from the build's own history, so it needs no attestation exporter and
# works on the runner's default `docker` driver.
if ! BUILDX_METADATA_PROVENANCE=max docker buildx build --quiet --load \
  --metadata-file "${METADATA}" --build-arg "OYL_INSTANCE_COMMIT=${commit}" \
  -f "${ROOT}/apps/instance/Dockerfile" -t "${TAG}" "${ROOT}" >/dev/null; then
  fail 'IMG001 apps/instance/Dockerfile did not build.'
fi
# #3729 (#3803's third review): the checker's own lines stay in the log, so
# CI shows what the provenance held; and every base the Dockerfile names must
# be among what it resolved, which catches a builder that records fewer
# images than it used -- the one failure the checker cannot see by itself.
provenance="$(bash "${ROOT}/scripts/check-build-provenance.sh" "${METADATA}")" ||
  fail 'IMG012 the build resolved an image that is not a verified Docker Hardened Image pin, or its provenance could not be read: check-build-provenance says which, above.'
printf '%s\n' "${provenance}"
for base in ${bases[@]+"${bases[@]}"}; do
  grep -qxF -- "check-build-provenance: resolved ${base}, a verified pin" <<< "${provenance}" ||
    fail "IMG012 apps/instance/Dockerfile builds from ${base}, but the build's provenance does not name it, so the record is incomplete."
done

# #3776: the server runs as `node`, uid 1000, never as root: the owner of
# /data (the Dockerfile's `COPY --chown=1000:1000`) and of the deploy's
# secrets directory. Read from the built image, as Docker will run it.
user="$(docker inspect --format '{{.Config.User}}' "${TAG}")" ||
  fail 'IMG011 could not read the image'"'"'s user.'
case "${user}" in
  node | 1000 | node:node | 1000:1000) ;;
  *) fail "IMG011 the image runs as ${user:-root (no USER)}, not as node (uid 1000)." ;;
esac

# #2786: every layer, not the finished filesystem, read for a deploy's `.env`
# and `secrets/` before anything runs. The release workflow asks the same of
# each platform it pushes; this asks it of every pull request's build.
bash "${ROOT}/scripts/check-image-layers.sh" "${TAG}" >/dev/null ||
  fail 'IMG009 the image carries an env file, a secrets folder, a secret, or a setuid, setgid or capability file: check-image-layers says which, above.'

# The deploy's migrate step, in the image, on the volume the server will use:
# the server never migrates, and refuses a database that is not (#791).
docker volume create "${VOLUME}" >/dev/null ||
  fail 'IMG006 could not create a volume for the migrate step.'
docker run --rm --volume "${VOLUME}:/data" "${TAG}" node src/operator/cli.ts migrate >/dev/null ||
  fail 'IMG006 the migrate step (node src/operator/cli.ts migrate) failed in the image.'

docker run --detach --name "${NAME}" --volume "${VOLUME}:/data" \
  --env OYL_INSTANCE_ORIGIN=http://127.0.0.1:8787 --env OYL_INSTANCE_ROOM_WORKERS=2 \
  --publish 127.0.0.1::8787 "${TAG}" >/dev/null ||
  fail 'IMG002 the container did not start.'

# The image's OWN HEALTHCHECK command, run now rather than on its 30 s
# interval: read out of the image, one argument per line, so this cannot ask a
# different question from the one Docker asks.
probe=()
while IFS= read -r argument; do
  [ -n "${argument}" ] && probe+=("${argument}")
done < <(docker inspect --format \
  '{{range $i, $a := .Config.Healthcheck.Test}}{{if $i}}{{println $a}}{{end}}{{end}}' "${TAG}")
case "${probe[*]:-}" in
  node\ -e\ *'/health'*) ;;
  *) fail "IMG002 the image's HEALTHCHECK does not fetch /health: ${probe[*]:-(none)}" ;;
esac

healthy=0
for _ in $(seq 1 "${DEADLINE_SECONDS}"); do
  if docker exec "${NAME}" "${probe[@]}" >/dev/null 2>&1; then
    healthy=1
    break
  fi
  if [ "$(docker inspect --format '{{.State.Running}}' "${NAME}")" != 'true' ]; then
    fail 'IMG002 the container exited before /health answered.'
  fi
  sleep 1
done
[ "${healthy}" -eq 1 ] || fail "IMG002 /health did not answer inside the container within ${DEADLINE_SECONDS} s."

port="$(docker port "${NAME}" 8787/tcp | head -n 1 | sed 's/.*://')"
source_body="$(curl --silent --show-error --max-time 5 "http://127.0.0.1:${port}/source")" ||
  fail 'IMG003 /source did not answer through the published port.'
case "${source_body}" in
  *"\"url\":\"https://github.com/openzigs/onyourleft/tree/${commit}\""*) ;;
  *) fail "IMG003 /source does not name ${commit}: ${source_body}" ;;
esac

ready_body="$(curl --silent --show-error --max-time 5 "http://127.0.0.1:${port}/ready")"
case "${ready_body}" in
  *'"status":"ready"'*) ;;
  *) fail "IMG007 /ready is not ready: ${ready_body:-(no answer)}" ;;
esac

printf 'check-instance-image: the image builds, migrates, /health answers inside the container, /ready is ready, and /source names %s.\n' "${commit}"
