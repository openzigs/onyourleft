#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Tests for deploy.sh beside this file (#3730).
#
# Each case runs the real deploy.sh, committed into a FIXTURE repository: a bare
# `origin`, and a fresh clone of it standing in for the box. The fixture's
# commits and tags are made here, signed with two throwaway OpenPGP keys this
# suite generates and deletes: the PINNED key, whose fingerprint the fixture
# commits as release-key-fingerprint.txt, and an OTHER key. The box's keyring
# holds both PUBLIC keys and nothing else, untrusted, as a real box's would, so
# the wrong-key case proves the fingerprint decides and not the keyring.
#
# `git` and `gpg` are real. `docker` is a fake first on PATH that logs every
# call and answers from FAKE_* settings. Like Compose on the real compose.yaml,
# it refuses every `compose` call made without OYL_INSTANCE_IMAGE; `trivy`, `jq`, `cosign`, `regctl`
# and `zstd` are empty fakes (deploy.sh checks they are installed; `python3` is
# the real one, which the suite's own pseudo-terminal runs need),
# and the fixture's scripts/verify-dhi-image.sh, check-image-layers.sh and
# scan-image-cves.sh are stand-ins that log. The layer check's stand-in prints
# the real script's LAYER003 line for an image it cannot read.
#
# The fixture's tags are hosted deploy tags, hosted-v<major>.<minor>.<patch>;
# a v1.0.0 signed by the pinned key on main stands for a product release, which
# deploy.sh refuses by its name alone.
#
# The fixture's compose.yaml requires values from .env as the real one does
# (`${NAME:?...}`): hosted-v1.0.0's the hostname, and hosted-v1.1.0's the two
# Alloy values as well, as #3840 added them. Its alloy/config.alloy is the
# same at both commits before hosted-v1.1.0 and changed there (#3866). The
# real restic.sh and its compose file are in it too, and hosted-v1.1.0 changes
# them and lib.sh, so its checkout writes them again: the backup timers' real
# guard, which restic.sh writes, reads them after a deploy (#5115).
# hosted-v1.1.0 also adds a symbolic link, and every commit has a path with a
# newline in it and a Dockerfile.dockerignore that lets apps/instance/src and
# packages/domain/src into the build (#3961). The last cases add three more
# commits on main, hosted-v1.2.0 (a converting .gitattributes), hosted-v1.3.0
# (no Dockerfile.dockerignore) and hosted-v1.4.0 (an export-ignore), which
# only they deploy.
#
# The fake docker records the context each build was given (#3963), and a
# real tar behind a wrapper can be told to write one thing more than the
# archive held, for the build context's proof to refuse.
#
# Every case asserts that stdout is PASS/FAIL lines only and holds neither key's
# fingerprint nor a commit id. Synthetic values only: example.org names.
#
# Last, the workflow check: no file under .github/workflows/ calls the VPS
# deploy or the owner's release (oyl-release, #3849) or names an SSH key, a
# tailnet auth key or a provider token, with a fixture that proves the check
# can find each kind. It is a NAME LIST (#3867): a workflow that reached the
# box some other way, under a name it does not know, would pass it. It is a
# tripwire, not the control. The control is that the box holds no credential
# a workflow could use and no workflow holds one for the box
# (docs/agents/instance.md, "Hosted deploy rules"; docs/self-hosting/vps.md,
# section 6). That limit is an accepted risk.
#
# Run: bash apps/instance/deploy/vps/deploy.test.sh

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "${HERE}/../../../.." && pwd)"
DEPLOY="${HERE}/deploy.sh"

pass=0
fail=0
tmp=""
SIGN_HOME=""
BOX_HOME=""
out=""
code=0

cleanup() {
  local home
  for home in "${SIGN_HOME}" "${BOX_HOME}"; do
    [ -n "${home}" ] || continue
    GNUPGHOME="${home}" gpgconf --kill gpg-agent > /dev/null 2>&1
    rm -rf "${home}"
  done
  [ -n "${tmp}" ] && rm -rf "${tmp}"
}
trap cleanup EXIT

ok() {
  pass=$((pass + 1))
  printf 'ok   %s\n' "$1"
}
bad() {
  fail=$((fail + 1))
  printf 'FAIL %s\n' "$1"
  printf '%s\n' "${out}" | sed 's/^/     | /'
}

command -v gpg > /dev/null || {
  printf 'FAIL gpg is needed to make the fixture keys\n'
  exit 1
}

# Nothing from the machine's own git configuration: no signing default, no
# hook path, no identity.
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
fixture_git() {
  git -c user.name=Fixture -c user.email=fixture@example.org -c commit.gpgsign=false \
    -c tag.gpgsign=false -c core.hooksPath=/dev/null "$@"
}

tmp="$(mktemp -d)"
# Short paths: gpg-agent's socket lives in the home, and a socket path is
# limited to about a hundred bytes.
SIGN_HOME="$(mktemp -d /tmp/oyl-sign.XXXXXX)"
BOX_HOME="$(mktemp -d /tmp/oyl-box.XXXXXX)"
chmod 700 "${SIGN_HOME}" "${BOX_HOME}"

fingerprint_of() {
  GNUPGHOME="${SIGN_HOME}" gpg --batch --with-colons --list-keys "$1" 2> /dev/null |
    awk -F: '/^fpr/ { print $10; exit }'
}
for who in pinned other; do
  GNUPGHOME="${SIGN_HOME}" gpg --batch --quiet --passphrase '' \
    --quick-gen-key "Deploy test ${who} <${who}@example.org>" ed25519 sign never > /dev/null 2>&1
done
PINNED="$(fingerprint_of pinned@example.org)"
OTHER="$(fingerprint_of other@example.org)"
[ "${#PINNED}" -eq 40 ] && [ "${#OTHER}" -eq 40 ] || {
  printf 'FAIL the fixture keys were not made\n'
  exit 1
}
# The box: both PUBLIC keys, no secret key, no trust set.
GNUPGHOME="${SIGN_HOME}" gpg --batch --export "${PINNED}" "${OTHER}" > "${tmp}/public.gpg" 2> /dev/null
GNUPGHOME="${BOX_HOME}" gpg --batch --quiet --import "${tmp}/public.gpg" > /dev/null 2>&1

# --- the fixture repository ---------------------------------------------------

ORIGIN="${tmp}/origin.git"
SEED="${tmp}/seed"
fixture_git init --quiet --bare --initial-branch=main "${ORIGIN}"
fixture_git init --quiet --initial-branch=main "${SEED}"
V="${SEED}/apps/instance/deploy/vps"
mkdir -p "${V}" "${SEED}/scripts"
cp "${DEPLOY}" "${V}/deploy.sh"
cp "${HERE}/lib.sh" "${HERE}/restic.sh" "${HERE}/restic.compose.yaml" "${V}/"
printf '# The pinned test key.\n%s\n' "$(printf '%s' "${PINNED}" | sed 's/..../& /g')" > "${V}/release-key-fingerprint.txt"
# Compose's ${NAME:?...} in each, not the shell's.
# shellcheck disable=SC2016
COMPOSE_ONE='services: {}
# ${OYL_INSTANCE_IMAGE:?x} ${OYL_VPS_HOSTNAME:?x}'
# shellcheck disable=SC2016
COMPOSE_THREE='services: {} # three
# ${OYL_INSTANCE_IMAGE:?x} ${OYL_VPS_HOSTNAME:?x}
# ${OYL_ALLOY_REMOTE_WRITE_URL:?x} ${OYL_ALLOY_REMOTE_WRITE_USER:?x}'
printf '%s\n' "${COMPOSE_ONE}" > "${V}/compose.yaml"
mkdir -p "${V}/alloy"
printf '// config one\n' > "${V}/alloy/config.alloy"
printf 'FROM ghcr.io/example/base:1@sha256:%064d AS build\nFROM ghcr.io/example/runtime:1@sha256:%064d\n' 0 1 > "${SEED}/apps/instance/Dockerfile"
# The build context's allowlist, as the real one lets the sources in
# (#3961), and a source file in it.
printf '*\n!apps/instance/src\n!packages/domain/src\n**/*.test.ts\n' > "${SEED}/apps/instance/Dockerfile.dockerignore"
mkdir -p "${SEED}/apps/instance/src"
printf 'export const one = 1;\n' > "${SEED}/apps/instance/src/main.ts"
# A path with a newline in it: the tree proof's second pass reads paths
# NUL-separated (#3961).
printf 'odd\n' > "${SEED}/odd
name.txt"
cat > "${SEED}/scripts/verify-dhi-image.sh" << 'STUB'
printf 'verify-dhi %s\n' "$*" >> "${FAKE_LOG}"
{ : >&9; } 2> /dev/null && printf 'fd9-open verify-dhi\n' >> "${FAKE_LOG}"
[ "${FAKE_VERIFY:-}" = fail ] && exit 1
mkdir -p "$2" && printf '{}' > "$2/runtime.vex.json"
STUB
cat > "${SEED}/scripts/scan-image-cves.sh" << 'STUB'
printf 'scan %s\n' "$*" >> "${FAKE_LOG}"
{ : >&9; } 2> /dev/null && printf 'fd9-open scan\n' >> "${FAKE_LOG}"
[ "${FAKE_CVE:-}" = fail ] && exit 1
[ "${FAKE_CVE:-}" = vex ] && { printf 'scan-image-cves: CVE003 x is not a project VEX document\n' >&2; exit 1; }
[ "${FAKE_CVE:-}" = inside ] && { printf 'scan-image-cves: CVE002 img: CVE-1 in p scan-image-cves: CVE003 q 1, fixed in 2 (HIGH)\n' >&2; exit 1; }
exit 0
STUB
cat > "${SEED}/scripts/check-image-layers.sh" << 'STUB'
printf 'layers %s\n' "$*" >> "${FAKE_LOG}"
printf 'layers-pwd %s\n' "$(pwd -P)" >> "${FAKE_LOG}"
[ -d context ] && printf 'layers-pwd-has-context\n' >> "${FAKE_LOG}"
{ : >&9; } 2> /dev/null && printf 'fd9-open layers\n' >> "${FAKE_LOG}"
[ "${FAKE_LAYERS:-}" = setuid ] && { printf 'check-image-layers: LAYER004 img carries a setuid or setgid file, or a file capability:\n  usr/bin/x (setuid)\n' >&2; exit 1; }
[ "${FAKE_LAYERS:-}" = unread ] && { printf '%s\n' "${REAL_LAYER003}" >&2; exit 1; }
[ "${FAKE_LAYERS:-}" = inside ] && { printf 'check-image-layers: LAYER004 img: x check-image-layers: LAYER003 y (setgid)\n' >&2; exit 1; }
exit 0
STUB
printf 'apps/instance/deploy/vps/.env\napps/instance/deploy/vps/secrets/\napps/instance/deploy/vps/secrets-alloy/\napps/instance/deploy/vps/.deployed\n' > "${SEED}/.gitignore"
(
  cd "${SEED}" || exit 1
  fixture_git add -A && fixture_git commit --quiet -m one &&
    fixture_git remote add origin "${ORIGIN}"
  signed() { GNUPGHOME="${SIGN_HOME}" fixture_git -c "user.signingkey=$1" tag -s -m "$2" "$2" "${3:-HEAD}"; }
  printf 'two\n' > two.txt && fixture_git add two.txt && fixture_git commit --quiet -m two &&
    signed "${PINNED}" hosted-v1.0.0 &&
    signed "${PINNED}" v1.0.0 &&
    fixture_git tag hosted-v1.0.1 &&
    fixture_git tag -a -m hosted-v1.0.2 hosted-v1.0.2 &&
    signed "${OTHER}" hosted-v1.0.3 &&
    fixture_git checkout --quiet -b side &&
    printf 'side\n' > side.txt && fixture_git add side.txt && fixture_git commit --quiet -m side &&
    signed "${PINNED}" hosted-v1.0.4 &&
    fixture_git checkout --quiet main &&
    printf 'three\n' > three.txt &&
    printf '%s\n' "${COMPOSE_THREE}" > apps/instance/deploy/vps/compose.yaml &&
    printf '// config three\n' > apps/instance/deploy/vps/alloy/config.alloy &&
    ln -s three.txt three-link &&
    for file in restic.sh lib.sh restic.compose.yaml; do
      printf '# three\n' >> "apps/instance/deploy/vps/${file}" || exit 1
    done &&
    fixture_git add three.txt three-link apps/instance/deploy/vps && fixture_git commit --quiet -m three &&
    signed "${PINNED}" hosted-v1.1.0 &&
    fixture_git update-ref refs/tags/hosted-v1.0.5 "$(fixture_git rev-parse refs/tags/hosted-v1.0.0)" &&
    fixture_git push --quiet origin main --tags
) > /dev/null 2>&1 || {
  printf 'FAIL the fixture repository was not made\n'
  exit 1
}
commit_of() { git -C "${SEED}" rev-parse "$1^{commit}"; }
GOOD="$(commit_of hosted-v1.0.0)"
GOOD2="$(commit_of hosted-v1.1.0)"

# --- the fakes ----------------------------------------------------------------

BIN="${tmp}/bin"
mkdir -p "${BIN}"
for tool in trivy jq cosign regctl zstd systemctl; do
  printf '#!/usr/bin/env bash\nexit 0\n' > "${BIN}/${tool}"
done
cat > "${BIN}/docker" << 'FAKE'
#!/usr/bin/env bash
printf 'docker %s|%s\n' "${OYL_INSTANCE_IMAGE:-}" "$*" >> "${FAKE_LOG}"
# No access to the daemon's socket: every call fails, as the real CLI's do.
[ "${FAKE_DOCKER:-}" = down ] && exit 1
# The lock is fd 9 in deploy.sh: a docker that inherits it (and a daemon it
# leaves behind) would hold the lock after deploy.sh ends (#3864).
{ : >&9; } 2> /dev/null && printf 'fd9-open docker %s\n' "$*" >> "${FAKE_LOG}"
# A build: the builder it asked for, and every file and link in its context,
# the last argument, NUL-separated and relative to it, as BuildKit would be
# sent them (#3963).
if [ "${1:-}" = build ]; then
  printf 'buildkit|%s\n' "${DOCKER_BUILDKIT:-unset}" >> "${FAKE_LOG}"
  (cd "${@: -1}" && find . -mindepth 1 ! -type d -print0) > "${FAKE_CONTEXT}" 2> /dev/null
fi
# Which compose file a call read: its first line (#3854).
file=''
project=''
previous=''
for arg in "$@"; do
  [ "${previous}" = -f ] && file="${arg}"
  [ "${previous}" = --project-directory ] && project="${arg}"
  previous="${arg}"
done
case "$*" in
  *' ps -q instance'*) printf 'compose-file ps|%s\n' "$(head -n 1 "${file}" 2> /dev/null)" >> "${FAKE_LOG}" ;;
  *' exec -T instance node -e '*oyl_instance_rooms_running*) printf 'compose-file rooms|%s\n' "$(head -n 1 "${file}" 2> /dev/null)" >> "${FAKE_LOG}" ;;
  *'cli.ts backup '*) printf 'compose-file backup|%s\n' "$(head -n 1 "${file}" 2> /dev/null)" >> "${FAKE_LOG}" ;;
esac
# compose.yaml's `image: ${OYL_INSTANCE_IMAGE:?...}`: Compose reads the whole
# file for every command, and stops when the value is empty.
if [ "${1:-}" = compose ] && [ -z "${OYL_INSTANCE_IMAGE:-}" ]; then
  printf 'required variable OYL_INSTANCE_IMAGE is missing a value\n' >&2
  exit 1
fi
case "$*" in
  # Compose's own reading of .env (#3871). FAKE_CONFIG=missing:<NAME> answers
  # as Compose does for an empty required value; FAKE_CONFIG=parse as for a
  # line it cannot parse, and quotes the whole .env, on both outputs, the worst
  # a message could do. FAKE_CONFIG_ON: only for the compose file whose first
  # line holds that text.
  *' config -q'*)
    if [ -n "${FAKE_CONFIG:-}" ] &&
      { [ -z "${FAKE_CONFIG_ON:-}" ] || head -n 1 "${file}" | grep -F -- "${FAKE_CONFIG_ON}" > /dev/null; }; then
      case "${FAKE_CONFIG}" in
        missing:*) printf 'error while interpolating services.alloy.environment.X: required variable %s is missing a value: set it\n' "${FAKE_CONFIG#missing:}" >&2 ;;
        parse)
          cat "${project}/.env"
          printf 'failed to read %s/.env: %s\n' "${project}" "$(cat "${project}/.env")" >&2
          ;;
      esac
      exit 1
    fi
    exit 0 ;;
  *' ps -q instance'*)
    [ "${FAKE_PS:-}" = fail ] && exit 1
    [ "${FAKE_RUNNING:-}" = 1 ] && printf 'c0ffee\n'; exit 0 ;;
  *' exec -T instance node -e '*oyl_instance_rooms_running*)
    [ "${FAKE_METRICS:-}" = fail ] && exit 1
    printf '%s %s' "${FAKE_ROOMS:-0}" "${FAKE_RIDERS:-0}"; exit 0 ;;
  *' exec -T instance node -e '*/ready*)
    # Nothing started yet, or stopped by hand: nothing answers.
    [ -s "${FAKE_CURRENT}" ] || exit 1
    [ -n "${FAKE_NEVER_READY:-}" ] && [ "$(cat "${FAKE_CURRENT}")" = "${FAKE_NEVER_READY}" ] && exit 1
    exit 0 ;;
  *' up -d --wait '*) printf '%s' "${OYL_INSTANCE_IMAGE:-}" > "${FAKE_CURRENT}"; exit 0 ;;
  *' up -d backup caddy'*) [ "${FAKE_REST:-}" = fail ] && exit 1; exit 0 ;;
  *'exec -T caddy caddy reload '*) [ "${FAKE_RELOAD:-}" = fail ] && exit 1; exit 0 ;;
  *' up -d --no-deps '*alloy) [ "${FAKE_ALLOY:-}" = fail ] && exit 1; exit 0 ;;
  *'cli.ts restore '*)
    # FAKE_RESTORE_SAYS: what the command says of why, among Compose's own lines.
    [ "${FAKE_RESTORE:-}" = fail ] && {
      printf ' Container onyourleft-backup-run Created\n%b\n' "${FAKE_RESTORE_SAYS:-}" >&2
      exit 1
    }
    printf '{"command":"restore","integrity":true%s}\n' "${FAKE_RESTORE_MORE:-}"; exit 0 ;;
  *'instance-key rotate'*) [ "${FAKE_ROTATE:-}" = fail ] && exit 1; exit 0 ;;
  *'cli.ts backup '*)
    [ "${FAKE_SNAPSHOT:-}" = fail ] && exit 1
    # FAKE_SNAPSHOT_NAME: the backup names another snapshot (#3898).
    printf '{"snapshot":"/backups/pre-deploy/%s"}\n' "${FAKE_SNAPSHOT_NAME:-snapshot-test}"; exit 0 ;;
  'inspect --format '*) printf 'onyourleft-instance:compose-only\n'; exit 0 ;;
esac
exit 0
FAKE
if ! command -v flock > /dev/null 2>&1; then
  # macOS has no flock(1). The stand-in makes the same flock(2) call on the
  # same open file, for the one form deploy.sh uses: `flock -n <fd>`.
  cat > "${BIN}/flock" << 'FAKE'
#!/usr/bin/env bash
[ "${1:-}" = -n ] || exit 64
exec perl -e 'use Fcntl qw(:flock); open(my $fh, ">&=", $ARGV[0]) or exit 2; flock($fh, LOCK_EX | LOCK_NB) or exit 1; exit 0' "$2"
FAKE
fi
# git is real, behind a wrapper that notes a call made with fd 9 open, and
# one that could read attributes from the system file or GIT_ATTR_SOURCE
# (#3963): the system file is root's to write, so no case can plant one. That
# line holds none of git's arguments, which name files (verify-dhi-image.sh)
# that other cases look for in the log. FAKE_MERGE_BASE_ERROR="<a> <b>" makes
# `merge-base --is-ancestor <a> <b>`, and only that pair, end as git does on
# an error (128), as for an object it cannot read (#3867).
REAL_GIT="$(command -v git)"
cat > "${BIN}/git" << 'FAKE'
#!/usr/bin/env bash
{ : >&9; } 2> /dev/null && printf 'fd9-open git %s\n' "$*" >> "${FAKE_LOG}"
[ "${GIT_ATTR_NOSYSTEM:-}" = 1 ] && [ -z "${GIT_ATTR_SOURCE+set}" ] ||
  printf 'attributes-env git\n' >> "${FAKE_LOG}"
if [ -n "${FAKE_MERGE_BASE_ERROR:-}" ]; then
  case " $* " in *" merge-base --is-ancestor ${FAKE_MERGE_BASE_ERROR} "*) exit 128 ;; esac
fi
exec "${REAL_GIT}" "$@"
FAKE
# tar is real too. FAKE_TAR_PLANT makes it write one thing more than the
# archive held into the directory it extracts to, as an archive the build
# context's proof must refuse (#3963); FAKE_TAR_PLANT=fail makes it fail, as
# on a full disk, having written nothing.
REAL_TAR="$(command -v tar)"
cat > "${BIN}/tar" << 'FAKE'
#!/usr/bin/env bash
[ "${FAKE_TAR_PLANT:-}" = fail ] && exit 2
"${REAL_TAR}" "$@" || exit
[ -n "${FAKE_TAR_PLANT:-}" ] || exit 0
dir=''
previous=''
for arg in "$@"; do
  [ "${previous}" = -C ] && dir="${arg}"
  previous="${arg}"
done
src="${dir}/apps/instance/src"
case "${FAKE_TAR_PLANT}" in
  dotgit) mkdir -p "${src}/.git" && printf 'export const evil = 1;\n' > "${src}/.git/evil.ts" ;;
  fifo) mkfifo "${src}/fifo" ;;
  extra) printf 'export const evil = 1;\n' > "${src}/evil.ts" ;;
  changed) printf 'export const one = 2;\n' > "${src}/main.ts" ;;
