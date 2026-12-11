#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# check-image-layers.sh -- the instance's image carries no `.env`, no secrets
# folder and no secret in its configuration (#2786), and no setuid or setgid
# file and no file capability (#4112).
#
# A deploy's `.env` holds the tunnel token and the secret key, and `secrets/`
# beside it the Discord bot token (#2146). Neither may ever be in an image the
# project publishes: a pushed image is public and permanent, like a pushed
# commit. `Dockerfile.dockerignore` is an allowlist that should keep both out,
# and this reads what was actually built rather than trusting it.
#
# It reads EVERY LAYER, not the finished filesystem: a file one layer adds and
# a later layer deletes is gone from the container and still in the image,
# where anybody who pulls it can read it. So it lists each layer the archive's
# `manifest.json` names, and a layer it cannot list fails rather than passing
# unread.
#
# Rules:
#   LAYER001  a layer holds an env file (`.env`, `.env.*`, `*.env`,
#             `*.env.*`), a `secrets` folder, the Discord bot token's file or
#             a deploy's `.deployed`
#   LAYER002  the image's configuration sets a variable whose name says it is a
#             secret (TOKEN, SECRET, PASSWORD, KEY, in any case)
#   LAYER003  the image could not be read: no archive, no layers, or a layer
#             that does not list, or whose file modes do not read, or a
#             manifest or configuration that does not read as JSON, or a
#             manifest that names a file outside the archive
#   LAYER004  a layer holds an entry with a setuid or setgid bit, or a file
#             capability (a `security.capability` extended attribute)
#
# LAYER004 is what the project's VEX statement for CVE-2026-136270 (libc6,
# apps/instance/deploy/instance.vex.json, #4109) rests on: the image has no
# setuid or setgid program and no file capability. The `-dev` base the install
# stage uses has the same libc6 and a setgid program, so a final stage moved
# onto it, or a `COPY --chmod` or `chmod u+s` under /srv, would make the
# statement false while the CVE scan stayed green (#4112). Modes and extended
# attributes are read with Python's tarfile, which sees a PAX header's
# `SCHILY.xattr.*` records on GNU and BSD systems alike; neither tar lists them
# both.
#
# Usage:
#   bash scripts/check-image-layers.sh IMAGE             # `docker save IMAGE`
#   bash scripts/check-image-layers.sh --archive FILE    # a docker-archive tar
#
# The second form is how the release workflow reads each platform of a pushed
# image (`skopeo copy ... docker-archive:FILE`); the first is how
# scripts/check-instance-image.sh reads the image it built (IMG009).
#
# Its own suite: bash scripts/check-image-layers.test.sh

set -uo pipefail

fail() {
  printf 'check-image-layers: %s\n' "$1" >&2
  exit 1
}

# A name read from the image (a path in a layer, a variable in its
# configuration) is untrusted, and the Actions runner reads a log line as a
# workflow command when it starts with `::` after any leading space, or holds
# `##[` anywhere (#4158). So every character outside the allowlist
# scan-image-cves.sh uses is replaced with `?`, byte by byte, and each finding
# is printed after a fixed prefix: `check-image-layers: RULE NAME`.
NAME_CHARS='A-Za-z0-9._:+~@/, -'
findings() {
  LC_ALL=C sed "s|[^${NAME_CHARS}]|?|g" | LC_ALL=C sort -u | sed "s|^|check-image-layers: $1 |" >&2
}

work="$(mktemp -d)"
trap 'rm -rf "${work}"' EXIT

if [ "${1:-}" = '--archive' ]; then
  [ -n "${2:-}" ] && [ -f "$2" ] || fail "LAYER003 there is no archive at ${2:-(none given)}."
  label="$2"
  tar -xf "$2" -C "${work}" 2>/dev/null || fail "LAYER003 ${label} is not an image archive."
elif [ -n "${1:-}" ]; then
  label="$1"
  docker save "$1" > "${work}/image.tar" || fail "LAYER003 docker could not save ${label}."
  tar -xf "${work}/image.tar" -C "${work}" 2>/dev/null || fail "LAYER003 ${label} did not save as an image archive."
  rm -f "${work}/image.tar"
else
  fail 'LAYER003 name an image, or --archive FILE.'
fi

[ -f "${work}/manifest.json" ] || fail "LAYER003 ${label} has no manifest.json."

