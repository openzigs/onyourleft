#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# oyl-release.sh -- the owner's one-command release, run on the owner's OWN
# computer (#3849, epic #3507). It signs the tag, pushes it, and runs deploy.sh
# on the box over the tailnet:
#
#   bash apps/instance/deploy/vps/oyl-release.sh <version>           # e.g. 0.10.0
#   bash apps/instance/deploy/vps/oyl-release.sh --deploy <version>  # a tag pushed before
#   bash apps/instance/deploy/vps/oyl-release.sh --rollback          # deploy.sh --rollback
#   ... --interrupt-rides                                            # with any: handed to deploy.sh
#
# docs/self-hosting/vps.md section 6.4 sets up the `oyl-release` alias for it.
#
# Hosted deploys have their own tag series, hosted-v<major>.<minor>.<patch>
# (owner decision 2026-12-06). <version> is 0.10.0 or hosted-v0.10.0, and the
# tag is hosted-v0.10.0. A v* tag is a product release -- the app and the
# self-hosters' image, which release.yml and instance-image.yml start on -- so
# v0.10.0 is refused here, and deploy.sh refuses v* tags as well. No workflow
# is started by a hosted-v tag.
#
# No workflow calls it and none may (deploy.test.sh refuses `oyl-release` in
# .github/workflows/): it needs the owner's release key, which asks for its
# passphrase, and the owner's own SSH key. Nothing runs without the owner.
#
# The box: OYL_VPS_SSH_HOST names a `Host` alias in the owner's own SSH
# configuration, which says the address, the user and the key. It is never in
# the repository, and nothing in this file or its tests names a host, address,
# tailnet name or key. OYL_VPS_CLONE is the path of the box's clone of the
# repository, relative to the login directory or absolute, with no `~`
# (default: onyourleft, what `git clone` makes). Both are checked against a
# plain pattern before anything else.
#
# A release, in order. Each step prints one PASS or FAIL line, and the first
# FAIL stops it with a non-zero exit. Nothing is pushed, and nothing runs on
# the box, before steps 1 and 2 have passed.
#
#   1. Refuses unless OYL_VPS_SSH_HOST is set, the version makes a hosted tag
#      (no leading zeros, an optional -suffix, at most 128 characters), the
#      clone this script is in has no changes to tracked files, is on `main`,
#      and is level with origin's `main` (fetched now: not behind it and not
#      ahead of it), and no tag of that name exists here or on origin.
#   2. Makes the SIGNED annotated tag on that commit with the release key
#      whose fingerprint is pinned in release-key-fingerprint.txt beside this
#      file (`git tag -u <fingerprint>`; gpg asks for the passphrase), then
#      verifies it as deploy.sh does: a good signature, made by the pinned key
#      and no other, on a tag object carrying the requested name, pointing at
#      the commit checked out. A tag that fails is deleted here and never pushed.
#   3. Pushes that one tag to origin, and nothing else (--no-follow-tags, so
#      push.followTags cannot add another).
#   4. Runs `sudo -g docker bash deploy.sh <tag>` in the box's clone over
#      SSH, streaming its PASS/FAIL lines, and exits with deploy.sh's exit
#      code (255 is ssh's own: the box was not reached, or, after lines from
#      it, the connection dropped). The remote command ignores SIGPIPE and
#      SIGHUP before it starts deploy.sh, so a dropped connection cannot stop
#      a deploy or a rollback half way; its lines are lost, and the box
#      carries on. Ctrl-C ends only the local ssh: a started deploy cannot be
#      stopped from this computer.
#
#      Why sudo (#3866): the ops user is not in the box's `docker` group,
#      which is root without a password, so deploy.sh runs with that group
#      for the one command, as the owner's own uid. sudo asks for the ops
#      user's password, and the SSH session has no terminal to ask on, so this
#      script asks for it here, without echo, and sends it on ssh's standard
#      input to `sudo -S`: never in an argument, never printed, never stored.
#      `-k` makes sudo read it even when it holds a cached credential, so the
#      line is never left for deploy.sh, whose standard input is /dev/null.
#      It is asked for before step 2, and an empty one is refused here, never
#      sent. For a new release it is then tried on the box before step 2,
#      with `sudo -k -S -p '' -g docker true` over the same SSH path, which
#      runs nothing: a password the box refuses costs no signed and pushed
#      tag. The trade-off: the password crosses the same SSH channel to the
#      same sudo twice, so nothing new can read it, but a release makes two
#      SSH logins and two sudo sessions on the box, and so two of each push
#      (alerting.sh's login push); --deploy and --rollback push no tag and do
#      not try it first. Owner
#      decision 2026-12-06 (#3871): this, and not `ssh -t` with sudo asking on
#      the box, and no passwordless sudo rule; the password is typed for every
#      deploy and rollback.
#
# An interrupt (Ctrl-C) after step 2 has signed and before step 3 has pushed
# leaves the signed tag in this clone only. A re-run refuses it and says how
# to delete it (`git tag -d <tag>`); nothing reached origin or the box.
#
# --deploy <version> deploys a hosted tag that is on origin already, pushed by
# an earlier run that the box refused (rooms running, say), or whose
# connection dropped. It fetches that tag, verifies it here as step 2 does --
# the pinned key, the name, a commit on origin's main -- and only then runs
# step 4. It never makes, signs, moves or pushes a tag, and checks nothing else
# of this clone; a tag it fetched that fails is deleted here again. On the box,
# a tag already deployed is not built again: deploy.sh runs the steps after its
# record again, which finishes a deploy that stopped after it, and changes
# nothing on a stack that is already up.
#
# --rollback runs `deploy.sh --rollback` on the box the same way, and nothing
# else: no tag and no check of this clone, because a rollback cannot wait.
# --interrupt-rides is passed to deploy.sh only when it is typed here.
#
# ⚠️ Plain bash 3.2: the owner's computer may be a Mac. No `${x,,}`, no
# associative arrays, no `mapfile`, no empty arrays under `set -u`.
#
# Prints PASS/FAIL lines on stdout and nothing else there, as deploy.sh does:
# no tag, commit, fingerprint, host or path. What git, gpg and ssh say goes to
# stderr, on the owner's own terminal, so a refused push or signature says why.

