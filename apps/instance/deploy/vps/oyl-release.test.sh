#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Tests for oyl-release.sh beside this file (#3849).
#
# Each case runs the real oyl-release.sh, committed into a FIXTURE repository:
# a bare `origin`, and a fresh clone of it standing in for the owner's computer.
# Two throwaway OpenPGP keys are made here and deleted at the end: the PINNED
# key, whose fingerprint the fixture commits as release-key-fingerprint.txt,
# and an OTHER key. `git` and `gpg` are real. `ssh` is a fake first on PATH
# that logs its arguments and its standard input (apart), prints two PASS
# lines as deploy.sh would, and exits with FAKE_SSH_CODE. With FAKE_BOX set it
# is a box instead: it runs the command string under bash in a stand-in login
# directory whose deploy.sh is a stub, and with FAKE_BOX_DROP=pipe the reader
# of that output goes away after one line, as a dropped connection's does.
# There `sudo` is a fake too (#3866): it takes only `-k -S -p '' -g docker`,
# reads one line from standard input and refuses unless it is the test sudo
# password, then runs the command with SIGHUP and SIGPIPE back at their
# defaults; FAKE_SUDO_NOPASSWD reads nothing, as sudo with a NOPASSWD rule does. Every run is given that password on its stdin. The wrong-key case points
# gpg.program at a wrapper that signs with the OTHER key whatever key git asks
# for; the points-at-HEAD case at one that moves main on while git signs.
#
# Origin holds hosted tags for --deploy: hosted-v0.1.0 (pinned, on main),
# hosted-v0.8.0 (the OTHER key), hosted-v0.0.9 (pinned, off main) and
# hosted-v0.7.0, a ref renamed onto hosted-v0.1.0's tag object.
#
# Every refusal is asserted to leave origin's refs exactly as they were, no
# tag behind in the clone, and no ssh call. Every run's stdout is PASS/FAIL
# lines only, holding neither fingerprint, no commit id and not the host.
# Synthetic values only: example.org names and a made-up alias.
#
# Last, the three functions oyl-release.sh shares with deploy.sh are compared
# with deploy.sh's, so the two cannot drift apart, and hosted_tag is run on
# names at its edges.
#
# Run: bash apps/instance/deploy/vps/oyl-release.test.sh

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RELEASE="${HERE}/oyl-release.sh"

pass=0
fail=0
tmp=""
SIGN_HOME=""
EMPTY_HOME=""
# The owner's own settings never reach a case.
unset OYL_VPS_SSH_HOST OYL_VPS_CLONE
out=""
code=0

cleanup() {
  local home
  for home in "${SIGN_HOME}" "${EMPTY_HOME}"; do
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
# A short path: gpg-agent's socket lives in the home.
SIGN_HOME="$(mktemp -d /tmp/oyl-rel.XXXXXX)"
EMPTY_HOME="$(mktemp -d /tmp/oyl-nokey.XXXXXX)"
chmod 700 "${SIGN_HOME}" "${EMPTY_HOME}"
export GNUPGHOME="${SIGN_HOME}"

fingerprint_of() {
  gpg --batch --with-colons --list-keys "$1" 2> /dev/null | awk -F: '/^fpr/ { print $10; exit }'
}
for who in pinned other; do
  gpg --batch --quiet --passphrase '' \
    --quick-gen-key "Release test ${who} <${who}@example.org>" ed25519 sign never > /dev/null 2>&1
done
PINNED="$(fingerprint_of pinned@example.org)"
OTHER="$(fingerprint_of other@example.org)"
[ "${#PINNED}" -eq 40 ] && [ "${#OTHER}" -eq 40 ] || {
  printf 'FAIL the fixture keys were not made\n'
  exit 1
}

# --- the fixture repository ---------------------------------------------------

ORIGIN="${tmp}/origin.git"
SEED="${tmp}/seed"
fixture_git init --quiet --bare --initial-branch=main "${ORIGIN}"
fixture_git init --quiet --initial-branch=main "${SEED}"
V="${SEED}/apps/instance/deploy/vps"
mkdir -p "${V}"
cp "${RELEASE}" "${V}/oyl-release.sh"
printf '# The pinned test key.\n%s\n' "$(printf '%s' "${PINNED}" | sed 's/..../& /g')" > "${V}/release-key-fingerprint.txt"
(
  cd "${SEED}" || exit 1
  signed() { fixture_git -c "user.signingkey=$1" tag -s -m "$2" "$2" "${3:-HEAD}"; }
  fixture_git add -A && fixture_git commit --quiet -m one &&
    printf 'two\n' > two.txt && fixture_git add two.txt && fixture_git commit --quiet -m two &&
    fixture_git remote add origin "${ORIGIN}" &&
    signed "${PINNED}" hosted-v0.1.0 &&
    signed "${OTHER}" hosted-v0.8.0 &&
    fixture_git update-ref refs/tags/hosted-v0.7.0 "$(fixture_git rev-parse refs/tags/hosted-v0.1.0)" &&
    fixture_git checkout --quiet -b side &&
    printf 'side\n' > side.txt && fixture_git add side.txt && fixture_git commit --quiet -m side &&
    signed "${PINNED}" hosted-v0.0.9 &&
    fixture_git checkout --quiet main &&
    fixture_git push --quiet origin main --tags
) > /dev/null 2>&1 || {
  printf 'FAIL the fixture repository was not made\n'
  exit 1
}

# --- the fakes ----------------------------------------------------------------

BIN="${tmp}/bin"
mkdir -p "${BIN}"
cat > "${BIN}/ssh" << 'FAKE'
#!/usr/bin/env bash
{
  printf 'ssh'
  printf ' <%s>' "$@"
  printf '\n'
} >> "${FAKE_LOG}"
for last in "$@"; do :; done
# The password tried on the box before a release signs (#3871): its stdin
# recorded apart, FAKE_CHECK_SAY printed, FAKE_CHECK_CODE its exit.
if [ -z "${FAKE_BOX:-}" ] && [ "${last}" = "exec 2>&1; exec sudo -k -S -p '' -g docker true" ]; then
  cat > "${FAKE_LOG}.check-stdin"
  [ -z "${FAKE_CHECK_SAY:-}" ] || printf '%b' "${FAKE_CHECK_SAY}"
  exit "${FAKE_CHECK_CODE:-0}"
fi
# The box's own stdin is ssh's: kept for a box, recorded apart otherwise.
[ -n "${FAKE_BOX:-}" ] || cat > "${FAKE_LOG}.stdin"
if [ -n "${FAKE_BOX:-}" ]; then
  cd "${FAKE_BOX}" || exit 1
  if [ "${FAKE_BOX_DROP:-}" = pipe ]; then
    # The reader takes one line and goes, and then says so: no reader is left.
    bash -c "${last}" | {
      head -n 1
      exec 0<&-
      : > "${FAKE_BOX}/gone"
    }
  else
    bash -c "${last}" | cat
  fi
  exit "${PIPESTATUS[0]}"
fi
# FAKE_SSH_CONTROL: a box whose lines carry terminal control bytes (escape
# sequences, a bell, a carriage return, a C1 CSI raw and UTF-8 encoded, a tab),
# the last line with no newline.
if [ -n "${FAKE_SSH_CONTROL:-}" ]; then
  printf 'box says \033]0;t\007\033[2Jcleared\r\302\233x\233y\tz\nand \033[31mmore' >&2
  printf 'PASS box -- \033]0;t\007\033[2Jcleared\r\302\233x\233y\tz\n'
  printf 'FAIL last\033[0m'
  exit 1
fi
# FAKE_SSH_PREFIX (#3875): lines that are a PASS or a FAIL only once a
# leading control byte (a tab, a carriage return) is dropped, then a real one.
if [ -n "${FAKE_SSH_PREFIX:-}" ]; then
  printf '\tPASS spoof -- tab\n\rFAIL spoof -- carriage return\n'
  printf 'PASS deploy -- done, in 3 s\n'
  exit 0
fi
# FAKE_SSH_CHATTER (#3875): the box answered with lines, none of them a PASS
# or a FAIL (deploy.sh's progress), then ssh's exit FAKE_SSH_CODE.
if [ -n "${FAKE_SSH_CHATTER:-}" ]; then
  printf 'oyl-deploy: fetching the tag\n'
  exit "${FAKE_SSH_CODE:-0}"
fi
# FAKE_SSH_SILENT: nothing came from the box (it was never reached).
if [ -z "${FAKE_SSH_SILENT:-}" ]; then
  printf 'PASS trust anchor -- one release key fingerprint pinned\n'
  printf 'PASS deploy -- done, in 3 s\n'
fi
exit "${FAKE_SSH_CODE:-0}"
FAKE
# gpg as git calls it (`-bsau <key>`), with the key git asks for, the pinned
# one, swapped for the OTHER key.
cat > "${BIN}/gpg-other" << FAKE
#!/usr/bin/env bash
args=()
for arg in "\$@"; do
  if [ "\${arg}" = "${PINNED}" ]; then args+=("${OTHER}"); else args+=("\${arg}"); fi
done
exec gpg "\${args[@]}"
FAKE
# #3898: signs with the OTHER key, as gpg-other does, and answers every
# --verify with a good signature by the PINNED key, leaving a mark that it was
# asked. The verifier oyl-release.sh pins is the real gpg, so the mark stays
# away and the OTHER key's signature is what it reads.
cat > "${BIN}/gpg-liar" << FAKE
#!/usr/bin/env bash
case " \$* " in
  *' --verify '*)
    : > "${tmp}/gpg-liar-asked"
    printf '[GNUPG:] NEWSIG\n[GNUPG:] GOODSIG 0123456789ABCDEF Fixture\n'
    printf '[GNUPG:] VALIDSIG %s 2026-12-07 1796600000 0 4 0 22 10 00 %s\n' "${PINNED}" "${PINNED}"
    exit 0
    ;;
