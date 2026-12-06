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
#   * A glob with no trailing `/` matches a directory as well as a file, and
#     then everything under it (#3761): `id_rsa*` refuses `id_rsa_keys/notes.txt`
#     and `.env.*` refuses `.env.local/x`, as `.gitignore` ignores them. Each
#     directory above a path is decided first, shallowest first, as git does.
#   * A line starting `!` re-allows what an EARLIER line refused, and the last
#     line that matches decides, as in `.gitignore`. So a refusing line placed
#     after a `!` line wins again.
#   * `*` matches anything, `/` included. That is wider than git's `*`.
#     Except in the LAST part of a glob with a `/` in it (#3805), where it
#     stops at `/` as git's does: `apps/instance/deploy/*/secrets*` would
#     otherwise refuse every file under a `secrets-docs/` that a `!` line
#     re-allows. The list loses nothing by it, and the suite holds it so:
#     every such last part either ends in `*`, so a directory it matches is
#     refused first with everything under it, or follows `**/`, which still
#     crosses any number of directories.
#
# So the rule refuses everything the list's lines make `.gitignore` ignore, and
# occasionally more; never less.
#
# Four things are fixed here rather than in the list:
#
#   * Matching ignores case (`nocasematch`), so `.MCP.JSON` and `Server.PEM` are
#     refused. A case-insensitive file system (macOS, Windows) opens either name.
#   * A `!` line never re-allows a path below a directory that is refused
#     (`caddy_data/`, a deploy's `secrets/`, `id_rsa_keys/`): `.gitignore` cannot
#     re-include a file below an ignored directory, and neither can this.
#   * A `!` line never re-allows a path with a `secrets/` directory anywhere in
#     it, whether or not a directory glob names that directory.
#   * An editor or backup copy of a refused name is refused: `.mcp.json.bak`,
#     `server.pem~`, `prod.env.orig`, `prod.env.save`, `.old`, `.rej`, `.tmp`,
#     vim's `.prod.env.swp`, `.swo` and `.swn`, Emacs's `#prod.env#`; and since
#     #3780 `.backup`, `-old`, a file manager's ` copy`, a numbered `.1` (as
#     logrotate writes) or `.~1~` (as `cp --backup=numbered` does), and vim's
#     undo file `.prod.env.un~`. So is a copied directory (`secrets.bak/`,
#     `secrets copy/`, #3761). The copy's name is unwrapped and
#     checked again, as many times as it unwraps (`.mcp.json.bak~`), each form
#     once, and at most HOSTED_SECRET_MAX_COPIES forms: a name with more is
#     refused, because a crafted name could otherwise unwrap for hours (#3761).
#
# Usage:
#   . scripts/hosted-secret-paths.sh
#   hosted_secret_load scripts/hosted-secret-paths.txt   # 0, 1 not found, 2 no glob
#   hosted_secret_match "deploy/id_rsa" && echo "refused by ${HOSTED_SECRET_MATCHED}"

# The suffixes an editor or backup copy of a refused name carries; the name is
# checked again with each taken off (#3738, #3761, #3780). vim's `.swp`, `.swo`,
# `.swn` and `.un~` also take a leading `.` off; Emacs's `#name#` and the
# numbered `.1` and `.~1~` are unwrapped separately. `.gitignore` ignores every
# one of them after the list's section.
HOSTED_SECRET_BACKUP_SUFFIXES=('.bak' '~' '.orig' '.save' '.swp' '.swo' '.swn' '.old' '.rej' '.tmp'
  '.backup' '-old' ' copy' '.un~')

# The most forms one name is unwrapped to. An ordinary copy has two or three.
# Every form is a piece of the name, so even a crafted name has a finite
# number, but it can be thousands; past this many the name is refused (#3761).
HOSTED_SECRET_MAX_COPIES=64

# The most directories a path may be below the root; a deeper path is refused
# without being matched (#3805). Each directory above a path is decided in
# turn, and each `*` of an anchored glob crosses `/`, so the time to match one
# path grows with a power of its depth: 300 directories took half a minute on
# bash 3.2. The deepest tracked path is a dozen directories down.
HOSTED_SECRET_MAX_DEPTH=32

# The longest path, in characters, that is matched; a longer one is refused
# without being matched (#3805). The depth bound alone does not bound the time:
# 32 directories of 4 KB names took over a minute. 4096 is git's own PATH_MAX;
# the longest tracked path is about a hundred characters.
HOSTED_SECRET_MAX_LENGTH=4096

