#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# check-compose-images.sh [root] -- the hosted VPS stack's images, read by
# Docker Compose itself (#3729, #3806's second security review).
#
# REL005 (check-repo-rules.sh) reads apps/instance/deploy/vps/ line by line,
# and a line reader cannot read YAML: two security reviews in a row found
# forms it passed and `docker compose config` resolved to an unpinned image
# (a carriage return in a comment, complex keys, flow mappings, an image
# mounted as a volume). This is the authoritative half: it asks Compose for
# the model it would run and holds THAT to the rule, so how the file spells
# an image no longer matters. REL005 stays as the bare-clone half, which
# needs no Docker.
#
# For the directory's own file set (compose.yaml plus any override Compose
# loads on its own) and again for compose.yaml with each other YAML file
# beside it, it runs `docker compose config --format json` with every
# profile on and harmless placeholder values, and requires:
#
#   * top-level keys: name, services, networks, volumes, and `x-` extensions
#     (which run nothing);
#   * each service's keys inside ALLOWED_SERVICE_KEYS below, so `build`,
#     `extends`, `provider`, `models` and any key Compose adds later fail
#     until someone reads them and adds them here;
#   * each service's `image` either a Docker Hardened Image from the
#     project's mirror pinned by digest, or exactly the instance image's
#     placeholder (it is built on the box from a signed tag), or, for the
#     service named `restic` only, exactly the restic image's placeholder
#     (built on the box from restic/Dockerfile, whose bases REL005 holds to
#     the mirror's pins; #3731);
#   * no other `image` key and no `type: image` anywhere outside the `x-`
#     extensions, and every volume a `volume`, `bind` or `tmpfs`.
#
# FAILS CLOSED: no `docker compose`, a file Compose will not parse, or no
# compose.yaml is a FAIL, never a pass. Prints `check-compose-images: FAIL
# <reason>` lines and exits 1, or one clean line.
#
# deploy/home/ is not read: the Docker Hardened Image rule (REL005, #3776)
# binds the hosted box only, and the home stack runs third-party images
# (cloudflared, tailscale, ollama, valhalla) that it does not cover.

set -uo pipefail

ROOT="${1:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
DIR="${ROOT}/apps/instance/deploy/vps"
PLACEHOLDER='oyl-compose-check.invalid/instance:placeholder'
RESTIC_PLACEHOLDER='oyl-compose-check.invalid/restic:placeholder'
DHI_PINNED='^ghcr\.io/openzigs/dhi/[a-z0-9]+([._-][a-z0-9]+)*(/[a-z0-9]+([._-][a-z0-9]+)*)*:[A-Za-z0-9_][A-Za-z0-9._-]*@sha256:[0-9a-f]{64}$'
ALLOWED_SERVICE_KEYS='cap_drop command depends_on entrypoint environment healthcheck image mem_limit networks pids_limit ports read_only restart security_opt stop_grace_period tmpfs ulimits volumes'

failures=0
fail() {
  printf 'check-compose-images: FAIL %s\n' "$*"
  failures=$((failures + 1))
}

if ! command -v jq > /dev/null 2>&1; then
  fail "jq not found, so the model cannot be read"
  exit 1
fi
if ! docker compose version > /dev/null 2>&1; then
  fail "docker compose not found, so the model cannot be read"
  exit 1
fi
if [ ! -f "${DIR}/compose.yaml" ]; then
  fail "apps/instance/deploy/vps/compose.yaml not found; if it moved, move this check with it"
  exit 1
fi

WORK="$(mktemp -d)"
trap 'rm -rf "${WORK}"' EXIT
# The placeholders for every value compose.yaml requires. --env-file replaces
# the directory's own `.env`, so a box's real values are never read here.
cat > "${WORK}/env" << EOF
OYL_INSTANCE_IMAGE=${PLACEHOLDER}
OYL_RESTIC_IMAGE=${RESTIC_PLACEHOLDER}
OYL_VPS_HOSTNAME=instance.example.org
OYL_INSTANCE_CONTACT_EMAIL=contact@example.org
OYL_BACKUP_DIR=/nonexistent/backups
OYL_ALLOY_REMOTE_WRITE_URL=https://prometheus.example.org/api/prom/push
OYL_ALLOY_REMOTE_WRITE_USER=000000
EOF