set -uo pipefail

# No replace refs (#3869), as deploy.sh: a refs/replace/<id> in this clone
# would put another history under an id this script checks, and make a commit
# off main look reachable from it. Exported, so every git below reads objects
# as they are.
export GIT_NO_REPLACE_OBJECTS=1
# No grafts either (#3869): a .git/info/grafts line would give a commit
# parents it does not have. /dev/null is an empty graft file.
export GIT_GRAFT_FILE=/dev/null

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ANCHOR="${HERE}/release-key-fingerprint.txt"
ROOT=''
CLONE_PATH=''
# The tag this run made (until it is pushed), or fetched for --deploy: what
# refuse deletes. Once the checks pass, on_box runs and exits; refuse is not
# reached again.
MADE_TAG=''
# The sudo password (ask_password), until on_box has sent it. Never exported.
PASSWORD=''

pass() { printf 'PASS %s\n' "$1"; }
stop() {
  printf 'FAIL %s\n' "$1"
  exit 1
}

usage() {
  printf 'usage: oyl-release.sh <version> [--interrupt-rides]\n       oyl-release.sh --deploy <version> [--interrupt-rides]\n       oyl-release.sh --rollback [--interrupt-rides]\n' >&2
  exit 2
}

# --- kept identical to deploy.sh's (oyl-release.test.sh compares them) --------

# pinned_fingerprint: the one fingerprint in the anchor file, upper case with
# no spaces, or nothing when the file has none or more than one.
pinned_fingerprint() {
  local lines
  [ -f "${ANCHOR}" ] || return 1
  lines="$(sed -e 's/#.*//' -e 's/[[:space:]]//g' "${ANCHOR}" | grep -v '^$' | tr 'a-f' 'A-F')"
  [ "$(grep -c . <<< "${lines}")" -eq 1 ] || return 1
  [[ "${lines}" =~ ^([0-9A-F]{40}|[0-9A-F]{64})$ ]] || return 1
  printf '%s' "${lines}"
}

