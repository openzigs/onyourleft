# shellcheck shell=bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# hosted-secret-paths.sh -- the matcher for `scripts/hosted-secret-paths.txt`
# (#3724, #3738). SOURCED, never run: `check-repo-rules.sh` (rule REL003, over
# `git ls-files`) and `check-secret-paths.sh` (the pre-commit and pre-push hooks,
# and CI's check of every file a pull request's commits add) both read the list
# through these functions, so the three cannot disagree about what a path is.
#
# The list is the `.gitignore` section, line for line, with sample paths beside
# each glob (the suite checks the two are the same lines in the same order). It
# is read with `.gitignore`'s meaning, as far as bash's `case` can give it:
#
#   * A glob with no `/` is matched against a path's NAME, at any depth.
#   * A glob with a `/` in it is matched against the whole path from the root.
#   * A glob starting `**/` is matched against the end of the path, at any depth.
#   * `/**/` inside a glob matches no directory or any number of them.
#   * A glob ending `/` is a directory: everything under it matches.
#   * A line starting `!` re-allows what an EARLIER line refused, and the last
#     line that matches decides, as in `.gitignore`. So a refusing line placed
#     after a `!` line wins again.
#   * `*` matches anything, `/` included. That is wider than git's `*`.
#
# So the rule refuses everything the list's lines make `.gitignore` ignore, and
# occasionally more; never less, with one known exception: a listed NAME used
# as a directory (`id_rsa_keys/notes.txt`) is ignored by git and not refused
# here, because a name glob is compared with the last component only (#3761).
#
# Four things are fixed here rather than in the list:
#
#   * Matching ignores case (`nocasematch`), so `.MCP.JSON` and `Server.PEM` are
#     refused. A case-insensitive file system (macOS, Windows) opens either name.
#   * A `!` line never re-allows a path below a directory a refusing directory
#     glob matched (`caddy_data/`, a deploy's `secrets/`): `.gitignore` cannot
#     re-include a file below an ignored directory, and neither can this.
#   * A `!` line never re-allows a path with a `secrets/` directory anywhere in
#     it, whether or not a directory glob names that directory.
#   * An editor or backup copy of a refused name is refused: `.mcp.json.bak`,
#     `server.pem~`, `prod.env.orig`, `prod.env.save`, vim's `.prod.env.swp`
#     and `.prod.env.swo`, Emacs's `#prod.env#`. The copy's name is unwrapped
#     and checked again, as many times as it unwraps (`.mcp.json.bak~`).
#
# Usage:
#   . scripts/hosted-secret-paths.sh
#   hosted_secret_load scripts/hosted-secret-paths.txt   # 0, 1 not found, 2 no glob
#   hosted_secret_match "deploy/id_rsa" && echo "refused by ${HOSTED_SECRET_MATCHED}"

# The suffixes an editor or backup copy of a refused name carries; the name is
# checked again with each taken off (#3738). vim's `.swp` and `.swo` also take
# a leading `.` off, and Emacs's `#name#` is unwrapped separately.
HOSTED_SECRET_BACKUP_SUFFIXES=('.bak' '~' '.orig' '.save' '.swp' '.swo')

# One entry per list line, in list order: whether it re-allows (1) or refuses
# (0), the kind of match, and the pattern bash's `case` compares.
_HS_NEGATE=()
_HS_KIND=()
_HS_PATTERN=()
_HS_ALT=()
_HS_GLOB=()
HOSTED_SECRET_MATCHED=""