esac
exec "${BIN}/gpg-other" "\$@"
FAKE
# Moves main on by a commit while git signs: the tag is made for the old HEAD.
cat > "${BIN}/gpg-move" << 'FAKE'
#!/usr/bin/env bash
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE
git -C "${MOVE_CLONE}" -c user.name=Fixture -c user.email=fixture@example.org -c commit.gpgsign=false \
  commit --quiet --allow-empty -m moved > /dev/null 2>&1
exec gpg "$@"
FAKE
# sudo as the box's command runs it: -k -S -p '' -g docker, then the command.
cat > "${BIN}/sudo" << 'FAKE'
#!/usr/bin/env bash
[ "$1" = -k ] && [ "$2" = -S ] && [ "$3" = -p ] && [ "$4" = '' ] && [ "$5" = -g ] && [ "$6" = docker ] || exit 64
shift 6
if [ -z "${FAKE_SUDO_NOPASSWD:-}" ]; then
  IFS= read -r given || exit 1
  [ "${given}" = "${FAKE_SUDO_PASSWORD}" ] || {
    printf 'Sorry, try again.\n' >&2
    exit 1
  }
fi
# The command gets SIGHUP and SIGPIPE at their defaults, the worst a sudo
# could do with the ones it was handed ignored: the command must ignore them
# itself. bash cannot reset a signal ignored at its start; perl can.
exec perl -e '$SIG{HUP} = "DEFAULT"; $SIG{PIPE} = "DEFAULT"; exec { $ARGV[0] } @ARGV or exit 127' -- "$@"
FAKE
chmod +x "${BIN}"/*
SUDO_PASSWORD='sudo password for tests'
printf '%s\n' "${SUDO_PASSWORD}" > "${tmp}/password"
printf 'not it\n' > "${tmp}/wrong-password"
printf '\n' > "${tmp}/empty-password"
export FAKE_LOG="${tmp}/log" FAKE_SUDO_PASSWORD="${SUDO_PASSWORD}"

# The stand-in box: deploy.sh is a stub that prints a line, meets the drop
# (FAKE_BOX_DROP: pipe, the reader gone; hup, a SIGHUP), prints two more and
# then records that it ran to the end, with its arguments.
BOXDIR="${tmp}/box"
mkdir -p "${BOXDIR}/onyourleft/apps/instance/deploy/vps"
cat > "${BOXDIR}/onyourleft/apps/instance/deploy/vps/deploy.sh" << 'STUB'
cat > "${FAKE_BOX}/stdin"
printf 'PASS stub -- started\n'
# FAKE_BOX_ORDER: progress on stderr between the PASS lines, as deploy.sh's.
if [ -n "${FAKE_BOX_ORDER:-}" ]; then
  printf 'deploy: progress one\n' >&2
  printf 'PASS stub -- between\n'
  printf 'deploy: progress two\n' >&2
fi
case "${FAKE_BOX_DROP:-}" in
  pipe)
    n=0
    while [ ! -e "${FAKE_BOX}/gone" ] && [ "${n}" -lt 500 ]; do
      sleep 0.01
      n=$((n + 1))
    done
    ;;
  hup) kill -HUP "$$" ;;
esac
printf 'PASS stub -- after the drop\n'
printf 'PASS stub -- the last line\n'
printf '%s\n' "$*" > "${FAKE_BOX}/finished"
STUB
HOST='box-alias-for-tests'

# new_clone: a fresh clone of origin at main, as the owner's computer has it.
CLONE=""
new_clone() {
  CLONE="${tmp}/clone-$((pass + fail))-${RANDOM}"
  git clone --quiet "${ORIGIN}" "${CLONE}" > /dev/null 2>&1
  git -C "${CLONE}" config user.name Fixture
  git -C "${CLONE}" config user.email fixture@example.org
  : > "${FAKE_LOG}"
  ORIGIN_BEFORE="$(git -C "${ORIGIN}" for-each-ref --format='%(refname) %(objectname)')"
}

# run_release <args...>: stdout in $out, the exit code in $code, stderr in
# the file ERR. Its stdin is the test sudo password, or the file RELEASE_STDIN
# names.
ERR="${tmp}/stderr"
run_release() {
  out="$(PATH="${BIN}:${PATH}" OYL_VPS_SSH_HOST="${OYL_VPS_SSH_HOST-${HOST}}" \
    bash "${CLONE}/apps/instance/deploy/vps/oyl-release.sh" "$@" 2> "${ERR}" < "${RELEASE_STDIN:-${tmp}/password}")"
  code=$?
}

# ssh_calls: the runs of deploy.sh; check_calls: the password tried first;
# all_ssh: every ssh at all.
ssh_calls() { grep -c '^ssh .*deploy[.]sh' "${FAKE_LOG}"; }
check_calls() { grep -c '^ssh .*-g docker true>$' "${FAKE_LOG}"; }
all_ssh() { grep -c '^ssh ' "${FAKE_LOG}"; }
# box_command <clone> <args>: the command string a run sends, for deploy.sh <args>.
box_command() {
  printf '%s' "exec 2>&1; trap '' PIPE HUP; cd -- ${1} 2> /dev/null || { printf 'FAIL clone -- no clone of the repository at OYL_VPS_CLONE on the box\\n'; exit 1; }; exec sudo -k -S -p '' -g docker bash -c 'trap \"\" PIPE HUP; exec bash \"\$0\" \"\$@\" < /dev/null' apps/instance/deploy/vps/deploy.sh ${2}"
}
origin_unchanged() {
  [ "$(git -C "${ORIGIN}" for-each-ref --format='%(refname) %(objectname)')" = "${ORIGIN_BEFORE}" ]
}
no_local_tag() { ! git -C "${CLONE}" rev-parse --verify --quiet "refs/tags/$1" > /dev/null; }

# Every run: PASS/FAIL lines only, and no fingerprint, commit id or host; and
# the sudo password on neither stdout nor stderr.
clean_output() {
  local line value
  while IFS= read -r line; do
    [ -z "${line}" ] && continue
    case "${line}" in 'PASS '* | 'FAIL '*) ;; *) return 1 ;; esac
  done <<< "${out}"
  for value in "${PINNED}" "${OTHER}" "$(git -C "${CLONE}" rev-parse HEAD)" "${HOST}" "${SUDO_PASSWORD}"; do
    case "${out}" in *"${value}"*) return 1 ;; esac
  done
  ! grep -qF -- "${SUDO_PASSWORD}" "${ERR}"
}

# expect_refused <name> <FAIL text> <args...>: refused, nothing pushed, no tag
# left here, no ssh.
expect_refused() {
  local name="$1" text="$2"
  shift 2
  run_release "$@"
  if [ "${code}" -ne 0 ] && grep -qF -- "FAIL ${text}" <<< "${out}" && origin_unchanged &&
    no_local_tag hosted-v0.2.0 && [ "$(ssh_calls)" -eq 0 ] && clean_output; then
    ok "${name}"
  else
    bad "${name}"
  fi
}

# --- step 1: refusals ---------------------------------------------------------

new_clone
printf 'changed\n' >> "${CLONE}/apps/instance/deploy/vps/release-key-fingerprint.txt"
expect_refused 'a clone with changes to tracked files is refused' 'clone -- it has changes to tracked files' 0.2.0

new_clone
printf 'changed\n' > "${CLONE}/staged.txt"
git -C "${CLONE}" add staged.txt
expect_refused 'a clone with a staged new file is refused' 'clone -- it has changes to tracked files' 0.2.0

new_clone
git -C "${CLONE}" checkout --quiet -b topic
expect_refused 'a clone not on main is refused' 'clone -- not on main' 0.2.0

new_clone
git -C "${CLONE}" checkout --quiet --detach
expect_refused 'a detached HEAD is refused' 'clone -- not on main' 0.2.0

new_clone
(
  other="${tmp}/pusher-${RANDOM}"
  git clone --quiet "${ORIGIN}" "${other}" &&
    printf 'later\n' > "${other}/later.txt" && fixture_git -C "${other}" add later.txt &&
    fixture_git -C "${other}" commit --quiet -m later && fixture_git -C "${other}" push --quiet origin main
) > /dev/null 2>&1
ORIGIN_BEFORE="$(git -C "${ORIGIN}" for-each-ref --format='%(refname) %(objectname)')"
expect_refused 'a clone behind origin/main is refused' 'clone -- main is not level with origin/main' 0.2.0

new_clone
printf 'ahead\n' > "${CLONE}/ahead.txt"
fixture_git -C "${CLONE}" add ahead.txt && fixture_git -C "${CLONE}" commit --quiet -m ahead
expect_refused 'a clone ahead of origin/main is refused' 'clone -- main is not level with origin/main' 0.2.0

new_clone
expect_refused 'a version that is a tag on origin already is refused, pointing at --deploy' \
  'version -- a tag of that name exists on origin already: to deploy it, oyl-release --deploy' 0.1.0

new_clone
git -C "${CLONE}" tag -d hosted-v0.1.0 > /dev/null 2>&1
run_release hosted-v0.1.0
if [ "${code}" -ne 0 ] && grep -qF 'FAIL version -- a tag of that name exists on origin already' <<< "${out}" &&
  origin_unchanged && no_local_tag hosted-v0.1.0 && [ "$(ssh_calls)" -eq 0 ]; then
  ok 'a version on origin but not fetched here is refused'
else
  bad 'a version on origin but not fetched here is refused'
fi

# What an interrupt between signing and pushing leaves: a signed tag here only.
new_clone
fixture_git -C "${CLONE}" -c "user.signingkey=${PINNED}" tag -s -m hosted-v0.2.0 hosted-v0.2.0 > /dev/null 2>&1
run_release 0.2.0
if [ "${code}" -ne 0 ] &&
  grep -qF 'FAIL version -- a tag of that name is here but not on origin, left by a run that stopped before its push: delete it with git tag -d' <<< "${out}" &&
  origin_unchanged && [ "$(ssh_calls)" -eq 0 ] && ! no_local_tag hosted-v0.2.0 && clean_output; then
  ok 'a tag left here by a run stopped before its push is refused, saying how to delete it'
else
  bad 'a tag left here by a run stopped before its push is refused, saying how to delete it'
fi

new_clone
expect_refused 'a v<version> is refused: v* is the product releases'"'"' series' \
  "version -- v* is the product releases' tag series" v0.2.0

long="0.2.0-$(printf 'a%.0s' $(seq 1 115))" # hosted-v + 121 = 129 characters
for version in v0.2 0.2 0.2.0.1 '0.2.0;true' '../0.2.0' 0.2.0- x.2.0 01.2.0 0.02.0 0.2.00 hosted-v01.2.0 \
  0.2.0-a..b 0.2.0-x. 0.2.0-x.lock hosted-0.2.0 V0.2.0 "${long}"; do
  new_clone
  expect_refused "a version that makes no hosted tag is refused (${version:0:24})" 'version -- ' "${version}"
done

new_clone
OYL_VPS_SSH_HOST='' expect_refused 'no OYL_VPS_SSH_HOST is refused before anything' 'box -- OYL_VPS_SSH_HOST is not set' 0.2.0
new_clone
OYL_VPS_SSH_HOST='-oProxyCommand=true' expect_refused 'an OYL_VPS_SSH_HOST that is an ssh option is refused' 'box -- OYL_VPS_SSH_HOST is not an SSH config Host alias' 0.2.0
new_clone
OYL_VPS_SSH_HOST='' expect_refused '--rollback with no OYL_VPS_SSH_HOST is refused' 'box -- OYL_VPS_SSH_HOST is not set' --rollback

# A login shell that is not bash reads %q's $'...' as text: these are refused
# before anything, so the quoting is never the only defence.
NL='
'
# shellcheck disable=SC2016,SC2088 # the literal text is the case
for clone in "x${NL}'; touch marker #" "a'b" '-P' '~/onyourleft' 'a;b' '$(true)'; do
  new_clone
  OYL_VPS_CLONE="${clone}" expect_refused "an OYL_VPS_CLONE that is not a plain path is refused ($(printf '%s' "${clone}" | tr '\n' '~'))" \
    'box -- OYL_VPS_CLONE is not a plain path' --rollback
done

for args in '' '0.2.0 0.3.0' '--rollback 0.2.0' '--force 0.2.0' '--deploy' '--deploy --rollback' '--deploy 0.1.0 --deploy'; do
  new_clone
  # shellcheck disable=SC2086 # the words are the case
  run_release ${args}
  if [ "${code}" -eq 2 ] && origin_unchanged && [ "$(ssh_calls)" -eq 0 ]; then
    ok "a usage error is exit 2 and does nothing (${args:-no arguments})"
  else
    bad "a usage error is exit 2 and does nothing (${args:-no arguments})"
  fi
done

# --- step 2: the tag ----------------------------------------------------------

new_clone
git -C "${CLONE}" config gpg.program "${BIN}/gpg-other"
expect_refused 'a tag signed by a key other than the pinned one is deleted and never pushed' \
  'signature -- the tag is not signed by the pinned release key' 0.2.0

# #3898: a gpg.program in the clone's configuration that reports every tag
# good is never the verifier: the real gpg reads the OTHER key's signature.
new_clone
git -C "${CLONE}" config gpg.program "${BIN}/gpg-liar"
rm -f "${tmp}/gpg-liar-asked"
expect_refused 'a gpg.program that reports every tag good is not asked to verify, and the tag is refused' \
  'signature -- the tag is not signed by the pinned release key' 0.2.0
if [ -e "${tmp}/gpg-liar-asked" ]; then
  bad 'the clone'"'"'s gpg.program was asked to verify the tag'
fi

new_clone
git -C "${CLONE}" config gpg.program "${BIN}/gpg-move"
MOVE_CLONE="${CLONE}" expect_refused 'a tag that does not point at the commit checked out is deleted and never pushed' \
  'tag -- it does not point at the commit checked out' 0.2.0

new_clone
printf '# No key yet.\n<the owner'"'"'s release-signing key fingerprint>\n' > "${CLONE}/apps/instance/deploy/vps/release-key-fingerprint.txt"
fixture_git -C "${CLONE}" commit --quiet -am placeholder && fixture_git -C "${CLONE}" push --quiet origin main
ORIGIN_BEFORE="$(git -C "${ORIGIN}" for-each-ref --format='%(refname) %(objectname)')"
expect_refused 'a placeholder anchor refuses every release' 'trust anchor --' 0.2.0
fixture_git -C "${CLONE}" reset --quiet --hard HEAD~1 && fixture_git -C "${CLONE}" push --quiet --force origin main

new_clone
GNUPGHOME="${EMPTY_HOME}" run_release 0.2.0
if [ "${code}" -ne 0 ] && grep -qF 'FAIL sign -- the tag was not made' <<< "${out}" && origin_unchanged &&
  no_local_tag hosted-v0.2.0 && [ "$(ssh_calls)" -eq 0 ]; then
  ok 'with no release key in the keyring no tag is made'
else
  bad 'with no release key in the keyring no tag is made'
fi

# --- a release ----------------------------------------------------------------

new_clone
head="$(git -C "${CLONE}" rev-parse HEAD)"
# A tag only this clone has: a push of more than the one tag would carry it.
fixture_git -C "${CLONE}" tag local-only
run_release 0.2.0
after="$(git -C "${ORIGIN}" for-each-ref --format='%(refname) %(objectname)')"
added="$(comm -13 <(printf '%s\n' "${ORIGIN_BEFORE}" | sort) <(printf '%s\n' "${after}" | sort))"
removed="$(comm -23 <(printf '%s\n' "${ORIGIN_BEFORE}" | sort) <(printf '%s\n' "${after}" | sort))"
status="$(git -C "${ORIGIN}" verify-tag --raw hosted-v0.2.0 2>&1 > /dev/null)"
if [ "${code}" -eq 0 ] && clean_output && [ -z "${removed}" ] &&
  [ "$(grep -c . <<< "${added}")" -eq 1 ] && grep -q '^refs/tags/hosted-v0.2.0 ' <<< "${added}" &&
  [ "$(git -C "${ORIGIN}" cat-file -t refs/tags/hosted-v0.2.0)" = tag ] &&
  [ "$(git -C "${ORIGIN}" rev-parse 'refs/tags/hosted-v0.2.0^{commit}')" = "${head}" ] &&
  grep -q "^\[GNUPG:\] VALIDSIG .* ${PINNED}\$" <<< "${status}" &&
  grep -qF 'PASS push -- the one tag pushed to origin' <<< "${out}"; then
  ok 'a good run pushes exactly one tag, signed by the pinned key, on main'
else
  bad 'a good run pushes exactly one tag, signed by the pinned key, on main'
fi
if [ "$(ssh_calls)" -eq 1 ] &&
  grep -qxF "ssh <--> <${HOST}> <$(box_command onyourleft hosted-v0.2.0)>" "${FAKE_LOG}" &&
  grep -qxF 'PASS deploy -- done, in 3 s' <<< "${out}" &&
  [ "$(tail -n 1 <<< "${out}")" = 'PASS deploy -- done, in 3 s' ]; then
  ok 'a good run then runs exactly deploy.sh <tag> on the alias, once, and streams its lines'
else
  out="${out}
$(cat "${FAKE_LOG}")"
  bad 'a good run then runs exactly deploy.sh <tag> on the alias, once, and streams its lines'
fi

# The sudo password (#3866): on ssh's standard input, the one line, and never
# in an argument or on stdout (clean_output checks that for every run).
if [ "$(cat "${FAKE_LOG}.stdin" 2> /dev/null)" = "${SUDO_PASSWORD}" ] && ! grep -qF -- "${SUDO_PASSWORD}" "${FAKE_LOG}"; then
  ok "the sudo password goes to ssh on its standard input, never in an argument"
else
  out="$(cat "${FAKE_LOG}")"
  bad "the sudo password goes to ssh on its standard input, never in an argument"
fi

# The password is tried on the box before the tag is signed (#3871): once,
# first, with the password on its stdin, never in an argument.
check_at="$(grep -n -- '-g docker true>$' "${FAKE_LOG}" | head -n 1 | cut -d: -f1)"
deploy_at="$(grep -n 'deploy[.]sh' "${FAKE_LOG}" | head -n 1 | cut -d: -f1)"
if [ "$(check_calls)" -eq 1 ] && [ -n "${check_at}" ] && [ -n "${deploy_at}" ] && [ "${check_at}" -lt "${deploy_at}" ] &&
  grep -qxF "ssh <--> <${HOST}> <exec 2>&1; exec sudo -k -S -p '' -g docker true>" "${FAKE_LOG}" &&
  [ "$(cat "${FAKE_LOG}.check-stdin" 2> /dev/null)" = "${SUDO_PASSWORD}" ] &&
  [ "$(grep -n '^PASS sudo -- the box takes the sudo password$' <<< "${out}" | cut -d: -f1)" -lt "$(grep -n '^PASS sign -- ' <<< "${out}" | cut -d: -f1)" ]; then
  ok 'a release tries the sudo password on the box once, before it signs'
else
  out="${out}
$(cat "${FAKE_LOG}")"
  bad 'a release tries the sudo password on the box once, before it signs'
fi

# A password the box refuses, or a box not reached, costs no tag: nothing
# signed, nothing pushed, deploy.sh never run. What the box says is filtered.
for check in '1 sudo -- the box refused the sudo password (or has no sudo rule for the docker group); nothing was signed or pushed' \
  '255 ssh -- the box was not reached over SSH (OYL_VPS_SSH_HOST names the Host alias); nothing was signed or pushed'; do
  new_clone
  FAKE_CHECK_CODE="${check%% *}" FAKE_CHECK_SAY='Sorry, \033[2Jtry again.\r\n' run_release 0.2.8
  # Exit 255 for a box not reached, as everywhere else in the tool (#3875).
  if [ "${code}" -eq "${check%% *}" ] && clean_output && [ "$(tail -n 1 <<< "${out}")" = "FAIL ${check#* }" ] &&
    origin_unchanged && no_local_tag hosted-v0.2.8 && [ "$(ssh_calls)" -eq 0 ] && [ "$(check_calls)" -eq 1 ] &&
    ! grep -q '^PASS sign' <<< "${out}" && grep -qxF 'Sorry, [2Jtry again.' "${ERR}" && ! LC_ALL=C grep -q '[^ -~]' "${ERR}"; then
    ok "a password the box does not take (exit ${check%% *}) costs no signed or pushed tag"
  else
    out="${out}
$(od -c "${ERR}" | head -n 4)"
    bad "a password the box does not take (exit ${check%% *}) costs no signed or pushed tag"
  fi
done
# The same through the stand-in box and its fake sudo, with a wrong password.
new_clone
FAKE_BOX="${BOXDIR}" RELEASE_STDIN="${tmp}/wrong-password" run_release 0.2.8
if [ "${code}" -eq 1 ] && clean_output && origin_unchanged && no_local_tag hosted-v0.2.8 &&
  [ "$(tail -n 1 <<< "${out}")" = 'FAIL sudo -- the box refused the sudo password (or has no sudo rule for the docker group); nothing was signed or pushed' ] &&
  grep -qxF 'Sorry, try again.' "${ERR}"; then
  ok 'a wrong sudo password, refused by the box, costs no signed or pushed tag'
else
  bad 'a wrong sudo password, refused by the box, costs no signed or pushed tag'
fi

new_clone
RELEASE_STDIN=/dev/null run_release --rollback
if [ "${code}" -eq 1 ] && clean_output && [ "$(all_ssh)" -eq 0 ] &&
  [ "${out}" = 'FAIL sudo -- no sudo password was given: deploy.sh runs on the box under sudo -g docker (docs/self-hosting/vps.md section 6.4)' ]; then
  ok 'with no sudo password given, nothing is sent to the box'
else
  bad 'with no sudo password given, nothing is sent to the box'
fi

# Asked for before the tag is signed (#3871): with no password, or an empty
# one, no tag is made, nothing is pushed and nothing is sent.
for given in none empty; do
  new_clone
  case "${given}" in
    none) RELEASE_STDIN=/dev/null run_release 0.2.7 ;;
    empty) RELEASE_STDIN="${tmp}/empty-password" run_release 0.2.7 ;;
  esac
  if [ "${code}" -eq 1 ] && clean_output && [ "$(all_ssh)" -eq 0 ] && origin_unchanged &&
    no_local_tag hosted-v0.2.7 && ! grep -q '^PASS sign\|^PASS push' <<< "${out}" &&
    grep -qxF "FAIL sudo -- $([ "${given}" = none ] && printf 'no sudo password was given' || printf 'the sudo password was empty')$([ "${given}" = none ] && printf ': deploy.sh runs on the box under sudo -g docker (docs/self-hosting/vps.md section 6.4)' || printf '; nothing was sent to the box')" <<< "${out}"; then
    ok "the sudo password is asked for before the tag is signed: ${given} given, nothing signed, pushed or sent"
  else
    bad "the sudo password is asked for before the tag is signed: ${given} given, nothing signed, pushed or sent"
  fi
done
new_clone
RELEASE_STDIN="${tmp}/empty-password" run_release --rollback
if [ "${code}" -eq 1 ] && clean_output && [ "$(all_ssh)" -eq 0 ] &&
  [ "${out}" = 'FAIL sudo -- the sudo password was empty; nothing was sent to the box' ]; then
  ok 'an empty sudo password is refused here and never sent to the box'
else
  bad 'an empty sudo password is refused here and never sent to the box'
fi

# The prompt never echoes the password (`read -s`): typed on a pseudo-terminal,
# what the terminal echoes back is read. A plain `read` through the same
# helper is the control: it must see the echo.
cat > "${tmp}/echo-check.py" << 'PTY'
import os, pty, select, subprocess, sys, termios, time
wait, password, err = float(sys.argv[1]), sys.argv[2], sys.argv[3]
master, slave = pty.openpty()
with open(err, "wb") as stderr:
    child = subprocess.Popen(sys.argv[4:], stdin=slave, stdout=subprocess.DEVNULL, stderr=stderr, start_new_session=True)
    # Typed once the terminal's echo is off, or after <wait> s.
    deadline = time.time() + wait
    while time.time() < deadline and termios.tcgetattr(slave)[3] & termios.ECHO:
        time.sleep(0.02)
    os.write(master, (password + "\n").encode())
    seen, end = b"", time.time() + 20
    while time.time() < end:
        ready = select.select([master], [], [], 0.1)[0]
        if ready:
            seen += os.read(master, 4096)
        elif child.poll() is not None:
            break
    child.kill()
    child.wait()
print("echoed" if password.encode() in seen else "quiet")
PTY
if command -v python3 > /dev/null 2>&1; then
  new_clone
  control="$(python3 -I "${tmp}/echo-check.py" 0 "${SUDO_PASSWORD}" /dev/null bash -c 'IFS= read -r line')"
  typed="$(PATH="${BIN}:${PATH}" OYL_VPS_SSH_HOST="${HOST}" python3 -I "${tmp}/echo-check.py" 3 "${SUDO_PASSWORD}" "${ERR}" \
    bash "${CLONE}/apps/instance/deploy/vps/oyl-release.sh" --rollback)"
  if [ "${control}" = echoed ] && [ "${typed}" = quiet ] && [ "$(cat "${FAKE_LOG}.stdin" 2> /dev/null)" = "${SUDO_PASSWORD}" ] &&
    ! grep -qF -- "${SUDO_PASSWORD}" "${ERR}"; then
    ok 'the sudo password typed on a terminal is not echoed (read -s), and still reaches ssh'
  else
    out="control: ${control}, typed: ${typed}"
    bad 'the sudo password typed on a terminal is not echoed (read -s), and still reaches ssh'
  fi
else
  out='python3 is needed for the pseudo-terminal'
  bad 'the sudo password typed on a terminal is not echoed (read -s), and still reaches ssh'
fi

# On the stand-in box: the right password runs deploy.sh under sudo -g docker,
# a wrong one never starts it, and says so.
new_clone
rm -f "${BOXDIR}/finished" "${BOXDIR}/stdin"
FAKE_BOX="${BOXDIR}" run_release --rollback --interrupt-rides
if [ "${code}" -eq 0 ] && clean_output && [ "$(cat "${BOXDIR}/finished" 2> /dev/null)" = '--rollback --interrupt-rides' ] &&
  [ "$(tail -n 1 <<< "${out}")" = 'PASS stub -- the last line' ]; then
  ok 'on the box, sudo takes the password and runs deploy.sh with the docker group and its arguments'
else
  bad 'on the box, sudo takes the password and runs deploy.sh with the docker group and its arguments'
fi
new_clone
rm -f "${BOXDIR}/finished"
FAKE_BOX="${BOXDIR}" RELEASE_STDIN="${tmp}/wrong-password" run_release --rollback
if [ "${code}" -eq 1 ] && clean_output && [ ! -e "${BOXDIR}/finished" ] &&
  [ "${out}" = 'FAIL sudo -- deploy.sh did not start on the box: sudo refused it (a wrong password, or no sudo rule for the docker group; ssh printed why)' ]; then
  ok 'a sudo password the box refuses never starts deploy.sh, and the FAIL line says why'
else
  bad 'a sudo password the box refuses never starts deploy.sh, and the FAIL line says why'
fi
# The box's stderr and stdout stay in the order the box wrote them (#3871):
# merged there, then PASS/FAIL lines to stdout and the rest to stderr here.
new_clone
combined="$(PATH="${BIN}:${PATH}" OYL_VPS_SSH_HOST="${HOST}" FAKE_BOX="${BOXDIR}" FAKE_BOX_ORDER=1 \
  bash "${CLONE}/apps/instance/deploy/vps/oyl-release.sh" --rollback 2>&1 < "${tmp}/password")"
FAKE_BOX="${BOXDIR}" FAKE_BOX_ORDER=1 run_release --rollback
expected='PASS stub -- started
deploy: progress one
PASS stub -- between
deploy: progress two
PASS stub -- after the drop
PASS stub -- the last line'
if [ "${combined}" = "${expected}" ] && [ "${code}" -eq 0 ] && clean_output &&
  [ "$(cat "${ERR}")" = 'deploy: progress one
deploy: progress two' ]; then
  ok "the box's progress lines and its PASS lines stay in order, on stderr and stdout"
else
  out="${combined}"
  bad "the box's progress lines and its PASS lines stay in order, on stderr and stdout"
fi

# A sudo that asks for no password (a NOPASSWD rule) leaves the line unread:
# deploy.sh's standard input is /dev/null all the same, so it never sees it.
new_clone
rm -f "${BOXDIR}/finished" "${BOXDIR}/stdin"
FAKE_BOX="${BOXDIR}" FAKE_SUDO_NOPASSWD=1 run_release --rollback
if [ "${code}" -eq 0 ] && [ "$(cat "${BOXDIR}/finished" 2> /dev/null)" = --rollback ] &&
  [ -f "${BOXDIR}/stdin" ] && [ ! -s "${BOXDIR}/stdin" ]; then
  ok "deploy.sh's standard input is never the password, even when sudo does not read it"
else
  out="${out}
stdin: $(cat "${BOXDIR}/stdin" 2> /dev/null)"
  bad "deploy.sh's standard input is never the password, even when sudo does not read it"
fi

new_clone
FAKE_SSH_CODE=1 run_release 0.3.0
if [ "${code}" -eq 1 ] && [ "$(ssh_calls)" -eq 1 ] && ! grep -qF 'FAIL sudo' <<< "${out}"; then
  ok "deploy.sh's FAIL exit code is oyl-release's"
else
  bad "deploy.sh's FAIL exit code is oyl-release's"
fi

new_clone
FAKE_SSH_SILENT=1 FAKE_SSH_CODE=255 run_release 0.4.0
if [ "${code}" -eq 255 ] && clean_output && grep -qF 'FAIL ssh -- the box was not reached' <<< "${out}" &&
  ! grep -qF 'connection dropped' <<< "${out}"; then
  ok 'an ssh that cannot reach the box is exit 255, with a FAIL line'
else
  bad 'an ssh that cannot reach the box is exit 255, with a FAIL line'
fi

# Exit 255 after lines from the box that are none of them a PASS or a FAIL
# (#3875): the box was reached, so never "not reached", and deploy.sh may have
# started there.
new_clone
FAKE_SSH_CHATTER=1 FAKE_SSH_CODE=255 run_release 0.4.2
if [ "${code}" -eq 255 ] && clean_output && ! grep -qF 'not reached' <<< "${out}" &&
  [ "$(tail -n 1 <<< "${out}")" = 'FAIL ssh -- the connection dropped after the box answered, before deploy.sh printed a PASS or FAIL line; it may have started there -- check .deployed there before you run anything again' ] &&
  grep -qxF 'oyl-deploy: fetching the tag' "${ERR}"; then
  ok 'exit 255 after only progress lines from the box says the box answered, never that it was not reached'
else
  bad 'exit 255 after only progress lines from the box says the box answered, never that it was not reached'
fi

# Exit 255 after lines from the box: the connection dropped, and deploy.sh may
# have finished there. Never "not reached".
new_clone
FAKE_SSH_CODE=255 run_release 0.4.1
if [ "${code}" -eq 255 ] && clean_output && grep -qxF 'PASS deploy -- done, in 3 s' <<< "${out}" &&
  [ "$(tail -n 1 <<< "${out}")" = 'FAIL ssh -- the connection dropped; the deploy may have finished on the box -- check .deployed there, or run oyl-release --deploy <version>, which finishes it if it is already deployed' ] &&
  ! grep -qF 'not reached' <<< "${out}"; then
  ok 'exit 255 after lines from the box says the connection dropped and the deploy may have finished'
else
  bad 'exit 255 after lines from the box says the connection dropped and the deploy may have finished'
fi
new_clone
FAKE_SSH_CODE=255 run_release --rollback
if [ "${code}" -eq 255 ] && clean_output &&
  [ "$(tail -n 1 <<< "${out}")" = 'FAIL ssh -- the connection dropped; the rollback may have finished on the box -- check .deployed there before you run anything again' ]; then
  ok 'exit 255 after lines from a rollback says it may have finished, and to check .deployed'
else
  bad 'exit 255 after lines from a rollback says it may have finished, and to check .deployed'
fi

# Control bytes from the box never reach the owner's terminal (#3864): every
# byte but printable ASCII is dropped from each line before it is printed, on
# stdout and (#3871) on stderr, where only the newlines are kept as well.
new_clone
FAKE_SSH_CONTROL=1 run_release --rollback
expected="PASS box -- ]0;t[2Jclearedxyz
FAIL last[0m"
if [ "${code}" -eq 1 ] && [ "${out}" = "${expected}" ] && ! LC_ALL=C grep -q '[^ -~]' <<< "${out}"; then
  ok "control bytes in the box's lines are dropped before they reach the terminal"
else
  out="$(printf '%s' "${out}" | od -c | head -n 8)"
  bad "control bytes in the box's lines are dropped before they reach the terminal"
fi
expected="box says ]0;t[2Jclearedxyz
and [31mmore"
if [ "$(cat "${ERR}")" = "${expected}" ] && ! LC_ALL=C grep -q '[^ -~]' "${ERR}"; then
  ok "control bytes on the box's stderr are dropped before they reach the terminal"
else
  out="$(od -c "${ERR}" | head -n 8)"
  bad "control bytes on the box's stderr are dropped before they reach the terminal"
fi

# A line is classified as it arrived, and only then stripped (#3875): a tab
# or a carriage return before PASS or FAIL makes it a line for stderr, never a
# status line on stdout.
new_clone
FAKE_SSH_PREFIX=1 run_release --rollback
if [ "${code}" -eq 0 ] && [ "${out}" = 'PASS deploy -- done, in 3 s' ] &&
  grep -qxF 'PASS spoof -- tab' "${ERR}" && grep -qxF 'FAIL spoof -- carriage return' "${ERR}" &&
  ! LC_ALL=C grep -q '[^ -~]' "${ERR}"; then
  ok 'a box line with a control byte before PASS or FAIL goes to stderr, stripped, and is no status line'
else
  out="${out}
$(od -c "${ERR}" | head -n 6)"
  bad 'a box line with a control byte before PASS or FAIL goes to stderr, stripped, and is no status line'
fi

new_clone
OYL_VPS_CLONE='/srv/a clone' run_release 0.5.0 --interrupt-rides
if [ "${code}" -eq 0 ] &&
  grep -qxF "ssh <--> <${HOST}> <$(box_command '/srv/a\ clone' 'hosted-v0.5.0 --interrupt-rides')>" "${FAKE_LOG}"; then
  ok '--interrupt-rides and OYL_VPS_CLONE reach deploy.sh, quoted'
else
  out="${out}
$(cat "${FAKE_LOG}")"
  bad '--interrupt-rides and OYL_VPS_CLONE reach deploy.sh, quoted'
fi

# push.followTags would add every annotated tag reachable from the pushed one
# that origin lacks: here an unsigned v9.9.9 on the parent commit, which would
# start the product release workflows, and a stray tag on HEAD.
new_clone
git -C "${CLONE}" config push.followTags true
fixture_git -C "${CLONE}" tag -a -m v9.9.9 v9.9.9 HEAD~1
fixture_git -C "${CLONE}" tag -a -m stray stray HEAD
run_release 0.6.0
after="$(git -C "${ORIGIN}" for-each-ref --format='%(refname) %(objectname)')"
added="$(comm -13 <(printf '%s\n' "${ORIGIN_BEFORE}" | sort) <(printf '%s\n' "${after}" | sort))"
if [ "${code}" -eq 0 ] && [ "$(grep -c . <<< "${added}")" -eq 1 ] && grep -q '^refs/tags/hosted-v0.6.0 ' <<< "${added}" &&
  ! git -C "${ORIGIN}" rev-parse --verify --quiet refs/tags/v9.9.9 > /dev/null; then
  ok 'with push.followTags and stray annotated tags, still exactly the one tag is pushed'
else
  out="${out}
${added}"
  bad 'with push.followTags and stray annotated tags, still exactly the one tag is pushed'
fi

# --- a dropped connection -----------------------------------------------------

for drop in pipe hup; do
  new_clone
  rm -f "${BOXDIR}/gone" "${BOXDIR}/finished"
  FAKE_BOX="${BOXDIR}" FAKE_BOX_DROP="${drop}" run_release --rollback
  # The last line: bash 3.2 flushes a line it could not write into the next
  # file it writes to.
  if [ "$(tail -n 1 "${BOXDIR}/finished" 2> /dev/null)" = --rollback ] && [ "${code}" -eq 0 ]; then
    ok "a dropped connection (${drop}) does not stop deploy.sh on the box half way"
  else
    out="${out}
exit ${code}"
    bad "a dropped connection (${drop}) does not stop deploy.sh on the box half way"
  fi
done

# --- --deploy: a tag pushed before --------------------------------------------

new_clone
local_before="$(git -C "${CLONE}" for-each-ref --format='%(refname) %(objectname)' refs/tags)"
FAKE_SSH_CODE=3 run_release --deploy 0.1.0
if [ "${code}" -eq 3 ] && origin_unchanged && clean_output && [ "$(ssh_calls)" -eq 1 ] && [ "$(check_calls)" -eq 0 ] &&
  grep -qxF "ssh <--> <${HOST}> <$(box_command onyourleft hosted-v0.1.0)>" "${FAKE_LOG}" &&
  grep -qF 'PASS tag -- the signed object carries the requested name and its commit is on main' <<< "${out}" &&
  ! grep -q '^PASS sign --\|^PASS push --' <<< "${out}" &&
  [ "$(git -C "${CLONE}" for-each-ref --format='%(refname) %(objectname)' refs/tags)" = "${local_before}" ]; then
  ok '--deploy verifies a tag on origin and runs deploy.sh <tag>, with its exit code, signing and pushing nothing'
else
  out="${out}
$(cat "${FAKE_LOG}")"
  bad '--deploy verifies a tag on origin and runs deploy.sh <tag>, with its exit code, signing and pushing nothing'
fi

new_clone
git -C "${CLONE}" tag -d hosted-v0.1.0 > /dev/null 2>&1
run_release --deploy hosted-v0.1.0 --interrupt-rides
if [ "${code}" -eq 0 ] && origin_unchanged && [ "$(ssh_calls)" -eq 1 ] &&
  grep -qxF "ssh <--> <${HOST}> <$(box_command onyourleft 'hosted-v0.1.0 --interrupt-rides')>" "${FAKE_LOG}"; then
  ok '--deploy fetches a tag this clone lacks, and passes --interrupt-rides on'
else
  bad '--deploy fetches a tag this clone lacks, and passes --interrupt-rides on'
fi

# deploy_refused <name> <FAIL text> <version>: nothing on origin changes, no
# local tag is deleted or made, and no ssh.
deploy_refused() {
  local name="$1" text="$2" before
  new_clone
  before="$(git -C "${CLONE}" for-each-ref --format='%(refname) %(objectname)' refs/tags)"
  run_release --deploy "$3"
  if [ "${code}" -ne 0 ] && grep -qF -- "FAIL ${text}" <<< "${out}" && origin_unchanged &&
    [ "$(ssh_calls)" -eq 0 ] && clean_output &&
    [ "$(git -C "${CLONE}" for-each-ref --format='%(refname) %(objectname)' refs/tags)" = "${before}" ]; then
    ok "${name}"
  else
    bad "${name}"
  fi
}
deploy_refused '--deploy of a tag not on origin is refused' 'deploy -- no tag of that name on origin' 0.9.9
deploy_refused '--deploy of a tag signed by another key is refused' \
  'signature -- the tag is not signed by the pinned release key' 0.8.0
deploy_refused '--deploy of a ref renamed onto another signed tag object is refused' \
  'tag -- the signed tag object is named for a different tag' 0.7.0
deploy_refused '--deploy of a signed tag whose commit is not on main is refused' \
  'tag -- its commit is not reachable from main' 0.0.9
deploy_refused '--deploy of a v<version> is refused' "version -- v* is the product releases' tag series" v0.1.0

# No replace refs (#3869): a refs/replace/ in the owner's clone that puts
# main's tip on a commit whose parent is the off-main tag's must not make that
# tag's commit look reachable from main.
new_clone
main_tip="$(git -C "${CLONE}" rev-parse refs/remotes/origin/main)"
graft="$(git -C "${CLONE}" commit-tree -p "$(git -C "${CLONE}" rev-parse 'refs/tags/hosted-v0.0.9^{commit}')" \
  -m graft "${main_tip}^{tree}")"
git -C "${CLONE}" replace "${main_tip}" "${graft}" > /dev/null 2>&1
run_release --deploy 0.0.9
if [ -n "$(git -C "${CLONE}" for-each-ref refs/replace/)" ] && [ "${code}" -ne 0 ] &&
  grep -qF 'FAIL tag -- its commit is not reachable from main' <<< "${out}" && [ "$(ssh_calls)" -eq 0 ] &&
  origin_unchanged && clean_output; then
  ok 'a replace ref in the clone does not make an off-main tag reachable from main'
else
  bad 'a replace ref in the clone does not make an off-main tag reachable from main'
fi

# No grafts (#3869): a .git/info/grafts line in the owner's clone that gives
# main's tip the off-main tag's commit as its parent must not make that
# commit look reachable from main.
new_clone
main_tip="$(git -C "${CLONE}" rev-parse refs/remotes/origin/main)"
off_main="$(git -C "${CLONE}" rev-parse 'refs/tags/hosted-v0.0.9^{commit}')"
grafts="$(git -C "${CLONE}" rev-parse --git-path info/grafts)"
case "${grafts}" in /*) ;; *) grafts="${CLONE}/${grafts}" ;; esac
mkdir -p "$(dirname "${grafts}")"
printf '%s %s\n' "${main_tip}" "${off_main}" > "${grafts}"
run_release --deploy 0.0.9
if git -C "${CLONE}" merge-base --is-ancestor "${off_main}" "${main_tip}" 2> /dev/null && [ "${code}" -ne 0 ] &&
  grep -qF 'FAIL tag -- its commit is not reachable from main' <<< "${out}" && [ "$(ssh_calls)" -eq 0 ] &&
  origin_unchanged && clean_output; then
  ok 'a graft in the clone does not make an off-main tag reachable from main'
else
  bad 'a graft in the clone does not make an off-main tag reachable from main'
fi

# A tag this run fetched that fails a check is deleted again, so a corrected
# tag of that name on origin is not refused later as differing from it.
for refused in '0.8.0 signature -- the tag is not signed by the pinned release key' \
  '0.0.9 tag -- its commit is not reachable from main'; do
  version="${refused%% *}"
  new_clone
  git -C "${CLONE}" tag -d "hosted-v${version}" > /dev/null 2>&1
  run_release --deploy "${version}"
  if [ "${code}" -ne 0 ] && grep -qF -- "FAIL ${refused#* }" <<< "${out}" && origin_unchanged &&
    [ "$(ssh_calls)" -eq 0 ] && no_local_tag "hosted-v${version}" &&
    ! no_local_tag hosted-v0.1.0; then
    ok "--deploy deletes a tag it fetched that fails its check (hosted-v${version})"
  else
    bad "--deploy deletes a tag it fetched that fails its check (hosted-v${version})"
  fi
done

new_clone
fixture_git -C "${CLONE}" tag -f -a -m other hosted-v0.1.0 HEAD~1 > /dev/null 2>&1
before="$(git -C "${CLONE}" rev-parse refs/tags/hosted-v0.1.0)"
run_release --deploy 0.1.0
if [ "${code}" -ne 0 ] && grep -qF 'FAIL fetch --' <<< "${out}" && origin_unchanged && [ "$(ssh_calls)" -eq 0 ] &&
  [ "$(git -C "${CLONE}" rev-parse refs/tags/hosted-v0.1.0)" = "${before}" ]; then
  ok '--deploy refuses when the tag here differs from origin'"'"'s, and leaves it'
else
  bad '--deploy refuses when the tag here differs from origin'"'"'s, and leaves it'
fi

# --- rollback -----------------------------------------------------------------

new_clone
git -C "${CLONE}" checkout --quiet -b anywhere
printf 'changed\n' >> "${CLONE}/apps/instance/deploy/vps/release-key-fingerprint.txt"
tags_before="$(git -C "${CLONE}" tag -l)"
FAKE_SSH_CODE=1 run_release --rollback
if [ "${code}" -eq 1 ] && origin_unchanged && [ "$(ssh_calls)" -eq 1 ] && [ "$(check_calls)" -eq 0 ] &&
  grep -qxF "ssh <--> <${HOST}> <$(box_command onyourleft --rollback)>" "${FAKE_LOG}" &&
  [ "$(git -C "${CLONE}" tag -l)" = "${tags_before}" ]; then
  ok '--rollback runs deploy.sh --rollback on the box, whatever the clone, with its exit code'
else
  out="${out}
$(cat "${FAKE_LOG}")"
  bad '--rollback runs deploy.sh --rollback on the box, whatever the clone, with its exit code'
fi

new_clone
run_release --rollback --interrupt-rides
if [ "${code}" -eq 0 ] && [ "$(ssh_calls)" -eq 1 ] &&
  grep -qxF "ssh <--> <${HOST}> <$(box_command onyourleft '--rollback --interrupt-rides')>" "${FAKE_LOG}"; then
  ok '--rollback --interrupt-rides passes both on'
else
  bad '--rollback --interrupt-rides passes both on'
fi

# --- the same check as deploy.sh ----------------------------------------------

function_body() { awk -v name="$1" '$0 == name "() {" { on = 1 } on { print } on && $0 == "}" { exit }' "$2"; }
for name in pinned_fingerprint signed_by_pinned hosted_tag; do
  ours="$(function_body "${name}" "${RELEASE}")"
  theirs="$(function_body "${name}" "${HERE}/deploy.sh")"
  if [ -n "${ours}" ] && [ "${ours}" = "${theirs}" ]; then
    ok "${name} is deploy.sh's, character for character"
  else
    out="$(diff <(printf '%s\n' "${ours}") <(printf '%s\n' "${theirs}"))"
    bad "${name} is deploy.sh's, character for character"
  fi
done

# hosted_tag at its edges, run as oyl-release.sh has it.
eval "$(function_body hosted_tag "${RELEASE}")"
max="hosted-v1.2.3-$(printf 'a%.0s' $(seq 1 114))" # 128 characters
for name in hosted-v0.0.0 hosted-v10.20.30 hosted-v1.2.3-rc.1 "${max}"; do
  if hosted_tag "${name}"; then ok "hosted_tag takes ${name:0:24} (${#name} characters)"; else bad "hosted_tag takes ${name:0:24}"; fi
done
for name in v1.2.3 hosted-v1.2 hosted-v01.2.3 hosted-v1.02.3 hosted-v1.2.03 hosted-v1.2.3- hosted-v1.2.3-a..b \
  hosted-v1.2.3-x.lock hosted/v1.2.3 "${max}a"; do
  if hosted_tag "${name}"; then bad "hosted_tag refuses ${name:0:24} (${#name} characters)"; else ok "hosted_tag refuses ${name:0:24} (${#name} characters)"; fi
done

printf '\n%d passed, %d failed\n' "${pass}" "${fail}"
[ "${fail}" -eq 0 ]