# signed_by_pinned <status>: true when gpg's status lines say the signature is
# good and every key that made it is the pinned one. VALIDSIG's last field is
# the PRIMARY key's fingerprint (a subkey may sign); without it, the signing
# key's own.
signed_by_pinned() {
  local status="$1" pinned="$2" line fields primary seen=''
  grep -q '^\[GNUPG:\] GOODSIG ' <<< "${status}" || return 1
  if grep -qE '^\[GNUPG:\] (BADSIG|ERRSIG|EXPSIG|EXPKEYSIG|REVKEYSIG) ' <<< "${status}"; then
    return 1
  fi
  while IFS= read -r line; do
    case "${line}" in '[GNUPG:] VALIDSIG '*) ;; *) continue ;; esac
    read -r -a fields <<< "${line}"
    primary="${fields[11]:-${fields[2]:-}}"
    [ "$(printf '%s' "${primary}" | tr 'a-f' 'A-F')" = "${pinned}" ] || return 1
    seen=1
  done <<< "${status}"
  [ -n "${seen}" ]
}

# hosted_tag <name>: true when the name is a hosted deploy's tag,
# hosted-v<major>.<minor>.<patch> with an optional -suffix: no leading zeros,
# at most 128 characters, and a name git takes. v* is the product releases'
# series (the app and the self-hosters' image), never a hosted deploy's.
hosted_tag() {
  local re='^hosted-v(0|[1-9][0-9]*)[.](0|[1-9][0-9]*)[.](0|[1-9][0-9]*)(-[0-9A-Za-z]+([.][0-9A-Za-z]+)*)?$'
  [ "${#1}" -le 128 ] && [[ "$1" =~ ${re} ]] && git check-ref-format "refs/tags/$1"
}

# --- 4. the box ---------------------------------------------------------------