# One entry per list line, in list order: whether it re-allows (1) or refuses
# (0), the kind of match, and the pattern bash's `case` compares.
_HS_NEGATE=()
_HS_KIND=()
_HS_PATTERN=()
_HS_ALT=()
_HS_GLOB=()
# The deepest directory the last hosted_secret_match found clean, with every
# directory above it: the next path under it starts below it. `git ls-files` is
# sorted, so most paths share it, and REL003 reads every tracked path.
_HS_CLEAN_DIR=""
HOSTED_SECRET_MATCHED=""

# hosted_secret_load <list>: read the list. Returns 1 if it is not there and 2
# if it names no refusing glob (only comments, or only `!` lines), so a caller
# can fail closed on either: an empty list would pass over everything.
hosted_secret_load() {
  local list="$1" line glob pattern negate kind last refusing=0
  _HS_NEGATE=()
  _HS_KIND=()
  _HS_PATTERN=()
  _HS_ALT=()
  _HS_GLOB=()
  _HS_CLEAN_DIR=""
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
    # The last part of an anchored glob: each `*` in it stops at `/` (#3805),
    # as an extglob `*([!/])`, which hosted_secret_match turns on.
    case "${kind}" in path | dir)
      last="${pattern##*/}"
      pattern="${pattern%/*}/${last//\*/*([!/])}"
      ;;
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

# _hosted_secret_decide <path> <is a directory>: sets HOSTED_SECRET_MATCHED to
# the refusing glob that decides, or to "" when nothing refuses the path or a
# later `!` line re-allows it. A directory glob (`caddy_data/`) matches only a
# directory; every other glob matches either. Expects nocasematch to be on.
_hosted_secret_decide() {
  local path="$1" is_dir="$2" base="${1##*/}" i hit secret_dir=0
  HOSTED_SECRET_MATCHED=""
  case "${path}" in secrets/* | */secrets/*) secret_dir=1 ;; esac
  for i in "${!_HS_KIND[@]}"; do
    # A `!` line can only change a refusal, and never one under `secrets/`.
    if [ "${_HS_NEGATE[i]}" -eq 1 ]; then
      if [ -z "${HOSTED_SECRET_MATCHED}" ] || [ "${secret_dir}" -eq 1 ]; then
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
      dir)
        [ "${is_dir}" -eq 1 ] || continue
        case "${path}" in ${_HS_PATTERN[i]} | ${_HS_ALT[i]}) hit=1 ;; esac
        ;;
      dirtail)
        [ "${is_dir}" -eq 1 ] || continue
        case "${path}" in ${_HS_PATTERN[i]} | */${_HS_PATTERN[i]}) hit=1 ;; esac
        ;;
    esac
    [ "${hit}" -eq 1 ] || continue
    if [ "${_HS_NEGATE[i]}" -eq 1 ]; then
      HOSTED_SECRET_MATCHED=""
    else
      HOSTED_SECRET_MATCHED="${_HS_GLOB[i]}"
    fi
  done
}

# _hosted_secret_unwrap <path> <is a directory>: 0, with the deciding glob in
# HOSTED_SECRET_MATCHED, if the list refuses the path or any editor or backup
# copy form of its last component; 1 if none is refused. Each form is checked
# once (`seen`, `/`-separated: a name holds no `/`), and past
# HOSTED_SECRET_MAX_COPIES forms the path is refused rather than unwrapped
# further (#3761). Expects nocasematch to be on.
_hosted_secret_unwrap() {
  local is_dir="$2" dir="" copies seen name suffix stem number form forms n=0
  case "$1" in */*) dir="${1%/*}/" ;; esac
  copies=("${1##*/}")
  seen="/${copies[0]}/"
  while [ "${n}" -lt "${#copies[@]}" ]; do
    if [ "${n}" -ge "${HOSTED_SECRET_MAX_COPIES}" ]; then
      HOSTED_SECRET_MATCHED="more than ${HOSTED_SECRET_MAX_COPIES} editor or backup copy forms (#3761)"
      return 0
    fi
    name="${copies[n]}"
    _hosted_secret_decide "${dir}${name}" "${is_dir}"
    [ -z "${HOSTED_SECRET_MATCHED}" ] || return 0
    # Each unwrapped form is shorter, so this ends. Stripped by length, not
    # with `%`: `nocasematch` does not reach `${name%.bak}`, and
    # `SERVER.PEM.BAK` must unwrap as `server.pem.bak` does.
    for suffix in "${HOSTED_SECRET_BACKUP_SUFFIXES[@]}"; do
      case "${name}" in
        ?*"${suffix}")
          stem="${name:0:$((${#name} - ${#suffix}))}"
          forms=("${stem}")
          # vim's swap file for `prod.env` is `.prod.env.swp`, its undo file
          # `.prod.env.un~`.
          case "${suffix}" in .swp | .swo | .swn | .un~)
            case "${stem}" in .?*) forms+=("${stem#.}") ;; esac
            ;;
          esac
          for form in "${forms[@]}"; do
            case "${seen}" in *"/${form}/"*) ;; *)
              copies+=("${form}")
              seen="${seen}${form}/"
              ;;
            esac
          done
          ;;
      esac
    done
    # Emacs's autosave of `prod.env` is `#prod.env#`, and a numbered copy
    # `prod.env.1` (logrotate) or `prod.env.~1~` (`cp --backup=numbered`), any
    # number of digits (#3780). The `.~N~` form is tested first: `a.1x.~1~`
    # would otherwise read as `.N` with `1x.~1~` for its number.
    form=""
    case "${name}" in
      '#'?*'#')
        stem="${name#?}"
        form="${stem%?}"
        ;;
      ?*'.~'[0-9]*'~')
        stem="${name%'~'}"
        number="${stem##*.~}"
        case "${number}" in *[!0-9]*) ;; *) form="${stem%.~*}" ;; esac
        ;;
      ?*.[0-9]*)
        number="${name##*.}"
        case "${number}" in '' | *[!0-9]*) ;; *) form="${name%.*}" ;; esac
        ;;
    esac
    if [ -n "${form}" ]; then
      case "${seen}" in *"/${form}/"*) ;; *)
        copies+=("${form}")
        seen="${seen}${form}/"
        ;;
      esac
    fi
    n=$((n + 1))
  done
  return 1
}