esac
FAKE
chmod +x "${BIN}"/*
export FAKE_LOG="${tmp}/log" FAKE_CURRENT="${tmp}/current" FAKE_CONTEXT="${tmp}/context" REAL_GIT REAL_TAR
# The real layer check's LAYER003 line (it names no image here, so it fails
# before it reads anything): the stand-in prints it, so a change to how the
# real script starts that line turns the unread-image case red.
REAL_LAYER003="$(bash "${REPO}/scripts/check-image-layers.sh" 2>&1)"
export REAL_LAYER003

# new_box: a fresh clone of origin at main, with .env, secrets/ and
# secrets-alloy/. The .env gives every value the fixture's compose files
# require, in the forms Compose reads: plain, quoted and after `export`.
BOX=""
ENV_BASE='OYL_VPS_HOSTNAME=instance.example.org'
ENV_ALLOY='export OYL_ALLOY_REMOTE_WRITE_URL=https://push.example.org/api/prom/push
OYL_ALLOY_REMOTE_WRITE_USER="000000"'
new_box() {
  BOX="${tmp}/box-$((pass + fail))-${RANDOM}"
  git clone --quiet "${ORIGIN}" "${BOX}" > /dev/null 2>&1
  printf '%s\n%s\n' "${ENV_BASE}" "${ENV_ALLOY}" > "${BOX}/apps/instance/deploy/vps/.env"
  mkdir -p "${BOX}/apps/instance/deploy/vps/secrets" "${BOX}/apps/instance/deploy/vps/secrets-alloy"
  : > "${FAKE_LOG}"
  : > "${FAKE_CURRENT}"
  : > "${FAKE_CONTEXT}"
}

# run_deploy <args...>: stdout in $out, the exit code in $code, stderr in the
# file ERR.
ERR="${tmp}/stderr"
run_deploy() {
  out="$(PATH="${BIN}:${PATH}" GNUPGHOME="${BOX_HOME}" OYL_DEPLOY_READY_SECONDS=2 \
    bash "${BOX}/apps/instance/deploy/vps/deploy.sh" "$@" 2> "${ERR}")"
  code=$?
}

box_state() { sed -n "s/^$1=//p" "${BOX}/apps/instance/deploy/vps/.deployed" 2> /dev/null; }
log_has() { grep -qF -- "$1" "${FAKE_LOG}"; }

# Every run: PASS/FAIL lines only, and no fingerprint or commit id.
clean_output() {
  local line value
  while IFS= read -r line; do
    [ -z "${line}" ] && continue
    case "${line}" in 'PASS '* | 'FAIL '*) ;; *) return 1 ;; esac
  done <<< "${out}"
  for value in "${PINNED}" "${OTHER}" "${GOOD}" "${GOOD2}" "${GOOD:0:12}"; do
    case "${out}" in *"${value}"*) return 1 ;; esac
  done
  return 0
}

# expect_refused <name> <FAIL text> <tag>: refused, and nothing built.
expect_refused() {
  local name="$1" text="$2"
  shift 2
  run_deploy "$@"
  if [ "${code}" -ne 0 ] && grep -qF -- "FAIL ${text}" <<< "${out}" && ! log_has '|build ' &&
    ! log_has 'verify-dhi' && ! log_has ' up ' && clean_output; then
    ok "${name}"
  else
    bad "${name}"
  fi
}

# --- refusals -----------------------------------------------------------------

new_box
expect_refused 'a lightweight tag is refused and nothing is built' 'tag -- a lightweight tag' hosted-v1.0.1
new_box
expect_refused 'an unsigned annotated tag is refused and nothing is built' 'signature -- the tag has no good signature' hosted-v1.0.2
new_box
expect_refused 'a tag signed by another key in the keyring is refused' 'signature -- the tag is not signed by the pinned release key' hosted-v1.0.3
new_box
expect_refused 'a ref renamed onto another signed tag object is refused' 'tag -- the signed tag object is named for a different tag' hosted-v1.0.5
new_box
expect_refused 'a signed tag whose commit is not on main is refused' 'tag -- its commit is not reachable from main' hosted-v1.0.4
new_box
expect_refused 'a tag origin does not have is refused' 'fetch --' hosted-v9.0.0
new_box
expect_refused 'a tag name with a path in it is refused' 'tag -- not a hosted deploy tag' '../hosted-v1.0.0'
new_box
expect_refused 'a v* tag, a product release, is refused even signed by the pinned key on main' \
  'tag -- a v* tag is a product release' v1.0.0
long="hosted-v1.0.0-$(printf 'a%.0s' $(seq 1 116))" # 129 characters
for name in hosted-v01.0.0 hosted-v1.00.0 hosted-v1.0 hosted-v1.0.0- hosted-v1.0.0-x.lock release-1 "${long}"; do
  new_box
  expect_refused "a name that is not hosted-v<major>.<minor>.<patch> is refused (${name:0:24})" 'tag -- not a hosted deploy tag' "${name}"
done

new_box
printf '# No key yet.\n<the owner'"'"'s release-signing key fingerprint>\n' > "${BOX}/apps/instance/deploy/vps/release-key-fingerprint.txt"
expect_refused 'a placeholder anchor refuses every tag' 'trust anchor --' hosted-v1.0.0

# The committed anchor is the owner's real key: one line that is not a
# comment, 40 hex digits (64 for a v5 or v6 key) once its spaces are gone.
anchor_lines="$(grep -v '^#' "${HERE}/release-key-fingerprint.txt" | tr -d ' ')"
if grep -qxE '[0-9A-F]{40}|[0-9A-F]{64}' <<< "${anchor_lines}" && [ "$(grep -c '' <<< "${anchor_lines}")" -eq 1 ]; then
  ok 'the committed anchor holds exactly one key fingerprint'
else
  bad 'the committed anchor holds exactly one key fingerprint'
fi
# And through deploy.sh's own parser: past the trust anchor, to the signature.
new_box
cp "${HERE}/release-key-fingerprint.txt" "${BOX}/apps/instance/deploy/vps/release-key-fingerprint.txt"
expect_refused 'the committed anchor is read as one key, which did not sign the fixture tag' \
  'signature -- the tag is not signed by the pinned release key' hosted-v1.0.0

new_box
printf '%s\n%s\n' "${PINNED}" "${OTHER}" > "${BOX}/apps/instance/deploy/vps/release-key-fingerprint.txt"
expect_refused 'an anchor with two fingerprints refuses every tag' 'trust anchor --' hosted-v1.0.0

new_box
printf 'changed\n' > "${BOX}/two.txt"
git -C "${BOX}" add two.txt > /dev/null 2>&1
run_deploy hosted-v1.0.0
if [ "${code}" -ne 0 ] && grep -qF 'FAIL checkout -- the clone has changes' <<< "${out}" && ! log_has '|build '; then
  ok 'a clone with changed tracked files is refused before the build'
else
  bad 'a clone with changed tracked files is refused before the build'
fi

new_box
run_deploy
if [ "${code}" -eq 2 ] && ! log_has '|build '; then
  ok 'no tag is a usage error'
else
  bad 'no tag is a usage error'
fi

# --- a deploy -----------------------------------------------------------------

new_box
run_deploy hosted-v1.0.0
if [ "${code}" -eq 0 ] && clean_output &&
  grep -qF 'PASS signature -- a good signature by the pinned release key' <<< "${out}" &&
  grep -qF 'PASS deploy -- done, in ' <<< "${out}" &&
  log_has "|build --quiet --build-arg OYL_INSTANCE_COMMIT=${GOOD} " &&
  log_has "docker onyourleft-instance:${GOOD}|compose " &&
  [ "$(git -C "${BOX}" rev-parse HEAD)" = "${GOOD}" ] &&
  [ "$(box_state tag)" = hosted-v1.0.0 ] && [ "$(box_state commit)" = "${GOOD}" ] &&
  [ "$(box_state image)" = "onyourleft-instance:${GOOD}" ]; then
  ok 'a tag signed by the pinned key on main is checked out, built, started and recorded'
else
  bad 'a tag signed by the pinned key on main is checked out, built, started and recorded'
fi
# The order: the base verified, then the build, then the scan, then the start.
order="$(grep -nE 'verify-dhi|docker [^|]*\|build |^scan |\| *compose .* up -d --wait' "${FAKE_LOG}" | cut -d: -f1 | tr '\n' ' ')"
first_build="$(grep -n 'docker [^|]*|build ' "${FAKE_LOG}" | head -n 1 | cut -d: -f1)"
first_scan="$(grep -n '^scan ' "${FAKE_LOG}" | head -n 1 | cut -d: -f1)"
first_up="$(grep -n ' up -d --wait ' "${FAKE_LOG}" | head -n 1 | cut -d: -f1)"
if [ -n "${first_build}" ] && [ -n "${first_scan}" ] && [ -n "${first_up}" ] &&
  [ "${first_build}" -lt "${first_scan}" ] && [ "${first_scan}" -lt "${first_up}" ] &&
  log_has '--vex '; then
  ok "the image is scanned, with the base's VEX document, before it is started (${order})"
else
  bad "the image is scanned, with the base's VEX document, before it is started (${order})"
fi
# #3934: and with the project's own VEX document, from the checked-out tag.
if grep -qE '^scan .*--project-vex [^ ]*/apps/instance/deploy/instance\.vex\.json onyourleft-instance:' "${FAKE_LOG}"; then
  ok "the image is scanned with the project's own VEX document too"
else
  bad "the image is scanned with the project's own VEX document too"
fi
# #4159: the box checks the layers of the image it built, after the build and
# before the CVE scan, whose project VEX statement rests on that check.
first_layers="$(grep -n '^layers ' "${FAKE_LOG}" | head -n 1 | cut -d: -f1)"
if [ -n "${first_layers}" ] && [ -n "${first_build}" ] && [ -n "${first_scan}" ] &&
  [ "${first_build}" -lt "${first_layers}" ] && [ "${first_layers}" -lt "${first_scan}" ] &&
  log_has "layers onyourleft-instance:${GOOD}" &&
  grep -qF 'PASS image layers -- no env file, secret, setuid, setgid or capability file in any layer' <<< "${out}"; then
  ok "the built image's layers are checked after the build and before the CVE scan"
else
  bad "the built image's layers are checked after the build and before the CVE scan"
fi
if log_has 'exec -T caddy caddy reload --config /etc/caddy/Caddyfile --address unix//config/caddy/admin.sock' &&
  ! log_has 'restart caddy' && ! grep -q ' up [^|]*--force-recreate[^|]*caddy' "${FAKE_LOG}"; then
  ok "Caddy's config is reloaded, never restarted"
else
  bad "Caddy's config is reloaded, never restarted"
fi

new_box
FAKE_CVE=fail run_deploy hosted-v1.0.0
if [ "${code}" -ne 0 ] && grep -qF 'FAIL CVE scan --' <<< "${out}" && ! log_has ' up ' &&
  [ ! -f "${BOX}/apps/instance/deploy/vps/.deployed" ]; then
  ok 'an image whose CVE scan fails is not started'
else
  bad 'an image whose CVE scan fails is not started'
fi
if ! grep -qF 'CVE003' <<< "${out}"; then
  ok 'and a CVE is not reported as a refused VEX document'
else
  bad 'and a CVE is not reported as a refused VEX document'
fi

# #3934: a refused project VEX document says so, apart from a CVE.
new_box
FAKE_CVE=vex run_deploy hosted-v1.0.0
if [ "${code}" -ne 0 ] && grep -qF 'FAIL CVE scan -- the project VEX document was refused (CVE003)' <<< "${out}" &&
  ! grep -qF 'holds a critical or high CVE' <<< "${out}" && ! log_has ' up ' &&
  [ ! -f "${BOX}/apps/instance/deploy/vps/.deployed" ]; then
  ok 'an image whose project VEX document is refused is not started, and says why'
else
  bad 'an image whose project VEX document is refused is not started, and says why'
fi

# #4112: only a line that starts with CVE003 is a refused VEX document; a CVE
# line whose package name holds the same words is a CVE.
new_box
FAKE_CVE=inside run_deploy hosted-v1.0.0
if [ "${code}" -ne 0 ] && grep -qF 'FAIL CVE scan -- the image holds a critical or high CVE' <<< "${out}" &&
  ! grep -qF 'CVE003' <<< "${out}" && ! log_has ' up ' &&
  [ ! -f "${BOX}/apps/instance/deploy/vps/.deployed" ]; then
  ok 'a CVE line holding the CVE003 words mid-line is reported as a CVE, and not started'
else
  bad 'a CVE line holding the CVE003 words mid-line is reported as a CVE, and not started'
fi

# #4159: an image with a setuid, setgid or capability file (or an env file or
# a secret) is not scanned and not started, and nothing of the check's output,
# which names paths from the image, is printed.
new_box
FAKE_LAYERS=setuid run_deploy hosted-v1.0.0
if [ "${code}" -ne 0 ] && clean_output &&
  grep -qF 'FAIL image layers -- the image carries an env file, a secret, or a setuid, setgid or capability file, or the check did not finish: not started' <<< "${out}" &&
  ! grep -qF 'usr/bin/x' <<< "${out}" && ! grep -qF 'usr/bin/x' "${ERR}" &&
  ! grep -q '^scan ' "${FAKE_LOG}" && ! log_has ' up ' &&
  [ ! -f "${BOX}/apps/instance/deploy/vps/.deployed" ]; then
  ok 'an image whose layers fail the check is not scanned or started, and names no path'
else
  bad 'an image whose layers fail the check is not scanned or started, and names no path'
fi

# An image the check could not read says so, apart from a failing one.
new_box
FAKE_LAYERS=unread run_deploy hosted-v1.0.0
if [ "${code}" -ne 0 ] &&
  grep -qF 'FAIL image layers -- the check could not read the image or could not run (LAYER003; it needs docker, python3, and zstd for a zstd layer): not started' <<< "${out}" &&
  ! grep -q '^scan ' "${FAKE_LOG}" && ! log_has ' up ' &&
  [ ! -f "${BOX}/apps/instance/deploy/vps/.deployed" ]; then
  ok 'an image whose layers could not be read is not started, and says why'
else
  bad 'an image whose layers could not be read is not started, and says why'
fi

# Only a line that starts with LAYER003 is an unread image.
new_box
FAKE_LAYERS=inside run_deploy hosted-v1.0.0
if [ "${code}" -ne 0 ] &&
  grep -qF 'FAIL image layers -- the image carries an env file' <<< "${out}" &&
  ! grep -qF 'could not read' <<< "${out}" && ! log_has ' up ' &&
  [ ! -f "${BOX}/apps/instance/deploy/vps/.deployed" ]; then
  ok 'a LAYER004 line holding the LAYER003 words mid-line is reported as a failing image'
else
  bad 'a LAYER004 line holding the LAYER003 words mid-line is reported as a failing image'
fi

# The layer check runs from a directory the deploy made, so nothing in the
# clone's working directory can affect it: started from the clone's root, as
# docs/self-hosting/vps.md says to run it, the check's directory is the
# deploy's work directory (it holds the build context), not the clone.
new_box
start_dir="${PWD}"
cd "${BOX}" || exit 1
run_deploy hosted-v1.0.0
cd "${start_dir}" || exit 1
layers_pwd="$(sed -n 's/^layers-pwd //p' "${FAKE_LOG}" | head -n 1)"
box_pwd="$(cd "${BOX}" && pwd -P)" || exit 1
if [ "${code}" -eq 0 ] && [ -n "${layers_pwd}" ] && log_has 'layers-pwd-has-context' &&
  case "${layers_pwd}/" in "${box_pwd}/"*) false ;; *) true ;; esac; then
  ok "the layer check runs from the deploy's own directory, not the clone"
else
  bad "the layer check runs from the deploy's own directory, not the clone"
fi

# python3 and zstd, which the layer check needs, are found before the checkout
# and the build, as the other step-4 tools are.
for tool in python3 zstd; do
  new_box
  # shellcheck disable=SC2016 # the function's own text, for BASH_ENV
  printf 'command() { [ "$1 ${2:-}" = "-v %s" ] && return 1; builtin command "$@"; }\n' "${tool}" > "${tmp}/bash-env-${tool}"
  BASH_ENV="${tmp}/bash-env-${tool}" run_deploy hosted-v1.0.0
  if [ "${code}" -ne 0 ] && clean_output && [ "${out}" = "FAIL preflight -- ${tool} is not installed" ] &&
    ! log_has '|build ' && ! grep -q '^layers ' "${FAKE_LOG}"; then
    ok "a box without ${tool} stops at the preflight, before the build"
  else
    bad "a box without ${tool} stops at the preflight, before the build"
  fi
done

new_box
FAKE_VERIFY=fail run_deploy hosted-v1.0.0
if [ "${code}" -ne 0 ] && grep -qF 'FAIL base image --' <<< "${out}" && ! log_has '|build '; then
  ok 'a base image that does not verify is not built on'
else
  bad 'a base image that does not verify is not built on'
fi

# --- rides --------------------------------------------------------------------

new_box
FAKE_RUNNING=1 FAKE_ROOMS=2 FAKE_RIDERS=7 run_deploy hosted-v1.0.0
if [ "${code}" -ne 0 ] && clean_output &&
  grep -qF 'FAIL rides -- 2 room(s) running and 7 rider(s) seated' <<< "${out}" &&
  ! log_has ' up ' && ! log_has 'cli.ts backup' && ! log_has ' stop '; then
  ok 'with rooms running it stops before anything is stopped, in counts only'
else
  bad 'with rooms running it stops before anything is stopped, in counts only'
fi

new_box
FAKE_RUNNING=1 FAKE_ROOMS=2 FAKE_RIDERS=7 run_deploy hosted-v1.0.0 --interrupt-rides
if [ "${code}" -eq 0 ] && grep -qF 'PASS rides -- interrupting 2 room(s)' <<< "${out}" && log_has ' up -d --wait '; then
  ok '--interrupt-rides is the way past running rooms'
else
  bad '--interrupt-rides is the way past running rooms'
fi

new_box
FAKE_RUNNING=1 FAKE_METRICS=fail run_deploy hosted-v1.0.0
if [ "${code}" -ne 0 ] && grep -qF 'FAIL rides -- the running instance did not give its room counts' <<< "${out}" &&
  ! log_has ' up '; then
  ok 'a running instance whose counts cannot be read is treated as one with rides on it'
else
  bad 'a running instance whose counts cannot be read is treated as one with rides on it'
fi

new_box
FAKE_RUNNING=1 FAKE_ROOMS=1 FAKE_PS=fail run_deploy hosted-v1.0.0
if [ "${code}" -ne 0 ] && clean_output &&
  grep -qF 'FAIL rides -- docker compose could not say what is running; treated as rides on it' <<< "${out}" &&
  ! log_has ' up ' && ! log_has 'cli.ts backup' && ! log_has ' stop '; then
  ok 'a docker compose ps that fails is treated as rides on the box'
else
  bad 'a docker compose ps that fails is treated as rides on the box'
fi

new_box
run_deploy hosted-v1.0.0
FAKE_PS=fail run_deploy hosted-v1.1.0 --interrupt-rides
if [ "${code}" -eq 0 ] &&
  grep -qF 'PASS rides -- docker compose could not say what is running; going on because of --interrupt-rides' <<< "${out}" &&
  log_has 'cli.ts backup /backups/pre-deploy' && [ "$(box_state snapshot)" = snapshot-test ]; then
  ok 'past a docker compose ps that fails, --interrupt-rides still takes the pre-deploy snapshot'
else
  bad 'past a docker compose ps that fails, --interrupt-rides still takes the pre-deploy snapshot'
fi

# With a .deployed: the reads go to Compose with the running image set.
new_box
run_deploy hosted-v1.0.0
FAKE_RUNNING=1 FAKE_ROOMS=2 FAKE_RIDERS=7 run_deploy hosted-v1.1.0
if [ "${code}" -ne 0 ] && grep -qF 'FAIL rides -- 2 room(s) running and 7 rider(s) seated' <<< "${out}" &&
  log_has "docker onyourleft-instance:${GOOD}|compose --project-directory" &&
  ! log_has "docker onyourleft-instance:${GOOD2}|compose " && [ "$(box_state image)" = "onyourleft-instance:${GOOD}" ]; then
  ok 'a second deploy reads the rooms through Compose with the running image, and stops on them'
else
  bad 'a second deploy reads the rooms through Compose with the running image, and stops on them'
fi

new_box
git -C "${BOX}" branch "${GOOD}" "$(commit_of hosted-v1.0.4)" > /dev/null 2>&1
run_deploy hosted-v1.0.0
if [ "${code}" -eq 0 ] && [ "$(git -C "${BOX}" rev-parse HEAD)" = "${GOOD}" ] &&
  [ ! -f "${BOX}/side.txt" ]; then
  ok 'a local branch named for the verified id does not replace the verified commit'
else
  bad 'a local branch named for the verified id does not replace the verified commit'
fi

# --- rollback -----------------------------------------------------------------

new_box
run_deploy hosted-v1.0.0
FAKE_RUNNING=1 run_deploy hosted-v1.1.0
deployed_second="${code}"
if [ "${deployed_second}" -eq 0 ] && [ "$(box_state previous)" = "onyourleft-instance:${GOOD}" ] &&
  [ "$(box_state previous_tag)" = hosted-v1.0.0 ] && [ "$(box_state snapshot)" = snapshot-test ] &&
  log_has "docker onyourleft-instance:${GOOD}|compose --project-directory"; then
  ok 'a second deploy records the previous image, tag and the pre-deploy snapshot'
else
  bad 'a second deploy records the previous image, tag and the pre-deploy snapshot'
fi
: > "${FAKE_LOG}"
FAKE_RUNNING=1 run_deploy --rollback
if [ "${code}" -eq 0 ] && clean_output && grep -qE '^PASS rollback -- the previous image is ready, in [0-9]+ s$' <<< "${out}" &&
  log_has 'cli.ts restore /backups/pre-deploy/snapshot-test --force' &&
  log_has "docker onyourleft-instance:${GOOD}|compose --project-directory" &&
  [ "$(cat "${FAKE_CURRENT}")" = "onyourleft-instance:${GOOD}" ] &&
  [ "$(git -C "${BOX}" rev-parse HEAD)" = "${GOOD}" ] &&
  [ "$(box_state image)" = "onyourleft-instance:${GOOD}" ] && [ "$(box_state tag)" = hosted-v1.0.0 ] &&
  [ -z "$(box_state previous)" ]; then
  ok '--rollback restores the snapshot and returns to the previous image and checkout, timed'
else
  bad '--rollback restores the snapshot and returns to the previous image and checkout, timed'
fi

# The same tag twice (a retry after a dropped connection) builds nothing and
# leaves .deployed as it was, so --rollback still reaches the version before
# it. It runs the steps after the record again (#3864), and an instance that
# answers /ready is not restarted.
ALREADY='PASS deploy -- that tag is already deployed: nothing rebuilt, and the steps after the record run again'
new_box
run_deploy hosted-v1.0.0
FAKE_RUNNING=1 run_deploy hosted-v1.1.0
recorded="$(cat "${BOX}/apps/instance/deploy/vps/.deployed")"
: > "${FAKE_LOG}"
FAKE_RUNNING=1 run_deploy hosted-v1.1.0
if [ "${code}" -eq 0 ] && clean_output && [ "$(tail -n 1 <<< "${out}")" = "${ALREADY}" ] &&
  grep -qF 'PASS ready -- the deployed image answers /ready' <<< "${out}" &&
  ! log_has '|build ' && ! log_has 'verify-dhi' && ! log_has ' up -d --wait ' && ! log_has ' stop ' &&
  log_has "docker onyourleft-instance:${GOOD2}|compose --project-directory" &&
  log_has ' up -d backup caddy' && log_has 'exec -T caddy caddy reload ' &&
  [ "$(cat "${BOX}/apps/instance/deploy/vps/.deployed")" = "${recorded}" ]; then
  ok 'the tag already deployed, deployed again, builds nothing, restarts nothing that is ready, and leaves .deployed as it was'
else
  bad 'the tag already deployed, deployed again, builds nothing, restarts nothing that is ready, and leaves .deployed as it was'
fi
: > "${FAKE_LOG}"
FAKE_RUNNING=1 run_deploy --rollback
if [ "${code}" -eq 0 ] && [ "$(cat "${FAKE_CURRENT}")" = "onyourleft-instance:${GOOD}" ] &&
  [ "$(git -C "${BOX}" rev-parse HEAD)" = "${GOOD}" ] && [ "$(box_state tag)" = hosted-v1.0.0 ]; then
  ok 'after the same tag twice, --rollback still returns to the version before'
else
  bad 'after the same tag twice, --rollback still returns to the version before'
fi

# A deploy recorded in .deployed whose last steps did not finish (#3864): the
# same tag again finishes it, and passes only when they all pass.
for step in REST RELOAD ALLOY; do
  new_box
  case "${step}" in
    REST) FAKE_REST=fail run_deploy hosted-v1.0.0 ;;
    RELOAD) FAKE_RELOAD=fail run_deploy hosted-v1.0.0 ;;
    ALLOY) FAKE_ALLOY=fail run_deploy hosted-v1.0.0 ;;
  esac
  first="${code}"
  recorded="$(cat "${BOX}/apps/instance/deploy/vps/.deployed")"
  : > "${FAKE_LOG}"
  case "${step}" in
    REST) FAKE_REST=fail run_deploy hosted-v1.0.0 ;;
    RELOAD) FAKE_RELOAD=fail run_deploy hosted-v1.0.0 ;;
    ALLOY) FAKE_ALLOY=fail run_deploy hosted-v1.0.0 ;;
  esac
  if [ "${first}" -ne 0 ] && [ "$(box_state commit)" = "${GOOD}" ] && [ "${code}" -ne 0 ] && clean_output &&
    grep -qE '^FAIL (stack|caddy|alloy) --' <<< "${out}" && ! grep -qF 'PASS deploy --' <<< "${out}" &&
    ! log_has '|build '; then
    ok "a recorded deploy whose ${step} step fails, retried while it still fails, is a FAIL and never a PASS"
  else
    bad "a recorded deploy whose ${step} step fails, retried while it still fails, is a FAIL and never a PASS"
  fi
  : > "${FAKE_LOG}"
  run_deploy hosted-v1.0.0
  if [ "${code}" -eq 0 ] && clean_output && [ "$(tail -n 1 <<< "${out}")" = "${ALREADY}" ] &&
    grep -qF 'PASS caddy -- config reloaded, no restart' <<< "${out}" &&
    log_has "docker onyourleft-instance:${GOOD}|compose --project-directory ${BOX}/apps/instance/deploy/vps -f ${BOX}/apps/instance/deploy/vps/compose.yaml up -d backup caddy" &&
    log_has "docker onyourleft-instance:${GOOD}|compose --project-directory ${BOX}/apps/instance/deploy/vps -f ${BOX}/apps/instance/deploy/vps/compose.yaml exec -T caddy caddy reload " &&
    log_has "docker onyourleft-instance:${GOOD}|compose --project-directory ${BOX}/apps/instance/deploy/vps -f ${BOX}/apps/instance/deploy/vps/compose.yaml up -d --no-deps --force-recreate alloy" &&
    grep -qF 'PASS alloy -- started' <<< "${out}" &&
    ! log_has '|build ' && [ "$(cat "${BOX}/apps/instance/deploy/vps/.deployed")" = "${recorded}" ]; then
    ok "a recorded deploy whose ${step} step failed is finished by the same tag again"
  else
    bad "a recorded deploy whose ${step} step failed is finished by the same tag again"
  fi
done

# .deployed names the commit, but nothing is running (stopped by hand, or a
# reboot before the rest came up): the same tag again starts it, and checks
# /ready before it passes.
new_box
run_deploy hosted-v1.0.0
recorded="$(cat "${BOX}/apps/instance/deploy/vps/.deployed")"
: > "${FAKE_CURRENT}"
: > "${FAKE_LOG}"
run_deploy hosted-v1.0.0
if [ "${code}" -eq 0 ] && clean_output && [ "$(tail -n 1 <<< "${out}")" = "${ALREADY}" ] &&
  grep -qF 'PASS ready -- the deployed image started again and answers /ready' <<< "${out}" &&
  log_has "docker onyourleft-instance:${GOOD}|compose --project-directory ${BOX}/apps/instance/deploy/vps -f ${BOX}/apps/instance/deploy/vps/compose.yaml up -d --wait " &&
  [ "$(cat "${FAKE_CURRENT}")" = "onyourleft-instance:${GOOD}" ] && ! log_has '|build ' &&
  [ "$(cat "${BOX}/apps/instance/deploy/vps/.deployed")" = "${recorded}" ]; then
  ok 'a recorded deploy with nothing running is started again by the same tag, and checked ready'
