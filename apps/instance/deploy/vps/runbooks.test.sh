#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# The secrets rotation table in docs/self-hosting/vps-runbooks.md names every
# secret file the VPS deploy reads (#3733).
#
# The list is DERIVED, never written down here: from every file in this folder
# and its subfolders but the suites (every path into secrets/ or any
# secrets-<name>/ folder, named directly or through a variable that holds the
# folder; every /run/secrets/ path mapped back to the folder a compose file
# mounts there or the file a top-level `secrets:` entry names; every path into
# /etc/onyourleft/; and the file lists a script loops over), and from the
# instance's own secrets folder as apps/instance/src names its files:
# SECRET_FILES' values, every constant declared `*_FILE`, `*_FILE_NAME`,
# `*_FILENAME` or `*_PATH`, and every `join(<secrets…>, '<literal>')` (#3883,
# #3889). Names are read whole, in characters wider than the deploy uses, and
# what cannot be read comes out under a sentinel (`unmapped:`, `collision:`,
# `dynamic:`, `unparsed:`) that no row matches. A secret a later change adds
# to any of them, and forgets to put in the table, is red here; so is a row
# for a file nothing reads any more.
# It runs in the `vps` shard with the other suites of this folder, so a change
# to any script here runs it.
#
# Run: bash apps/instance/deploy/vps/runbooks.test.sh

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "${HERE}/../../../.." && pwd)"
DOC="${ROOT}/docs/self-hosting/vps-runbooks.md"
SRC="${ROOT}/apps/instance/src"

pass=0
fail=0
tmp="$(mktemp -d)"
trap 'rm -rf "${tmp}"' EXIT

ok() {
  pass=$((pass + 1))
  printf 'ok   %s\n' "$1"
}
bad() {
  fail=$((fail + 1))
  printf 'FAIL %s\n' "$1"
  [ -z "${2:-}" ] || printf '%s\n' "$2" | sed 's/^/     | /'
}

# The constants in apps/instance/src that a declaration names `*_FILE`,
# `*_FILE_NAME`, `*_FILENAME` or `*_PATH` and that name no file in the secrets
# folder, each with why. Every other one is read as a secret file, so a new
# constant is red here until it has a row or a line below. A `*_PATH` whose
# value starts with `/` is a route or a URL path, and is not listed: an
# absolute path into a secrets folder is derived from the text itself.
#   DATABASE_FILE            the database's name in a snapshot folder (operator/commands.ts)
#   DEFAULT_DATABASE_PATH    the database's default place, beside the instance (server-config.ts)
#   DEFAULT_BLOBS_PATH       the blob store's default place, beside the instance (server-config.ts)
#   EMERGENCY_KIT_FILE_NAME  the name the emergency kit downloads as (setup/emergency-kit.ts)
NOT_SECRET_FILES='DATABASE_FILE DEFAULT_DATABASE_PATH DEFAULT_BLOBS_PATH EMERGENCY_KIT_FILE_NAME'

# Paths into a secrets folder that a deploy file names and that are no secret
# of their own, each with why.
#   secrets-alloy/.metrics-token.new  alerting.sh's copy in flight, renamed onto secrets-alloy/metrics-token
NOT_SECRET_PATHS='secrets-alloy/.metrics-token.new'

# The characters of a file or folder name, wider than any name the deploy uses
# (#3889): a name is read whole, so `ping-backup.old` or `metrics-token_v2` is
# never cut short onto a row that exists. Its `-` is last, and stays last in
# every bracket it is put in: anywhere else GNU grep reads it as a range.
N='A-Za-z0-9_.-'
# What a path runs on to: anything but white space, a quote, a bracket, a
# separator or a colon (which ends a compose volume's source). Braces are
# kept, for a `${var}`.
T="[^][:space:]\"'\`();:,|<>]"