# hosted_secret_match <path>: 0 if the list refuses the repository-relative
# path, with the deciding glob in HOSTED_SECRET_MATCHED; 1 if it does not.
# A global rather than output, because callers run it once per tracked file and
# a command substitution would cost a subshell each time.
#
# Each directory above the path is decided first, shallowest first, as the
# directory it is: one that is refused refuses everything under it, and no `!`
# line can re-allow a path below it, as `.gitignore` cannot re-include a file
# below an ignored directory (#3761). Then the path itself, as a file.
# A path more than HOSTED_SECRET_MAX_DEPTH directories deep, or longer than
# HOSTED_SECRET_MAX_LENGTH characters, is refused as it is, rather than matched
# for minutes (#3805).
hosted_secret_match() {
  local path="$1" status=1 was_on=0 ext_was_on=0 dir="" rest="$1" depth=0
  if [ "${#path}" -gt "${HOSTED_SECRET_MAX_LENGTH}" ]; then
    HOSTED_SECRET_MATCHED="longer than ${HOSTED_SECRET_MAX_LENGTH} characters (#3805)"
    return 0
  fi
  # Counted a directory at a time and no further than the bound: a
  # `${path//[!\/]/}` over the whole path takes minutes on bash 3.2 for a long
  # one, which is what the bound is for.
  while [ "${depth}" -le "${HOSTED_SECRET_MAX_DEPTH}" ]; do
    case "${rest}" in */*) ;; *) break ;; esac
    rest="${rest#*/}"
    depth=$((depth + 1))
  done
  if [ "${depth}" -gt "${HOSTED_SECRET_MAX_DEPTH}" ]; then
    HOSTED_SECRET_MATCHED="more than ${HOSTED_SECRET_MAX_DEPTH} directories deep (#3805)"
    return 0
  fi
  rest="${path}"
  # Not `shopt -p` in a command substitution: that is a subshell per path.
  shopt -q nocasematch && was_on=1
  shopt -q extglob && ext_was_on=1
  # extglob for the `*([!/])` hosted_secret_load writes (#3805).
  shopt -s nocasematch extglob
  # Start below the directory the last path left clean, when this one is in it.
  if [ -n "${_HS_CLEAN_DIR}" ] && [ "${path:0:$((${#_HS_CLEAN_DIR} + 1))}" = "${_HS_CLEAN_DIR}/" ]; then
    dir="${_HS_CLEAN_DIR}"
    rest="${path:$((${#dir} + 1))}"
  fi
  while :; do
    case "${rest}" in */*) ;; *) break ;; esac
    dir="${dir:+${dir}/}${rest%%/*}"
    rest="${rest#*/}"
    if _hosted_secret_unwrap "${dir}" 1; then
      status=0
      break
    fi
  done
  if [ "${status}" -ne 0 ]; then
    _HS_CLEAN_DIR="${dir}"
    _hosted_secret_unwrap "${path}" 0 && status=0
  fi
  [ "${was_on}" -eq 1 ] || shopt -u nocasematch
  [ "${ext_was_on}" -eq 1 ] || shopt -u extglob
  return "${status}"
}