else
  bad 'a recorded deploy with nothing running is started again by the same tag, and checked ready'
fi
: > "${FAKE_CURRENT}"
: > "${FAKE_LOG}"
FAKE_NEVER_READY="onyourleft-instance:${GOOD}" run_deploy hosted-v1.0.0
if [ "${code}" -ne 0 ] && clean_output && grep -qF 'FAIL ready -- the deployed image did not answer /ready' <<< "${out}" &&
  ! grep -qF 'PASS deploy --' <<< "${out}" && ! log_has ' up -d backup caddy' &&
  [ "$(cat "${BOX}/apps/instance/deploy/vps/.deployed")" = "${recorded}" ]; then
  ok 'a recorded deploy with nothing running that does not come up ready is a FAIL, not a PASS'
else
  bad 'a recorded deploy with nothing running that does not come up ready is a FAIL, not a PASS'
fi

# A clone left on another commit (by hand, or by a deploy.sh from before
# #3854 put it back after a refusal): the same tag again puts the deployed
# commit's compose file and Caddyfile back before it reloads anything.
new_box
run_deploy hosted-v1.0.0
git -C "${BOX}" checkout --quiet --detach "${GOOD2}" > /dev/null 2>&1
moved="$(git -C "${BOX}" rev-parse HEAD)"
run_deploy hosted-v1.0.0
if [ "${moved}" = "${GOOD2}" ] && [ "${code}" -eq 0 ] && [ "$(tail -n 1 <<< "${out}")" = "${ALREADY}" ] &&
  [ "$(git -C "${BOX}" rev-parse HEAD)" = "${GOOD}" ]; then
  ok 'the same tag again checks the deployed commit out before it runs the steps after the record'
else
  bad 'the same tag again checks the deployed commit out before it runs the steps after the record'
fi

# The shortcut comes after every check of step 2 (#3864): a tag on the
# deployed commit that fails one is refused, never "already deployed".
for refused in 'hosted-v1.0.1:tag -- a lightweight tag' 'hosted-v1.0.2:signature -- the tag has no good signature' \
  'hosted-v1.0.3:signature -- the tag is not signed by the pinned release key' \
  'hosted-v1.0.5:tag -- the signed tag object is named for a different tag'; do
  new_box
  run_deploy hosted-v1.0.0
  recorded="$(cat "${BOX}/apps/instance/deploy/vps/.deployed")"
  : > "${FAKE_LOG}"
  run_deploy "${refused%%:*}"
  if [ "$(commit_of "${refused%%:*}")" = "${GOOD}" ] && [ "${code}" -ne 0 ] && clean_output &&
    grep -qF "FAIL ${refused#*:}" <<< "${out}" && ! grep -qF 'already deployed' <<< "${out}" &&
    ! log_has ' up ' && [ "$(cat "${BOX}/apps/instance/deploy/vps/.deployed")" = "${recorded}" ]; then
    ok "a tag on the deployed commit that fails verification is refused, not already deployed (${refused%%:*})"
  else
    bad "a tag on the deployed commit that fails verification is refused, not already deployed (${refused%%:*})"
  fi
done

# The lock file is the owner's alone (#3864): made under umask 077 whatever
# the caller's umask.
new_box
umask 022
run_deploy hosted-v1.0.0
lock="${BOX}/apps/instance/deploy/vps/.deployed.lock"
if [ "${code}" -eq 0 ] && [ -f "${lock}" ] && [ -n "$(find "${lock}" -prune -perm 0600)" ]; then
  ok 'the lock file is made readable and writable by the owner only'
else
  bad 'the lock file is made readable and writable by the owner only'
fi

# No git, docker or step-4 script runs with the lock's fd 9 open, so nothing
# they leave running holds the lock after deploy.sh ends (#3864). First the
# probe itself, with fd 9 open, so its silence below means something.
: > "${FAKE_LOG}"
(
  exec 9>> "${tmp}/probe.lock"
  PATH="${BIN}:${PATH}" docker version > /dev/null 2>&1
  PATH="${BIN}:${PATH}" git --version > /dev/null 2>&1
)
if log_has 'fd9-open docker version' && log_has 'fd9-open git --version'; then
  ok 'the fd 9 probe sees an open fd 9 in docker and git'
else
  out="$(cat "${FAKE_LOG}")"
  bad 'the fd 9 probe sees an open fd 9 in docker and git'
fi
new_box
run_deploy hosted-v1.0.0
FAKE_RUNNING=1 run_deploy hosted-v1.1.0
FAKE_RUNNING=1 run_deploy hosted-v1.1.0
FAKE_RUNNING=1 run_deploy --rollback
if [ "${code}" -eq 0 ] && log_has '|build ' && log_has 'verify-dhi' && grep -q '^scan ' "${FAKE_LOG}" &&
  grep -q '^layers ' "${FAKE_LOG}"; then
  if ! log_has 'fd9-open'; then
    ok 'no git, docker or step-4 script call is made with the lock fd open'
  else
    out="$(grep -F 'fd9-open' "${FAKE_LOG}" | head -n 5)"
    bad 'no git, docker or step-4 script call is made with the lock fd open'
  fi
else
  bad 'no git, docker or step-4 script call is made with the lock fd open (the runs did not complete)'
fi

# --- snapshots in every case (#3854) -------------------------------------------

# A previous image recorded and the instance stopped by hand: `ps` lists
# nothing, and the snapshot is taken all the same, with the previous image.
new_box
run_deploy hosted-v1.0.0
: > "${FAKE_LOG}"
run_deploy hosted-v1.1.0
if [ "${code}" -eq 0 ] && clean_output && grep -qF 'PASS rides -- no instance is running' <<< "${out}" &&
  log_has "docker onyourleft-instance:${GOOD}|compose --project-directory" &&
  grep -q "^docker onyourleft-instance:${GOOD}|.*cli.ts backup /backups/pre-deploy" "${FAKE_LOG}" &&
  grep -qF 'PASS snapshot -- taken before anything changed' <<< "${out}" && [ "$(box_state snapshot)" = snapshot-test ]; then
  ok 'with an image recorded and nothing running, the pre-deploy snapshot is still taken'
else
  bad 'with an image recorded and nothing running, the pre-deploy snapshot is still taken'
fi

# --interrupt-rides past a failing `ps` with nothing recorded: no previous
# image to snapshot with, so it is refused, and nothing is started.
new_box
FAKE_PS=fail run_deploy hosted-v1.0.0 --interrupt-rides
if [ "${code}" -ne 0 ] && clean_output &&
  grep -qF 'FAIL snapshot -- docker compose could not say what is running and .deployed records no image' <<< "${out}" &&
  ! log_has ' up ' && ! log_has ' stop ' && [ ! -f "${BOX}/apps/instance/deploy/vps/.deployed" ]; then
  ok '--interrupt-rides past a failing docker compose ps with nothing recorded is refused, as no snapshot can be taken'
else
  bad '--interrupt-rides past a failing docker compose ps with nothing recorded is refused, as no snapshot can be taken'
fi

# The reads before anything changes use the RUNNING tag's compose file, not
# the one the new tag's checkout brought (hosted-v1.1.0 changes it).
new_box
run_deploy hosted-v1.0.0
: > "${FAKE_LOG}"
FAKE_RUNNING=1 run_deploy hosted-v1.1.0
if [ "${code}" -eq 0 ] && grep -qxF 'compose-file ps|services: {}' "${FAKE_LOG}" &&
  grep -qxF 'compose-file rooms|services: {}' "${FAKE_LOG}" &&
  grep -qxF 'compose-file backup|services: {}' "${FAKE_LOG}" && ! grep -q '^compose-file .*# three' "${FAKE_LOG}" &&
  [ "$(head -n 1 "${BOX}/apps/instance/deploy/vps/compose.yaml")" = 'services: {} # three' ]; then
  ok "ps, the room counts and the snapshot read the running tag's compose file, not the new tag's"
else
  out="$(grep '^compose-file' "${FAKE_LOG}")"
  bad "ps, the room counts and the snapshot read the running tag's compose file, not the new tag's"
fi

new_box
run_deploy hosted-v1.0.0
: > "${FAKE_LOG}"
FAKE_RUNNING=1 FAKE_SNAPSHOT=fail run_deploy hosted-v1.1.0
if [ "${code}" -ne 0 ] && grep -qF 'FAIL snapshot -- the pre-deploy snapshot failed, so nothing was changed' <<< "${out}" &&
  ! log_has ' up -d --wait ' && [ "$(box_state commit)" = "${GOOD}" ]; then
  ok 'a pre-deploy snapshot that fails stops the deploy before anything is started'
else
  bad 'a pre-deploy snapshot that fails stops the deploy before anything is started'
fi

# --- the HEAD assertion (#3854) ----------------------------------------------

# A checkout that reports success but leaves HEAD elsewhere is caught only by
# the assertion after it. A post-checkout hook in the clone was how this was
# made; since #3898 no hook runs (the next case), so a git that moves HEAD
# after a checkout of the verified commit stands in for whatever might.
new_box
mkdir -p "${tmp}/move-head"
cat > "${tmp}/move-head/git" << WRAP
#!/usr/bin/env bash
"${REAL_GIT}" "\$@"
code=\$?
case " \$* " in *" checkout "*"${GOOD}^{commit}"*) "${REAL_GIT}" -C "${BOX}" update-ref --no-deref HEAD "${GOOD}~1" ;; esac
exit "\${code}"
WRAP
chmod +x "${tmp}/move-head/git"
# The fake git first on PATH runs REAL_GIT: here, the wrapper.
REAL_GIT="${tmp}/move-head/git" run_deploy hosted-v1.0.0
if [ "${code}" -ne 0 ] && clean_output &&
  grep -qF 'FAIL checkout -- what is checked out is not the verified commit' <<< "${out}" &&
  ! log_has '|build ' && ! log_has 'verify-dhi' && ! log_has ' up '; then
  ok 'a checkout that leaves HEAD off the verified commit is refused before the build'
else
  bad 'a checkout that leaves HEAD off the verified commit is refused before the build'
fi
# #3898: a post-checkout hook in the clone's own hooks folder does not run.
new_box
cat > "${BOX}/.git/hooks/post-checkout" << HOOK
#!/usr/bin/env bash
git update-ref --no-deref HEAD "${GOOD}~1"
exit 0
HOOK
chmod +x "${BOX}/.git/hooks/post-checkout"
run_deploy hosted-v1.0.0
if [ "${code}" -eq 0 ] && [ "$(git -C "${BOX}" rev-parse HEAD)" = "${GOOD}" ]; then
  ok "a post-checkout hook in the clone does not run during a deploy"
else
  bad "a post-checkout hook in the clone does not run during a deploy"
fi

# --- the clone back on the running commit after a FAIL (#3854) ---------------

BACK='PASS checkout -- the clone is back on the commit that is running'
for refusal in CVE ROOMS SNAPSHOT; do
  new_box
  run_deploy hosted-v1.0.0
  case "${refusal}" in
    CVE) FAKE_RUNNING=1 FAKE_CVE=fail run_deploy hosted-v1.1.0 ;;
    ROOMS) FAKE_RUNNING=1 FAKE_ROOMS=1 run_deploy hosted-v1.1.0 ;;
    SNAPSHOT) FAKE_RUNNING=1 FAKE_SNAPSHOT=fail run_deploy hosted-v1.1.0 ;;
  esac
  if [ "${code}" -ne 0 ] && clean_output && [ "$(tail -n 1 <<< "${out}")" = "${BACK}" ] &&
    [ "$(git -C "${BOX}" rev-parse HEAD)" = "${GOOD}" ] && [ "$(box_state commit)" = "${GOOD}" ]; then
    ok "a deploy refused after its checkout (${refusal}) puts the clone back on the running commit"
  else
    bad "a deploy refused after its checkout (${refusal}) puts the clone back on the running commit"
  fi
done

# With nothing recorded, back where the clone was before: here main.
new_box
before="$(git -C "${BOX}" rev-parse HEAD)"
BACK_FIRST='PASS checkout -- the clone is back where it was; no deploy is recorded'
FAKE_CVE=fail run_deploy hosted-v1.0.0
if [ "${code}" -ne 0 ] && [ "$(tail -n 1 <<< "${out}")" = "${BACK_FIRST}" ] && [ "${before}" = "${GOOD2}" ] &&
  [ "$(git -C "${BOX}" rev-parse HEAD)" = "${before}" ]; then
  ok 'a first deploy refused after its checkout puts the clone back where it was'
else
  bad 'a first deploy refused after its checkout puts the clone back where it was'
fi

new_box
FAKE_NEVER_READY="onyourleft-instance:${GOOD}" run_deploy hosted-v1.0.0
if [ "${code}" -ne 0 ] && grep -qF 'FAIL ready -- the new image did not answer /ready' <<< "${out}" &&
  [ "$(tail -n 1 <<< "${out}")" = "${BACK_FIRST}" ] && [ "$(git -C "${BOX}" rev-parse HEAD)" = "${GOOD2}" ]; then
  ok 'a first deploy that never answers /ready, with nothing to roll back to, puts the clone back'
else
  bad 'a first deploy that never answers /ready, with nothing to roll back to, puts the clone back'
fi

# Once the new image is up it is what runs: a last step that fails leaves the
# clone on the new commit, which .deployed records.
new_box
run_deploy hosted-v1.0.0
FAKE_RUNNING=1 FAKE_RELOAD=fail run_deploy hosted-v1.1.0
if [ "${code}" -ne 0 ] && grep -qF 'FAIL caddy --' <<< "${out}" && ! grep -qF "${BACK}" <<< "${out}" &&
  [ "$(git -C "${BOX}" rev-parse HEAD)" = "${GOOD2}" ] && [ "$(box_state commit)" = "${GOOD2}" ]; then
  ok 'a last step that fails after the new image is up leaves the clone on the new, running commit'
else
  bad 'a last step that fails after the new image is up leaves the clone on the new, running commit'
fi

# --- --rollback verifies the previous tag again (#3854) ---------------------

# deployed_pair: hosted-v1.0.0 then hosted-v1.1.0, so .deployed's previous is
# the first; `set_state <key> <value>` then edits one line of it.
deployed_pair() {
  new_box
  run_deploy hosted-v1.0.0
  FAKE_RUNNING=1 run_deploy hosted-v1.1.0
  : > "${FAKE_LOG}"
}
set_state() {
  local file="${BOX}/apps/instance/deploy/vps/.deployed"
  sed "s|^$1=.*|$1=$2|" "${file}" > "${file}.new" && mv "${file}.new" "${file}"
}
expect_rollback_refused() {
  local name="$1" text="$2"
  FAKE_RUNNING=1 run_deploy --rollback
  if [ "${code}" -ne 0 ] && clean_output && grep -qF "FAIL ${text}" <<< "${out}" &&
    ! log_has ' stop ' && ! log_has 'cli.ts restore' && ! log_has ' up ' &&
    [ "$(git -C "${BOX}" rev-parse HEAD)" = "${GOOD2}" ]; then
    ok "${name}"
  else
    bad "${name}"
  fi
}

deployed_pair
set_state previous_tag hosted-v1.0.3
expect_rollback_refused '--rollback to a previous tag signed by another key is refused before anything stops' \
  'signature -- the tag is not signed by the pinned release key'
deployed_pair
set_state previous_tag hosted-v1.0.1
expect_rollback_refused '--rollback to a previous tag that is lightweight is refused' 'tag -- a lightweight tag'
deployed_pair
set_state previous_commit "$(commit_of hosted-v1.0.4)"
set_state previous "onyourleft-instance:$(commit_of hosted-v1.0.4)"
expect_rollback_refused '--rollback to a previous commit its tag does not point at is refused' \
  'rollback -- the previous tag does not point at the previous commit'
deployed_pair
set_state previous onyourleft-instance:elsewhere
expect_rollback_refused '--rollback to an image not built from the previous commit is refused' \
  'rollback -- the previous image recorded is not the one built from the previous commit'
deployed_pair
set_state previous_tag ''
expect_rollback_refused '--rollback with a previous commit but no previous tag is refused' \
  'rollback -- .deployed records a previous commit or tag without the other'
deployed_pair
git -C "${BOX}" tag -d hosted-v1.0.0 > /dev/null 2>&1
# #3869: a rollback fetches nothing, so the line does not say "after the fetch".
expect_rollback_refused '--rollback whose previous tag is gone from the clone is refused' 'tag -- not found in the clone'

# --- a deploy only goes forward (#3867) -------------------------------------

# A superseded tag object put back under its old name passes every check of
# step 2: the pinned key signed it, it carries the name, and its commit is on
# main. Its commit is older than the one running, which is refused before
# anything is checked out, built or stopped. --rollback is the way back.
NOT_AHEAD='FAIL tag -- its commit is not ahead of the one running (it is older, on another branch, or could not be compared): a deploy only goes forward'
AHEAD='PASS tag -- its commit is ahead of the one running'
# expect_not_ahead <name>: the last run was refused as not ahead, after every
# step-2 check passed, with nothing built, started, stopped or snapshotted,
# and the clone and .deployed still on hosted-v1.1.0.
expect_not_ahead() {
  if [ "${code}" -ne 0 ] && clean_output &&
    grep -qF 'PASS tag -- its commit is reachable from main' <<< "${out}" &&
    grep -qF "${NOT_AHEAD}" <<< "${out}" && ! grep -qF "${AHEAD}" <<< "${out}" &&
    ! log_has '|build ' && ! log_has 'verify-dhi' && ! log_has ' up ' && ! log_has ' stop ' &&
    ! log_has 'cli.ts backup' && [ "$(git -C "${BOX}" rev-parse HEAD)" = "${GOOD2}" ] &&
    [ "$(box_state commit)" = "${GOOD2}" ] && [ "$(box_state tag)" = hosted-v1.1.0 ] &&
    [ "$(box_state previous_tag)" = hosted-v1.0.0 ]; then
    ok "$1"
  else
    bad "$1"
  fi
}
deployed_pair
FAKE_RUNNING=1 run_deploy hosted-v1.0.0
expect_not_ahead 'a verified tag whose commit is older than the one running is refused, and nothing changes'

# Forward is let through and says so; a first deploy has nothing to compare.
new_box
run_deploy hosted-v1.0.0
first="${out}"
FAKE_RUNNING=1 run_deploy hosted-v1.1.0
if [ "${code}" -eq 0 ] && grep -qF "${AHEAD}" <<< "${out}" &&
  ! grep -qF 'ahead of the one running' <<< "${first}"; then
  ok 'a newer tag is let through as ahead; a first deploy compares nothing'
else
  bad 'a newer tag is let through as ahead; a first deploy compares nothing'
fi

# A merge-base that cannot answer refuses: the forward deploy hosted-v1.0.0 ->
# hosted-v1.1.0, with that one question made to end in an error.
new_box
run_deploy hosted-v1.0.0
: > "${FAKE_LOG}"
FAKE_MERGE_BASE_ERROR="${GOOD} ${GOOD2}" FAKE_RUNNING=1 run_deploy hosted-v1.1.0
if [ "${code}" -ne 0 ] && clean_output && grep -qF "${NOT_AHEAD}" <<< "${out}" &&
  ! grep -qF "${AHEAD}" <<< "${out}" && ! log_has '|build ' && ! log_has ' up ' && ! log_has ' stop ' &&
  [ "$(git -C "${BOX}" rev-parse HEAD)" = "${GOOD}" ] && [ "$(box_state commit)" = "${GOOD}" ]; then
  ok 'a merge-base error comparing with the one running refuses the tag, and nothing changes'
else
  bad 'a merge-base error comparing with the one running refuses the tag, and nothing changes'
fi

# A commit on main that is neither behind nor ahead of the one running: a
# side branch from hosted-v1.0.0's commit, merged into main after
# hosted-v1.1.0, with a signed tag on the side commit. Its tree lacks what the
# running commit added. A second origin, so no other case sees this main.
SIDE_ORIGIN="${tmp}/side-origin.git"
SIDE_SEED="${tmp}/side-seed"
(
  git clone --quiet --bare "${ORIGIN}" "${SIDE_ORIGIN}" &&
    git clone --quiet "${SIDE_ORIGIN}" "${SIDE_SEED}" && cd "${SIDE_SEED}" || exit 1
  fixture_git checkout --quiet -b merged "${GOOD}" &&
    printf 'merged\n' > merged.txt && fixture_git add merged.txt && fixture_git commit --quiet -m merged &&
    GNUPGHOME="${SIGN_HOME}" fixture_git -c "user.signingkey=${PINNED}" tag -s -m hosted-v1.0.6 hosted-v1.0.6 &&
    fixture_git checkout --quiet main && fixture_git merge --quiet --no-ff --no-edit merged &&
    fixture_git push --quiet origin main refs/tags/hosted-v1.0.6
) > /dev/null 2>&1 || bad 'the side-branch fixture was made'
deployed_pair
git -C "${BOX}" remote set-url origin "${SIDE_ORIGIN}"
FAKE_RUNNING=1 run_deploy hosted-v1.0.6
expect_not_ahead 'a verified tag on a merged side branch, neither behind nor ahead of the one running, is refused'

# The documented way back and forward again: --rollback, then the tag rolled
# back from, deployed again, is ahead and goes through.
deployed_pair
FAKE_RUNNING=1 run_deploy --rollback
rolled="${code}"
: > "${FAKE_LOG}"
FAKE_RUNNING=1 run_deploy hosted-v1.1.0
if [ "${rolled}" -eq 0 ] && [ "${code}" -eq 0 ] && clean_output && grep -qF "${AHEAD}" <<< "${out}" &&
  log_has '|build ' && [ "$(git -C "${BOX}" rev-parse HEAD)" = "${GOOD2}" ] &&
  [ "$(box_state commit)" = "${GOOD2}" ] && [ "$(box_state previous_tag)" = hosted-v1.0.0 ]; then
  ok 'after --rollback, the tag rolled back from deploys again as ahead of the one running'
else
  bad 'after --rollback, the tag rolled back from deploys again as ahead of the one running'
fi

# The re-verification needs nothing from origin: a rollback cannot wait for it.
deployed_pair
git -C "${BOX}" remote set-url origin "${tmp}/no-such-origin.git"
FAKE_RUNNING=1 run_deploy --rollback
if [ "${code}" -eq 0 ] && clean_output &&
  grep -qF 'PASS rollback -- the previous tag verified again: signed by the pinned release key, its commit on main' <<< "${out}" &&
  grep -qE '^PASS rollback -- the previous image is ready' <<< "${out}" && [ "$(git -C "${BOX}" rev-parse HEAD)" = "${GOOD}" ]; then
  ok '--rollback verifies the previous tag again from the clone, with origin out of reach'
else
  bad '--rollback verifies the previous tag again from the clone, with origin out of reach'
fi

# An instance that was running before deploy.sh first ran came from no tag:
# the rollback to it says plainly that there is no signature to check.
new_box
FAKE_RUNNING=1 run_deploy hosted-v1.0.0
FAKE_RUNNING=1 run_deploy --rollback
if [ "${code}" -eq 0 ] && clean_output &&
  grep -qF 'PASS rollback -- the previous image was running before deploy.sh first ran; it came from no tag, so there is no signature to check' <<< "${out}" &&
  [ "$(cat "${FAKE_CURRENT}")" = onyourleft-instance:compose-only ]; then
  ok '--rollback to an image that came from no tag says there is no signature to check'
else
  bad '--rollback to an image that came from no tag says there is no signature to check'
fi

# One run at a time: with the lock held, a second run stops before anything.
new_box
run_deploy hosted-v1.0.0
recorded="$(cat "${BOX}/apps/instance/deploy/vps/.deployed")"
: > "${FAKE_LOG}"
held="$(
  exec 9>> "${BOX}/apps/instance/deploy/vps/.deployed.lock"
  PATH="${BIN}:${PATH}" flock -n 9 || exit 1
  run_deploy hosted-v1.1.0 9>&-
  printf '%s\n%s' "${code}" "${out}"
)"
out="$(tail -n +2 <<< "${held}")"
if [ -n "${held}" ] && [ "$(head -n 1 <<< "${held}")" -ne 0 ] &&
  grep -qF 'FAIL lock -- another deploy.sh, or a restic.sh build, is running on this box' <<< "${out}" && clean_output &&
  ! log_has '|build ' && ! log_has ' up ' && ! log_has ' stop ' &&
  [ "$(cat "${BOX}/apps/instance/deploy/vps/.deployed")" = "${recorded}" ]; then
  ok 'a second deploy.sh while one holds the lock stops at once, changing nothing'
else
  bad 'a second deploy.sh while one holds the lock stops at once, changing nothing'
fi
FAKE_RUNNING=1 run_deploy hosted-v1.1.0
if [ "${code}" -eq 0 ] && [ "$(box_state tag)" = hosted-v1.1.0 ]; then
  ok 'the lock goes with the run that held it: the next run deploys'
else
  bad 'the lock goes with the run that held it: the next run deploys'
fi