# on_box <deploy.sh arguments...>: runs deploy.sh in the box's clone, under
# `sudo -g docker` (step 4), and exits with its code. The arguments and
# CLONE_PATH are checked before they get here; %q quotes them for the remote
# shell all the same. SIGPIPE and SIGHUP are ignored first, and an ignored
# signal stays ignored across `exec`; the bash sudo starts ignores them again,
# so they stay ignored whatever sudo does with the ones it was handed: when the
# connection drops, deploy.sh's next line goes nowhere and it carries on,
# rather than dying between a stop and a start. Ctrl-C here ends only the
# local ssh, for the same reason: a started deploy cannot be stopped from here.
#
# The sudo password (ask_password) is ssh's standard input: the one line
# sudo -S reads, and then the input closes.
# A sudo that refuses (a wrong password, or no rule for the docker group)
# prints nothing on stdout, so a non-zero exit with no line from the box says
# that deploy.sh never started.
#
# ssh's own failure is exit 255, both when the box is never reached and when
# the connection drops part-way. The lines are passed through a reader that
# notes whether any came from the box, and whether one was a PASS or FAIL
# line: after a line of either kind the box was reached (#3875), and deploy.sh
# may still be running there, or have finished, and the FAIL line says so. The reader drops
# every byte of a line but printable ASCII before it prints it, as deploy.sh's
# lines are: what comes from the box cannot drive the owner's terminal with an
# escape sequence (#3864). The box's standard error (deploy.sh's progress,
# sudo's refusal) is merged into its standard output there (`exec 2>&1`), so
# one reader sees every line in the order the box wrote it: PASS and FAIL
# lines go to stdout here, every other line to stderr, so the two stay in
# step on the owner's terminal. A line is a PASS or FAIL line as it arrived,
# before its control bytes are dropped (#3875): `\tPASS` or `\rFAIL` from the
# box is a line for stderr, never a status line made by the stripping. ssh's own messages go through the same filter, newlines kept,
# on to stderr. Both filters drop a tab and every byte outside ASCII, too: a
# message with an accented letter or a tab in it shows without them. That is
# deliberate (#3869): what is dropped cannot be an escape sequence, and every
# line deploy.sh prints is plain ASCII.
on_box() {
  local host="$1" what=deploy command code received line
  shift
  [ "$1" != --rollback ] || what=rollback
  command="exec 2>&1; trap '' PIPE HUP; cd -- $(printf '%q' "${CLONE_PATH}") 2> /dev/null || { printf 'FAIL clone -- no clone of the repository at OYL_VPS_CLONE on the box\\n'; exit 1; }; exec sudo -k -S -p '' -g docker bash -c 'trap \"\" PIPE HUP; exec bash \"\$0\" \"\$@\" < /dev/null' apps/instance/deploy/vps/deploy.sh"
  while [ "$#" -gt 0 ]; do
    command="${command} $(printf '%q' "$1")"
    shift
  done
  # The reader runs in a subshell of its own: its status is how it says what
  # came: 0 a PASS or FAIL line, 2 only other lines, 1 nothing at all.
  # ssh's stdout to fd 3, the reader; its stderr through the filter. The
  # group exits with ssh's status.
  {
    printf '%s\n' "${PASSWORD}" | ssh -- "${host}" "${command}" 2>&1 >&3 3>&- |
      LC_ALL=C tr -d '\000-\011\013-\037\177-\377' >&2 3>&-
    exit "${PIPESTATUS[1]}"
  } 3>&1 | {
    received=''
    answered=''
    while IFS= read -r line || [ -n "${line}" ]; do
      answered=1
      case "${line}" in
        'PASS '* | 'FAIL '*)
          printf '%s\n' "${line}" | LC_ALL=C tr -d '\000-\011\013-\037\177-\377'
          received=1
          ;;
        *) printf '%s\n' "${line}" | LC_ALL=C tr -d '\000-\011\013-\037\177-\377' >&2 ;;
      esac
    done
    if [ -n "${received}" ]; then
      :
    elif [ -n "${answered}" ]; then
      (exit 2)
    else
      false
    fi
  }
  code="${PIPESTATUS[0]}" received="${PIPESTATUS[1]}"
  PASSWORD=''
  if [ "${code}" -ne 0 ] && [ "${code}" -ne 255 ] && [ "${received}" -ne 0 ]; then
    printf 'FAIL sudo -- deploy.sh did not start on the box: sudo refused it (a wrong password, or no sudo rule for the docker group; ssh printed why)\n'
  elif [ "${code}" -eq 255 ] && [ "${received}" -eq 1 ]; then
    printf 'FAIL ssh -- the box was not reached over SSH (OYL_VPS_SSH_HOST names the Host alias)\n'
  elif [ "${code}" -eq 255 ] && [ "${received}" -eq 2 ]; then
    printf 'FAIL ssh -- the connection dropped after the box answered, before deploy.sh printed a PASS or FAIL line; it may have started there -- check .deployed there before you run anything again\n'
  elif [ "${code}" -eq 255 ] && [ "${what}" = rollback ]; then
    printf 'FAIL ssh -- the connection dropped; the rollback may have finished on the box -- check .deployed there before you run anything again\n'
  elif [ "${code}" -eq 255 ]; then
    printf 'FAIL ssh -- the connection dropped; the deploy may have finished on the box -- check .deployed there, or run oyl-release --deploy <version>, which finishes it if it is already deployed\n'
  fi
  exit "${code}"
}

# ask_password: the sudo password of the owner's user on the box, into
# PASSWORD, read before anything is signed, pushed or sent. `-s` is
# load-bearing: without it a terminal echoes the password as it is typed
# (oyl-release.test.sh types it on a pseudo-terminal to hold that). An empty
# one is refused here and never sent: sudo would count it a failed attempt.
ask_password() {
  IFS= read -r -s -p 'oyl-release: the sudo password of your user on the box: ' PASSWORD ||
    stop 'sudo -- no sudo password was given: deploy.sh runs on the box under sudo -g docker (docs/self-hosting/vps.md section 6.4)'
  [ ! -t 0 ] || printf '\n' >&2
  [ -n "${PASSWORD}" ] ||
    stop 'sudo -- the sudo password was empty; nothing was sent to the box'
}