# entry <folder> <rest> <text>: what one path into a secrets folder derives,
# `<folder>/<rest>` as the table names it. The folder alone derives nothing. A
# `${var}` a `for var in …; do` of the same file loops over derives each item;
# a positional `$2` derives every `ping-<name>` the file names, as restic.sh
# passes its ping files. Anything else comes out as `dynamic:` or `unparsed:`,
# which no row matches.
entry() {
  local folder="$1" rest="$2" text="$3" var lists item pings
  while [[ "${rest}" == *. ]]; do rest="${rest%.}"; done # a sentence's full stop
  case "${rest}" in
    '') return ;;
    '$'*)
      var="$(sed -nE 's/^\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?$/\1/p' <<< "${rest}")"
      lists=""
      [ -z "${var}" ] || lists="$(sed -nE "s/^[[:blank:]]*for ${var} in ([^;]*); do\$/\\1/p" <<< "${text}")"
      pings="$(grep -oE "(^|[^${N}])ping-[${N}]+" <<< "${text}" | sed -E 's/^[^p]//; s/\.+$//' || true)"
      if [ -n "${lists}" ]; then
        for item in ${lists}; do
          if [[ "${item}" =~ ^[${N}]+$ ]]; then printf '%s/%s\n' "${folder}" "${item}"; else printf 'dynamic:%s/%s\n' "${folder}" "${item}"; fi
        done
      elif [[ "${rest}" =~ ^\$\{?[0-9]\}?$ ]] && [ -n "${pings}" ]; then
        awk -v folder="${folder}" '{ print folder "/" $0 }' <<< "${pings}"
      else
        printf 'dynamic:%s/%s\n' "${folder}" "${rest}"
      fi
      ;;
    *)
      if [[ "${rest}" =~ ^[${N}]+(/[${N}]+)*$ ]]; then
        printf '%s/%s\n' "${folder}" "${rest}"
      else
        printf 'unparsed:%s/%s\n' "${folder}" "${rest}"
      fi
      ;;
  esac
}

# absolute <text> <mounts> <secrets>: every /run/secrets/ path in the text,
# mapped back through the compose files' volumes (<mounts>: "<name> <folder>")
# and top-level `secrets:` entries (<secrets>: "<name> <file>"), and every
# /etc/onyourleft/ path. A mount name nothing maps comes out as `unmapped:`,
# one mapped to two places as `collision:`, and anything else unreadable as
# `unparsed:`.
absolute() {
  local text="$1" mounts="$2" secrets="$3" rest mount file places
  while IFS= read -r rest; do
    rest="${rest#/}"
    while [[ "${rest}" == *. ]]; do rest="${rest%.}"; done
    [ -n "${rest}" ] || continue
    mount="${rest%%/*}"
    file=""
    [ "${mount}" = "${rest}" ] || file="${rest#*/}"
    if ! [[ "${mount}" =~ ^[${N}]+$ ]]; then
      printf 'unparsed:/run/secrets/%s\n' "${rest}"
      continue
    fi
    places="$(awk -v m="${mount}" '$1 == m { print $2 }' "${mounts}" "${secrets}" | LC_ALL=C sort -u)"
    if [ -z "${places}" ]; then
      printf 'unmapped:/run/secrets/%s\n' "${rest}"
    elif [ "$(wc -l <<< "${places}")" -gt 1 ]; then
      printf 'collision:/run/secrets/%s\n' "${rest}"
    elif grep -qxF "${mount} ${places}" "${mounts}"; then
      [ -z "${file}" ] || entry "${places}" "${file}" "${text}"
    elif [ -z "${file}" ]; then
      printf '%s\n' "${places}"
    else
      printf 'unparsed:/run/secrets/%s\n' "${rest}"
    fi
  done < <(grep -oE "/run/secrets(/${T}*)?" <<< "${text}" | sed 's#^/run/secrets##' || true)
  while IFS= read -r rest; do
    rest="${rest#/}"
    while [[ "${rest}" == *. ]]; do rest="${rest%.}"; done
    [ -n "${rest}" ] || continue
    if [[ "${rest}" =~ ^[${N}]+$ ]]; then
      printf '/etc/onyourleft/%s\n' "${rest}"
    else
      printf 'unparsed:/etc/onyourleft/%s\n' "${rest}"
    fi
  done < <(grep -oE "/etc/onyourleft(/${T}*)?" <<< "${text}" | sed 's#^/etc/onyourleft##' || true)
}