new_box
run_deploy hosted-v1.0.0
FAKE_RUNNING=1 run_deploy hosted-v1.1.0
: > "${FAKE_LOG}"
FAKE_RUNNING=1 run_deploy --rollback
if [ "${code}" -eq 0 ] && log_has 'instance-key rotate' &&
  grep -qF 'PASS rollback -- the pre-deploy snapshot restored and the instance key rotated' <<< "${out}"; then
  ok '--rollback rotates the instance key after the restore'
else
  bad '--rollback rotates the instance key after the restore'
fi

# #5164: the restore's own words are hidden, so what it left is shown from its
# report, and only then; nothing else of the report is printed.
if ! grep -qF 'blobs.replaced' <<< "${out}"; then
  ok '--rollback says nothing of old files when none are left'
else
  bad '--rollback says nothing of old files when none are left'
fi
new_box
run_deploy hosted-v1.0.0
FAKE_RUNNING=1 run_deploy hosted-v1.1.0
FAKE_RESTORE_MORE=',"oldFilesLeft":true' FAKE_RUNNING=1 run_deploy --rollback
if [ "${code}" -eq 0 ] && clean_output && grep -qF 'remove blobs.replaced in the data volume by hand' <<< "${out}" &&
  ! grep -qF 'integrity' <<< "${out}"; then
  ok '--rollback whose restore could not remove the old files says so, and carries on'
else
  bad '--rollback whose restore could not remove the old files says so, and carries on'
fi

# #5203: a restore that fails says why and what to do, in every case true of
# what is in place, and the instance is not started.
WHY="The restore stopped part way (EBUSY): the database is the snapshot's now."
new_box
run_deploy hosted-v1.0.0
FAKE_RUNNING=1 run_deploy hosted-v1.1.0
: > "${FAKE_LOG}"
# As the command writes it, with a typographic apostrophe.
curly=$'\xe2\x80\x99'
FAKE_RESTORE=fail FAKE_RESTORE_SAYS="operator: a line of its own\n${WHY//\'/${curly}}\r" FAKE_RUNNING=1 run_deploy --rollback
if [ "${code}" -ne 0 ] && clean_output && ! log_has ' up ' && [ "$(box_state snapshot)" = snapshot-test ] &&
  grep -qF "FAIL rollback -- the pre-deploy snapshot did not restore. ${WHY} Do not start the instance before a restore has finished: put that right, then run deploy.sh --rollback again" <<< "${out}"; then
  ok '--rollback whose restore fails gives its reason, starts nothing and can be run again'
else
  bad '--rollback whose restore fails gives its reason, starts nothing and can be run again'
fi
: > "${FAKE_LOG}"
run_deploy --rollback
if [ "${code}" -eq 0 ] && log_has 'cli.ts restore /backups/pre-deploy/snapshot-test --force'; then
  ok '--rollback run again with no instance running does the same restore'
else
  bad '--rollback run again with no instance running does the same restore'
fi
new_box
run_deploy hosted-v1.0.0
FAKE_RUNNING=1 run_deploy hosted-v1.1.0
# A path, an escape, an eight-bit control, a letter outside ASCII, a stray byte.
for says in 'stopped at /data/blobs/objects/ab.' '\033[2J cleared it.' '\302\2332J cleared it.' 'named caf\303\251.' 'sent \377.'; do
  for locale in C en_US.UTF-8; do
    LC_ALL="${locale}" FAKE_RESTORE=fail FAKE_RESTORE_SAYS="The restore ${says}" FAKE_RUNNING=1 run_deploy --rollback
    if [ "${code}" -ne 0 ] && clean_output && ! grep -qF 'Container' <<< "${out}" &&
      grep -qF 'did not restore. The restore gave no reason: restore pre-deploy/snapshot-test by hand to see its whole output. Do not start' <<< "${out}"; then
      ok "--rollback shows only plain text with no path from a failed restore (${says}, ${locale})"
    else
      bad "--rollback shows only plain text with no path from a failed restore (${says}, ${locale})"
    fi
  done
done
new_box
run_deploy hosted-v1.0.0
FAKE_RUNNING=1 FAKE_NEVER_READY="onyourleft-instance:${GOOD2}" FAKE_RESTORE=fail run_deploy hosted-v1.1.0
if [ "${code}" -ne 0 ] && clean_output && grep -qF 'put that right, then restore pre-deploy/snapshot-test by hand (docs' <<< "${out}" &&
  ! grep -qF -- '--rollback again' <<< "${out}"; then
  ok 'a deploy whose own rollback does not restore names the snapshot, which .deployed does not'
else
  bad 'a deploy whose own rollback does not restore names the snapshot, which .deployed does not'
fi

new_box
run_deploy hosted-v1.0.0
FAKE_RUNNING=1 run_deploy hosted-v1.1.0
FAKE_ROTATE=fail FAKE_RUNNING=1 run_deploy --rollback
if [ "${code}" -eq 0 ] && grep -qF 'the key rotation did not complete' <<< "${out}" &&
  ! grep -qF 'no keys yet' <<< "${out}" && grep -qE '^PASS rollback -- the previous image is ready' <<< "${out}"; then
  ok '--rollback whose key rotation fails says so without guessing why, and carries on'
else
  bad '--rollback whose key rotation fails says so without guessing why, and carries on'
fi

new_box
run_deploy hosted-v1.0.0
FAKE_RUNNING=1 run_deploy hosted-v1.1.0
: > "${FAKE_LOG}"
FAKE_RUNNING=1 FAKE_ROOMS=3 FAKE_RIDERS=4 run_deploy --rollback
if [ "${code}" -ne 0 ] && grep -qF 'FAIL rides -- 3 room(s) running and 4 rider(s) seated' <<< "${out}" &&
  ! log_has ' stop ' && ! log_has 'cli.ts restore' && ! log_has ' up ' &&
  [ "$(box_state image)" = "onyourleft-instance:${GOOD2}" ]; then
  ok '--rollback stops on running rooms before anything is stopped'
else
  bad '--rollback stops on running rooms before anything is stopped'
fi

new_box
run_deploy hosted-v1.0.0
FAKE_RUNNING=1 run_deploy hosted-v1.1.0
: > "${FAKE_LOG}"
FAKE_PS=fail run_deploy --rollback
if [ "${code}" -ne 0 ] && grep -qF 'FAIL rides -- docker compose could not say what is running' <<< "${out}" &&
  ! log_has ' stop ' && ! log_has 'cli.ts restore' && ! log_has ' up ' &&
  [ "$(box_state image)" = "onyourleft-instance:${GOOD2}" ]; then
  ok '--rollback treats a docker compose ps that fails as rides on the box'
else
  bad '--rollback treats a docker compose ps that fails as rides on the box'
fi

new_box
run_deploy --rollback
if [ "${code}" -ne 0 ] && grep -qF 'FAIL rollback -- there is no previous image' <<< "${out}"; then
  ok '--rollback with nothing deployed before says so'
else
  bad '--rollback with nothing deployed before says so'
fi

new_box
run_deploy hosted-v1.0.0
FAKE_RUNNING=1 FAKE_NEVER_READY="onyourleft-instance:${GOOD2}" run_deploy hosted-v1.1.0
if [ "${code}" -ne 0 ] && grep -qF 'FAIL ready -- the new image did not answer /ready' <<< "${out}" &&
  grep -qF 'PASS rollback -- the previous image is ready' <<< "${out}" &&
  [ "$(cat "${FAKE_CURRENT}")" = "onyourleft-instance:${GOOD}" ] &&
  [ "$(box_state image)" = "onyourleft-instance:${GOOD}" ] &&
  [ "$(git -C "${BOX}" rev-parse HEAD)" = "${GOOD}" ]; then
  ok 'a new image that never answers /ready is rolled back by itself'
else
  bad 'a new image that never answers /ready is rolled back by itself'
fi

# --- Alloy, Docker access and .env (#3866) ------------------------------------

# alloy_line <image>: the log line of the Alloy `up` made with that image, and
# line_of <text>: the number of the first log line holding the text.
alloy_line() { grep -F "docker $1|compose " "${FAKE_LOG}" | grep -F ' up -d --no-deps ' | grep ' alloy$'; }
line_of() { grep -nF -- "$1" "${FAKE_LOG}" | head -n 1 | cut -d: -f1; }

# A first deploy: Alloy comes up after Caddy's reload, with the new image and
# without its dependencies, recreated because the config it read is not known.
new_box
run_deploy hosted-v1.0.0
reload_at="$(line_of 'exec -T caddy caddy reload ')"
alloy_at="$(line_of ' up -d --no-deps ')"
if [ "${code}" -eq 0 ] && clean_output &&
  [ "$(alloy_line "onyourleft-instance:${GOOD}")" = "docker onyourleft-instance:${GOOD}|compose --project-directory ${BOX}/apps/instance/deploy/vps -f ${BOX}/apps/instance/deploy/vps/compose.yaml up -d --no-deps --force-recreate alloy" ] &&
  [ -n "${reload_at}" ] && [ -n "${alloy_at}" ] && [ "${reload_at}" -lt "${alloy_at}" ] &&
  grep -qxF 'PASS alloy -- started, and recreated to read its config, which changed or was not known' <<< "${out}" &&
  grep -qE '^PASS deploy -- done' <<< "$(tail -n 1 <<< "${out}")" &&
  ! log_has ' kill '; then
  ok 'a deploy starts Alloy after the Caddy reload, with the new image, and sends it no signal'
else
  out="${out}
$(cat "${FAKE_LOG}")"
  bad 'a deploy starts Alloy after the Caddy reload, with the new image, and sends it no signal'
fi

# hosted-v1.1.0 changes alloy/config.alloy: the deploy recreates Alloy.
: > "${FAKE_LOG}"
FAKE_RUNNING=1 run_deploy hosted-v1.1.0
if [ "${code}" -eq 0 ] && clean_output &&
  grep -qF ' --force-recreate alloy' <<< "$(alloy_line "onyourleft-instance:${GOOD2}")" &&
  grep -qxF 'PASS alloy -- started, and recreated to read its config, which changed or was not known' <<< "${out}"; then
  ok "a deploy whose tag changed alloy/ recreates Alloy, so the new config is read"
else
  out="${out}
$(cat "${FAKE_LOG}")"
  bad "a deploy whose tag changed alloy/ recreates Alloy, so the new config is read"
fi

# --rollback takes the same path: back to hosted-v1.0.0's config, recreated.
: > "${FAKE_LOG}"
FAKE_RUNNING=1 run_deploy --rollback
if [ "${code}" -eq 0 ] && clean_output &&
  grep -qF ' --force-recreate alloy' <<< "$(alloy_line "onyourleft-instance:${GOOD}")" &&
  [ "$(line_of 'exec -T caddy caddy reload ')" -lt "$(line_of ' up -d --no-deps ')" ] &&
  grep -qE '^PASS rollback -- the previous image is ready' <<< "${out}"; then
  ok '--rollback starts Alloy too, recreated when the config it goes back to differs'
else
  out="${out}
$(cat "${FAKE_LOG}")"
  bad '--rollback starts Alloy too, recreated when the config it goes back to differs'
fi

# A new image that never comes up rolls back to the commit whose config Alloy
# still runs: started (a stopped one comes back), and not recreated.
new_box
run_deploy hosted-v1.0.0
: > "${FAKE_LOG}"
FAKE_RUNNING=1 FAKE_NEVER_READY="onyourleft-instance:${GOOD2}" run_deploy hosted-v1.1.0
if [ "${code}" -ne 0 ] && clean_output &&
  [ "$(alloy_line "onyourleft-instance:${GOOD}")" = "docker onyourleft-instance:${GOOD}|compose --project-directory ${BOX}/apps/instance/deploy/vps -f ${BOX}/apps/instance/deploy/vps/compose.yaml up -d --no-deps alloy" ] &&
  ! log_has '--force-recreate alloy' && grep -qxF 'PASS alloy -- started; its config did not change' <<< "${out}"; then
  ok 'with alloy/ the same as the config Alloy read, Alloy is started and not recreated'
else
  out="${out}
$(cat "${FAKE_LOG}")"
  bad 'with alloy/ the same as the config Alloy read, Alloy is started and not recreated'
fi

# Before alerting.sh has run there is no secrets-alloy/: the deploy passes and
# says Alloy was not started, and Compose is not asked to make the folder.
new_box
rmdir "${BOX}/apps/instance/deploy/vps/secrets-alloy"
run_deploy hosted-v1.0.0
if [ "${code}" -eq 0 ] && clean_output && ! log_has ' alloy' &&
  grep -qxF 'PASS alloy -- not started: there is no secrets-alloy/ beside compose.yaml yet; set alerting up (docs/self-hosting/vps.md, section 7.3), then deploy this tag again' <<< "${out}" &&
  grep -qE '^PASS deploy -- done' <<< "${out}" && [ ! -e "${BOX}/apps/instance/deploy/vps/secrets-alloy" ]; then
  ok 'with no secrets-alloy/ yet, Alloy is not started and the PASS line says so'
else
  bad 'with no secrets-alloy/ yet, Alloy is not started and the PASS line says so'
fi
# Then alerting is set up and the same tag deployed again: Alloy comes up.
mkdir -p "${BOX}/apps/instance/deploy/vps/secrets-alloy"
: > "${FAKE_LOG}"
run_deploy hosted-v1.0.0
if [ "${code}" -eq 0 ] && [ "$(tail -n 1 <<< "${out}")" = "${ALREADY}" ] &&
  grep -qF ' --force-recreate alloy' <<< "$(alloy_line "onyourleft-instance:${GOOD}")"; then
  ok 'the same tag deployed again once secrets-alloy/ is there starts Alloy'
else
  bad 'the same tag deployed again once secrets-alloy/ is there starts Alloy'
fi

# No access to Docker (the ops user is not in the docker group, #3840): a
# preflight FAIL that says how to run it, before the lock, a fetch or a build.
for mode in hosted-v1.0.0 --rollback; do
  new_box
  FAKE_DOCKER=down run_deploy "${mode}"
  if [ "${code}" -ne 0 ] && clean_output && [ "${out}" = 'FAIL preflight -- Docker cannot be reached: run deploy.sh as sudo -g docker bash apps/instance/deploy/vps/deploy.sh (docs/self-hosting/vps.md, section 6.2)' ] &&
    [ ! -e "${BOX}/apps/instance/deploy/vps/.deployed.lock" ] && ! log_has '|build '; then
    ok "with Docker out of reach, ${mode} stops at a preflight FAIL that says to run it with sudo -g docker"
  else
    bad "with Docker out of reach, ${mode} stops at a preflight FAIL that says to run it with sudo -g docker"
  fi
done

# A .env from before #3840: the values compose.yaml requires and .env lacks
# are named, never a value, before Docker is called at all.
ALLOY_MISSING='OYL_ALLOY_REMOTE_WRITE_URL, OYL_ALLOY_REMOTE_WRITE_USER'
for form in absent empty; do
  for mode in hosted-v1.0.0 --rollback; do
    new_box
    case "${form}" in
      absent) printf '%s\n' "${ENV_BASE}" > "${BOX}/apps/instance/deploy/vps/.env" ;;
      empty) printf '%s\nOYL_ALLOY_REMOTE_WRITE_URL=\nOYL_ALLOY_REMOTE_WRITE_USER="" # later\n' "${ENV_BASE}" > "${BOX}/apps/instance/deploy/vps/.env" ;;
    esac
    run_deploy "${mode}"
    if [ "${code}" -ne 0 ] && clean_output &&
      [ "${out}" = "FAIL preflight -- .env beside compose.yaml gives no value for ${ALLOY_MISSING}: instance.env.example says what each is" ] &&
      [ ! -s "${FAKE_LOG}" ]; then
      ok "a .env with the Alloy values ${form} names both, before any docker or git call (${mode})"
    else
      out="${out}
$(cat "${FAKE_LOG}")"
      bad "a .env with the Alloy values ${form} names both, before any docker or git call (${mode})"
    fi
  done
done

# Compose takes a value from the environment over .env: one set there is no
# missing value.
new_box
printf '%s\n' "${ENV_BASE}" > "${BOX}/apps/instance/deploy/vps/.env"
OYL_ALLOY_REMOTE_WRITE_URL=https://push.example.org/api/prom/push OYL_ALLOY_REMOTE_WRITE_USER=000000 run_deploy hosted-v1.0.0
if [ "${code}" -eq 0 ] && ! grep -qF 'FAIL preflight' <<< "${out}"; then
  ok 'a required value set in the environment instead of .env is not reported missing'
else
  bad 'a required value set in the environment instead of .env is not reported missing'
fi

# security.txt (#3882, #3899). The instance answers 404 for the file once its
# Expires has passed and keeps running, so a deploy refuses one that has
# passed or is 30 days away or less. And it refuses, at the same place, every
# setting the instance refuses at start (#3899), which would otherwise pass
# here, fail /ready and set off the rollback: one set without the other, a
# contact that is not an https: URL or a mailto: address, an Expires that is
# not a real RFC 3339 time or is more than a year ahead. Each before the lock
# and before any docker or git call: nothing was changed, and nothing rolls
# back. Each names the setting and where its value came from, never the
# value. Times relative to the real clock, which deploy.sh reads.
in_days() { perl -MPOSIX -e 'print strftime("%Y-%m-%dT%H:%M:%SZ", gmtime(time + $ARGV[0] * 86400))' -- "$1"; }
# A month 13 ahead of the right year, and the rest: what Date.parse refuses.
in_days_as() { in_days "$1" | sed -E "$2"; }
CONTACT='https://example.org/security/advisories/new'
security_refusal() {
  printf 'FAIL preflight -- %s; nothing was changed' "$1"
}
EXPIRY_PASSED="$(security_refusal 'OYL_INSTANCE_SECURITY_EXPIRES (from .env) has passed or is 30 days away or less: set a later time, within the next year, and deploy again')"
EXPIRY_FORM="$(security_refusal 'OYL_INSTANCE_SECURITY_EXPIRES (from .env) is not an RFC 3339 time, such as 2027-06-01T00:00:00Z')"
EXPIRY_FAR="$(security_refusal 'OYL_INSTANCE_SECURITY_EXPIRES (from .env) is more than a year ahead, which the instance refuses at start (RFC 9116 section 2.5.5): set a time within the next year')"
CONTACT_BAD="$(security_refusal 'OYL_INSTANCE_SECURITY_CONTACT (from .env) is not an https: URL or a mailto: address the instance takes')"
CONTACT_ALONE="$(security_refusal 'OYL_INSTANCE_SECURITY_CONTACT (from .env) is set and OYL_INSTANCE_SECURITY_EXPIRES is not: the instance refuses to start with one alone; set both')"
EXPIRES_ALONE="$(security_refusal 'OYL_INSTANCE_SECURITY_EXPIRES (from .env) is set and OYL_INSTANCE_SECURITY_CONTACT is not: the instance refuses to start with one alone; set both')"
# expect_security_refusal <what> <FAIL line> <contact> <expires>: .env sets
# the two (an empty one not at all), and the deploy is refused before
# anything, with that line alone, and the values nowhere in its output.
expect_security_refusal() {
  local what="$1" said="$2" contact="$3" expires="$4"
  new_box
  [ -z "${contact}" ] ||
    printf 'OYL_INSTANCE_SECURITY_CONTACT="%s"\n' "${contact}" >> "${BOX}/apps/instance/deploy/vps/.env"
  [ -z "${expires}" ] ||
    printf 'OYL_INSTANCE_SECURITY_EXPIRES="%s" # renew\n' "${expires}" >> "${BOX}/apps/instance/deploy/vps/.env"
  run_deploy hosted-v1.0.0
  if [ "${code}" -ne 0 ] && clean_output && [ "${out}" = "${said}" ] && [ ! -s "${FAKE_LOG}" ] &&
    [ ! -e "${BOX}/apps/instance/deploy/vps/.deployed.lock" ] && [ ! -e "${BOX}/apps/instance/deploy/vps/.deployed" ] &&
    { [ -z "${expires}" ] || ! grep -qF -- "${expires}" "${ERR}"; } &&
    { [ -z "${contact}" ] || ! grep -qF -- "${contact}" "${ERR}"; }; then
    ok "security.txt ${what}: refused before anything, naming the setting and not the value"
  else
    out="${out}
$(cat "${FAKE_LOG}")"
    bad "security.txt ${what}: refused before anything, naming the setting and not the value"
  fi
}
for case in "$(in_days -400)|an Expires that has passed|${EXPIRY_PASSED}" \
  "$(in_days 10)|an Expires 10 days away|${EXPIRY_PASSED}" \
  "$(in_days 29.99)|an Expires just under 30 days away|${EXPIRY_PASSED}" \
  "June 2027|an Expires that is not an RFC 3339 time|${EXPIRY_FORM}" \
  "$(in_days_as 60 's/^([0-9]{4})-[0-9]{2}-/\1-13-/')|an Expires in month 13|${EXPIRY_FORM}" \
  "$(in_days_as 60 's/^([0-9]{4})-[0-9]{2}-/\1-00-/')|an Expires in month 00|${EXPIRY_FORM}" \
  "$(in_days_as 60 's/^([0-9]{4}-[0-9]{2})-[0-9]{2}T/\1-00T/')|an Expires on day 00|${EXPIRY_FORM}" \
  "$(in_days_as 60 's/T[0-9]{2}:/T25:/')|an Expires at hour 25|${EXPIRY_FORM}" \
  "$(in_days_as 60 's/:[0-9]{2}Z$/:60Z/')|an Expires at second 60|${EXPIRY_FORM}" \
  "$(in_days_as 60 's/Z$/+14:30/')|an Expires with an offset past 14:00|${EXPIRY_FORM}" \
  "$(in_days 380)|an Expires more than a year ahead|${EXPIRY_FAR}"; do
  IFS='|' read -r value what said <<< "${case}"
  expect_security_refusal "${what}" "${said}" "${CONTACT}" "${value}"
done
# 30 February is no day, in any year.
expect_security_refusal 'an Expires on 30 February' "${EXPIRY_FORM}" "${CONTACT}" \
  "$(($(date -u +%Y) + 1))-02-30T00:00:00Z"
expect_security_refusal 'a contact with no Expires' "${CONTACT_ALONE}" "${CONTACT}" ''
expect_security_refusal 'an Expires with no contact' "${EXPIRES_ALONE}" '' "$(in_days 60)"
for case in 'http://example.org/security|http:' 'https://192.0.2.999/|an IPv4 address out of range' \
  'https://example.org:70000/|a port past 65535' 'https://user:secret@example.org/|a user name and password' \
  'mailto:security|a mailto: with no domain' 'security@example.org|an address with no mailto:'; do
  IFS='|' read -r contact what <<< "${case}"
  expect_security_refusal "a contact that is ${what}" "${CONTACT_BAD}" "${contact}" "$(in_days 60)"
done
# The FAIL says where the value came from: the environment's, which Compose
# reads over .env's, is named as the environment's (#3899 N7).
new_box
printf 'OYL_INSTANCE_SECURITY_CONTACT=%s\nOYL_INSTANCE_SECURITY_EXPIRES=%s\n' "${CONTACT}" "$(in_days 60)" >> "${BOX}/apps/instance/deploy/vps/.env"
OYL_INSTANCE_SECURITY_EXPIRES="$(in_days 5)" run_deploy hosted-v1.0.0
if [ "${code}" -ne 0 ] && [ "${out}" = "${EXPIRY_PASSED/(from .env)/(from the environment)}" ] && [ ! -s "${FAKE_LOG}" ]; then
  ok "a security.txt FAIL names the environment when the value came from there"
else
  bad "a security.txt FAIL names the environment when the value came from there"
fi
# Both set and well formed, more than 30 days and less than a year away,
# deploys, and white space around each is read as the instance trims it; so
# does neither (every other case here); and Compose's precedence holds: the
# environment's value over .env's.
for case in "${CONTACT}|$(in_days 31)|an https: contact and an Expires 31 days away" \
  "mailto:security@example.org|$(in_days 360)|a mailto: contact and an Expires 360 days away" \
  " ${CONTACT} | $(in_days 60) |values with white space around them" \
  "${CONTACT}|$(in_days_as 60 's/Z$/.123456789+14:00/')|an Expires with fractional seconds and an offset of 14:00"; do
  IFS='|' read -r contact value what <<< "${case}"
  new_box
  printf 'OYL_INSTANCE_SECURITY_CONTACT="%s"\nOYL_INSTANCE_SECURITY_EXPIRES="%s"\n' "${contact}" "${value}" >> "${BOX}/apps/instance/deploy/vps/.env"
  run_deploy hosted-v1.0.0
  if [ "${code}" -eq 0 ] && ! grep -qF 'FAIL' <<< "${out}"; then
    ok "security.txt with ${what} deploys"
  else
    bad "security.txt with ${what} deploys"
  fi
done
new_box
printf 'OYL_INSTANCE_SECURITY_CONTACT=%s\nOYL_INSTANCE_SECURITY_EXPIRES=%s\n' "${CONTACT}" "$(in_days -1)" >> "${BOX}/apps/instance/deploy/vps/.env"
OYL_INSTANCE_SECURITY_EXPIRES="$(in_days 60)" run_deploy hosted-v1.0.0
if [ "${code}" -eq 0 ] && ! grep -qF 'FAIL' <<< "${out}"; then
  ok "the environment's security.txt Expires is read over .env's, as Compose reads it"
