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
#     extensions, and every volume a `volume`, `bind` or `tmpfs`;
#   * every bind source a folder inside the deploy folder, reached through no
#     symlink there, the snapshot folder (OYL_BACKUP_DIR) or host-metrics.sh's
#     folder (#3818): never the Docker socket, nor anywhere else on the box;
#     with no `.` or `..` segment (#4120: Compose cleans a relative source but
#     leaves an absolute one as written, so `<deploy folder>/../..` began with
#     the deploy folder and climbed out of it); and host-metrics.sh's folder
#     on `alloy` alone, read-only (#4120);
#   * no top-level volume with driver options or a driver other than
#     `local` (#3818): a volume backed by a network share is data elsewhere.
#
# The model is then read again AS WRITTEN (#3818): `--no-interpolate` and
# `--no-env-resolution`. The run above clears the environment, but the box
# has a login one, so an image written as `${LOGNAME:+<other registry>/}...`
# passed here and resolved elsewhere there. As written, each image must be a
# mirror pin or exactly `${OYL_INSTANCE_IMAGE:?<message>}` (restic's own
# `${OYL_RESTIC_IMAGE:?<message>}` in its service), a volume source that
# interpolates must be exactly `${OYL_BACKUP_DIR:?<message>}`, and the key
# allow-list holds again, now with `env_file` in sight (Compose folds it into
# `environment` once it resolves it). And every other value in a service, as
# written (#4120): an interpolation anywhere is `${OYL_NAME}`,
# `${OYL_NAME:-literal}` or `${OYL_NAME:?literal}` (or the forms without the
# colon), a variable the login environment does not set whose default or
# message interpolates nothing, so a `security_opt` item, a `command` or an
# `environment` value cannot read one thing here and another there.
#
# And the deploy folder holds no YAML file but compose.yaml and
# restic.compose.yaml (#3818): Compose loads an override beside compose.yaml
# on its own, and one holding only `ports:` for the instance passed every
# rule above.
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
# As written (#3818): the whole value one ${NAME:?message} with no other
# interpolation in it.
INSTANCE_AS_WRITTEN='^\$\{OYL_INSTANCE_IMAGE:\?[^$}]*\}$'
RESTIC_AS_WRITTEN='^\$\{OYL_RESTIC_IMAGE:\?[^$}]*\}$'
BACKUP_AS_WRITTEN='^\$\{OYL_BACKUP_DIR:\?[^$}]*\}$'
# The bind sources outside the deploy folder: OYL_BACKUP_DIR's placeholder
# below, and the folder host-metrics.sh writes for Alloy (#3732).
HOST_METRICS='/var/lib/onyourleft/host-metrics'
HOST_BINDS="/nonexistent/backups ${HOST_METRICS}"
# Any other value as written (#4120): an OYL_ variable, with at most a literal
# default or message. Removing every match must leave no `$`.
OYL_INTERPOLATION='\$\{OYL_[A-Z0-9_]+(:?[-?][^$}]*)?\}'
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

# The deploy folder as Compose writes its paths: the path it was given, or
# the same with its symlinks resolved (a Mac's /tmp is /private/tmp).
DIR_LOGICAL="$(cd "${DIR}" && pwd)"
DIR_PHYSICAL="$(cd "${DIR}" && pwd -P)"

# The deploy folder holds compose.yaml and restic.compose.yaml, and no other
# YAML file Compose could take for an override (#3818).
while IFS= read -r file; do
  case "${file##*/}" in
    compose.yaml | restic.compose.yaml) ;;
    *) fail "apps/instance/deploy/vps/${file##*/}: a YAML file the deploy does not load; Compose loads an override beside compose.yaml on its own, so only compose.yaml and restic.compose.yaml may be here" ;;
  esac
done < <(find "${DIR}" -maxdepth 1 \( -name '*.yaml' -o -name '*.yml' \) | LC_ALL=C sort)

# through_symlink <path inside the deploy folder, relative>: true when any
# part of it that exists in the tree is a symlink.
through_symlink() {
  local rest="$1" at="${DIR}" part
  while [ -n "${rest}" ]; do
    part="${rest%%/*}"
    [ "${part}" = "${rest}" ] && rest='' || rest="${rest#*/}"
    [ -z "${part}" ] || [ "${part}" = . ] && continue
    at="${at}/${part}"
    [ -L "${at}" ] && return 0
    [ -e "${at}" ] || return 1
  done
  return 1
}