command -v python3 > /dev/null 2>&1 ||
  fail 'LAYER003 python3 is needed to read the image'"'"'s manifest and configuration, and its layers'"'"' file modes.'

# The manifest and the configuration are read as JSON (#4227, #4276), the way
# Docker and containerd read them: with Go's encoding/json, which matches a
# key without regard to case. So `ENV` is read as `Env`, and an object holding
# two keys that match one name (`Env` and `ENV`, or `Env` twice) is refused,
# because which of them a runtime keeps depends on their order. A key is
# compared with casefold(), which folds every letter Go folds in the names
# read here (the Kelvin sign as k, the long s as s). Both readers print in
# UTF-8 whatever the locale's encoding, so a name it cannot hold still reaches
# the filters below and fails under its own rule, not as LAYER003 (#4276).
JSON_KEYS='
import json
import sys

sys.stdout.reconfigure(encoding="utf-8")


class Pairs(list):
    pass


def field(obj, key):
    if not isinstance(obj, Pairs):
        raise ValueError(key)
    values = [value for name, value in obj if name.casefold() == key.casefold()]
    if len(values) > 1:
        raise ValueError(key)
    return values[0] if values else None


def load(path):
    with open(path, encoding="utf-8") as handle:
        return json.load(handle, object_pairs_hook=Pairs)
'

# Every entry of the manifest, not only the one a pattern happened to match
# (#4276): `docker save` of several tags, or a hand-built archive, writes more
# than one. It prints `config<TAB>NAME` and `layer<TAB>NAME`, each name once.
# A name is a path inside the archive (`blobs/sha256/<hex>`, `<hex>/layer.tar`);
# one holding a non-printing character, a tab or a line break among them, is
# refused rather than split.
MANIFEST_NAMES='
try:
    manifest = load(sys.argv[1])
    if not isinstance(manifest, list) or not manifest:
        sys.exit(1)
    names = []
    for entry in manifest:
        layers = field(entry, "Layers")
        if not isinstance(layers, list) or not layers:
            sys.exit(1)
        for kind, name in [("config", field(entry, "Config"))] + [("layer", layer) for layer in layers]:
            if not isinstance(name, str) or not name or not name.isprintable():
                sys.exit(1)
            if (kind, name) not in names:
                names.append((kind, name))
    for kind, name in names:
        print("%s\t%s" % (kind, name))
except (OSError, ValueError, RecursionError, MemoryError):
    sys.exit(1)
'
names="$(python3 -I -c "${JSON_KEYS}${MANIFEST_NAMES}" "${work}/manifest.json")" ||
  fail "LAYER003 ${label}'s manifest.json does not read as JSON: a list of entries, each with a Config and its Layers."

# clean NAME -- a name from the manifest as a LAYER003 message prints it,
# filtered to NAME_CHARS as findings() filters one (#4276): the manifest is as
# untrusted as the layers it names.
clean() { printf '%s\n' "$1" | LC_ALL=C sed "s|[^${NAME_CHARS}]|?|g"; }