# try_password <host>: the sudo password tried on the box before anything is
# signed or pushed: `sudo -k -S -p '' -g docker true`, which runs nothing and,
# with -k, leaves no cached credential behind. Everything the box says goes to
# stderr through the byte filter.
try_password() {
  local host="$1" code
  # A subshell, so its exit is ssh's status and not this script's.
  (
    printf '%s\n' "${PASSWORD}" |
      ssh -- "${host}" "exec 2>&1; exec sudo -k -S -p '' -g docker true" 2>&1 |
      LC_ALL=C tr -d '\000-\011\013-\037\177-\377' >&2
    exit "${PIPESTATUS[1]}"
  )
  code=$?
  case "${code}" in
    0) pass 'sudo -- the box takes the sudo password' ;;
    # 255, as everywhere else in this tool (#3875): ssh's own failure.
    255)
      printf 'FAIL ssh -- the box was not reached over SSH (OYL_VPS_SSH_HOST names the Host alias); nothing was signed or pushed\n'
      exit 255
      ;;
    *) stop 'sudo -- the box refused the sudo password (or has no sudo rule for the docker group); nothing was signed or pushed' ;;
  esac
}

# --- 1. the clone and the version ---------------------------------------------

check_clone() {
  local tag="$1" head
  ROOT="$(git -C "${HERE}" rev-parse --show-toplevel 2> /dev/null)" ||
    stop 'clone -- oyl-release.sh runs from a clone of the repository'
  [ -z "$(git -C "${ROOT}" status --porcelain --untracked-files=no)" ] ||
    stop 'clone -- it has changes to tracked files; a release tags main exactly'
  pass 'clone -- no changes to tracked files'
  [ "$(git -C "${ROOT}" symbolic-ref --quiet --short HEAD 2> /dev/null)" = main ] ||
    stop 'clone -- not on main'
  pass 'clone -- on main'
  git -C "${ROOT}" fetch --quiet --no-tags origin '+refs/heads/main:refs/remotes/origin/main' > /dev/null ||
    stop 'fetch -- main could not be fetched from origin'
  head="$(git -C "${ROOT}" rev-parse --verify --quiet HEAD)" || stop 'clone -- HEAD could not be read'
  [ "${head}" = "$(git -C "${ROOT}" rev-parse --verify --quiet refs/remotes/origin/main)" ] ||
    stop 'clone -- main is not level with origin/main (behind it or ahead of it): pull, or push through a pull request'
  pass 'clone -- level with origin/main'
  local remote
  remote="$(git -C "${ROOT}" ls-remote --tags origin "refs/tags/${tag}")" ||
    stop 'version -- origin could not be asked for its tags'
  [ -z "${remote}" ] ||
    stop 'version -- a tag of that name exists on origin already: to deploy it, oyl-release --deploy <version>'
  # Here but not on origin: a run stopped between signing and pushing.
  if git -C "${ROOT}" rev-parse --verify --quiet "refs/tags/${tag}" > /dev/null; then
    stop 'version -- a tag of that name is here but not on origin, left by a run that stopped before its push: delete it with git tag -d <the tag>, then run oyl-release again'
  fi
  pass 'version -- a new tag name'
}

# --- 2. the tag ---------------------------------------------------------------

# The verifier every verify-tag here runs, whatever git's configuration says
# (#3898; verify_signed says why).
PINNED_VERIFIER=(-c gpg.program=gpg -c gpg.openpgp.program=gpg -c gpg.format=openpgp
  -c gpg.x509.program=false -c gpg.ssh.program=false)

