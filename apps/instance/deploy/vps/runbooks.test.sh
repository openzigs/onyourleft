#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# The secrets rotation table in docs/self-hosting/vps-runbooks.md names every
# secret file the VPS deploy reads (#3733).
#
# The list is DERIVED, never written down here: from the compose files, Alloy's
# config and the scripts beside this file (every path into secrets-restic/,
# secrets-alloy/, the mount points they are read at, and /etc/onyourleft/, and
# the file lists the restic scripts loop over), and from the instance's own
# secrets folder as apps/instance/src names its files. A secret a later change
# adds to any of them, and forgets to put in the table, is red here; so is a
# row for a file nothing reads any more. It runs in the `vps` shard with the
# other suites of this folder, so a change to any script here runs it.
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

# derive <vps dir> <src dir>: every secret file the deploy reads, one a line,
# as the table names it (secrets-restic/repository), sorted.
derive() {
  local vps="$1" src="$2" file text
  {
    for file in "${vps}"/*.sh "${vps}"/*.yaml "${vps}/alloy/config.alloy"; do
      case "${file}" in *.test.sh) continue ;; esac
      [ -f "${file}" ] || continue
      text="$(cat "${file}")"
      grep -oE '(^|[^A-Za-z0-9_-])secrets-(restic|alloy)/[a-z][a-z0-9-]*' <<< "${text}" |
        sed -E 's#^[^s]*##'
      grep -oE '/run/secrets/(restic|alloy)/[a-z][a-z0-9-]*' <<< "${text}" |
        sed -E 's#^/run/secrets/#secrets-#'
      grep -oE '/run/secrets/onyourleft/[a-z][a-z0-9-]*' <<< "${text}" |
        sed -E 's#^/run/secrets/onyourleft/#secrets/#'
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
    done
    # The instance's own folder (secrets/ beside compose.yaml), as src/ names
    # its files: SECRET_FILES' values, and the SMTP password and setup code.
    sed -n '/^export const SECRET_FILES = {/,/^}/p' "${src}/setup/secrets.ts" |
      sed -nE "s/^[[:blank:]]*OYL_[A-Z_]+: '([a-z0-9-]+)',?$/secrets\/\1/p"
    sed -nE "s/^export const SMTP_PASSWORD_FILE = '([a-z0-9-]+)';$/secrets\/\1/p" "${src}/mail/smtp-settings.ts"
    sed -nE "s/^export const SETUP_CODE_FILE = '([a-z0-9-]+)';$/secrets\/\1/p" "${src}/setup/setup-code.ts"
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

mkdir -p "${tmp}/vps/alloy"
cp "${HERE}"/*.sh "${HERE}"/*.yaml "${tmp}/vps/"
cp "${HERE}/alloy/config.alloy" "${tmp}/vps/alloy/"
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

printf '\n%d passed, %d failed\n' "${pass}" "${fail}"
[ "${fail}" -eq 0 ]