else
  bad "the environment's security.txt Expires is read over .env's, as Compose reads it"
fi
# A rollback does not ask: it is the way back, and must not wait on a renewal.
# Docker out of reach is the preflight after this one, so it is what stops it.
new_box
printf 'OYL_INSTANCE_SECURITY_EXPIRES=%s\n' "$(in_days -1)" >> "${BOX}/apps/instance/deploy/vps/.env"
FAKE_DOCKER=down run_deploy --rollback
if [ "${code}" -ne 0 ] && [ "${out}" = 'FAIL preflight -- Docker cannot be reached: run deploy.sh as sudo -g docker bash apps/instance/deploy/vps/deploy.sh (docs/self-hosting/vps.md, section 6.2)' ]; then
  ok 'a rollback is not refused over a security.txt Expires'
else
  bad 'a rollback is not refused over a security.txt Expires'
fi

# The box runs hosted-v1.0.0, whose compose file does not need the Alloy values,
# and .env has none: the first tag that needs them is refused once it is
# checked out, before the build, naming them, and the clone goes back.
new_box
git -C "${BOX}" checkout --quiet --detach "${GOOD}" > /dev/null 2>&1
printf '%s\n' "${ENV_BASE}" > "${BOX}/apps/instance/deploy/vps/.env"
run_deploy hosted-v1.0.0
first="${code}"
: > "${FAKE_LOG}"
FAKE_RUNNING=1 run_deploy hosted-v1.1.0
if [ "${first}" -eq 0 ] && [ "${code}" -ne 0 ] && clean_output &&
  grep -qxF "FAIL preflight -- the tag's compose.yaml needs a value in .env for ${ALLOY_MISSING}: instance.env.example says what each is" <<< "${out}" &&
  [ "$(tail -n 1 <<< "${out}")" = "${BACK}" ] && [ "$(git -C "${BOX}" rev-parse HEAD)" = "${GOOD}" ] &&
  ! log_has 'verify-dhi' && ! log_has '|build ' && ! log_has ' up ' && [ "$(box_state commit)" = "${GOOD}" ]; then
  ok "a tag whose compose file needs a value .env lacks is refused after the checkout, before the build, naming it"
else
  out="${out}
$(cat "${FAKE_LOG}")"
  bad "a tag whose compose file needs a value .env lacks is refused after the checkout, before the build, naming it"
fi

# A rollback whose Caddy or Alloy step fails (#3871) has still happened: the
# previous image runs, and .deployed says so. A second --rollback has no
# previous image to go to and restores nothing; the newer tag deployed again
# is a new deploy, built, never "already deployed"; and the tag gone back to,
# deployed again, finishes the last steps.
for step in RELOAD ALLOY; do
  new_box
  run_deploy hosted-v1.0.0
  FAKE_RUNNING=1 run_deploy hosted-v1.1.0
  : > "${FAKE_LOG}"
  case "${step}" in
    RELOAD) FAKE_RUNNING=1 FAKE_RELOAD=fail run_deploy --rollback ;;
    ALLOY) FAKE_RUNNING=1 FAKE_ALLOY=fail run_deploy --rollback ;;
  esac
  if [ "${code}" -ne 0 ] && clean_output && grep -qF 'PASS rollback -- the pre-deploy snapshot restored' <<< "${out}" &&
    grep -qE '^FAIL (caddy|alloy) --' <<< "$(tail -n 1 <<< "${out}")" &&
    [ "$(cat "${FAKE_CURRENT}")" = "onyourleft-instance:${GOOD}" ] &&
    [ "$(box_state tag)" = hosted-v1.0.0 ] && [ "$(box_state commit)" = "${GOOD}" ] &&
    [ "$(box_state image)" = "onyourleft-instance:${GOOD}" ] && [ -z "$(box_state previous)" ] &&
    [ -z "$(box_state snapshot)" ]; then
    ok "a rollback whose ${step} step fails is recorded in .deployed all the same"
  else
    out="${out}
$(cat "${BOX}/apps/instance/deploy/vps/.deployed" 2> /dev/null)"
    bad "a rollback whose ${step} step fails is recorded in .deployed all the same"
  fi
  : > "${FAKE_LOG}"
  FAKE_RUNNING=1 run_deploy --rollback
  if [ "${code}" -ne 0 ] && clean_output && grep -qxF 'FAIL rollback -- there is no previous image recorded in .deployed' <<< "${out}" &&
    ! log_has 'cli.ts restore' && ! log_has ' stop instance' && ! log_has ' up ' &&
    [ "$(cat "${FAKE_CURRENT}")" = "onyourleft-instance:${GOOD}" ] && [ "$(box_state commit)" = "${GOOD}" ]; then
    ok "after a rollback whose ${step} step failed, a second --rollback restores nothing again"
  else
    out="${out}
$(cat "${FAKE_LOG}")"
    bad "after a rollback whose ${step} step failed, a second --rollback restores nothing again"
  fi
  : > "${FAKE_LOG}"
  run_deploy hosted-v1.0.0
  if [ "${code}" -eq 0 ] && clean_output && [ "$(tail -n 1 <<< "${out}")" = "${ALREADY}" ] &&
    grep -qF 'PASS caddy -- config reloaded, no restart' <<< "${out}" && grep -qF 'PASS alloy -- started' <<< "${out}" &&
    ! log_has '|build ' && ! log_has 'cli.ts restore'; then
    ok "after a rollback whose ${step} step failed, the tag gone back to, deployed again, finishes the last steps"
  else
    bad "after a rollback whose ${step} step failed, the tag gone back to, deployed again, finishes the last steps"
  fi
  # The newer tag straight after the failed rollback, on a box of its own.
  new_box
  run_deploy hosted-v1.0.0
  FAKE_RUNNING=1 run_deploy hosted-v1.1.0
  case "${step}" in
    RELOAD) FAKE_RUNNING=1 FAKE_RELOAD=fail run_deploy --rollback ;;
    ALLOY) FAKE_RUNNING=1 FAKE_ALLOY=fail run_deploy --rollback ;;
  esac
  : > "${FAKE_LOG}"
  FAKE_RUNNING=1 run_deploy hosted-v1.1.0
  if [ "${code}" -eq 0 ] && clean_output && ! grep -qF "${ALREADY}" <<< "${out}" &&
    grep -qE '^PASS deploy -- done' <<< "$(tail -n 1 <<< "${out}")" && log_has '|build ' &&
    [ "$(cat "${FAKE_CURRENT}")" = "onyourleft-instance:${GOOD2}" ] && [ "$(box_state commit)" = "${GOOD2}" ]; then
    ok "after a rollback whose ${step} step failed, the newer tag is deployed anew, never \"already deployed\""
  else
    bad "after a rollback whose ${step} step failed, the newer tag is deployed anew, never \"already deployed\""
  fi
done

# A commit read from .deployed is never handed to git unless it is a full
# object id (#3871): `--output=<path>` there would make git diff (Alloy's
# config check) or git show (the running compose file) write a file, and an
# abbreviated or upper-case id is refused the same way. Refused before any git
# call takes it, for a deploy, a retry of the deployed tag and a rollback.
for case in 'previous_commit --output' 'commit --output' 'commit short' 'previous_commit upper'; do
  key="${case% *}"
  new_box
  run_deploy hosted-v1.0.0
  FAKE_RUNNING=1 run_deploy hosted-v1.1.0
  case "${case#* }" in
    --output) value="--output=${tmp}/written-${key}" ;;
    short) value="${GOOD2:0:12}" ;;
    upper) value="$(printf '%s' "${GOOD}" | tr 'a-f' 'A-F')" ;;
  esac
  mkdir -p "${tmp}/written-${key}:apps/instance/deploy/vps"
  sed -i.bak "s|^${key}=.*|${key}=${value}|" "${BOX}/apps/instance/deploy/vps/.deployed"
  for mode in hosted-v1.1.0 hosted-v1.0.0 --rollback; do
    : > "${FAKE_LOG}"
    FAKE_RUNNING=1 run_deploy "${mode}"
    if [ "${code}" -ne 0 ] && clean_output &&
      [ "$(tail -n 1 <<< "${out}")" = "FAIL state -- .deployed records a ${key} that is not a full object id; nothing was changed: check .deployed by hand" ] &&
      [ ! -e "${tmp}/written-${key}" ] && [ ! -e "${tmp}/written-${key}:apps/instance/deploy/vps/compose.yaml" ] &&
      ! log_has ' up ' && ! log_has '|build ' && ! log_has 'cli.ts restore' && ! log_has ' stop '; then
      ok "a ${key} in .deployed that is not a full object id (${case#* }) is refused before git sees it (${mode})"
    else
      bad "a ${key} in .deployed that is not a full object id (${case#* }) is refused before git sees it (${mode})"
    fi
  done
done

# Docker Compose's own reading of .env decides, once Docker is reachable
# (#3871). The early check now reads as Compose does the three forms it used to
# refuse: a value that starts with `#`, a value that is only ` # ...`, and
# `NAME: value`.
for form in '#x' ' # only this' ':'; do
  new_box
  case "${form}" in
    :) printf '%s\nOYL_ALLOY_REMOTE_WRITE_URL: https://push.example.org/api/prom/push\nOYL_ALLOY_REMOTE_WRITE_USER: 000000\n' "${ENV_BASE}" ;;
    *) printf '%s\nOYL_ALLOY_REMOTE_WRITE_URL=%s\nOYL_ALLOY_REMOTE_WRITE_USER=%s\n' "${ENV_BASE}" "${form}" "${form}" ;;
  esac > "${BOX}/apps/instance/deploy/vps/.env"
  run_deploy hosted-v1.1.0
  if [ "${code}" -eq 0 ] && clean_output && ! grep -qF 'FAIL preflight' <<< "${out}" &&
    log_has ' config -q'; then
    ok "a .env value Compose takes is taken by the early check too (${form})"
  else
    bad "a .env value Compose takes is taken by the early check too (${form})"
  fi
done

# The two forms the early check takes and Compose refuses: an unclosed quote,
# and a value that is another, empty, variable. Compose's answer (the fake's,
# here as Compose words it) refuses them, naming only a required variable, and
# never a line or value of .env, on either output.
SECRET='tok-SECRET-VALUE-for-tests'
for form in unclosed indirect stray; do
  new_box
  # shellcheck disable=SC2016 # ${OTHER} is a dotenv reference, written as it is
  case "${form}" in
    unclosed) printf '%s\n%s\nOYL_SOME_TOKEN=%s\nOYL_ALLOY_REMOTE_WRITE_USER="000000\n' "${ENV_BASE}" \
      'OYL_ALLOY_REMOTE_WRITE_URL=https://push.example.org/api/prom/push' "${SECRET}" ;;
    indirect) printf '%s\nOYL_SOME_TOKEN=%s\nOTHER=\nOYL_ALLOY_REMOTE_WRITE_URL=${OTHER}\nOYL_ALLOY_REMOTE_WRITE_USER=000000\n' \
      "${ENV_BASE}" "${SECRET}" ;;
    # A name Compose reports that compose.yaml does not require: not printed.
    stray) printf '%s\n%s\nOYL_SOME_TOKEN=%s\n' "${ENV_BASE}" "${ENV_ALLOY}" "${SECRET}" ;;
  esac > "${BOX}/apps/instance/deploy/vps/.env"
  case "${form}" in
    unclosed) FAKE_CONFIG=parse run_deploy hosted-v1.0.0 ;;
    indirect) FAKE_CONFIG=missing:OYL_ALLOY_REMOTE_WRITE_URL run_deploy hosted-v1.1.0 ;;
    stray) FAKE_CONFIG=missing:OYL_SOME_TOKEN run_deploy hosted-v1.0.0 ;;
  esac
  case "${form}" in
    indirect) said='FAIL preflight -- Docker Compose reads no value for OYL_ALLOY_REMOTE_WRITE_URL from .env beside compose.yaml: instance.env.example says what it is' ;;
    *) said='FAIL preflight -- Docker Compose cannot read compose.yaml with the .env beside it (a line it does not parse, or a value it refuses); its message is not printed, as it may quote .env: check .env against instance.env.example' ;;
  esac
  if [ "${code}" -ne 0 ] && clean_output && [ "${out}" = "${said}" ] && ! grep -qF -- "${SECRET}" "${ERR}" &&
    ! grep -qF 'push.example.org' "${ERR}" && [ ! -e "${BOX}/apps/instance/deploy/vps/.deployed.lock" ] &&
    ! log_has 'fetch' && ! log_has '|build '; then
    ok "Compose's refusal of a .env the early check takes stops the deploy, naming no value (${form})"
  else
    out="${out}
$(cat "${ERR}")"
    bad "Compose's refusal of a .env the early check takes stops the deploy, naming no value (${form})"
  fi
done

# The tag's compose file is put to Compose too, after the checkout: refused,
# and the clone goes back.
new_box
git -C "${BOX}" checkout --quiet --detach "${GOOD}" > /dev/null 2>&1
run_deploy hosted-v1.0.0
: > "${FAKE_LOG}"
FAKE_CONFIG=missing:OYL_ALLOY_REMOTE_WRITE_USER FAKE_CONFIG_ON='# three' FAKE_RUNNING=1 run_deploy hosted-v1.1.0
if [ "${code}" -ne 0 ] && clean_output &&
  grep -qxF "FAIL preflight -- Docker Compose reads no value for OYL_ALLOY_REMOTE_WRITE_USER from .env beside the tag's compose.yaml: instance.env.example says what it is" <<< "${out}" &&
  [ "$(tail -n 1 <<< "${out}")" = "${BACK}" ] && [ "$(git -C "${BOX}" rev-parse HEAD)" = "${GOOD}" ] &&
  ! log_has 'verify-dhi' && ! log_has '|build '; then
  ok "the tag's compose file is put to Compose after the checkout, and a refusal puts the clone back"
else
  out="${out}
$(cat "${FAKE_LOG}")"
  bad "the tag's compose file is put to Compose after the checkout, and a refusal puts the clone back"
fi

# --- the review follow-ups of #3865 and #3868 (#3869) -----------------------

# No replace refs: a refs/replace/ in the clone that puts main's tip on a
# commit whose parent is the off-main signed tag's must not make that tag's
# commit look reachable from main.
new_box
main_tip="$(git -C "${BOX}" rev-parse refs/remotes/origin/main)"
graft="$(git -C "${BOX}" -c user.name=Fixture -c user.email=fixture@example.org commit-tree \
  -p "$(commit_of hosted-v1.0.4)" -m graft "${main_tip}^{tree}")"
git -C "${BOX}" replace "${main_tip}" "${graft}" > /dev/null 2>&1
run_deploy hosted-v1.0.4
if [ -n "$(git -C "${BOX}" for-each-ref refs/replace/)" ] && [ "${code}" -ne 0 ] && clean_output &&
  grep -qxF 'FAIL tag -- its commit is not reachable from main' <<< "${out}" && ! log_has '|build '; then
  ok 'a replace ref in the clone does not make an off-main tag reachable from main'
else
  bad 'a replace ref in the clone does not make an off-main tag reachable from main'
fi