# hosted_secret_load <list>: read the list. Returns 1 if it is not there and 2
# if it names no refusing glob (only comments, or only `!` lines), so a caller
# can fail closed on either: an empty list would pass over everything.
hosted_secret_load() {
  local list="$1" line glob pattern negate kind refusing=0
  _HS_NEGATE=()
  _HS_KIND=()
  _HS_PATTERN=()
  _HS_ALT=()
  _HS_GLOB=()
  [ -f "${list}" ] || return 1
  while IFS= read -r line || [ -n "${line}" ]; do
    case "${line}" in '' | '#'*) continue ;; esac
    read -r glob _ <<< "${line}"
    [ -n "${glob}" ] || continue
    negate=0
    pattern="${glob}"
    case "${pattern}" in '!'*)
      negate=1
      pattern="${pattern#!}"
      ;;
    esac
    # base: the name; path: the whole path; tail: the end of the path; dir and
    # dirtail: the same two for a directory, which matches what is under it.
    case "${pattern}" in
      */)
        pattern="${pattern%/}"
        case "${pattern}" in
          '**/'*) kind=dirtail pattern="${pattern#'**/'}" ;;
          */*) kind=dir ;;
          *) kind=dirtail ;;
        esac
        ;;
      '**/'*) kind=tail pattern="${pattern#'**/'}" ;;
      */*) kind=path ;;
      *) kind=base ;;
    esac
    _HS_NEGATE+=("${negate}")
    _HS_KIND+=("${kind}")
    _HS_PATTERN+=("${pattern}")
    # `a/**/b` also matches `a/b`, as in `.gitignore`: the same pattern with
    # each `/**/` taken down to `/`. Equal to the pattern when it has none.
    _HS_ALT+=("${pattern//\/\*\*\//\/}")
    _HS_GLOB+=("${glob}")
    [ "${negate}" -eq 1 ] || refusing=$((refusing + 1))
  done < "${list}"
  [ "${refusing}" -gt 0 ] || return 2
}

# _hosted_secret_decide <path>: sets HOSTED_SECRET_MATCHED to the refusing glob
# that decides, or to "" when nothing refuses the path or a later `!` line
# re-allows it. Expects nocasematch to be on.
_hosted_secret_decide() {
  local path="$1" base="${1##*/}" i hit secret_dir=0 under_dir=0
  HOSTED_SECRET_MATCHED=""
  case "${path}" in secrets/* | */secrets/*) secret_dir=1 ;; esac
  for i in "${!_HS_KIND[@]}"; do
    # A `!` line can only change a refusal, never one under `secrets/`, and
    # never one below a directory a refusing directory glob matched.
    if [ "${_HS_NEGATE[i]}" -eq 1 ]; then
      if [ -z "${HOSTED_SECRET_MATCHED}" ] || [ "${secret_dir}" -eq 1 ] \
        || [ "${under_dir}" -eq 1 ]; then
        continue
      fi
    fi
    hit=0
    # The pattern is a GLOB here on purpose: it comes from the list, and quoting
    # it would compare literally.
    # shellcheck disable=SC2254
    case "${_HS_KIND[i]}" in
      base) case "${base}" in ${_HS_PATTERN[i]}) hit=1 ;; esac ;;
      path) case "${path}" in ${_HS_PATTERN[i]} | ${_HS_ALT[i]}) hit=1 ;; esac ;;
      tail) case "${path}" in ${_HS_PATTERN[i]} | */${_HS_PATTERN[i]}) hit=1 ;; esac ;;
      dir) case "${path}" in ${_HS_PATTERN[i]}/* | ${_HS_ALT[i]}/*) hit=1 ;; esac ;;
      dirtail) case "${path}" in ${_HS_PATTERN[i]}/* | */${_HS_PATTERN[i]}/*) hit=1 ;; esac ;;
    esac
    [ "${hit}" -eq 1 ] || continue
    if [ "${_HS_NEGATE[i]}" -eq 1 ]; then
      HOSTED_SECRET_MATCHED=""
    else
      HOSTED_SECRET_MATCHED="${_HS_GLOB[i]}"
      case "${_HS_KIND[i]}" in dir | dirtail) under_dir=1 ;; esac
    fi
  done
}

# hosted_secret_match <path>: 0 if the list refuses the repository-relative
# path, with the deciding glob in HOSTED_SECRET_MATCHED; 1 if it does not.
# A global rather than output, because callers run it once per tracked file and
# a command substitution would cost a subshell each time.
hosted_secret_match() {
  local path="$1" status=1 was_on=0 copies dir name suffix stem n=0
  # Not `shopt -p` in a command substitution: that is a subshell per path.
  shopt -q nocasematch && was_on=1
  shopt -s nocasematch
  # The path, then every name it unwraps to as an editor or backup copy, each
  # checked in turn. Each unwrapped name is shorter, so this ends. Stripped by
  # length, not with `%`: `nocasematch` does not reach `${name%.bak}`, and
  # `SERVER.PEM.BAK` must unwrap as `server.pem.bak` does.
  copies=("${path}")
  while [ "${n}" -lt "${#copies[@]}" ]; do
    _hosted_secret_decide "${copies[n]}"
    if [ -n "${HOSTED_SECRET_MATCHED}" ]; then
      status=0
      break
    fi
    case "${copies[n]}" in */*) dir="${copies[n]%/*}/" ;; *) dir="" ;; esac
    name="${copies[n]##*/}"
    for suffix in "${HOSTED_SECRET_BACKUP_SUFFIXES[@]}"; do
      case "${name}" in
        ?*"${suffix}")
          stem="${name:0:$((${#name} - ${#suffix}))}"
          copies+=("${dir}${stem}")
          # vim's swap file for `prod.env` is `.prod.env.swp`.
          case "${suffix}" in .swp | .swo)
            case "${stem}" in .?*) copies+=("${dir}${stem#.}") ;; esac
            ;;
          esac
          ;;
      esac
    done
    # Emacs's autosave of `prod.env` is `#prod.env#`.
    case "${name}" in '#'?*'#')
      stem="${name#?}"
      copies+=("${dir}${stem%?}")
      ;;
    esac
    n=$((n + 1))
  done
  [ "${was_on}" -eq 1 ] || shopt -u nocasematch
  return "${status}"
}