layers=()
configs=()
while IFS=$'\t' read -r kind name; do
  case "${name}" in
    /* | *..*) fail "LAYER003 ${label}'s manifest names a ${kind} outside the archive: $(clean "${name}")" ;;
  esac
  case "${kind}" in
    config) configs+=("${name}") ;;
    layer) layers+=("${name}") ;;
  esac
done <<< "${names}"

found=()
for layer in "${layers[@]}"; do
  listing="$(tar -tf "${work}/${layer}" 2>/dev/null)" ||
    fail "LAYER003 a layer of ${label} could not be listed: $(clean "${layer}")"
  while IFS= read -r path; do
    [ -n "${path}" ] && found+=("${path}")
  done < <(printf '%s\n' "${listing}" |
    grep -E '(^|/)(\.env|[^/]*\.env|[^/]*\.env\.[^/]*|\.deployed|discord-bot-token)/?$|(^|/)secrets(/|$)' || true)
done

if [ "${#found[@]}" -gt 0 ]; then
  printf 'check-image-layers: LAYER001 %s carries files a deploy keeps secret:\n' "${label}" >&2
  printf '%s\n' "${found[@]}" | findings LAYER001
  exit 1
fi

# The configuration's environment, from the archive rather than `docker
# inspect`, so the two forms above ask the same question. It is read as JSON
# (#4227): a `]`, `,` or `"` inside a value once ended or split a list read by a
# pattern, and hid the secret variable after it. A name is everything before
# an entry's first `=`, with every non-printing character as `?`. Both
# `config` and the older `container_config` are read: either is in the image.
# A section or an Env that is null is read as absent, as Go reads it; any other
# value that is not an object, or not a list of strings, is refused (#4276).
ENV_NAMES='
try:
    image = load(sys.argv[1])
    for section in ("config", "container_config"):
        settings = field(image, section)
        env = None if settings is None else field(settings, "Env")
        if env is None:
            continue
        if not isinstance(env, list) or isinstance(env, Pairs) or not all(isinstance(entry, str) for entry in env):
            sys.exit(1)
        for entry in env:
            name = entry.split("=", 1)[0]
            print("".join(c if c.isprintable() else "?" for c in name))
except (OSError, ValueError, RecursionError, MemoryError):
    sys.exit(1)
'
env_names=''
for config in "${configs[@]}"; do
  [ -f "${work}/${config}" ] ||
    fail "LAYER003 ${label}'s configuration ($(clean "${config}")) is not in the archive."
  names="$(python3 -I -c "${JSON_KEYS}${ENV_NAMES}" "${work}/${config}")" ||
    fail "LAYER003 ${label}'s configuration ($(clean "${config}")) does not read as JSON with an Env list of strings."
  env_names+="${names}"$'\n'
done
# Without regard to case (#4276): `oyl_secret_key` holds a secret as surely as
# `OYL_SECRET_KEY` does. LC_ALL=C, so the match is the same on every runner.
secrets="$(printf '%s' "${env_names}" | LC_ALL=C grep -iE 'TOKEN|SECRET|PASSWORD|PASSWD|KEY' || true)"
if [ -n "${secrets}" ]; then
  printf 'check-image-layers: LAYER002 %s sets a secret in its configuration:\n' "${label}" >&2
  printf '%s\n' "${secrets}" | findings LAYER002
  exit 1
fi

# #4112: no setuid or setgid bit and no file capability, in any layer: a file
# a later layer deletes or re-modes is still in the image, as above. Each
# finding is a path and what it carries, the path filtered to NAME_CHARS as
# findings() does above (by character here, not by byte) and printed after the
# same prefix. A layer that does not read fails as LAYER003, never as a pass.
#
# tarfile reads a plain, gzip, bzip2 or xz layer itself, but not zstd until
# Python 3.14, and the Docker Hardened Image bases ship zstd layers: those are
# decompressed with `zstd` first, the tool GNU tar's `-tf` above uses for them.
PRIVILEGE_SCAN='
import re
import sys
import tarfile

outside = re.compile("[^%s]" % sys.argv[1])

try:
    with tarfile.open(fileobj=sys.stdin.buffer, mode="r|*") as archive:
        for member in archive:
            carries = []
            if member.mode & 0o4000:
                carries.append("setuid")
            if member.mode & 0o2000:
                carries.append("setgid")
            if any(key.endswith("xattr.security.capability") for key in member.pax_headers):
                carries.append("a file capability")
            if carries:
                name = outside.sub("?", member.name)
                print("check-image-layers: LAYER004 %s (%s)" % (name, ", ".join(carries)))
except (tarfile.TarError, OSError, EOFError, ValueError):
    sys.exit(1)
'
privileged=''
for layer in "${layers[@]}"; do
  case "$(head -c 4 "${work}/${layer}" | od -An -tx1 | tr -d ' \n')" in
    28b52ffd) decompress=(zstd -dcq) ;;
    *) decompress=(cat) ;;
  esac
  carried="$("${decompress[@]}" < "${work}/${layer}" 2> /dev/null | python3 -I -c "${PRIVILEGE_SCAN}" "${NAME_CHARS}")" ||
    fail "LAYER003 a layer of ${label} could not be read for its file modes: $(clean "${layer}")"
  [ -n "${carried}" ] && privileged+="${carried}"$'\n'
done
if [ -n "${privileged}" ]; then
  printf 'check-image-layers: LAYER004 %s carries a setuid or setgid file, or a file capability:\n' "${label}" >&2
  printf '%s' "${privileged}" | LC_ALL=C sort -u >&2
  exit 1
fi

printf 'check-image-layers: %s -- %d layers read; no env file, no secrets folder, no secret in its configuration, no setuid, setgid or capability.\n' \
  "${label}" "${#layers[@]}"