# check_model <label> <compose args...>: one resolved model, held to the rule.
check_model() {
  local label="$1" model raw problems service source relative
  shift
  if ! model="$(cd "${DIR}" && "${clean_env[@]}" docker compose --env-file "${WORK}/env" --profile '*' "$@" \
    config --format json 2> "${WORK}/err")"; then
    fail "${label}: docker compose config refused it ($(head -c 300 "${WORK}/err" | tr '\n' ' '))"
    return
  fi
  # The same files as written: nothing interpolated, no env_file read.
  if ! raw="$(cd "${DIR}" && "${clean_env[@]}" docker compose --env-file "${WORK}/env" --profile '*' "$@" \
    config --no-interpolate --no-env-resolution --format json 2> "${WORK}/err")"; then
    fail "${label}: docker compose config refused it as written ($(head -c 300 "${WORK}/err" | tr '\n' ' '))"
    return
  fi
  problems="$(jq -r --arg pinned "${DHI_PINNED}" --arg placeholder "${PLACEHOLDER}" \
    --arg restic "${RESTIC_PLACEHOLDER}" --arg allowed "${ALLOWED_SERVICE_KEYS}" \
    --arg dir "${DIR_LOGICAL}" --arg pdir "${DIR_PHYSICAL}" --arg hosts "${HOST_BINDS}" \
    --arg metrics "${HOST_METRICS}" '
    ($allowed | split(" ")) as $ok
    | ($hosts | split(" ")) as $host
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
            | "service \($s): a volume of type \(.type) (\(.source // "no source"))"),
          (.value.volumes // [] | .[] | select(.type == "bind") | .source // ""
            | select(startswith($dir + "/") or startswith($pdir + "/") or (. as $src | $host | index($src)) | not)
            | "service \($s): bind source \(.) is not a folder inside the deploy folder, OYL_BACKUP_DIR or the host metrics folder"),
          (.value.volumes // [] | .[] | select(.type == "bind") | .source // ""
            | select(split("/") | any(. == "." or . == ".."))
            | "service \($s): bind source \(.) has a . or .. segment (Compose leaves an absolute source as written)"),
          (.value.volumes // [] | .[] | select(.type == "bind" and .source == $metrics)
            | select($s != "alloy" or .read_only != true)
            | "service \($s): bind source \(.source) is alloy'"'"'s alone, read-only")),
      ((.volumes // {}) | to_entries[]
        | (if (.value.driver_opts // {}) != {} then "volume \(.key): driver options (a network share or another device) are not allowed" else empty end),
          (if (.value.driver // "local") != "local" then "volume \(.key): driver \(.value.driver) is not local" else empty end)),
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
  # A bind inside the deploy folder reaches nothing else through a symlink
  # committed there (the Docker socket, say).
  while IFS=$'\t' read -r service source; do
    [ -n "${source}" ] || continue
    case "${source}" in
      "${DIR_LOGICAL}"/*) relative="${source#"${DIR_LOGICAL}"/}" ;;
      "${DIR_PHYSICAL}"/*) relative="${source#"${DIR_PHYSICAL}"/}" ;;
      *) continue ;;
    esac
    through_symlink "${relative}" &&
      fail "${label}: service ${service}: bind source ./${relative} goes through a symlink in the deploy folder"
  done < <(jq -r '.services // {} | to_entries[] | .key as $s | .value.volumes // [] | .[]
    | select(.type == "bind") | "\($s)\t\(.source // "")"' <<< "${model}" 2> /dev/null)
  # As written (#3818).
  problems="$(jq -r --arg pinned "${DHI_PINNED}" --arg allowed "${ALLOWED_SERVICE_KEYS}" \
    --arg instance "${INSTANCE_AS_WRITTEN}" --arg restic "${RESTIC_AS_WRITTEN}" --arg backup "${BACKUP_AS_WRITTEN}" \
    --arg interp "${OYL_INTERPOLATION}" '
    ($allowed | split(" ")) as $ok
    | (.services // {}) | to_entries[]
    | .key as $s
    | (.value | keys[] | select(. as $k | $ok | index($k) | not)
        | "service \($s): as written, key \(.) is not in the allow-list"),
      (.value.image as $i
        | if ($i | type) != "string" then empty
          elif ($i | test($pinned)) or ($i | test($instance)) then empty
          elif ($i | test($restic)) and ($s == "restic") then empty
          else "service \($s): as written, image \($i) is not a mirror pin, nor exactly ${OYL_INSTANCE_IMAGE:?…}, nor restic'"'"'s ${OYL_RESTIC_IMAGE:?…} in its service"
          end),
      (.value.volumes // [] | .[] | .source // "" | select(contains("$")) | select(test($backup) | not)
        | "service \($s): as written, volume source \(.) is not exactly ${OYL_BACKUP_DIR:?…}, the one interpolated source"),
      (.value | paths(type == "string") as $p | getpath($p)
        | select(contains("$")) | select(gsub($interp; "") | contains("$"))
        | "service \($s): as written, \($p | map(tostring) | join(".")) is \(.), which interpolates more than an OYL_ variable with a literal default or message")
    ' <<< "${raw}" 2>&1)" || problems="the model as written is not JSON jq can read"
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