# derive <vps dir> <src dir>: every secret file the deploy reads, one a line,
# as the table names it (secrets-restic/repository), sorted. What the
# derivation cannot read comes out under a sentinel no row matches:
# `unmapped:`, `collision:`, `dynamic:` and `unparsed:` (#3889).
derive() {
  local vps="$1" src="$2" file text plain var folder line name value mounts secrets
  # Every `./secrets…:/run/secrets/<name>` volume of the compose files, as
  # "<name> <folder beside compose.yaml>"; and every top-level `secrets:`
  # entry with a `file:`, as "<name> <file>".
  mounts="$(mktemp "${tmp}/mounts.XXXXXX")"
  secrets="$(mktemp "${tmp}/secrets.XXXXXX")"
  find "${vps}" -type f \( -name '*.yaml' -o -name '*.yml' \) -exec cat {} + |
    grep -oE "\./secrets(-[${N}]+)?:/run/secrets/[${N}]+" |
    sed -E 's#^\./([^:]+):/run/secrets/(.*)$#\2 \1#' | LC_ALL=C sort -u > "${mounts}"
  find "${vps}" -type f \( -name '*.yaml' -o -name '*.yml' \) -exec awk '
      FNR == 1 { on = 0 }
      /^secrets:[[:blank:]]*(#.*)?$/ { on = 1; next }
      /^[^[:blank:]#]/ { on = 0 }
      on && /^[[:blank:]]+[A-Za-z0-9_.-]+:[[:blank:]]*$/ { name = $1; sub(/:$/, "", name) }
      on && /^[[:blank:]]+file:[[:blank:]]*[^[:blank:]]/ {
        value = $0; sub(/^[[:blank:]]+file:[[:blank:]]*/, "", value)
        gsub(/["'"'"']/, "", value); sub(/^\.\//, "", value); print name " " value
      }' {} + | LC_ALL=C sort -u > "${secrets}"
  {
    while IFS= read -r file; do
      text="$(cat "${file}")"
      # /run/secrets stands aside first, so that its `secrets/` is not read
      # as the instance's folder.
      plain="${text//\/run\/secrets/@run-secrets@}"
      # Every path into a secrets folder: secrets/ or secrets-<name>/.
      while IFS=' ' read -r folder line; do
        entry "${folder}" "${line}" "${text}"
      done < <(grep -oE "(^|[^\$${N}])secrets(-[${N}]+)?/${T}*" <<< "${plain}" |
        sed -E 's#^[^s]##; s#^([^/]+)/#\1 #' || true)
      # Every path through a variable that names a secrets folder, as
      # restic.sh's SECRETS and alerting.sh's ALLOY_SECRETS do.
      while IFS=' ' read -r var folder; do
        while IFS= read -r line; do
          entry "${folder}" "${line}" "${text}"
        done < <(grep -oE "\\\$\{?${var}\}?/${T}*" <<< "${plain}" | sed -E 's#^[^/]*/##' || true)
      done < <(sed -nE "s#^[[:blank:]]*((local|readonly|export|declare)[[:blank:]]+)*([A-Za-z_][A-Za-z0-9_]*)=[\"']?([^\"'[:space:]]*/)?(secrets(-[${N}]+)?)[\"']?[[:blank:]]*\$#\\3 \\5#p" <<< "${plain}")
      absolute "${text}" "${mounts}" "${secrets}"
    done < <(find "${vps}" -type f ! -name '*.test.sh' | LC_ALL=C sort)
    # The instance's own folder (secrets/ beside compose.yaml), as src/ names
    # its files: SECRET_FILES' values; every constant a declaration names
    # `*_FILE`, `*_FILE_NAME`, `*_FILENAME` or `*_PATH` but those
    # NOT_SECRET_FILES names; every `join(<secrets…>, '<literal>')`; and any
    # absolute path into a secrets folder.
    sed -n '/^export const SECRET_FILES = {/,/^}/p' "${src}/setup/secrets.ts" | sed '1d; $d' |
      while IFS= read -r line; do
        value="$(sed -nE "s/^[[:blank:]]*[A-Z0-9_]+: '([^']*)',?$/\1/p" <<< "${line}")"
        if [ -n "${value}" ]; then printf 'secrets/%s\n' "${value}"; else printf 'unparsed:SECRET_FILES\n'; fi
      done
    text="$(find "${src}" -type f -name '*.ts' ! -name '*.test.ts' -exec cat {} +)"
    grep -E "^[[:blank:]]*((export|declare|public|private|protected|static|readonly|const|let|var)[[:blank:]]+)+[A-Z][A-Z0-9_]*_(FILE|FILE_NAME|FILENAME|PATH)\b" <<< "${text}" |
      while IFS= read -r line; do
        name="$(sed -E 's/^[[:blank:]]*(([a-z]+)[[:blank:]]+)+([A-Z][A-Z0-9_]*).*/\3/' <<< "${line}")"
        case " ${NOT_SECRET_FILES} " in *" ${name} "*) continue ;; esac
        value="$(sed -nE "s/^[^=]*=[[:blank:]]*'([^']*)'.*$/\1/p; s/^[^=]*=[[:blank:]]*\"([^\"]*)\".*$/\1/p; s/^[^=]*=[[:blank:]]*\`([^\`\$]*)\`.*$/\1/p" <<< "${line}")"
        if [ -n "${value}" ]; then
          case "${name}:${value}" in *_PATH:/*) ;; *) printf 'secrets/%s\n' "${value}" ;; esac
        elif grep -qE '^[^=]*=[[:blank:]]*/' <<< "${line}"; then
          : # a regular expression literal: a pattern, never a file
        else
          printf 'unparsed:%s\n' "${name}"
        fi
      done
    grep -oiE "join\([[:blank:]]*[A-Za-z_.]*secret[A-Za-z_.]*[[:blank:]]*,[[:blank:]]*['\"\`][^'\"\`]*['\"\`]" <<< "${text}" |
      sed -nE "s/^.*,[[:blank:]]*'([^']*)'$/secrets\/\1/p; s/^.*,[[:blank:]]*\"([^\"]*)\"$/secrets\/\1/p; s/^.*,[[:blank:]]*\`.*$/unparsed:join/p" || true
    absolute "${text}" "${mounts}" "${secrets}"
  } | grep -vxF -f <(tr ' ' '\n' <<< "${NOT_SECRET_PATHS}") | LC_ALL=C sort -u
}