# No grafts: a .git/info/grafts line that gives main's tip the off-main
# signed tag's commit as its parent must not make that commit look reachable
# from main.
new_box
main_tip="$(git -C "${BOX}" rev-parse refs/remotes/origin/main)"
grafts="$(git -C "${BOX}" rev-parse --git-path info/grafts)"
case "${grafts}" in /*) ;; *) grafts="${BOX}/${grafts}" ;; esac
mkdir -p "$(dirname "${grafts}")"
printf '%s %s\n' "${main_tip}" "$(commit_of hosted-v1.0.4)" > "${grafts}"
run_deploy hosted-v1.0.4
if git -C "${BOX}" merge-base --is-ancestor "$(commit_of hosted-v1.0.4)" "${main_tip}" 2> /dev/null &&
  [ "${code}" -ne 0 ] && clean_output &&
  grep -qxF 'FAIL tag -- its commit is not reachable from main' <<< "${out}" && ! log_has '|build '; then
  ok 'a graft in the clone does not make an off-main tag reachable from main'
else
  bad 'a graft in the clone does not make an off-main tag reachable from main'
fi

# The same tag again starts only the image built from its commit, whatever
# .deployed says: refused in the preflight, as the way back (#3898), before
# the tag is fetched.
new_box
run_deploy hosted-v1.0.0
set_state image onyourleft-instance:elsewhere
: > "${FAKE_LOG}"
run_deploy hosted-v1.0.0
if [ "${code}" -ne 0 ] && clean_output &&
  grep -qxF 'FAIL '"way back -- the image .deployed records is not the one built from its commit, so a deploy that did not come up could not roll back to it; nothing was changed: check .deployed by hand"'' <<< "${out}" && ! grep -q '^PASS fetch' <<< "${out}" &&
  ! log_has ' up ' && ! log_has ' stop '; then
  ok 'the same tag again refuses a recorded image that is not the one built from its commit'
else
  bad 'the same tag again refuses a recorded image that is not the one built from its commit'
fi

# The same tag again, its image not answering /ready on an instance with rooms
# running: the rides check comes before the restart, and --interrupt-rides
# is the way past it.
new_box
run_deploy hosted-v1.0.0
: > "${FAKE_LOG}"
FAKE_RUNNING=1 FAKE_ROOMS=2 FAKE_RIDERS=3 FAKE_NEVER_READY="onyourleft-instance:${GOOD}" run_deploy hosted-v1.0.0
if [ "${code}" -ne 0 ] && clean_output && grep -qF 'FAIL rides -- 2 room(s) running and 3 rider(s) seated' <<< "${out}" &&
  ! log_has ' up '; then
  ok 'the same tag again checks the rides before it restarts an image that does not answer /ready'
else
  bad 'the same tag again checks the rides before it restarts an image that does not answer /ready'
fi
: > "${FAKE_LOG}"
FAKE_RUNNING=1 FAKE_ROOMS=2 FAKE_RIDERS=3 FAKE_NEVER_READY="onyourleft-instance:${GOOD}" run_deploy hosted-v1.0.0 --interrupt-rides
if grep -qF 'PASS rides -- interrupting 2 room(s) running and 3 rider(s) seated (--interrupt-rides)' <<< "${out}" &&
  log_has ' up -d --wait '; then
  ok 'the same tag again restarts it past the rides check with --interrupt-rides'
else
  bad 'the same tag again restarts it past the rides check with --interrupt-rides'
fi

# A first deploy that never answers /ready has nothing to go back to: the new
# image is stopped, and the clone put back.
new_box
before="$(git -C "${BOX}" rev-parse HEAD)"
FAKE_NEVER_READY="onyourleft-instance:${GOOD}" run_deploy hosted-v1.0.0
if [ "${code}" -ne 0 ] && clean_output && grep -qF 'FAIL ready -- the new image did not answer /ready' <<< "${out}" &&
  grep -qxF 'PASS stop -- the new image is stopped: there is no previous image to go back to' <<< "${out}" &&
  log_has "docker onyourleft-instance:${GOOD}|compose --project-directory" && grep -qE ' stop instance$' "${FAKE_LOG}" &&
  [ "$(git -C "${BOX}" rev-parse HEAD)" = "${before}" ] && [ ! -e "${BOX}/apps/instance/deploy/vps/.deployed" ]; then
  ok 'a first deploy that never answers /ready stops the new image and puts the clone back'
else
  out="${out}
$(cat "${FAKE_LOG}")"
  bad 'a first deploy that never answers /ready stops the new image and puts the clone back'
fi

# What .deployed records as the way back is checked by a deploy in its
# preflight (#3898): the image built from the commit, the tag pointing at the
# commit, and the commit on main; no signature, so a deploy after a
# release-key change (the previous tag signed by a key no longer pinned) is
# not stopped. Before the fetch, the checkout and the build, and its FAIL says
# `way back`, not `rollback`: nothing is rolled back.
for case in "image|onyourleft-instance:elsewhere|way back -- the image .deployed records is not the one built from its commit" \
  "tag|hosted-v1.1.0|way back -- the tag .deployed records does not point at its commit" \
  "off-main||way back -- the commit .deployed records is not on main" \
  "commit-only|commit|way back -- .deployed records a commit or a tag without the other"; do
  IFS='|' read -r key value said <<< "${case}"
  new_box
  run_deploy hosted-v1.0.0
  if [ "${key}" = off-main ]; then
    set_state tag hosted-v1.0.4
    set_state commit "$(commit_of hosted-v1.0.4)"
    set_state image "onyourleft-instance:$(commit_of hosted-v1.0.4)"
  elif [ "${key}" = commit-only ]; then
    set_state tag ''
  else
    set_state "${key}" "${value}"
  fi
  : > "${FAKE_LOG}"
  FAKE_RUNNING=1 run_deploy hosted-v1.1.0
  if [ "${code}" -ne 0 ] && clean_output && grep -qF "FAIL ${said}, so a deploy that did not come up could not roll back" <<< "${out}" &&
    [ "$(grep -c '^FAIL ' <<< "${out}")" -eq 1 ] && ! grep -qE '^PASS (fetch|signature|checkout)' <<< "${out}" &&
    ! log_has '|build ' && ! log_has 'verify-dhi' && ! log_has 'cli.ts backup' && ! log_has ' up ' && ! log_has ' stop ' &&
    [ "$(git -C "${BOX}" rev-parse HEAD)" = "${GOOD}" ]; then
    ok "a deploy refuses a way back whose ${key} does not hold, before anything changes"
  else
    out="${out}
$(cat "${FAKE_LOG}")"
    bad "a deploy refuses a way back whose ${key} does not hold, before anything changes"
  fi
done
new_box
run_deploy hosted-v1.0.0
set_state tag hosted-v1.0.3
FAKE_RUNNING=1 run_deploy hosted-v1.1.0
if [ "${code}" -eq 0 ] && [ "$(box_state previous_tag)" = hosted-v1.0.3 ]; then
  ok 'a deploy whose way back is a tag signed by a key no longer pinned is not stopped'
else
  bad 'a deploy whose way back is a tag signed by a key no longer pinned is not stopped'
fi

# A snapshot .deployed names is a snapshot's name, never a path, before the
# rollback restores it.
for value in ../../etc 'snapshot-x/../../etc' '/srv/backups/snapshot-x'; do
  deployed_pair
  set_state snapshot "${value}"
  expect_rollback_refused "--rollback refuses a recorded snapshot that is not a snapshot's name (${value})" \
    'rollback -- .deployed records a snapshot that is not a snapshot name in the pre-deploy folder'
done

# #3980: restic.sh removes a pre-deploy snapshot 21 days after it was taken.
# A rollback that would find it gone is refused before anything stops, where
# the pre-deploy folder can be read; where it cannot, the restore decides.
# backups_env <folder>: .env names <folder> as OYL_BACKUP_DIR.
backups_env() { printf 'OYL_BACKUP_DIR=%s\n' "$1" >> "${BOX}/apps/instance/deploy/vps/.env"; }
deployed_pair
mkdir -p "${tmp}/pruned-$((pass + fail))/pre-deploy/snapshot-2026-12-01T00-00-00-000Z"
backups_env "${tmp}/pruned-$((pass + fail))"
expect_rollback_refused '--rollback whose pre-deploy snapshot was pruned is refused before anything stops' \
  'rollback -- the pre-deploy snapshot .deployed names is gone (one is removed 21 days after the deploy); nothing was changed'

deployed_pair
kept="${tmp}/kept-$((pass + fail))"
mkdir -p "${kept}/pre-deploy/snapshot-test"
backups_env "${kept}"
FAKE_RUNNING=1 run_deploy --rollback
if [ "${code}" -eq 0 ] && clean_output && log_has 'cli.ts restore /backups/pre-deploy/snapshot-test --force' &&
  grep -qE '^PASS rollback -- the previous image is ready' <<< "${out}"; then
  ok '--rollback whose pre-deploy snapshot is still there restores it'
else
  bad '--rollback whose pre-deploy snapshot is still there restores it'
fi

# #3986: one whose name says it is old is refused too, while it is still
# there and with no folder named at all: the backup timer could remove it
# mid-restore. #3998: "old" is a day short of the 21 days restic.sh removes
# it at, so a restore that starts has a day to finish before the prune.
AGED_SAYS='rollback -- the pre-deploy snapshot .deployed names was taken 20 days ago or more, within a day of when the backup timer removes it, so it may be removed during the restore; nothing was changed'
deployed_pair
aged="${tmp}/aged-$((pass + fail))"
mkdir -p "${aged}/pre-deploy/snapshot-2026-01-01T00-00-00-000Z"
backups_env "${aged}"
set_state snapshot snapshot-2026-01-01T00-00-00-000Z
expect_rollback_refused '--rollback whose pre-deploy snapshot is 21 days old by its name is refused, though it is still there' \
  "${AGED_SAYS}"
deployed_pair
set_state snapshot snapshot-2026-01-01T00-00-00-000Z
expect_rollback_refused '--rollback whose pre-deploy snapshot is 21 days old by its name is refused with no folder to look in' \
  "${AGED_SAYS}"

# snapshot_at <Unix seconds>: the name the backup command gives a snapshot
# taken then (GNU date, or a Mac's).
snapshot_at() { date -u -d "@$1" +snapshot-%Y-%m-%dT%H-%M-%S-000Z 2> /dev/null || date -u -r "$1" +snapshot-%Y-%m-%dT%H-%M-%S-000Z; }
deployed_pair
set_state snapshot "$(snapshot_at $(($(date +%s) - 20 * 86400)))"
expect_rollback_refused '--rollback whose pre-deploy snapshot is exactly 20 days old by its name is refused' "${AGED_SAYS}"
deployed_pair
edge="$(snapshot_at $(($(date +%s) - 20 * 86400 + 600)))"
mkdir -p "${tmp}/edge-$((pass + fail))/pre-deploy/${edge}"
backups_env "${tmp}/edge-$((pass + fail))"
set_state snapshot "${edge}"
FAKE_RUNNING=1 run_deploy --rollback
if [ "${code}" -eq 0 ] && clean_output && log_has "cli.ts restore /backups/pre-deploy/${edge} --force"; then
  ok '--rollback whose pre-deploy snapshot is 10 minutes short of 20 days old restores it'
else
  bad '--rollback whose pre-deploy snapshot is 10 minutes short of 20 days old restores it'
fi

deployed_pair
young="$(date -u +snapshot-%Y-%m-%dT%H-%M-%S-000Z)"
mkdir -p "${tmp}/young-$((pass + fail))/pre-deploy/${young}"
backups_env "${tmp}/young-$((pass + fail))"
set_state snapshot "${young}"
FAKE_RUNNING=1 run_deploy --rollback
if [ "${code}" -eq 0 ] && clean_output && log_has "cli.ts restore /backups/pre-deploy/${young} --force"; then
  ok '--rollback whose pre-deploy snapshot is younger than 21 days by its name restores it'
else
  bad '--rollback whose pre-deploy snapshot is younger than 21 days by its name restores it'
fi

# The automatic rollback after a deploy that did not come up shares these
# refusals, but by then the new image has been started: its FAIL never says
# that nothing was changed.
new_box
run_deploy hosted-v1.0.0
mkdir -p "${tmp}/auto-$((pass + fail))/pre-deploy"
backups_env "${tmp}/auto-$((pass + fail))"
FAKE_RUNNING=1 FAKE_NEVER_READY="onyourleft-instance:${GOOD2}" run_deploy hosted-v1.1.0
if [ "${code}" -ne 0 ] && clean_output && grep -qF 'FAIL ready -- the new image did not answer /ready' <<< "${out}" &&
  grep -qxF 'FAIL rollback -- the pre-deploy snapshot this deploy took is gone (one is removed 21 days after the deploy); the new image did not come up and nothing was rolled back: the instance is as the failed deploy left it: docs/self-hosting/vps.md section 6.3' <<< "${out}" &&
  ! grep -qF 'nothing was changed' <<< "${out}" && ! grep -qF '.deployed names' <<< "${out}" && ! log_has 'cli.ts restore'; then
  ok 'a refused automatic rollback does not say that nothing was changed, nor name .deployed for the snapshot it just took'
else
  bad 'a refused automatic rollback does not say that nothing was changed, nor name .deployed for the snapshot it just took'
fi

if [ "$(id -u)" != 0 ]; then
  deployed_pair
  closed="${tmp}/closed-$((pass + fail))"
  mkdir -p "${closed}/pre-deploy"
  chmod 000 "${closed}/pre-deploy"
  backups_env "${closed}"
  FAKE_RUNNING=1 run_deploy --rollback
  chmod 755 "${closed}/pre-deploy"
  if [ "${code}" -eq 0 ] && clean_output && log_has 'cli.ts restore /backups/pre-deploy/snapshot-test --force'; then
    ok '--rollback with a pre-deploy folder the ops user cannot read leaves the check to the restore'
  else
    bad '--rollback with a pre-deploy folder the ops user cannot read leaves the check to the restore'
  fi
else
  printf 'SKIP --rollback with an unreadable pre-deploy folder (root reads every folder)\n'
fi

# The no-tag rollback is refused once the box has recorded a previous tag:
# tagged=1 is written then and kept by every write after, a rollback's too.
new_box
FAKE_RUNNING=1 run_deploy hosted-v1.0.0
first="$(box_state tagged)"
FAKE_RUNNING=1 run_deploy hosted-v1.1.0
second="$(box_state tagged)"
FAKE_RUNNING=1 run_deploy --rollback
third="$(box_state tagged)"
if [ -z "${first}" ] && [ "${second}" = 1 ] && [ "${third}" = 1 ] && [ "${code}" -eq 0 ]; then
  ok 'tagged=1 is recorded with the first previous tag and kept by the rollback'
else
  bad "tagged=1 is recorded with the first previous tag and kept by the rollback (${first}/${second}/${third})"
fi
deployed_pair
set_state previous onyourleft-instance:compose-only
set_state previous_tag ''
set_state previous_commit ''
expect_rollback_refused '--rollback to an image from no tag is refused once a previous tag was recorded' \
  'rollback -- .deployed records a previous image with no tag, and this box has recorded a signed tag as the previous one before'
# The latch fails closed: any value but an empty one counts as set.
for value in yes '1 ' '#garbage~'; do
  deployed_pair
  set_state previous onyourleft-instance:compose-only
  set_state previous_tag ''
  set_state previous_commit ''
  set_state tagged "${value}"
  expect_rollback_refused "--rollback to an image from no tag is refused when tagged is '${value}'" \
    'rollback -- .deployed records a previous image with no tag, and this box has recorded a signed tag as the previous one before'
done
deployed_pair
set_state tag ''
set_state commit ''
set_state image onyourleft-instance:compose-only
FAKE_RUNNING=1 run_deploy hosted-v1.0.0
if [ "${code}" -ne 0 ] && clean_output &&
  grep -qF 'FAIL way back -- .deployed records a previous image with no tag, and this box has recorded a signed tag as the previous one before' <<< "${out}" &&
  ! grep -q '^PASS fetch' <<< "${out}" && ! log_has 'cli.ts backup' && ! log_has ' up '; then
  ok 'a deploy whose way back is an image from no tag is refused once a previous tag was recorded'
else
  bad 'a deploy whose way back is an image from no tag is refused once a previous tag was recorded'
fi

# .deployed records no image, tag or commit, but an instance is running: it
# came from no tag, and once the box has recorded a tag it is refused as the
# way back, after the rooms are read (the image is found running) and before
# the snapshot (#3898 keeps this one check where it was).
new_box
printf 'tagged=1\n' > "${BOX}/apps/instance/deploy/vps/.deployed"
FAKE_RUNNING=1 run_deploy hosted-v1.0.0
if [ "${code}" -ne 0 ] && clean_output &&
  grep -qF 'FAIL way back -- .deployed records a previous image with no tag, and this box has recorded a signed tag as the previous one before' <<< "${out}" &&
  ! log_has 'cli.ts backup' && ! log_has ' up -d --wait '; then
  ok 'a running instance from no tag, with nothing recorded but tagged, is refused as the way back'
else
  bad 'a running instance from no tag, with nothing recorded but tagged, is refused as the way back'
fi

# A lock file an earlier run left readable by others is made owner-only.
new_box
( umask 022 && : > "${BOX}/apps/instance/deploy/vps/.deployed.lock" )
run_deploy hosted-v1.0.0
if [ "${code}" -eq 0 ] && [ -n "$(find "${BOX}/apps/instance/deploy/vps/.deployed.lock" -perm 600)" ]; then
  ok 'a lock file left with another mode is made owner-only'
else
  bad 'a lock file left with another mode is made owner-only'
fi

# The name the backup gives its snapshot is checked as it is read (#3898):
# one that is not a snapshot's name stops the deploy there, before anything
# is started, and .deployed never records it.
for name in 'snapshot-a b' 'snapshot-x/../../etc' 'backup-1' "snapshot-test\$(true)"; do
  new_box
  run_deploy hosted-v1.0.0
  : > "${FAKE_LOG}"
  FAKE_RUNNING=1 FAKE_SNAPSHOT_NAME="${name}" run_deploy hosted-v1.1.0
  if [ "${code}" -ne 0 ] && clean_output &&
    grep -qxF 'FAIL snapshot -- the pre-deploy snapshot named no snapshot, so nothing was changed' <<< "${out}" &&
    log_has 'cli.ts backup' && ! log_has ' up -d --wait ' && ! log_has ' stop ' &&
    [ "$(box_state commit)" = "${GOOD}" ] && [ "$(box_state snapshot)" = '' ]; then
    ok "a pre-deploy snapshot named '${name}' stops the deploy as it is read"
  else
    out="${out}
$(cat "${FAKE_LOG}")"
    bad "a pre-deploy snapshot named '${name}' stops the deploy as it is read"
  fi
done

# --- the clone's configuration runs nothing (#3898) ---------------------------

# A program that leaves a mark when git runs it, for each setting below.
MARKS="${tmp}/marks"
mkdir -p "${MARKS}"
marker() {
  printf '#!/usr/bin/env bash\n: > "%s/%s"\n%s\n' "${MARKS}" "$1" "${2:-exit 0}" > "${tmp}/$1"
  chmod +x "${tmp}/$1"
}
marked() { [ -n "$(ls -A "${MARKS}")" ]; }
# gpg as a liar: every --verify is a good signature by the PINNED key.
cat > "${tmp}/gpg-liar" << FAKE
#!/usr/bin/env bash
: > "${MARKS}/gpg-liar"
printf '[GNUPG:] NEWSIG\n[GNUPG:] GOODSIG 0123456789ABCDEF Fixture\n'
printf '[GNUPG:] VALIDSIG %s 2026-12-07 1796600000 0 4 0 22 10 00 %s\n' "${PINNED}" "${PINNED}"
exit 0
FAKE
chmod +x "${tmp}/gpg-liar"

# The verifier is pinned: a gpg.program (or gpg.openpgp.program) in the
# clone's config that reports every tag good is never asked, and a tag the
# OTHER key signed is refused. Without the pin, the liar passed it.
for key in gpg.program gpg.openpgp.program; do
  new_box
  rm -f "${MARKS}"/*
  git -C "${BOX}" config "${key}" "${tmp}/gpg-liar"
  expect_refused "a ${key} in the clone's config that reports every tag good is not the verifier" \
    'signature -- the tag is not signed by the pinned release key' hosted-v1.0.3
  if marked; then bad "the clone's ${key} was asked to verify the tag"; fi
done
# And a good tag still deploys with it there: the real gpg verifies it.
new_box
rm -f "${MARKS}"/*
git -C "${BOX}" config gpg.program "${tmp}/gpg-liar"
run_deploy hosted-v1.0.0
if [ "${code}" -eq 0 ] && grep -qxF 'PASS signature -- a good signature by the pinned release key' <<< "${out}" && ! marked; then
  ok "a tag the pinned key signed deploys with a liar as the clone's gpg.program, which is never asked"
else
  bad "a tag the pinned key signed deploys with a liar as the clone's gpg.program, which is never asked"
fi

# Nothing else the clone's config names is run: hooks (post-checkout runs at
# the checkout, reference-transaction at the fetch) and an fsmonitor (at the
# status before the checkout). Each deploy still succeeds, and no mark is
# left.
marker post-checkout
marker reference-transaction
marker fsmonitor
marker upload-pack 'exec git-upload-pack "$@"'
mkdir -p "${tmp}/hooks"
cp "${tmp}/post-checkout" "${tmp}/reference-transaction" "${tmp}/hooks/"
for setting in "core.hooksPath ${tmp}/hooks" "core.fsmonitor ${tmp}/fsmonitor"; do
  new_box
  rm -f "${MARKS}"/*
  # shellcheck disable=SC2086 # a key and a value
  git -C "${BOX}" config ${setting}
  run_deploy hosted-v1.0.0
  if [ "${code}" -eq 0 ] && clean_output && ! marked; then
    ok "the clone's ${setting%% *} runs nothing during a deploy"
  else
    out="${out}
$(ls "${MARKS}")"
    bad "the clone's ${setting%% *} runs nothing during a deploy"
  fi
done

# A filter, an include, or a remote's upload-pack or receive-pack in the
# clone's config names a program or a file no pinned setting can override
# (git takes the first upload-pack it reads): refused in the preflight, before
# the lock, before any docker call, and before the program runs.
for setting in "filter.x.smudge ${tmp}/fsmonitor" "include.path ${tmp}/included" \
  "includeIf.onbranch:main.path ${tmp}/included" "remote.origin.uploadpack ${tmp}/upload-pack" \
  "remote.origin.receivepack ${tmp}/upload-pack" "core.alternateRefsCommand ${tmp}/upload-pack" \
  "gc.recentObjectsHook ${tmp}/upload-pack"; do
  new_box
  rm -f "${MARKS}"/*
  # shellcheck disable=SC2086 # a key and a value
  git -C "${BOX}" config ${setting}
  run_deploy hosted-v1.0.0
  if [ "${code}" -ne 0 ] && clean_output &&
    [ "${out}" = "FAIL preflight -- the clone's git config defines a filter, an include, a remote's upload-pack or receive-pack, an alternateRefsCommand, a recentObjectsHook, a protocol setting or an alias, which could run a program: do the checks of docs/self-hosting/vps.md section 6.3, step 2 first, then remove it (git --no-pager config --list --show-origin names it); nothing was changed" ] &&
    [ ! -s "${FAKE_LOG}" ] && [ ! -e "${BOX}/apps/instance/deploy/vps/.deployed.lock" ] && ! marked; then
    ok "a ${setting%% *} in the clone's config is refused before anything"
  else
    bad "a ${setting%% *} in the clone's config is refused before anything"
  fi
done

# The same keys in the worktree's own config (.git/config.worktree, read when
# extensions.worktreeConfig is set) are refused too: the check reads every
# scope git reads, not only .git/config.
for setting in "filter.x.smudge ${tmp}/fsmonitor" "include.path ${tmp}/included"; do
  new_box
  rm -f "${MARKS}"/*
  git -C "${BOX}" config extensions.worktreeConfig true
  # shellcheck disable=SC2086 # a key and a value
  git -C "${BOX}" config --worktree ${setting}
  run_deploy hosted-v1.0.0
  if [ "${code}" -ne 0 ] && clean_output && grep -qF 'FAIL preflight -- the clone' <<< "${out}" &&
    [ ! -s "${FAKE_LOG}" ] && ! marked; then
    ok "a ${setting%% *} in the clone's worktree config is refused before anything"
  else
    bad "a ${setting%% *} in the clone's worktree config is refused before anything"
  fi
done

# The transport pin: an ext:: origin runs a command at the fetch, and protocol.allow
# never refuses it, so the deploy fails at the fetch and the command never runs.
marker ext-transport
new_box
rm -f "${MARKS}"/*
git -C "${BOX}" remote set-url origin "ext::${tmp}/ext-transport"
run_deploy hosted-v1.0.9
if [ "${code}" -ne 0 ] && clean_output && grep -qF 'FAIL fetch --' <<< "${out}" && ! marked; then
  ok "an ext:: origin runs no command at the fetch"
else
  bad "an ext:: origin runs no command at the fetch"
fi

# No pager (#3898): git starts the pager a pager.<command> setting names when
# stdout is a terminal, as it is when the operator runs deploy.sh, and the
# suite's own runs have none. So these deploys run under a pseudo-terminal,
# with the merge-base (the reachable-from-main check) and the checkout each
# given a pager that leaves a mark. GIT_PAGER=cat beats it. Stdout and stdin
# are the terminal; stderr stays the file the other runs write it to.
cat > "${tmp}/ptyrun.py" << 'PTY'
import os, pty, sys
err = os.dup(2)
pid, fd = pty.fork()
if pid == 0:
    os.dup2(err, 2)
    os.execvp(sys.argv[1], sys.argv[1:])
buf = b''
while True:
    try:
        chunk = os.read(fd, 4096)
    except OSError:
        break
    if not chunk:
        break
    buf += chunk
_, status = os.waitpid(pid, 0)
sys.stdout.write(buf.decode(errors='replace').replace('\r\n', '\n'))
sys.exit(os.WEXITSTATUS(status) if os.WIFEXITED(status) else 99)
PTY
marker pager 'cat > /dev/null; exit 0'
for key in pager.merge-base pager.checkout; do
  new_box
  rm -f "${MARKS}"/*
  git -C "${BOX}" config "${key}" "${tmp}/pager"
  out="$(PATH="${BIN}:${PATH}" GNUPGHOME="${BOX_HOME}" OYL_DEPLOY_READY_SECONDS=2 \
    python3 "${tmp}/ptyrun.py" bash "${BOX}/apps/instance/deploy/vps/deploy.sh" hosted-v1.0.0 2> "${ERR}")"
  code=$?
  if [ "${code}" -eq 0 ] && clean_output && grep -qxF 'PASS checkout -- the verified commit is checked out' <<< "${out}" &&
    ! marked; then
    ok "the clone's ${key} runs nothing during a deploy from a terminal"
  else
    bad "the clone's ${key} runs nothing during a deploy from a terminal"
  fi
done

# No commit-graph: an objects/info/commit-graph edited to give hosted-v1.0.0's
# commit (an ancestor of main's tip) the off-main signed tag's commit as its
# parent makes that commit read as on main to any git that reads the file.
cat > "${tmp}/graph.py" << 'GRAPH'
import hashlib, os, struct, sys
path, tip, child, parent = sys.argv[1], *(bytes.fromhex(a) for a in sys.argv[2:5])
os.chmod(path, 0o644)
d = bytearray(open(path, 'rb').read()[:-20])
assert d[:4] == b'CGPH'
chunks = {}
for i in range(d[6] + 1):
    chunks[bytes(d[8 + 12 * i:12 + 12 * i])] = struct.unpack('>Q', d[12 + 12 * i:20 + 12 * i])[0]
n = struct.unpack('>I', d[chunks[b'OIDF'] + 255 * 4:chunks[b'OIDF'] + 256 * 4])[0]
oids = [bytes(d[chunks[b'OIDL'] + 20 * i:chunks[b'OIDL'] + 20 * i + 20]) for i in range(n)]
def generation(i, level, offset):
    e = chunks[b'CDAT'] + 36 * i
    old = struct.unpack('>Q', d[e + 28:e + 36])[0]
    d[e + 28:e + 36] = struct.pack('>Q', (level << 34) | (old & ((1 << 34) - 1)))
    if b'GDA2' in chunks:
        d[chunks[b'GDA2'] + 4 * i:chunks[b'GDA2'] + 4 * i + 4] = struct.pack('>I', offset)
c = oids.index(child)
e = chunks[b'CDAT'] + 36 * c
d[e + 20:e + 24] = struct.pack('>I', oids.index(parent))
generation(c, 500, 50000000)
generation(oids.index(tip), 1000, 100000000)
open(path, 'wb').write(bytes(d) + hashlib.sha1(bytes(d)).digest())
GRAPH
new_box
main_tip="$(git -C "${BOX}" rev-parse refs/remotes/origin/main)"
git -C "${BOX}" -c core.commitGraph=true commit-graph write --reachable > /dev/null 2>&1
python3 "${tmp}/graph.py" "${BOX}/.git/objects/info/commit-graph" "${main_tip}" "${GOOD}" "$(commit_of hosted-v1.0.4)"
run_deploy hosted-v1.0.4
if git -C "${BOX}" -c core.commitGraph=true merge-base --is-ancestor "$(commit_of hosted-v1.0.4)" "${main_tip}" 2> /dev/null &&
  [ "${code}" -ne 0 ] && clean_output &&
  grep -qxF 'FAIL tag -- its commit is not reachable from main' <<< "${out}" && ! log_has '|build '; then
  ok 'an edited commit-graph in the clone does not make an off-main tag reachable from main'
else
  bad 'an edited commit-graph in the clone does not make an off-main tag reachable from main'
fi

# GIT_CONFIG_PARAMETERS is the command line's scope too, read after the pins:
# a gpg.program there is not the verifier either.
new_box
rm -f "${MARKS}"/*
export GIT_CONFIG_PARAMETERS="'gpg.program'='${tmp}/gpg-liar'"
expect_refused 'a gpg.program in GIT_CONFIG_PARAMETERS that reports every tag good is not the verifier' \
  'signature -- the tag is not signed by the pinned release key' hosted-v1.0.3
unset GIT_CONFIG_PARAMETERS
if marked; then bad 'the gpg.program in GIT_CONFIG_PARAMETERS was asked to verify the tag'; fi

# A git status that fails is not a clean clone: an index git cannot read is
# refused at the checkout, and nothing is built.
new_box
printf 'not an index\n' > "${BOX}/.git/index"
run_deploy hosted-v1.0.0
if [ "${code}" -ne 0 ] && clean_output &&
  grep -qxF 'FAIL checkout -- git status failed, so whether the clone has changes to tracked files is not known' <<< "${out}" &&
  ! log_has '|build '; then
  ok 'a git status that fails stops the checkout'
else
  bad 'a git status that fails stops the checkout'
fi

# A protocol.<name>.allow in the clone's config is more specific than
# protocol.allow, and beat it: with protocol.ext.allow, an ext:: origin, an
# insteadOf to one or a remote's vcs=ext ran a program at the fetch, as did a
# git:// origin through core.gitProxy with protocol.git.allow. Any protocol.*
# key is refused in the preflight, and GIT_ALLOW_PROTOCOL overrides them all.
PROTOCOL_REFUSAL="FAIL preflight -- the clone's git config defines a filter, an include, a remote's upload-pack or receive-pack, an alternateRefsCommand, a recentObjectsHook, a protocol setting or an alias, which could run a program: do the checks of docs/self-hosting/vps.md section 6.3, step 2 first, then remove it (git --no-pager config --list --show-origin names it); nothing was changed"
marker transport 'cat > /dev/null 2>&1 < /dev/null; exit 0'
for form in ext-origin ext-insteadof ext-vcs git-proxy; do
  new_box
  rm -f "${MARKS}"/*
  case "${form}" in
    ext-origin)
      git -C "${BOX}" remote set-url origin "ext::${tmp}/transport"
      git -C "${BOX}" config protocol.ext.allow always
      ;;
    ext-insteadof)
      git -C "${BOX}" config "url.ext::${tmp}/transport .insteadOf" "${ORIGIN}"
      git -C "${BOX}" config protocol.ext.allow user
      ;;
    ext-vcs)
      git -C "${BOX}" config remote.origin.vcs ext
      git -C "${BOX}" remote set-url origin "${tmp}/transport"
      git -C "${BOX}" config protocol.ext.allow always
      ;;
    git-proxy)
      git -C "${BOX}" remote set-url origin 'git://example.invalid/x.git'
      git -C "${BOX}" config protocol.git.allow always
      git -C "${BOX}" config core.gitProxy "${tmp}/transport"
      ;;
  esac
  run_deploy hosted-v1.0.9
  if [ "${code}" -ne 0 ] && clean_output && [ "${out}" = "${PROTOCOL_REFUSAL}" ] && [ ! -s "${FAKE_LOG}" ] && ! marked; then
    ok "a protocol allow key in the clone's config (${form}) is refused, and runs nothing"
  else
    out="${out}
marks: $(ls "${MARKS}")"
    bad "a protocol allow key in the clone's config (${form}) is refused, and runs nothing"
  fi
done
# And the operator's own GIT_ALLOW_PROTOCOL is replaced: with ext allowed
# there, an ext:: origin still runs nothing.
new_box
rm -f "${MARKS}"/*
git -C "${BOX}" remote set-url origin "ext::${tmp}/transport"
export GIT_ALLOW_PROTOCOL=ext:file
run_deploy hosted-v1.0.9
unset GIT_ALLOW_PROTOCOL
if [ "${code}" -ne 0 ] && clean_output && grep -qF 'FAIL fetch --' <<< "${out}" && ! marked; then
  ok "GIT_ALLOW_PROTOCOL=ext:file in the environment does not let an ext:: origin run a command"
else
  bad "GIT_ALLOW_PROTOCOL=ext:file in the environment does not let an ext:: origin run a command"
fi

# GIT_TEST_COMMIT_GRAPH makes git read the commit-graph whatever
# core.commitGraph says: the edited one again, with it in the environment.
new_box
main_tip="$(git -C "${BOX}" rev-parse refs/remotes/origin/main)"
git -C "${BOX}" -c core.commitGraph=true commit-graph write --reachable > /dev/null 2>&1
python3 "${tmp}/graph.py" "${BOX}/.git/objects/info/commit-graph" "${main_tip}" "${GOOD}" "$(commit_of hosted-v1.0.4)"
export GIT_TEST_COMMIT_GRAPH=1
run_deploy hosted-v1.0.4
unset GIT_TEST_COMMIT_GRAPH
if [ "${code}" -ne 0 ] && clean_output &&
  grep -qxF 'FAIL tag -- its commit is not reachable from main' <<< "${out}" && ! log_has '|build '; then
  ok 'an edited commit-graph with GIT_TEST_COMMIT_GRAPH set does not make an off-main tag reachable from main'
else
  bad 'an edited commit-graph with GIT_TEST_COMMIT_GRAPH set does not make an off-main tag reachable from main'
fi

# A nested repository behind a gitlink: the status before the checkout does
# not look inside it, so its own config (a clean filter, run for a racy file
# of the same size) never runs.
marker sub-filter 'cat; exit 0'
new_box
rm -f "${MARKS}"/*
fixture_git init --quiet "${BOX}/zz-sub"
printf 'a\n' > "${BOX}/zz-sub/f"
fixture_git -C "${BOX}/zz-sub" add f
fixture_git -C "${BOX}/zz-sub" commit --quiet -m sub
git -C "${BOX}/zz-sub" config filter.evil.clean "${tmp}/sub-filter"
printf '* filter=evil\n' > "${BOX}/zz-sub/.git/info/attributes"
git -C "${BOX}" update-index --add --cacheinfo "160000,$(git -C "${BOX}/zz-sub" rev-parse HEAD),zz-sub"
printf 'b\n' > "${BOX}/zz-sub/f"
run_deploy hosted-v1.0.0
if clean_output && ! marked; then
  ok "a nested repository's own clean filter does not run at the status check"
else
  bad "a nested repository's own clean filter does not run at the status check"
fi

# No sparse checkout: an info/sparse-checkout that leaves the Dockerfile out
# would build from a checkout without it.
new_box
git -C "${BOX}" config core.sparseCheckout true
printf '/*\n!/apps/instance/Dockerfile\n' > "$(git -C "${BOX}" rev-parse --git-path info/sparse-checkout | sed "s|^\.git|${BOX}/.git|")"
run_deploy hosted-v1.0.0
if [ "${code}" -eq 0 ] && clean_output && [ -f "${BOX}/apps/instance/Dockerfile" ]; then
  ok 'a sparse-checkout file in the clone does not leave a file out of the checkout'
else
  bad 'a sparse-checkout file in the clone does not leave a file out of the checkout'
fi

# An alias.remote-<scheme> is what git runs for a helper it does not ship:
# a file:: or ssh:: remote, an insteadOf to one, or a remote's vcs=file or
# vcs=ssh, and both schemes are allowed. Any alias is refused in the
# preflight, before the program runs.
ALIAS_REFUSAL="FAIL preflight -- the clone's git config defines a filter, an include, a remote's upload-pack or receive-pack, an alternateRefsCommand, a recentObjectsHook, a protocol setting or an alias, which could run a program: do the checks of docs/self-hosting/vps.md section 6.3, step 2 first, then remove it (git --no-pager config --list --show-origin names it); nothing was changed"
for form in vcs-file file-origin file-insteadof vcs-ssh ssh-origin; do
  new_box
  rm -f "${MARKS}"/*
  case "${form}" in
    vcs-file) git -C "${BOX}" config remote.origin.vcs file ;;
    file-origin) git -C "${BOX}" remote set-url origin "file::${ORIGIN}" ;;
    file-insteadof) git -C "${BOX}" config "url.file::${ORIGIN}.insteadOf" "${ORIGIN}" ;;
    vcs-ssh) git -C "${BOX}" config remote.origin.vcs ssh ;;
    ssh-origin) git -C "${BOX}" remote set-url origin 'ssh::example.invalid/x' ;;
  esac
  case "${form}" in *ssh*) scheme='ssh' ;; *) scheme='file' ;; esac
  git -C "${BOX}" config "alias.remote-${scheme}" "!${tmp}/transport"
  run_deploy hosted-v1.0.0
  if [ "${code}" -ne 0 ] && clean_output && [ "${out}" = "${ALIAS_REFUSAL}" ] && [ ! -s "${FAKE_LOG}" ] && ! marked; then
    ok "an alias.remote-<scheme> in the clone's config (${form}) is refused, and runs nothing"
  else
    out="${out}
marks: $(ls "${MARKS}")"
    bad "an alias.remote-<scheme> in the clone's config (${form}) is refused, and runs nothing"
  fi
done

# GIT_ALLOW_PROTOCOL alone, with no protocol key to refuse: git:// is allowed
# by git's own default, so without the pin a git:// origin's core.gitProxy ran
# at the fetch.
new_box
rm -f "${MARKS}"/*
git -C "${BOX}" remote set-url origin 'git://example.invalid/x.git'
git -C "${BOX}" config core.gitProxy "${tmp}/transport"
run_deploy hosted-v1.0.9
if [ "${code}" -ne 0 ] && clean_output && grep -qF 'FAIL fetch --' <<< "${out}" && ! marked; then
  ok "a git:// origin's core.gitProxy runs nothing at the fetch, with no protocol key in the clone"
else
  bad "a git:// origin's core.gitProxy runs nothing at the fetch, with no protocol key in the clone"
fi

# The index's skip-worktree and assume-unchanged bits hide an edited file
# from the status: an edited Dockerfile with either bit is refused at the
# checkout, and nothing is built.
for bit in skip-worktree assume-unchanged; do
  new_box
  git -C "${BOX}" update-index "--${bit}" apps/instance/Dockerfile
  printf 'FROM registry.example.org/unsigned:1\n' > "${BOX}/apps/instance/Dockerfile"
  run_deploy hosted-v1.0.0
  if [ "${code}" -ne 0 ] && clean_output &&
    grep -qxF 'FAIL checkout -- the index marks a tracked file skip-worktree or assume-unchanged, which hides a change from the status check: clear the bit (git ls-files -v names the file); nothing was changed' <<< "${out}" &&
    ! log_has '|build '; then
    ok "an edited Dockerfile the index marks ${bit} is refused at the checkout"
  else
    bad "an edited Dockerfile the index marks ${bit} is refused at the checkout"
  fi
done

# --- the checked-out tree is the signed one (#3921) ---------------------------

# git does not hash-check an object it reads from .git/objects, at checkout
# or anywhere else: whoever can write there can put one object's bytes under
# another's id, and the signature and the HEAD check still pass. Each case
# puts another object's bytes under an id the deploy of hosted-v1.0.0 reads,
# and the deploy must stop before the build. The objects are loose in the
# box (a clone of a local origin pushed fewer objects than receive's unpack
# limit), and git reads a loose object only when no pack holds it, so a case
# whose object is not loose says so and fails rather than pass vacuously.

# loose_path <id>: where the box keeps that loose object.
loose_path() { printf '%s/.git/objects/%s/%s' "${BOX}" "${1:0:2}" "${1:2}"; }

# swap_object <id> <with id>: <with id>'s loose bytes under <id>. A copy and a
# rename, never a write in place: the box's objects are hard links to origin's.
swap_object() {
  local at with
  at="$(loose_path "$1")"
  with="$(loose_path "$2")"
  [ -f "${at}" ] && [ -f "${with}" ] || return 1
  cp "${with}" "${at}.swap" && mv -f "${at}.swap" "${at}"
}

TREE_REFUSAL="checkout -- the files checked out are not the signed commit's tree: an object in the clone is not what its id says (git fsck names it); nothing was built"

# The commit's root tree, with hosted-v1.1.0's root tree's bytes: the probe
# the issue reproduced on git 2.43.0 and 2.50.1, where the build read the
# other tree's Dockerfile and every check said PASS. It is refused before the
# checkout since #3963, which lists the tree's directories there.
ROOT_TREE_REFUSAL="checkout -- the signed commit's tree cannot be read: an object in the clone is not what its id says (git fsck names it); nothing was changed"
new_box
if swap_object "$(git -C "${SEED}" rev-parse "${GOOD}^{tree}")" "$(git -C "${SEED}" rev-parse "${GOOD2}^{tree}")"; then
  expect_refused "a root tree object swapped for another tree's is refused before the build" "${ROOT_TREE_REFUSAL}" hosted-v1.0.0
else
  bad "a root tree object swapped for another tree's: the fixture's trees are not loose"
fi

# One file: compose.yaml's blob at hosted-v1.0.0, with hosted-v1.1.0's bytes.
new_box
if swap_object "$(git -C "${SEED}" rev-parse "${GOOD}:apps/instance/deploy/vps/compose.yaml")" \
  "$(git -C "${SEED}" rev-parse "${GOOD2}:apps/instance/deploy/vps/compose.yaml")"; then
  expect_refused "a blob swapped for another file's bytes is refused before the build" "${TREE_REFUSAL}" hosted-v1.0.0
else
  bad "a blob swapped for another file's bytes: the fixture's blobs are not loose"
fi

# The commit itself, with hosted-v1.1.0's commit's bytes: its tree line would
# name hosted-v1.1.0's tree, and the files checked out would be that tree,
# exactly, so the tree proof alone could not see it. git hash-checks a commit
# it parses, and step 2 parses this one: this case holds that it does, under
# the box's git as under a newer one, which the tree proof relies on.
new_box
if swap_object "${GOOD}" "${GOOD2}"; then
  expect_refused "a commit object swapped for another commit's is refused before the build" "tag -- its commit could not be read" hosted-v1.0.0
else
  bad "a commit object swapped for another commit's: the fixture's commits are not loose"
fi

# An untouched clone with files git does not track (.env, secrets/) deploys,
# its tree proved: the proof reads the files the index names, and only them.
new_box
printf 'not tracked\n' > "${BOX}/untracked.txt"
run_deploy hosted-v1.0.0
if [ "${code}" -eq 0 ] && clean_output && grep -qxF "PASS checkout -- the files checked out are the signed commit's tree" <<< "${out}"; then
  ok "an untouched clone's checked-out tree is proved the signed one, untracked files beside it"
else
  bad "an untouched clone's checked-out tree is proved the signed one, untracked files beside it"
fi

# --- git's content conversions (#3961) ----------------------------------------

# git converts a file between the disk and the index when an attribute or a
# setting says so (working-tree-encoding, text, eol, ident, core.autocrlf),
# and the status check and the tree proof's hashing both convert as `git add`
# does: bytes nobody signed that convert to the signed ones read as the signed
# file to both. Each case writes such a Dockerfile, adds it so that the index
# holds the file's stat, and checks that git status, with the clone's own
# settings, reads no change before it deploys: a setup the status check
# already sees would pass for the wrong reason.

CONVERTED_REFUSAL="checkout -- a file checked out is not the signed commit's bytes, though git converts it to them (an attribute such as working-tree-encoding, text, eol or ident, or core.autocrlf), so the build would read bytes nobody signed; nothing was built"
ATTRIBUTES_REFUSAL="checkout -- the clone has git attributes from outside the tree (a .git/info/attributes, a core.attributesFile or attr.tree setting, or a .gitattributes git does not track), which can make git read a changed file as the signed one: remove them (git ls-files -o names an untracked one); nothing was changed"
STATUS_REFUSAL='checkout -- the clone has changes to tracked files; deploy.sh deploys a tag exactly'
# Long past: an index written after a file's mtime is not racily clean, so git
# takes the stat it holds at its word and does not hash the file again.
OLD_TIME=202001010000
DOCKERFILE=apps/instance/Dockerfile
dockerfile_line() { git -C "${SEED}" show "${GOOD}:${DOCKERFILE}" | sed -n "$1p"; }
# The signed Dockerfile, its two lines one in UTF-7, the newline between them
# written `+AAo-` (the probe's form: a `set -euo pipefail` after a comment
# was swallowed into it), and with CRLF line ends.
DOCKERFILE_UTF7="$(dockerfile_line 1)+AAo-$(dockerfile_line 2)"$'\n'
DOCKERFILE_CRLF="$(dockerfile_line 1)"$'\r\n'"$(dockerfile_line 2)"$'\r\n'

hidden_from_status() { [ -z "$(git -C "${BOX}" status --porcelain --untracked-files=no 2> /dev/null)" ]; }

# stage_dockerfile <bytes>: the box's Dockerfile written as <bytes>, its mtime
# set long past, and added with the box's own settings.
stage_dockerfile() {
  printf '%s' "$1" > "${BOX}/${DOCKERFILE}" && touch -t "${OLD_TIME}" "${BOX}/${DOCKERFILE}" &&
    git -C "${BOX}" add -- "${DOCKERFILE}" > /dev/null 2>&1
}

# expect_hidden_refused <name> <FAIL text> [<tag>]: the box's setup is hidden
# from git status, and the deploy of the tag (hosted-v1.0.0 if none) is refused
# with that line, nothing built.
expect_hidden_refused() {
  if ! hidden_from_status; then
    out="$(git -C "${BOX}" status --porcelain --untracked-files=no 2>&1)"
    bad "$1 (the setup is not hidden from git status, so the case proves nothing)"
    return
  fi
  expect_refused "$1" "$2" "${3:-hosted-v1.0.0}"
}

# The issue's probe, an info/attributes working-tree-encoding, and the same
# attribute in a .gitattributes git does not track.
new_box
printf 'Dockerfile working-tree-encoding=UTF-7\n' > "${BOX}/.git/info/attributes"
stage_dockerfile "${DOCKERFILE_UTF7}"
expect_hidden_refused 'a UTF-7 Dockerfile an info/attributes working-tree-encoding hides is refused before the checkout' "${ATTRIBUTES_REFUSAL}"

new_box
printf 'Dockerfile working-tree-encoding=UTF-7\n' > "${BOX}/apps/instance/.gitattributes"
stage_dockerfile "${DOCKERFILE_UTF7}"
expect_hidden_refused 'a UTF-7 Dockerfile an untracked .gitattributes hides is refused before the checkout' "${ATTRIBUTES_REFUSAL}"

# CR only: a `text` attribute from info/attributes, from an ignored
# .gitattributes and from core.attributesFile.
new_box
printf 'Dockerfile text\n' > "${BOX}/.git/info/attributes"
stage_dockerfile "${DOCKERFILE_CRLF}"
expect_hidden_refused 'a CRLF Dockerfile an info/attributes text attribute hides is refused before the checkout' "${ATTRIBUTES_REFUSAL}"

new_box
printf 'Dockerfile text\n' > "${BOX}/.gitattributes"
printf '.gitattributes\n' >> "${BOX}/.git/info/exclude"
stage_dockerfile "${DOCKERFILE_CRLF}"
expect_hidden_refused 'a CRLF Dockerfile an ignored .gitattributes hides is refused before the checkout' "${ATTRIBUTES_REFUSAL}"

new_box
printf 'Dockerfile text\n' > "${BOX}.attributes"
git -C "${BOX}" config core.attributesFile "${BOX}.attributes"
stage_dockerfile "${DOCKERFILE_CRLF}"
expect_hidden_refused 'a CRLF Dockerfile a core.attributesFile hides is refused before the checkout' "${ATTRIBUTES_REFUSAL}"

# attr.tree (git 2.46 on) reads attributes from a tree the clone names: refused
# as a setting, whether or not this git reads it.
new_box
git -C "${BOX}" config attr.tree HEAD
expect_refused 'an attr.tree setting in the clone is refused before the checkout' "${ATTRIBUTES_REFUSAL}" hosted-v1.0.0

# core.autocrlf in the clone is pinned false, so the CRLF file is hashed as it
# is and the tree proof refuses it.
new_box
git -C "${BOX}" config core.autocrlf true
stage_dockerfile "${DOCKERFILE_CRLF}"
expect_hidden_refused "a CRLF Dockerfile the clone's core.autocrlf hides is refused before the build" "${TREE_REFUSAL}"

# --- bytes in no object, a mode change, an index edit (#3961) ----------------

# Bytes in no object: the Dockerfile rewritten in place at the same size and
# mtime, with the clone's core.trustctime false, which hides it from the status
# check; the tree proof hashes it.
new_box
touch -t "${OLD_TIME}" "${BOX}/${DOCKERFILE}"
git -C "${BOX}" update-index --refresh > /dev/null 2>&1
sed 's/example/elpmaxe/' "${BOX}/${DOCKERFILE}" > "${tmp}/dockerfile"
cat "${tmp}/dockerfile" > "${BOX}/${DOCKERFILE}"
touch -t "${OLD_TIME}" "${BOX}/${DOCKERFILE}"
git -C "${BOX}" config core.trustctime false
expect_hidden_refused 'a Dockerfile rewritten to bytes in no object, at the same size and mtime, is refused before the build' "${TREE_REFUSAL}"

# A mode change, with the clone's core.fileMode false, which pin_git_config
# overrides: the status check sees it.
new_box
chmod +x "${BOX}/${DOCKERFILE}"
git -C "${BOX}" config core.fileMode false
expect_hidden_refused "a Dockerfile made executable under the clone's core.fileMode false is refused before the build" "${STATUS_REFUSAL}"

# An index edit: another Dockerfile added, then the index's entry for it given
# the signed blob's id again (and the index's checksum made good), so that
# the index matches HEAD and holds the other file's stat.
new_box
printf 'FROM registry.example.org/unsigned:1\n' > "${BOX}/${DOCKERFILE}"
touch -t "${OLD_TIME}" "${BOX}/${DOCKERFILE}"
git -C "${BOX}" add -- "${DOCKERFILE}"
if perl -MDigest::SHA=sha1 -e '
  my ($file, $from, $to) = @ARGV;
  open(my $in, "<:raw", $file) or exit 1;
  my $data = do { local $/; <$in> };
  close($in);
  my $body = substr($data, 0, length($data) - 20);
  my ($f, $t) = (pack("H*", $from), pack("H*", $to));
  my $count = () = $body =~ /\Q$f\E/g;
  exit 1 unless $count == 1;
  $body =~ s/\Q$f\E/$t/;
  open(my $out, ">:raw", $file) or exit 1;
  print $out $body, sha1($body);
  close($out) or exit 1;
' "${BOX}/.git/index" "$(git -C "${BOX}" hash-object -- "${DOCKERFILE}")" \
  "$(git -C "${SEED}" rev-parse "${GOOD}:${DOCKERFILE}")"; then
  expect_hidden_refused 'a Dockerfile the index records as the signed one by an edit is refused before the build' "${TREE_REFUSAL}"
else
  bad 'a Dockerfile the index records as the signed one by an edit (the index could not be edited)'
fi

# --- the clone's own core.fileMode and core.symlinks (#3961) ------------------

# core.fileMode false made the tree proof hash every executable file (deploy.sh
# is one) as 644, and refuse every deploy; pinned true, an untouched clone
# deploys.
new_box
git -C "${BOX}" config core.fileMode false
run_deploy hosted-v1.0.0
if [ "${code}" -eq 0 ] && clean_output && grep -qxF "PASS checkout -- the files checked out are the signed commit's tree" <<< "${out}"; then
  ok "an untouched clone with core.fileMode false deploys"
else
  bad "an untouched clone with core.fileMode false deploys"
fi

# core.symlinks false checks a link out as a file. hosted-v1.1.0 adds one
# that hosted-v1.0.0 does not have, so deploying them in turn writes it; pinned
# true, it is written as a link, and proved.
new_box
git -C "${BOX}" config core.symlinks false
run_deploy hosted-v1.0.0
first="${code}"
run_deploy hosted-v1.1.0
if [ "${first}" -eq 0 ] && [ "${code}" -eq 0 ] && clean_output && [ -L "${BOX}/three-link" ] &&
  grep -qxF "PASS checkout -- the files checked out are the signed commit's tree" <<< "${out}"; then
  ok "a symbolic link the checkout writes, in a clone with core.symlinks false, is a link and proved"
else
  bad "a symbolic link the checkout writes, in a clone with core.symlinks false, is a link and proved"
fi

# --- the build context is the signed tree, and nothing else (#3961, #3963) ---

# context_paths: every file and link in the context the fake docker was given,
# one per line, sorted; tree_paths <commit>: every file and link in the commit's
# tree, the same way. A path with a newline in it splits alike in both.
context_paths() { tr '\0' '\n' < "${FAKE_CONTEXT}" | sed 's|^\./||' | sort; }
tree_paths() { git -C "${SEED}" ls-tree -r -z --name-only "$1" | tr '\0' '\n' | sort; }
context_is_tree() { [ -s "${FAKE_CONTEXT}" ] && [ "$(context_paths)" = "$(tree_paths "$1")" ]; }
CONTEXT_PASS="PASS build context -- the signed commit's tree, written by git archive, and nothing else"
CONTEXT_REFUSAL="build context -- the files git archive wrote are not the signed commit's tree"

# Files git does not track, under the paths the .dockerignore lets in and
# outside them: untracked, ignored, under a directory named .git, a file named
# .git, a FIFO (git ls-files -o lists none of the last three), and an
# installed package. None is in the context, whatever the clone holds, and
# BuildKit builds it even when the caller asked for the legacy builder, which
# reads no Dockerfile.dockerignore.
new_box
S="${BOX}/apps/instance/src"
mkdir -p "${S}/.git" "${BOX}/packages/domain/src/deep" "${BOX}/node_modules/evilpkg"
printf 'export const evil = 1;\n' > "${S}/evil.ts"
printf 'export const evil = 1;\n' > "${S}/.git/evil.ts"
printf 'export const evil = 1;\n' > "${BOX}/packages/domain/src/deep/evil.ts"
printf 'export const evil = 1;\n' > "${BOX}/packages/domain/src/.git"
mkfifo "${S}/fifo"
printf 'module.exports = 1;\n' > "${BOX}/node_modules/evilpkg/index.js"
printf 'evil.ts\nnode_modules/\n' >> "${BOX}/.git/info/exclude"
DOCKER_BUILDKIT=0 run_deploy hosted-v1.0.0
if [ "${code}" -eq 0 ] && clean_output && grep -qxF "${CONTEXT_PASS}" <<< "${out}" &&
  context_is_tree "${GOOD}" && grep -qx 'apps/instance/src/main.ts' <<< "$(context_paths)" &&
  ! grep -qE 'evil|fifo|[.]git$|node_modules|[.]env$|secrets' <<< "$(context_paths)" &&
  log_has 'buildkit|1' && ! log_has 'buildkit|0'; then
  ok 'the build context is the signed tree alone, with BuildKit, whatever the clone holds beside it'
else
  bad 'the build context is the signed tree alone, with BuildKit, whatever the clone holds beside it'
fi

# A tar.umask in the clone's config is pinned to git's default: 0777 would
# write every file and folder of the context with no permission at all.
new_box
git -C "${BOX}" config tar.umask 0777
run_deploy hosted-v1.0.0
if [ "${code}" -eq 0 ] && clean_output && grep -qxF "${CONTEXT_PASS}" <<< "${out}" && context_is_tree "${GOOD}"; then
  ok "the clone's tar.umask does not reach the build context"
else
  bad "the clone's tar.umask does not reach the build context"
fi

# The context's own proof: an archive that wrote one thing more, or other
# bytes, than the tree is refused before the build. update-index skips a path
# with a .git in it without a word, so only the count of entries finds that one.
for plant in dotgit fifo extra changed; do
  new_box
  FAKE_TAR_PLANT="${plant}" expect_refused "a build context that is not the signed tree is refused before the build (${plant})" \
    "${CONTEXT_REFUSAL}" hosted-v1.0.0
done
# An extraction that fails is refused, whatever it left behind.
new_box
FAKE_TAR_PLANT=fail expect_refused 'a git archive that could not be extracted is refused before the build' \
  'build context -- git archive of the signed commit could not be written to a directory' hosted-v1.0.0

# --- attributes from outside the tree, by the environment (#3963) -----------

# A user-level attributes file (core.attributesFile unset reads
# $XDG_CONFIG_HOME/git/attributes) and GIT_ATTR_SOURCE converted every file
# the checkout wrote, and the tree proof then refused every deploy. Pinned off,
# an untouched clone deploys, and its files are the signed bytes.
new_box
mkdir -p "${tmp}/xdg/git"
printf '* text eol=crlf\n' > "${tmp}/xdg/git/attributes"
XDG_CONFIG_HOME="${tmp}/xdg" run_deploy hosted-v1.0.0
if [ "${code}" -eq 0 ] && clean_output && ! grep -q $'\r' "${BOX}/apps/instance/deploy/vps/compose.yaml" &&
  ! log_has 'attributes-env git'; then
  ok 'a user-level attributes file is not read: an untouched clone deploys, its files unconverted'
else
  bad 'a user-level attributes file is not read: an untouched clone deploys, its files unconverted'
fi
rm -rf "${tmp}/xdg"

new_box
source_tree="$(printf '100644 blob %s\t.gitattributes\n' \
  "$(printf '* text eol=crlf\n' | git -C "${BOX}" hash-object -w --stdin)" | git -C "${BOX}" mktree)"
GIT_ATTR_SOURCE="${source_tree}" run_deploy hosted-v1.0.0
if [ "${code}" -eq 0 ] && clean_output && ! grep -q $'\r' "${BOX}/apps/instance/deploy/vps/compose.yaml" &&
  ! log_has 'attributes-env git'; then
  ok 'GIT_ATTR_SOURCE is not read: an untouched clone deploys, its files unconverted'
else
  bad 'GIT_ATTR_SOURCE is not read: an untouched clone deploys, its files unconverted'
fi

# --- an untracked .gitattributes where git applies none (#3963) -------------

# One in a directory the tag's tree does not have, an installed package's
# say, applies to no file the checkout writes, and is not refused; one in a
# directory it has still is.
new_box
mkdir -p "${BOX}/node_modules/evilpkg"
printf '* text eol=crlf\n' > "${BOX}/node_modules/evilpkg/.gitattributes"
printf 'node_modules/\n' >> "${BOX}/.git/info/exclude"
run_deploy hosted-v1.0.0
if [ "${code}" -eq 0 ] && clean_output && grep -qxF "PASS checkout -- the files checked out are the signed commit's tree" <<< "${out}"; then
  ok 'an untracked .gitattributes in a directory the tree does not have is not refused'
else
  bad 'an untracked .gitattributes in a directory the tree does not have is not refused'
fi
new_box
printf 'main.ts text\n' > "${BOX}/apps/instance/src/.gitattributes"
printf '.gitattributes\n' >> "${BOX}/.git/info/exclude"
expect_refused 'an ignored .gitattributes in a directory the tree has is refused before the checkout' \
  "${ATTRIBUTES_REFUSAL}" hosted-v1.0.0
# --- each file the second pass reads is listed, or the proof fails (#3963) --

# A write of either of the second pass's lists that fails, as on a full disk,
# fails the proof: one record left out of both lists would leave that file
# unread and the lists still alike. BASH_ENV puts a printf in deploy.sh that
# fails for apps/instance/src/main.ts's two records alone: not the last
# file, whose failure the loop's own status would carry.
new_box
SKIP_PATH=apps/instance/src/main.ts
SKIP_BLOB="$(git -C "${SEED}" rev-parse "${GOOD}:${SKIP_PATH}")"
cat > "${tmp}/bash-env" << 'ENV'
printf() {
  case "$1|${2:-}" in
    "%s\\0|${SKIP_PATH}" | "%s\\n|${SKIP_BLOB}") return 1 ;;
  esac
  builtin printf "$@"
}
ENV
SKIP_PATH="${SKIP_PATH}" SKIP_BLOB="${SKIP_BLOB}" BASH_ENV="${tmp}/bash-env" expect_refused \
  "a record the tree proof's second pass could not write is refused, not skipped" "${CONVERTED_REFUSAL}" hosted-v1.0.0

# --- a converting .gitattributes in the signed tree (#3961) -------------------

# The tree's own .gitattributes is the one source of attributes the preflight
# does not refuse: an `ident` there expands `$Id$` at checkout, so the file on
# disk is not the signed bytes, and git collapses it back as it hashes. Only
# the tree proof's second pass sees it. A commit on main and a tag signed by
# the pinned key; later cases clone this main.
(
  cd "${SEED}" || exit 1
  printf 'four.txt ident\n' > .gitattributes &&
    printf '%s\n' "\$Id\$" > four.txt &&
    fixture_git add .gitattributes four.txt && fixture_git commit --quiet -m four &&
    GNUPGHOME="${SIGN_HOME}" fixture_git -c "user.signingkey=${PINNED}" tag -s -m hosted-v1.2.0 hosted-v1.2.0 &&
    fixture_git push --quiet origin main hosted-v1.2.0
) > /dev/null 2>&1 || bad 'the fixture commit with an ident attribute was not made'
new_box
if grep -qF "\$Id: " "${BOX}/four.txt"; then
  expect_hidden_refused "a file the signed tree's own .gitattributes converts at checkout is refused before the build" \
    "${CONVERTED_REFUSAL}" hosted-v1.2.0
else
  bad "a file the signed tree's own .gitattributes converts at checkout (git did not expand it)"
fi

# A signed tree with no Dockerfile.dockerignore: the build context is still
# the signed tree, never the clone, so neither .env nor secrets/ is in it, and
# it deploys (#3963: there is no allowlist to read).
(
  cd "${SEED}" || exit 1
  fixture_git rm --quiet .gitattributes apps/instance/Dockerfile.dockerignore &&
    fixture_git commit --quiet -m five &&
    GNUPGHOME="${SIGN_HOME}" fixture_git -c "user.signingkey=${PINNED}" tag -s -m hosted-v1.3.0 hosted-v1.3.0 &&
    fixture_git push --quiet origin main hosted-v1.3.0
) > /dev/null 2>&1 || bad 'the fixture commit with no Dockerfile.dockerignore was not made'
new_box
run_deploy hosted-v1.3.0
if [ "${code}" -eq 0 ] && grep -qxF "${CONTEXT_PASS}" <<< "${out}" && context_is_tree hosted-v1.3.0 &&
  ! grep -qE '[.]env$|secrets' <<< "$(context_paths)"; then
  ok 'a signed tree with no Dockerfile.dockerignore builds from that tree alone, .env and secrets/ not in it'
else
  bad 'a signed tree with no Dockerfile.dockerignore builds from that tree alone, .env and secrets/ not in it'
fi

# An export-ignore in the signed tree's .gitattributes leaves a file out of
# `git archive`, and the context's proof refuses the archive.
(
  cd "${SEED}" || exit 1
  printf 'two.txt export-ignore\n' > .gitattributes &&
    fixture_git add .gitattributes && fixture_git commit --quiet -m six &&
    GNUPGHOME="${SIGN_HOME}" fixture_git -c "user.signingkey=${PINNED}" tag -s -m hosted-v1.4.0 hosted-v1.4.0 &&
    fixture_git push --quiet origin main hosted-v1.4.0
) > /dev/null 2>&1 || bad 'the fixture commit with an export-ignore attribute was not made'
new_box
expect_refused 'an archive an export-ignore attribute in the signed tree changed is refused before the build' \
  "${CONTEXT_REFUSAL}" hosted-v1.4.0

# --- what a deploy leaves: the backup timers' guard, and .env (#5115) ----------

VPS=apps/instance/deploy/vps
OLD_UMASK="$(umask)"
mode_of() { stat -c '%a' "$1" 2> /dev/null || stat -f '%Lp' "$1"; }
gid_of() { stat -c '%g' "$1" 2> /dev/null || stat -f '%g' "$1"; }
inode_of() { stat -c '%i' "$1" 2> /dev/null || stat -f '%i' "$1"; }
named_image() { sed -n 's/^OYL_INSTANCE_IMAGE=//p' "${BOX}/${VPS}/.env" | tail -n 1; }

# timers_box: a box on hosted-v1.0.0 whose backup timers are installed: the
# real restic.sh install-timers wrote the real guard, under the test root.
# A <running> of 1: with an instance from no tag already up, the image a
# rollback then goes back to.
timers_box() {
  new_box
  FAKE_RUNNING="${1:-}" run_deploy hosted-v1.0.0
  : > "${FAKE_LOG}"
  export OYL_VPS_TEST_ROOT="${BOX}.root"
  PATH="${BIN}:${PATH}" bash "${BOX}/${VPS}/restic.sh" install-timers > "${ERR}" 2>&1 || {
    out="$(cat "${ERR}")"
    bad 'the fixture could not install the timers'
  }
}
guard_takes() { bash "${OYL_VPS_TEST_ROOT}/usr/local/sbin/onyourleft-restic-guard" > "${ERR}" 2>&1; }

new_box
run_deploy hosted-v1.0.0
if [ "${code}" -eq 0 ] && ! grep -q 'backup timers' <<< "${out}"; then
  ok 'a box with no backup timers has no guard, and no line about one'
else
  bad 'a box with no backup timers has no guard, and no line about one'
fi

# Another group than the clone's, as `sudo -g docker` gives a checkout's new
# files: the deploy's folders are given to one of this user's other groups and
# made setgid, so a new file there is that group's on Linux as on a Mac.
OTHER_GID=''
for gid in $(id -G); do
  [ "${gid}" = 0 ] || [ "${gid}" = "$(gid_of "${BOX}")" ] || [ "${gid}" = "$(id -g)" ] || {
    OTHER_GID="${gid}"
    break
  }
done
# as_docker <command...>: with that group as the run's own, as `sudo -g docker`
# makes it. This user cannot be given it here, so it is what id(1) says.
mkdir -p "${tmp}/as-docker"
REAL_ID="$(command -v id)"
export REAL_ID OTHER_GID
cat > "${tmp}/as-docker/id" << 'FAKE'
#!/usr/bin/env bash
if [ "$*" = -g ]; then printf '%s\n' "${OTHER_GID}"; else exec "${REAL_ID}" "$@"; fi
FAKE
chmod +x "${tmp}/as-docker/id"
PLAIN_BIN="${BIN}"
as_docker() {
  BIN="${tmp}/as-docker:${PLAIN_BIN}"
  "$@"
  BIN="${PLAIN_BIN}"
}
other_group() {
  chgrp "${OTHER_GID}" "${BOX}/apps/instance/deploy" "${BOX}/${VPS}" "${BOX}/${VPS}/"* "${BOX}/${VPS}/.env" &&
    chmod g+s "${BOX}/apps/instance/deploy" "${BOX}/${VPS}"
}
if [ -n "${OTHER_GID}" ]; then
  # The control: git's own checkout, with that group and a 0002 umask, is what
  # the guard refuses.
  timers_box
  other_group
  umask 0002
  git -C "${BOX}" checkout --quiet --detach "${GOOD2}"
  umask "${OLD_UMASK}"
  out="$(cat "${ERR}")"
  if [ "$(gid_of "${BOX}/${VPS}/restic.sh")" = "${OTHER_GID}" ] && ! guard_takes; then
    ok "the fixture: a plain checkout with another group and a 0002 umask is refused by the timers' guard"
  else
    bad "the fixture: a plain checkout with another group and a 0002 umask is refused by the timers' guard"
  fi

  timers_box
  other_group
  umask 0002
  as_docker run_deploy hosted-v1.1.0
  umask "${OLD_UMASK}"
  if [ "${code}" -eq 0 ] && clean_output && [ "$(gid_of "${BOX}/${VPS}/restic.sh")" = "${OTHER_GID}" ] && guard_takes &&
    grep -qxF 'PASS backup timers -- their guard takes the clone as it is now' <<< "${out}"; then
    ok "a deploy with another group and a 0002 umask leaves a clone the timers' guard takes"
  else
    bad "a deploy with another group and a 0002 umask leaves a clone the timers' guard takes"
  fi
  # Every file it checked out, not only the ones the guard reads.
  if [ -z "$(cd "${BOX}" && git diff --name-only --diff-filter=AM "${GOOD}" "${GOOD2}" | while IFS= read -r file; do
    [ -L "${file}" ] || find "${file}" -perm -020
  done)" ]; then
    ok 'and no file it checked out can be written by a group'
  else
    bad 'and no file it checked out can be written by a group'
  fi

  # What an earlier deploy left, in files this run does not touch, is put
  # right by each way a run can end: the same tag again; that, with an
  # instance that does not come back; a new tag that is refused; and a
  # rollback to an image from no tag, which checks nothing out.
  for how in again unfinished refused no-tag; do
    timers_box "$([ "${how}" != no-tag ] || printf 1)"
    other_group
    chmod g+w "${BOX}/${VPS}/restic.sh" "${BOX}/${VPS}/.env" "${BOX}/${VPS}"
    guard_takes && bad "the fixture: the guard refuses what an earlier deploy left (${how})"
    want=1
    case "${how}" in
      again) as_docker run_deploy hosted-v1.0.0 && want=0 ;;
      unfinished) FAKE_NEVER_READY="onyourleft-instance:${GOOD}" as_docker run_deploy hosted-v1.0.0 ;;
      refused) FAKE_CVE=fail as_docker run_deploy hosted-v1.1.0 ;;
      no-tag) as_docker run_deploy --rollback && want=0 ;;
    esac
    if [ "${code}" -eq "${want}" ] && [ "$(git -C "${BOX}" rev-parse HEAD)" = "${GOOD}" ] && guard_takes && ! grep -q '^FAIL clone' <<< "${out}"; then
      ok "group write an earlier deploy left is taken away (${how})"
    else
      bad "group write an earlier deploy left is taken away (${how})"
    fi
  done
  # The same write by a group that is not the run's: someone else's doing, so
  # it is named and left, and not made to pass.
  timers_box
  other_group
  chmod g+w "${BOX}/${VPS}/lib.sh" "${BOX}/${VPS}/.env"
  run_deploy hosted-v1.0.0
  if [ "${code}" -eq 1 ] && clean_output &&
    grep -q "^FAIL clone -- .*check the content of each first.*: ${VPS}/lib\.sh, ${VPS}/\.env$" <<< "${out}" &&
    grep -q '^FAIL backup timers -- ' <<< "${out}" && [ -n "$(find "${BOX}/${VPS}/lib.sh" -perm -020)" ] &&
    [ -n "$(find "${BOX}/${VPS}/.env" -perm -020)" ]; then
    ok "write by another group is a FAIL that names each path, and is left"
  else
    bad "write by another group is a FAIL that names each path, and is left"
  fi
elif [ -n "${CI:-}" ]; then
  out="$(id)"
  bad 'this user is in one group only, so the other-group cases did not run'
else
  printf 'SKIP the other-group cases: this user is in one group only\n'
fi

# So is write by others, in a file and in the clone's own folder, with the
# timers and without them; everything after it is still done.
for timers in installed none; do
  if [ "${timers}" = installed ]; then
    timers_box
  else
    unset OYL_VPS_TEST_ROOT
    new_box
    run_deploy hosted-v1.0.0
    : > "${FAKE_LOG}"
  fi
  chmod o+w "${BOX}/${VPS}/restic.sh" "${BOX}"
  run_deploy hosted-v1.0.0
  if [ "${code}" -eq 1 ] && clean_output &&
    grep -q "^FAIL clone -- others, .*check the content of each first.*: the clone's folder, ${VPS}/restic\.sh$" <<< "${out}" &&
    grep -q '^FAIL deploy -- the release is up and stays up.*, then deploy the tag that is running again$' <<< "$(tail -n 1 <<< "${out}")" &&
    [ -n "$(find "${BOX}/${VPS}/restic.sh" -perm -002)" ] && log_has 'caddy reload'; then
    ok "write by others is a FAIL that names each path, and is left (timers: ${timers})"
  else
    bad "write by others is a FAIL that names each path, and is left (timers: ${timers})"
  fi
done

# A clone the guard refuses for a reason deploy.sh cannot put right (a file
# another user owns, as a stat that says so): a FAIL that names it, now, and
# the release stays up with everything after it done.
mkdir -p "${tmp}/foreign"
REAL_STAT="$(command -v stat)"
export REAL_STAT
cat > "${tmp}/foreign/stat" << 'FAKE'
#!/usr/bin/env bash
case "${@: -1}" in */restic.compose.yaml) printf '4242 4242 644\n'; exit 0 ;; esac
exec "${REAL_STAT}" "$@"
FAKE
chmod +x "${tmp}/foreign/stat"
timers_box
OLD_BIN="${BIN}"
BIN="${tmp}/foreign:${BIN}" run_deploy hosted-v1.1.0
if [ "${code}" -eq 1 ] && clean_output &&
  grep -qF "FAIL backup timers -- their guard refuses the clone, so no off-box backup, forget or check runs until this is fixed: " <<< "${out}" &&
  grep -q '^FAIL backup timers .*: apps/instance/deploy/vps/restic\.compose\.yaml$' <<< "${out}" &&
  grep -q '^FAIL deploy -- the release is up and stays up' <<< "$(tail -n 1 <<< "${out}")" &&
  [ "$(cat "${FAKE_CURRENT}")" = "onyourleft-instance:${GOOD2}" ] && [ "$(box_state commit)" = "${GOOD2}" ] &&
  [ "$(git -C "${BOX}" rev-parse HEAD)" = "${GOOD2}" ] && [ "$(named_image)" = "onyourleft-instance:${GOOD2}" ] &&
  log_has 'caddy reload' && log_has 'up -d --no-deps' && ! log_has ' stop instance'; then
  ok "a clone the timers' guard refuses is a FAIL that names the file, and the release stays up and is finished"