# verify_signed <tag> <pinned>: the checks deploy.sh makes of the tag object --
# annotated, a good signature by the pinned key and no other, and the object's
# own name the one requested. Sets VERIFIED_COMMIT to the commit it points at.
verify_signed() {
  local tag="$1" pinned="$2" object status
  VERIFIED_COMMIT=''
  object="$(git -C "${ROOT}" rev-parse --verify --quiet "refs/tags/${tag}")" ||
    refuse 'tag -- not found here'
  [ "$(git -C "${ROOT}" cat-file -t "${object}")" = tag ] ||
    refuse 'tag -- a lightweight tag: only a signed annotated tag is deployed'
  # gpg's status lines are on stderr with --raw; stdout is thrown away. The
  # verifier pinned (#3898): a gpg.program in the clone's or your own git
  # configuration that printed GOODSIG and VALIDSIG with the pinned
  # fingerprint would pass any tag. OpenPGP's is the gpg on PATH, and the
  # X.509 and SSH formats' are `false`, so a tag signed in either never
  # verifies. Signing above uses your own configuration, as it should.
  if ! status="$(git -C "${ROOT}" "${PINNED_VERIFIER[@]}" verify-tag --raw "${object}" 2>&1 > /dev/null)"; then
    refuse 'signature -- the tag has no good signature'
  fi
  signed_by_pinned "${status}" "${pinned}" ||
    refuse 'signature -- the tag is not signed by the pinned release key'
  pass 'signature -- a good signature by the pinned release key'
  # verify-tag checks the signature over the object, not the name asked for.
  [ "$(git -C "${ROOT}" cat-file -p "${object}" | sed -n 's/^tag //p' | head -n 1)" = "${tag}" ] ||
    refuse 'tag -- the signed tag object is named for a different tag than the one requested'
  VERIFIED_COMMIT="$(git -C "${ROOT}" rev-parse --verify --quiet "${object}^{commit}")" ||
    refuse 'tag -- it does not point at a commit'
}

# sign_and_verify <tag> <pinned>: makes the tag, and deletes it again on any
# refusal so that nothing unverified is left to push by hand.
sign_and_verify() {
  local tag="$1" pinned="$2"
  git -C "${ROOT}" -c gpg.format=openpgp tag -u "${pinned}" -m "${tag}" "${tag}" HEAD > /dev/null ||
    stop 'sign -- the tag was not made: is the release key in your keyring, and was the passphrase given?'
  MADE_TAG="${tag}"
  pass 'sign -- an annotated tag signed'
  verify_signed "${tag}" "${pinned}"
  [ "${VERIFIED_COMMIT}" = "$(git -C "${ROOT}" rev-parse HEAD)" ] ||
    refuse 'tag -- it does not point at the commit checked out'
  pass 'tag -- the signed object carries the requested name and points at main'
}

# fetch_and_verify <tag> <pinned>: --deploy's checks of a tag pushed before.
# The fetch does not overwrite a different local tag of that name: it fails.
# A tag this run fetched, and not one that was here before, is deleted again
# if it fails a check, so a corrected tag on origin is not refused later as
# differing from it.
fetch_and_verify() {
  local tag="$1" pinned="$2" remote had=
  remote="$(git -C "${ROOT}" ls-remote --tags origin "refs/tags/${tag}")" ||
    stop 'deploy -- origin could not be asked for its tags'
  [ -n "${remote}" ] ||
    stop 'deploy -- no tag of that name on origin: make and push one with oyl-release <version>'
  if git -C "${ROOT}" rev-parse --verify --quiet "refs/tags/${tag}" > /dev/null; then had=1; fi
  git -C "${ROOT}" fetch --quiet --no-tags origin \
    '+refs/heads/main:refs/remotes/origin/main' "refs/tags/${tag}:refs/tags/${tag}" > /dev/null ||
    stop 'fetch -- the tag or main could not be fetched from origin, or the tag here differs from origin'
  [ -n "${had}" ] || MADE_TAG="${tag}"
  [ "$(git -C "${ROOT}" rev-parse --verify --quiet "refs/tags/${tag}")" = "${remote%%[[:space:]]*}" ] ||
    refuse 'fetch -- the tag here is not the one on origin'
  pass 'fetch -- the tag and main fetched from origin'
  verify_signed "${tag}" "${pinned}"
  git -C "${ROOT}" merge-base --is-ancestor "${VERIFIED_COMMIT}" refs/remotes/origin/main ||
    refuse 'tag -- its commit is not reachable from main'
  pass 'tag -- the signed object carries the requested name and its commit is on main'
}