# table <doc>: the first column of the "Files on the box" table, unquoted, sorted.
table() {
  # shellcheck disable=SC2016 # Markdown backticks, not a command substitution
  awk '/^### 1\.1 Files on the box$/ { on = 1; next } on && /^### / { on = 0 } on' "$1" |
    sed -nE 's/^\| `([^`]+)` \|.*/\1/p' | LC_ALL=C sort -u
}

# --- The derivation reads what it claims -------------------------------------

derived="$(derive "${HERE}" "${SRC}")"
missing=""
for known in secrets/instance-secret-key secrets/metrics-token secrets/smtp-password secrets/setup-code \
  secrets-alloy/remote-write-token secrets-alloy/metrics-token \
  secrets-restic/repository secrets-restic/restic-password secrets-restic/b2-credentials \
  secrets-restic/ping-backup secrets-restic/ping-forget secrets-restic/ping-check secrets-restic/ping-drill \
  /etc/onyourleft/ntfy-url /etc/onyourleft/healthchecks-url; do
  grep -qxF "${known}" <<< "${derived}" || missing="${missing} ${known}"
done
if [ -z "${missing}" ]; then
  ok "the derivation finds the secret files of every kind the deploy reads"
else
  bad "the derivation finds the secret files of every kind the deploy reads" "not found:${missing}"
fi

# --- The table is exactly that list ------------------------------------------

rows="$(table "${DOC}")"
if [ "${rows}" = "${derived}" ]; then
  ok "the rotation table has a row for every secret file the deploy reads, and none for a file nothing reads"
else
  bad "the rotation table has a row for every secret file the deploy reads, and none for a file nothing reads" \
    "$(diff <(printf '%s\n' "${derived}") <(printf '%s\n' "${rows}") | sed -n 's/^</read, no row:/p; s/^>/row, not read:/p')"
fi

# --- It can fail ---------------------------------------------------------------
#
# The same comparison over a copy with one thing changed: each must differ.

# shellcheck disable=SC2016 # Markdown backticks, not a command substitution
grep -vF '| `secrets-restic/ping-forget` |' "${DOC}" > "${tmp}/runbooks.md"
if [ "$(table "${tmp}/runbooks.md")" != "${derived}" ]; then
  ok "a table missing one row does not match"
else
  bad "a table missing one row does not match"
fi

