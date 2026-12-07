#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# The secrets rotation table in docs/self-hosting/vps-runbooks.md names every
# secret file the VPS deploy reads (#3733).
#
# The list is DERIVED, never written down here: from every file in this folder
# and its subfolders but the suites (every path into any secrets-<name>/ folder,
# every /run/secrets/<name>/ path mapped back to the folder a compose file
# mounts there, every path into /etc/onyourleft/, and the file lists the
# restic scripts loop over), and from the instance's own secrets folder as
# apps/instance/src names its files: SECRET_FILES' values and every `*_FILE`
# constant (#3883). A secret a later change adds to any of them, and forgets to
# put in the table, is red here; so is a row for a file nothing reads any more.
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

# The `*_FILE` constants in apps/instance/src that name a file outside the
# secrets folder, each with why. Every other one is read as a secret file, so
# a new constant is red here until it has a row or a line below.
#   DATABASE_FILE  the database's name in a snapshot folder (operator/commands.ts)
NOT_SECRET_FILES='DATABASE_FILE'

# derive <vps dir> <src dir>: every secret file the deploy reads, one a line,
# as the table names it (secrets-restic/repository), sorted. A mount point no
# compose file maps comes out as `unmapped:<path>`, and a `*_FILE` constant
# whose value cannot be read as `unparsed:<name>`: no row matches either.
derive() {
  local vps="$1" src="$2" file text mounts line name value
  # Every `./secrets…:/run/secrets/<name>` volume of the compose files, as
  # "<name> <folder beside compose.yaml>".
  mounts="$(mktemp "${tmp}/mounts.XXXXXX")"
  find "${vps}" -type f -name '*.yaml' -exec cat {} + |
    grep -oE '\./secrets(-[a-z]+)?:/run/secrets/[a-z]+' |
    sed -E 's#^\./([^:]+):/run/secrets/(.*)$#\2 \1#' | LC_ALL=C sort -u > "${mounts}"
  {
    while IFS= read -r file; do
      text="$(cat "${file}")"
      grep -oE '(^|[^A-Za-z0-9_-])secrets-[a-z]+/[a-z][a-z0-9-]*' <<< "${text}" |
        sed -E 's#^[^s]*##'
      grep -oE '/run/secrets/[a-z]+/[a-z][a-z0-9-]*' <<< "${text}" |
        awk 'FILENAME == ARGV[1] { to[$1] = $2; next }
          { split($0, part, "/"); print ((part[4] in to) ? to[part[4]] "/" part[5] : "unmapped:" $0) }' \
          "${mounts}" -
      grep -oE '/etc/onyourleft/[a-z][a-z0-9-]*' <<< "${text}"
      # The restic scripts name their files bare: in a loop over the
      # credentials folder, and as each timer's ping file.
      if grep -qE 'secrets-restic/\$\{file\}|\$\{SECRETS\}/\$\{file\}' <<< "${text}"; then
        sed -nE 's/^[[:blank:]]*for file in ([a-z0-9 -]+); do$/\1/p' <<< "${text}" |
          tr ' ' '\n' | sed '/^$/d; s#^#secrets-restic/#'
      fi
      if grep -q 'secrets-restic' <<< "${text}"; then
        grep -oE '(^|[^A-Za-z0-9_-])ping-[a-z]+([^A-Za-z0-9_-]|$)' <<< "${text}" |
          grep -oE 'ping-[a-z]+' | sed 's#^#secrets-restic/#'
      fi
    done < <(find "${vps}" -type f ! -name '*.test.sh' | LC_ALL=C sort)
    # The instance's own folder (secrets/ beside compose.yaml), as src/ names
    # its files: SECRET_FILES' values, and every `*_FILE` constant in src/ but
    # those NOT_SECRET_FILES names.
    sed -n '/^export const SECRET_FILES = {/,/^}/p' "${src}/setup/secrets.ts" |
      sed -nE "s/^[[:blank:]]*OYL_[A-Z_]+: '([a-z0-9-]+)',?$/secrets\/\1/p"
    find "${src}" -type f -name '*.ts' ! -name '*.test.ts' -exec cat {} + |
      grep -E '^(export )?const [A-Z][A-Z0-9_]*_FILE\b' |
      while IFS= read -r line; do
        name="$(sed -E 's/^(export )?const ([A-Z0-9_]+).*/\2/' <<< "${line}")"
        case " ${NOT_SECRET_FILES} " in *" ${name} "*) continue ;; esac
        value="$(sed -nE "s/^(export )?const [A-Z0-9_]+(: string)? = '([a-z][a-z0-9.-]*)'( as const)?;$/\3/p" <<< "${line}")"
        if [ -n "${value}" ]; then printf 'secrets/%s\n' "${value}"; else printf 'unparsed:%s\n' "${name}"; fi
      done
  } | LC_ALL=C sort -u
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

printf '\n%d passed, %d failed\n' "${pass}" "${fail}"
[ "${fail}" -eq 0 ]