# refuse <message>: the tag this run made or fetched deleted (never one that
# was here before, and never anything on origin), then FAIL.
refuse() {
  [ -z "${MADE_TAG}" ] || git -C "${ROOT}" tag -d "${MADE_TAG}" > /dev/null 2>&1
  stop "$1"
}

main() {
  local mode='' version='' tag='' interrupt='' host pinned clone_re
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --rollback | --deploy)
        [ -z "${mode}" ] || usage
        mode="${1#--}"
        ;;
      --interrupt-rides) interrupt=--interrupt-rides ;;
      -*) usage ;;
      *)
        [ -z "${version}" ] || usage
        version="$1"
        ;;
    esac
    shift
  done
  if [ "${mode}" = rollback ]; then
    [ -z "${version}" ] || usage
  else
    [ -n "${version}" ] || usage
  fi

  host="${OYL_VPS_SSH_HOST:-}"
  [ -n "${host}" ] ||
    stop 'box -- OYL_VPS_SSH_HOST is not set: name the Host alias in your own SSH config (docs/self-hosting/vps.md section 6.4)'
  [[ "${host}" =~ ^[A-Za-z0-9_][A-Za-z0-9._@-]*$ ]] ||
    stop 'box -- OYL_VPS_SSH_HOST is not an SSH config Host alias (letters, digits, dot, dash, underscore, @)'
  # Read by the box's login shell, whichever it is: no quote, newline, `~` or
  # leading dash, so %q is a second line of defence and not the only one.
  CLONE_PATH="${OYL_VPS_CLONE:-onyourleft}"
  clone_re='^[A-Za-z0-9_./][A-Za-z0-9_./ -]*$'
  [[ "${CLONE_PATH}" =~ ${clone_re} ]] ||
    stop 'box -- OYL_VPS_CLONE is not a plain path (letters, digits, dot, slash, dash, underscore, space; not starting with a dash; no ~)'

  if [ "${mode}" = rollback ]; then
    ask_password
    if [ -n "${interrupt}" ]; then on_box "${host}" --rollback "${interrupt}"; fi
    on_box "${host}" --rollback
  fi

  case "${version}" in
    v*) stop "version -- v* is the product releases' tag series (the app and the self-hosters' image; it starts release.yml and instance-image.yml): give the bare version, 1.2.3, and oyl-release makes the hosted-v1.2.3 tag" ;;
    hosted-v*) tag="${version}" ;;
    *) tag="hosted-v${version}" ;;
  esac
  hosted_tag "${tag}" ||
    stop 'version -- not a hosted release version: <major>.<minor>.<patch> or hosted-v<major>.<minor>.<patch>, an optional -suffix, no leading zeros, at most 128 characters'

  if [ "${mode}" = deploy ]; then
    ROOT="$(git -C "${HERE}" rev-parse --show-toplevel 2> /dev/null)" ||
      stop 'clone -- oyl-release.sh runs from a clone of the repository'
  else
    check_clone "${tag}"
  fi

  pinned="$(pinned_fingerprint)" ||
    stop 'trust anchor -- release-key-fingerprint.txt holds no single key fingerprint'
  pass 'trust anchor -- one release key fingerprint pinned'

  # Before the tag is signed and pushed: a mistyped password costs nothing.
  ask_password
  [ "${mode}" = deploy ] || try_password "${host}"

  if [ "${mode}" = deploy ]; then
    fetch_and_verify "${tag}" "${pinned}"
  else
    sign_and_verify "${tag}" "${pinned}"
    # --no-follow-tags: with push.followTags set, git would add every
    # annotated tag reachable from this one that origin lacks.
    git -C "${ROOT}" push --quiet --no-follow-tags origin "refs/tags/${tag}:refs/tags/${tag}" > /dev/null ||
      refuse 'push -- the tag was not pushed to origin; it is deleted here, so run oyl-release again'
    MADE_TAG=''
    pass 'push -- the one tag pushed to origin'
  fi

  if [ -n "${interrupt}" ]; then on_box "${host}" "${tag}" "${interrupt}"; fi
  on_box "${host}" "${tag}"
}

main "$@"