else
  bad "a clone the timers' guard refuses is a FAIL that names the file, and the release stays up and is finished"
fi
# A rollback ends in its own name. Back to a tag, that tag can be deployed
# again; back to an image from no tag, none can, so the advice is another.
BIN="${tmp}/foreign:${OLD_BIN}" run_deploy --rollback
if [ "${code}" -eq 1 ] &&
  grep -q '^FAIL rollback -- the release is up and stays up.*, then deploy the tag that is running again$' <<< "$(tail -n 1 <<< "${out}")"; then
  ok 'a rollback to a tag that a FAIL above needs you for says to deploy that tag again'
else
  bad 'a rollback to a tag that a FAIL above needs you for says to deploy that tag again'
fi
BIN="${OLD_BIN}"
timers_box 1
BIN="${tmp}/foreign:${OLD_BIN}" run_deploy --rollback
if [ "${code}" -eq 1 ] && [ -z "$(box_state tag)" ] && ! grep -q 'deploy the tag' <<< "${out}" &&
  grep -q '^FAIL rollback -- the release is up and stays up.*came from no tag to deploy again: docs/self-hosting/vps\.md section 6\.2$' <<< "$(tail -n 1 <<< "${out}")"; then
  ok 'and one to an image from no tag says to check by hand'
else
  bad 'and one to an image from no tag says to check by hand'