mkdir -p "${tmp}/vps"
cp -R "${HERE}/." "${tmp}/vps/"
# shellcheck disable=SC2016 # the fixture script's own text, expanded when it runs
printf '#!/usr/bin/env bash\ncat "${HERE}/secrets-alloy/new-token"\n' > "${tmp}/vps/new-reader.sh"
if grep -qxF secrets-alloy/new-token <<< "$(derive "${tmp}/vps" "${SRC}")"; then
  ok "a new script that reads a new secret file is derived"
else
  bad "a new script that reads a new secret file is derived"
fi

# shellcheck disable=SC2016 # the fixture script's own text, expanded when it runs
printf '#!/usr/bin/env bash\ncat "${HERE}/secrets-alloy/test-only"\n' > "${tmp}/vps/only.test.sh"
if ! grep -qxF secrets-alloy/test-only <<< "$(derive "${tmp}/vps" "${SRC}")"; then
  ok "a suite's own fixture paths are not derived"
else
  bad "a suite's own fixture paths are not derived"
fi

# #3883: the derivation's blind spots, one fixture each.

# shellcheck disable=SC2016 # the fixture script's own text, expanded when it runs
printf '#!/usr/bin/env bash\ncat "${HERE}/secrets-relay/relay-key"\n' > "${tmp}/vps/relay.sh"
if grep -qxF secrets-relay/relay-key <<< "$(derive "${tmp}/vps" "${SRC}")"; then
  ok "a script that reads a new secrets-<name>/ folder is derived"
else
  bad "a script that reads a new secrets-<name>/ folder is derived"
fi

mkdir -p "${tmp}/vps/relay"
printf 'services:\n  relay:\n    volumes:\n      - ./secrets-tunnel:/run/secrets/tunnel:ro\n    environment:\n      TOKEN_FILE: /run/secrets/tunnel/tunnel-token\n' \
  > "${tmp}/vps/relay/relay.compose.yaml"
if grep -qxF secrets-tunnel/tunnel-token <<< "$(derive "${tmp}/vps" "${SRC}")"; then
  ok "a new /run/secrets/<name>/ mount, in a compose file in a subfolder, is derived as the folder it mounts"
else
  bad "a new /run/secrets/<name>/ mount, in a compose file in a subfolder, is derived as the folder it mounts"
fi

printf 'services:\n  stray:\n    environment:\n      TOKEN_FILE: /run/secrets/stray/stray-token\n' \
  > "${tmp}/vps/relay/stray.yaml"
if grep -qxF unmapped:/run/secrets/stray/stray-token <<< "$(derive "${tmp}/vps" "${SRC}")"; then
  ok "a /run/secrets/<name>/ path no compose file mounts is derived as unmapped, which no row matches"
else
  bad "a /run/secrets/<name>/ path no compose file mounts is derived as unmapped, which no row matches"
fi

mkdir -p "${tmp}/bare"
cp "${tmp}/vps/relay/stray.yaml" "${tmp}/bare/"
if grep -qxF unmapped:/run/secrets/stray/stray-token <<< "$(derive "${tmp}/bare" "${SRC}")"; then
  ok "with no compose file mounting anything, a /run/secrets/<name>/ path is still derived as unmapped"
else
  bad "with no compose file mounting anything, a /run/secrets/<name>/ path is still derived as unmapped"
fi

printf '#!/usr/bin/env bash\ncat /etc/onyourleft/relay-url\n' > "${tmp}/vps/relay/reader.sh"
if grep -qxF /etc/onyourleft/relay-url <<< "$(derive "${tmp}/vps" "${SRC}")"; then
  ok "a script in a subfolder is read"
else
  bad "a script in a subfolder is read"
fi

mkdir -p "${tmp}/src/setup" "${tmp}/src/relay"
cp "${SRC}/setup/secrets.ts" "${tmp}/src/setup/"
printf "export const RELAY_KEY_FILE = 'relay-key';\nconst LONG_NAME_FILE =\n  'wrapped';\nexport const DATABASE_FILE = 'instance.sqlite';\n" \
  > "${tmp}/src/relay/relay.ts"