# Compose reads COMPOSE_FILE, COMPOSE_PROFILES and any OYL_ variable from the
# environment ahead of the env file, so the run gets the docker client's own
# settings and nothing else.
clean_env=(env -i "PATH=${PATH}" "HOME=${HOME:-/nonexistent}")
for name in DOCKER_HOST DOCKER_CONFIG DOCKER_CONTEXT DOCKER_CERT_PATH DOCKER_TLS_VERIFY XDG_RUNTIME_DIR; do
  [ -n "${!name:-}" ] && clean_env+=("${name}=${!name}")
done

# check_model <label> <compose args...>: one resolved model, held to the rule.
check_model() {
  local label="$1" model problems
  shift
  if ! model="$(cd "${DIR}" && "${clean_env[@]}" docker compose --env-file "${WORK}/env" --profile '*' "$@" \
    config --format json 2> "${WORK}/err")"; then
    fail "${label}: docker compose config refused it ($(head -c 300 "${WORK}/err" | tr '\n' ' '))"
    return
  fi
  problems="$(jq -r --arg pinned "${DHI_PINNED}" --arg placeholder "${PLACEHOLDER}" \
    --arg restic "${RESTIC_PLACEHOLDER}" --arg allowed "${ALLOWED_SERVICE_KEYS}" '
    ($allowed | split(" ")) as $ok
    | (keys[] | select(. as $k | ["name", "services", "networks", "volumes"] | index($k) | not)
        | select(startswith("x-") | not)
        | "top-level key \(.) is not one this check reads"),
      ((.services // {}) | to_entries[]
        | .key as $s
        | (.value | keys[] | select(. as $k | $ok | index($k) | not)
            | "service \($s): key \(.) is not in the allow-list"),
          (if (.value.image | type) != "string" then "service \($s): names no image"
           elif (.value.image == $placeholder) or (.value.image | test($pinned)) then empty
           elif (.value.image == $restic) and ($s == "restic") then empty
           else "service \($s): image \(.value.image) is not a Docker Hardened Image from the project mirror pinned by digest, nor the instance image, nor restic'"'"'s own build in its service"
           end),
          (.value.volumes // [] | .[] | select(.type as $t | ["volume", "bind", "tmpfs"] | index($t) | not)
            | "service \($s): a volume of type \(.type) (\(.source // "no source"))")),
      (with_entries(select(.key | startswith("x-") | not))
        | paths(type == "object") as $p
        | getpath($p) as $o
        | (if ($o | has("image")) and (($p | length) != 2 or $p[0] != "services")
             then "an image key at \($p | map(tostring) | join("."))" else empty end),
          (if ($o.type? == "image") then "type: image at \($p | map(tostring) | join("."))" else empty end))
    ' <<< "${model}" 2>&1)" || problems="the model is not JSON jq can read"
  while IFS= read -r line; do
    [ -n "${line}" ] && fail "${label}: ${line}"
  done <<< "${problems}"
}

# The file set the box loads: compose.yaml and any override Compose finds
# beside it on its own.
check_model "the directory's own file set"
# compose.yaml with each other YAML file beside it, whatever its name.
while IFS= read -r file; do
  check_model "compose.yaml with ${file##*/}" -f compose.yaml -f "${file##*/}"
done < <(find "${DIR}" -maxdepth 1 \( -name '*.yaml' -o -name '*.yml' \) ! -name compose.yaml | LC_ALL=C sort)

if [ "${failures}" -gt 0 ]; then
  exit 1
fi
printf 'check-compose-images: clean (apps/instance/deploy/vps/, as Docker Compose resolves it)\n'