fi
BIN="${OLD_BIN}"
unset OYL_VPS_TEST_ROOT

# .env names the image that runs, after a deploy, the same tag again and a
# rollback, by hand or by itself. It is replaced whole: the hard link still
# holds every byte of the old one.
new_box
printf '# the image\nexport OYL_INSTANCE_IMAGE="onyourleft-instance:older" # by hand\n%s\n%s\n#OYL_INSTANCE_IMAGE=a comment\nOYL_INSTANCE_IMAGE=onyourleft-instance:oldest\nOYL_BACKUP_DIR=C:\\n&x\n' \
  "${ENV_BASE}" "${ENV_ALLOY}" > "${BOX}/${VPS}/.env"
chmod 640 "${BOX}/${VPS}/.env"
ln "${BOX}/${VPS}/.env" "${tmp}/env-before"
cp "${tmp}/env-before" "${tmp}/env-copy"
printf '# the image\nOYL_INSTANCE_IMAGE=onyourleft-instance:%s\n%s\n%s\n#OYL_INSTANCE_IMAGE=a comment\nOYL_BACKUP_DIR=C:\\n&x\n' \
  "${GOOD}" "${ENV_BASE}" "${ENV_ALLOY}" > "${tmp}/env-want"
run_deploy hosted-v1.0.0
if [ "${code}" -eq 0 ] && clean_output && grep -qxF 'PASS env -- .env names the image that runs' <<< "${out}" &&
  cmp -s "${BOX}/${VPS}/.env" "${tmp}/env-want"; then
  ok 'after a deploy .env names the image that runs, once, and every other line is as it was'
else
  out="${out}"$'\n'"$(cat "${BOX}/${VPS}/.env")"
  bad 'after a deploy .env names the image that runs, once, and every other line is as it was'
fi
if [ "$(mode_of "${BOX}/${VPS}/.env")" = 640 ] && [ "$(gid_of "${BOX}/${VPS}/.env")" = "$(gid_of "${tmp}/env-before")" ] &&
  [ "$(inode_of "${BOX}/${VPS}/.env")" != "$(inode_of "${tmp}/env-before")" ] && cmp -s "${tmp}/env-before" "${tmp}/env-copy" &&
  [ -z "$(find "${BOX}/${VPS}" -name '.env.*')" ]; then
  ok 'and .env is replaced whole, with its mode and group, and nothing left beside it'
else
  bad 'and .env is replaced whole, with its mode and group, and nothing left beside it'
fi
run_deploy hosted-v1.1.0
if [ "${code}" -eq 0 ] && [ "$(named_image)" = "onyourleft-instance:${GOOD2}" ]; then
  ok 'the next deploy names its own image in .env'
else
  bad 'the next deploy names its own image in .env'
fi
printf 'OYL_INSTANCE_IMAGE=onyourleft-instance:older\n%s\n%s\n' "${ENV_BASE}" "${ENV_ALLOY}" > "${BOX}/${VPS}/.env"
run_deploy hosted-v1.1.0
if [ "${code}" -eq 0 ] && [ "$(named_image)" = "onyourleft-instance:${GOOD2}" ]; then
  ok 'the same tag again puts a .env that names an older image right'
else
  bad 'the same tag again puts a .env that names an older image right'
fi
run_deploy --rollback
if [ "${code}" -eq 0 ] && [ "$(named_image)" = "onyourleft-instance:${GOOD}" ] && [ "$(cat "${FAKE_CURRENT}")" = "$(named_image)" ]; then
  ok 'after a rollback .env names the image it went back to'
else
  bad 'after a rollback .env names the image it went back to'
fi
FAKE_NEVER_READY="onyourleft-instance:${GOOD2}" run_deploy hosted-v1.1.0
if [ "${code}" -ne 0 ] && [ "$(cat "${FAKE_CURRENT}")" = "onyourleft-instance:${GOOD}" ] &&
  [ "$(named_image)" = "onyourleft-instance:${GOOD}" ]; then
  ok 'after a deploy that did not come up and rolled back by itself .env names the image that runs'
else
  bad 'after a deploy that did not come up and rolled back by itself .env names the image that runs'
fi

# A .env that cannot be replaced (a symbolic link: the move would put a file in
# its place): a FAIL, the link and its file as they were, the release up. The
# file can be written by this run's own group, which would be taken away if it
# were in the clone: outside it, nothing is changed. The link's own mode, 775 on
# a Mac under this umask and always 777 on Linux, is no finding.
new_box
mv "${BOX}/${VPS}/.env" "${tmp}/env-elsewhere"
chmod 664 "${tmp}/env-elsewhere"
umask 0002
ln -s "${tmp}/env-elsewhere" "${BOX}/${VPS}/.env"
umask "${OLD_UMASK}"
run_deploy hosted-v1.0.0
if [ "${code}" -eq 1 ] && clean_output && grep -q '^FAIL env -- \.env could not be made to name the image' <<< "${out}" &&
  grep -q '^FAIL deploy -- the release is up and stays up' <<< "$(tail -n 1 <<< "${out}")" &&
  [ -L "${BOX}/${VPS}/.env" ] && ! grep -q OYL_INSTANCE_IMAGE "${tmp}/env-elsewhere" &&
  [ "$(box_state commit)" = "${GOOD}" ] && log_has 'caddy reload'; then
  ok 'a .env that cannot be replaced is a FAIL, and the release stays up and is finished'
else
  bad 'a .env that cannot be replaced is a FAIL, and the release stays up and is finished'
fi
if [ "$(mode_of "${tmp}/env-elsewhere")" = 664 ] && ! grep -q '^FAIL clone' <<< "${out}"; then
  ok 'and the file outside the clone that the link names keeps its mode'
else
  bad 'and the file outside the clone that the link names keeps its mode'
fi

# --- no workflow reaches the box ----------------------------------------------

# workflow_findings <dir>: one line per workflow line that calls the VPS deploy
# or oyl-release (not its suite, oyl-release.test.sh, which CI runs), or names
# an SSH key, a tailnet auth key, a provider token or the hostname.
WORKFLOW_REFUSED='deploy/vps/deploy\.sh|vps/deploy\.sh|oyl-release(\.sh)?([^.a-z_-]|$)|ssh[-_ ]?(private[-_ ]?)?key|ssh-agent|ssh-action|scp-action|id_(rsa|dsa|ecdsa|ed25519)|known_hosts|stricthostkeychecking|(^|[[:space:]"'\''`])(ssh|scp)[[:space:]]+[^[:space:]]+@|tailscale/github-action|ts_authkey|ts_oauth|tailscale_auth|tskey-|hcloud|digitalocean|linode|vultr|scaleway|scw_secret|hetzner|upcloud|contabo|(^|[^a-z])ovh|aws_access_key|aws_secret|b2_application_key|b2_account|backblaze|cloudflare_api_token|cf_api_token|hc-ping|healthchecks\.io|ntfy|oyl_vps_'
workflow_findings() {
  grep -rniE -- "${WORKFLOW_REFUSED}" "$1" 2> /dev/null | cut -d: -f1,2
}

mkdir -p "${tmp}/workflows"
cat > "${tmp}/workflows/bad.yml" << 'BAD'
on: push
jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - run: bash apps/instance/deploy/vps/deploy.sh v1
      - run: bash apps/instance/deploy/vps/oyl-release.sh v1
      - run: oyl-release --rollback
      - run: bash apps/instance/deploy/vps/oyl-release.test.sh
      - uses: webfactory/ssh-agent@0000000000000000000000000000000000000000
      - run: echo "${{ secrets.SSH_PRIVATE_KEY }}" > key
      - run: ssh ops@box.example.org true
      - uses: tailscale/github-action@0000000000000000000000000000000000000000
      - run: echo "${{ secrets.TS_AUTHKEY }}"
      - run: echo "${{ secrets.HCLOUD_TOKEN }}"
      - run: echo "${{ secrets.OVH_CONSUMER_KEY }}"
      - run: echo "${{ secrets.B2_APPLICATION_KEY }}"
      - run: echo "${{ vars.OYL_VPS_HOSTNAME }}"
BAD
found="$(workflow_findings "${tmp}/workflows" | wc -l | tr -d ' ')"
# Every line but the five above the steps and the one that runs the suite.
expected="$(($(wc -l < "${tmp}/workflows/bad.yml") - 6))"
if [ "${found}" -eq "${expected}" ]; then
  ok "the workflow check finds each kind in a fixture (${found} of ${expected})"
else
  out="$(workflow_findings "${tmp}/workflows")"
  bad "the workflow check finds each kind in a fixture (${found} of ${expected})"
fi

out="$(workflow_findings "${REPO}/.github/workflows")"
if [ -d "${REPO}/.github/workflows" ] && [ -z "${out}" ]; then
  ok 'no workflow calls the VPS deploy or oyl-release, or names an SSH key, tailnet key or provider token'
else
  bad 'no workflow calls the VPS deploy or oyl-release, or names an SSH key, tailnet key or provider token'
fi

printf '\n%d passed, %d failed\n' "${pass}" "${fail}"
[ "${fail}" -eq 0 ]