printf "export const FIXTURE_FILE = 'fixture-only';\n" > "${tmp}/src/relay/relay.test.ts"
src_derived="$(derive "${HERE}" "${tmp}/src")"
if grep -qxF secrets/relay-key <<< "${src_derived}"; then
  ok "a new *_FILE constant anywhere in src/ is derived"
else
  bad "a new *_FILE constant anywhere in src/ is derived"
fi
if grep -qxF unparsed:LONG_NAME_FILE <<< "${src_derived}"; then
  ok "a *_FILE constant whose value is not on its line is derived as unparsed, which no row matches"
else
  bad "a *_FILE constant whose value is not on its line is derived as unparsed, which no row matches"
fi
if ! grep -qE 'instance\.sqlite|DATABASE_FILE|fixture-only' <<< "${src_derived}"; then
  ok "a constant NOT_SECRET_FILES names, and a suite's own, are not derived"
else
  bad "a constant NOT_SECRET_FILES names, and a suite's own, are not derived"
fi

# #3889: the shapes the derivation still failed open for, one fixture each, in
# a fresh copy of this folder (and of src/ where a constant is the shape).

# fixture <name>: a fresh copy of this folder, its path printed.
fixture() {
  local dir="${tmp}/case-$1"
  mkdir -p "${dir}"
  cp -R "${HERE}/." "${dir}/"
  printf '%s' "${dir}"
}

# derives <what> <line> <vps dir> [<src dir>]: the derivation yields the line.
derives() {
  local got
  got="$(derive "$3" "${4:-${SRC}}")"
  if grep -qxF -- "$2" <<< "${got}"; then
    ok "$1"
  else
    bad "$1" "no \`$2\` in: $(grep -vxF -f <(printf '%s\n' "${derived}") <<< "${got}" | tr '\n' ' ')"
  fi
}

# derives_not <what> <line> <vps dir>: the derivation does not yield the line.
derives_not() {
  if ! grep -qxF -- "$2" <<< "$(derive "$3" "${SRC}")"; then ok "$1"; else bad "$1"; fi
}

dir="$(fixture hyphen)"
printf 'services:\n  relay:\n    volumes:\n      - ./secrets-my-relay:/run/secrets/my-relay:ro\n    environment:\n      TOKEN_FILE: /run/secrets/my-relay/relay-token\n' \
  > "${dir}/relay.compose.yaml"
derives "a hyphenated mount name is mapped back to the folder it mounts" \
  secrets-my-relay/relay-token "${dir}"

dir="$(fixture digits)"
# shellcheck disable=SC2016 # the fixture script's own text, expanded when it runs
printf '#!/usr/bin/env bash\ncat "${HERE}/secrets-r2/bucket-key"\n' > "${dir}/r2.sh"
derives "a folder name with a digit in it is derived" secrets-r2/bucket-key "${dir}"

dir="$(fixture top-level)"
printf 'secrets:\n  relay_key:\n    file: ./secrets-relay/relay-key\nservices:\n  relay:\n    secrets:\n      - relay_key\n    environment:\n      KEY_FILE: /run/secrets/relay_key\n      STRAY_FILE: /run/secrets/stray_key\n' \
  > "${dir}/relay.compose.yaml"
derives "a top-level compose secret is derived as the file it names" secrets-relay/relay-key "${dir}"
derives_not "a top-level compose secret's /run/secrets/<name> is mapped, not unmapped" \
  unmapped:/run/secrets/relay_key "${dir}"
derives "a /run/secrets/<name> with no subfolder and no entry is derived as unmapped" \
  unmapped:/run/secrets/stray_key "${dir}"

dir="$(fixture bare)"
# shellcheck disable=SC2016 # the fixture script's own text, expanded when it runs
printf '#!/usr/bin/env bash\ncat "${HERE}/secrets/new-key"\n' > "${dir}/bare.sh"
derives "a deploy script reading secrets/<file> directly is derived" secrets/new-key "${dir}"

dir="$(fixture case)"
# shellcheck disable=SC2016 # the fixture script's own text, expanded when it runs
printf '#!/usr/bin/env bash\ncat "${HERE}/secrets-alloy/Remote_Token"\n' > "${dir}/case.sh"
derives "an upper-case or underscored file name is derived whole" secrets-alloy/Remote_Token "${dir}"

dir="$(fixture collision)"
printf 'services:\n  one:\n    volumes:\n      - ./secrets-one:/run/secrets/shared:ro\n    environment:\n      KEY_FILE: /run/secrets/shared/key\n' \
  > "${dir}/one.compose.yaml"
printf 'services:\n  two:\n    volumes:\n      - ./secrets-two:/run/secrets/shared:ro\n' > "${dir}/two.compose.yaml"
derives "a mount name two compose files map to different folders is derived as a collision" \
  collision:/run/secrets/shared/key "${dir}"
derives_not "a colliding mount name is mapped to neither folder" secrets-one/key "${dir}"

dir="$(fixture restic)"
# shellcheck disable=SC2016 # the fixture script's own text, expanded when it runs
printf 'cat "${SECRETS}/new-file"\n' >> "${dir}/restic.sh"
derives "restic.sh reading \${SECRETS}/<file> outside its loop is derived" \
  secrets-restic/new-file "${dir}"

dir="$(fixture cut-short)"
printf '#!/usr/bin/env bash\ncat secrets-restic/ping-backup.old secrets-alloy/metrics-token_v2\n' \
  > "${dir}/old.sh"
derives "a name is not cut short onto a row: ping-backup.old" secrets-restic/ping-backup.old "${dir}"
derives "a name is not cut short onto a row: metrics-token_v2" \
  secrets-alloy/metrics-token_v2 "${dir}"

dir="$(fixture dynamic)"
# shellcheck disable=SC2016 # the fixture script's own text, expanded when it runs
printf '#!/usr/bin/env bash\ncat "${HERE}/secrets-relay/${name}" secrets-relay/key%%1 /etc/onyourleft/${url}\n' \
  > "${dir}/dynamic.sh"
# shellcheck disable=SC2016 # the derived line names the variable as the script does
derives "a path built from a variable no loop names is derived as dynamic" \
  'dynamic:secrets-relay/${name}' "${dir}"
derives "a file name outside the name's characters is derived as unparsed" \
  'unparsed:secrets-relay/key%1' "${dir}"
# shellcheck disable=SC2016 # the derived line names the variable as the script does
derives "an /etc/onyourleft/ path built from a variable is derived as unparsed" \
  'unparsed:/etc/onyourleft/${url}' "${dir}"

mkdir -p "${tmp}/shapes/setup" "${tmp}/shapes/relay"
cp "${SRC}/setup/secrets.ts" "${tmp}/shapes/setup/"
# shellcheck disable=SC2016 # TypeScript's own template literal
printf '%s\n' \
  'class Relay {' \
  "  static readonly RELAY_STATIC_FILE = 'static-file';" \
  '}' \
  'function relay() {' \
  "  const RELAY_INDENTED_FILE = 'indented-file';" \
  '}' \
  "export let RELAY_LET_FILE = 'let-file';" \
  "export const RELAY_KEY_FILE_NAME = 'file-name';" \
  "export const RELAY_KEY_PATH = 'path-file';" \
  "export const RELAY_ROUTE_PATH = '/v1/relay';" \
  "readFileSync(join(secretsDirectory, 'inline-file'), 'utf8');" \
  'readFileSync(join(secretsDirectory, `relay-${kind}`), '"'utf8');" \
  > "${tmp}/shapes/relay/relay.ts"
shapes="$(derive "${HERE}" "${tmp}/shapes")"
for shape in 'static readonly:static-file' 'an indented const:indented-file' 'export let:let-file' \
  '*_FILE_NAME:file-name' '*_PATH:path-file' "an inline join(secretsDir, 'literal'):inline-file"; do
  if grep -qxF "secrets/${shape##*:}" <<< "${shapes}"; then
    ok "a constant declared as ${shape%:*} is derived"
  else
    bad "a constant declared as ${shape%:*} is derived"
  fi
done
if grep -qxF unparsed:join <<< "${shapes}"; then
  ok "a join(secretsDir, \`template\`) is derived as unparsed"
else
  bad "a join(secretsDir, \`template\`) is derived as unparsed"
fi
if ! grep -qF 'v1/relay' <<< "${shapes}"; then
  ok "a *_PATH that is a route is not derived"
else
  bad "a *_PATH that is a route is not derived"
fi

printf '\n%d passed, %d failed\n' "${pass}" "${fail}"
[ "${fail}" -eq 0 ]
