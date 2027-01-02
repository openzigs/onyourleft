#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# The secrets rotation table in docs/self-hosting/vps-runbooks.md names every
# secret file the VPS deploy reads (#3733).
#
# The list is DERIVED, never written down here: from every file in this folder
# and its subfolders but the suites (every path into a folder whose name says
# secret, named directly or through a variable or function that holds the
# folder; every /run/secrets/ path, and every path into another volume target,
# mapped back to the folder a compose file mounts there or the file a
# top-level `secrets:` entry names; every path into /etc/onyourleft/; and the
# file lists a script loops over), and from the instance's own secrets folder
# as apps/instance/src names its files: every `*_FILES` map's values, every
# constant or class field named `*_FILE`, `*_FILE_NAME`, `*_FILENAME`,
# `*_FILEPATH` or `*_PATH`, and every `join`, template or `+` of the secrets
# folder, or an alias of it, with literals or names given one (#3883, #3889,
# #3894). Names are read whole, in characters wider than the deploy uses, and
# what cannot be read comes out under a sentinel (`unmapped:`, `collision:`,
# `dynamic:`, `unparsed:`) that no row matches: so does any line, not a
# comment, that still names secret beside a path operation once every reader
# has had it. A secret a later change adds to any of them, and forgets to put
# in the table, is red here; so is a row for a file nothing reads any more.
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
#   secrets.ntfy-url.XXXXXX/ntfy-url  alerting.sh's copy in flight, renamed onto secrets/ntfy-url
NOT_SECRET_PATHS='secrets-alloy/.metrics-token.new secrets.ntfy-url.XXXXXX/ntfy-url'

# Routes in apps/instance/src whose path names secrets and that are no file,
# each with why. The catch-all below reads past them.
#   /setup/secrets  the setup page that shows the emergency kit (setup/setup.ts)
NOT_SECRET_ROUTES='/setup/secrets'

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

# What follows a path's name and would make it a longer name (#3894): a
# closing quote, a colon or a comma with a name character straight after it,
# as `"secrets/metrics-token"_v2` or `secrets/metrics-token:old` do. A path
# read short of that is never cut onto a row: it comes out as `unparsed:`.
TAIL="[\"'\`:,]+[\$${N}]+"

# absolute <text> <targets> <mounts> <secrets>: every /run/secrets/ path in the
# text, mapped back through the compose files' volumes (<mounts>: "<name>
# <folder>") and top-level `secrets:` entries (<secrets>: "<name> <file>");
# every path into a volume's other targets (<targets>: "<target> <folder>", as
# a mount to /etc/relay); and every /etc/onyourleft/ path. A mount name nothing
# maps comes out as `unmapped:`, one mapped to two places as `collision:`, and
# anything else unreadable as `unparsed:`, `/run/secrets-new/` among them.
absolute() {
  local text="$1" targets="$2" mounts="$3" secrets="$4" rest mount file places target folder tail pattern
  while IFS= read -r rest; do
    rest="${rest#/run/secrets}"
    tail="$(grep -oE "${TAIL}\$" <<< "${rest}" || true)"
    rest="${rest%"${tail}"}"
    while [[ "${rest}" == *. ]]; do rest="${rest%.}"; done
    [ -n "${rest}" ] || continue
    if [[ "${rest}" != /* ]]; then
      # Another folder beside /run/secrets: read only through a volume's target.
      awk -v p="/run/secrets${rest}" 'index(p "/", $1 "/") == 1 { found = 1 } END { exit !found }' "${targets}" ||
        printf 'unparsed:/run/secrets%s%s\n' "${rest}" "${tail}"
      continue
    fi
    rest="${rest#/}"
    [ -n "${rest}" ] || continue
    mount="${rest%%/*}"
    file=""
    [ "${mount}" = "${rest}" ] || file="${rest#*/}"
    if ! [[ "${mount}" =~ ^[${N}]+$ ]]; then
      printf 'unparsed:/run/secrets/%s\n' "${rest}"
      continue
    fi
    if [ -n "${tail}" ] && [ -n "${file}" ]; then
      printf 'unparsed:/run/secrets/%s%s\n' "${rest}" "${tail}"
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
  done < <(grep -oE "/run/secrets${T}*(${TAIL})?" <<< "${text}" || true)
  while IFS=' ' read -r target folder; do
    [[ "${target}" != /run/secrets/* ]] || [[ "${target#/run/secrets/}" == */* ]] || continue
    pattern="${target//./[.]}"
    while IFS= read -r rest; do
      rest="${rest#"${target}"}"
      rest="${rest#/}"
      tail="$(grep -oE "${TAIL}\$" <<< "${rest}" || true)"
      rest="${rest%"${tail}"}"
      if [ -n "${tail}" ] && [ -n "${rest}" ]; then
        printf 'unparsed:%s/%s%s\n' "${target}" "${rest}" "${tail}"
      else
        entry "${folder}" "${rest}" "${text}"
      fi
    done < <(grep -oE "${pattern}(/${T}*)?(${TAIL})?" <<< "${text}" || true)
  done < "${targets}"
  while IFS= read -r rest; do
    rest="${rest#/etc/onyourleft}"
    tail="$(grep -oE "${TAIL}\$" <<< "${rest}" || true)"
    rest="${rest%"${tail}"}"
    while [[ "${rest}" == *. ]]; do rest="${rest%.}"; done
    if [[ "${rest}" == /* ]]; then
      rest="${rest#/}"
      [ -n "${rest}" ] || continue
      if [[ "${rest}" =~ ^[${N}]+$ ]] && [ -z "${tail}" ]; then
        printf '/etc/onyourleft/%s\n' "${rest}"
      else
        printf 'unparsed:/etc/onyourleft/%s%s\n' "${rest}" "${tail}"
      fi
    elif [ -n "${rest}" ]; then
      printf 'unparsed:/etc/onyourleft%s%s\n' "${rest}" "${tail}"
    fi
  done < <(grep -oE "/etc/onyourleft${T}*(${TAIL})?" <<< "${text}" || true)
}

# The deploy file reader (#3894), in awk: one record a line, `P|<folder>|<path
# in it>|<what cut it short>` for a path into a secrets folder, or `U|<line>`
# for a sentinel. It reads, in the file given:
#   - every literal path into a folder whose name says secret (`secrets/`,
#     `secrets-r2/`, `secrets_new/`, `secrets.d/`, `relay-secrets/`);
#   - every path through a variable that holds one, followed through a second
#     hop (`Y="${X}"`), a default (`${Y:-…/secrets-new}`), `$(dirname …)`,
#     `$(cd … && pwd)`, a function whose body names one (`$(secrets_source)`),
#     a /run/secrets/ or other volume target (`/etc/relay`) and
#     /etc/onyourleft; a shell function's own assignments hold inside it only,
#     as check.sh's `source` holds a different folder in each function; a
#     variable holding two folders gives `collision:`;
#   - `<variable> + "/<file>"`, as deploy.sh's JavaScript reads the
#     instance's folder through OYL_INSTANCE_SECRETS_DIR, which a compose
#     file's environment sets (`env`: "<name> <value>");
#   - a `cd` into a secrets folder, which gives `dynamic:cd …` but for
#     `$(cd <folder> && pwd)`, which only names it.
# Then any line, not a comment, still naming secret beside a path operation
# (a `/`, `+ "/`, `join(`, `dirname`, `cd`) once everything above is blanked
# out of it gives `unparsed:<file>: <line>`.
# shellcheck disable=SC2016 # an awk program, in single quotes on purpose
VPS_AWK='
# own <text>: a copy of its own, made before sub() or gsub() changes it in
# place: gawk 5.2 frees a string twice when one shared with an array element
# or another variable is changed in place.
function own(s) { return sprintf("%s", s) }
function spaces(n,   s) { s = ""; while (n-- > 0) s = s " "; return s }
function blank(str, at, len) { return substr(str, 1, at - 1) spaces(len) substr(str, at + len) }
function addf(set, f) {
  if (f == "" || index("\n" set, "\n" f "\n")) return set
  return set f "\n"
}
function merge(out, set,   n, a, i) {
  n = split(set, a, "\n")
  for (i = 1; i <= n; i++) out = addf(out, a[i])
  return out
}
function count(set,   a) { return set == "" ? 0 : split(set, a, "\n") - 1 }
function sameset(a, b) { return count(a) == count(b) && merge(a, b) == a }
function lookup(sc, nm) {
  if ((sc SUBSEP nm) in isdef) return own(fold[sc, nm])
  if (("" SUBSEP nm) in isdef) return own(fold["", nm])
  return ""
}
function trim(s) { s = own(s); gsub(/^[[:blank:]]+|[[:blank:]]+$/, "", s); gsub(/[[:blank:]]+/, " ", s); return s }
# file <text> <at>: whether a file name runs on from <at>, so that what
# came before it is the folder a file is in, not the folder a variable holds.
function file(str, at) { return !dn && substr(str, at, 1) == "/" && substr(str, at + 1, 1) ~ /[A-Za-z0-9_.$-]/ }
# folders <text> <scope>: the secrets folders a value, or a function body,
# names: a folder at the end of a path, or any folder through `dirname`.
function folders(v, sc,    out, w, p, t, i, c, nm, dn0) {
  out = ""; dn0 = dn; dn = (v ~ /dirname/)
  w = own(v)
  gsub(/\/run\/secrets/, "@@@@@@@@@@@@", w)
  if (match(w, /^["\047]?[A-Za-z0-9_.-]*[Ss][Ee][Cc][Rr][Ee][Tt][A-Za-z0-9_.-]*/) && !file(w, RSTART + RLENGTH)) {
    t = own(substr(w, RSTART, RLENGTH)); sub(/^["\047]/, "", t); out = addf(out, t)
  }
  p = w
  while (match(p, /\/[A-Za-z0-9_.-]*[Ss][Ee][Cc][Rr][Ee][Tt][A-Za-z0-9_.-]*/)) {
    if (!file(p, RSTART + RLENGTH)) out = addf(out, substr(p, RSTART + 1, RLENGTH - 1))
    p = substr(p, RSTART + RLENGTH)
  }
  p = v
  while ((i = index(p, "/etc/onyourleft")) > 0) {
    if (substr(p, i + 15, 1) !~ /[A-Za-z0-9_.-]/ && !file(p, i + 15)) out = addf(out, "/etc/onyourleft")
    p = substr(p, i + 15)
  }
  for (t in mt) {
    p = v
    while ((i = index(p, t)) > 0) {
      c = substr(p, i + length(t), 1)
      if (c !~ /[A-Za-z0-9_.-]/ && !file(p, i + length(t))) { out = addf(out, mt[t]); break }
      p = substr(p, i + length(t))
    }
  }
  p = v
  while (match(p, /\/run\/secrets\/[A-Za-z0-9_.-]+/)) {
    t = substr(p, RSTART, RLENGTH)
    if (!(t in mt) && !file(p, RSTART + RLENGTH)) out = addf(out, "unmapped:" t)
    p = substr(p, RSTART + RLENGTH)
  }
  p = v
  while (match(p, /\$\{?[A-Za-z_][A-Za-z0-9_]*/)) {
    nm = own(substr(p, RSTART, RLENGTH)); sub(/^\$\{?/, "", nm)
    out = merge(out, lookup(sc, nm)); p = substr(p, RSTART + RLENGTH)
  }
  p = v
  while (match(p, /\$\([[:blank:]]*[A-Za-z_][A-Za-z0-9_]*/)) {
    nm = own(substr(p, RSTART, RLENGTH)); sub(/^\$\([[:blank:]]*/, "", nm)
    if (nm in ffold) out = merge(out, ffold[nm])
    p = substr(p, RSTART + RLENGTH)
  }
  dn = dn0
  return out
}
# path <line> <at> <folder> <glue>: the path that runs on from <at>, just past
# the folder: after a "/", or straight on when <glue> (a variable holding the
# folder with its slash). Prints its record; answers how much it read.
function path(str, at, folder, glue,   rest, r, used, after, tail) {
  rest = substr(str, at); used = 0; r = ""
  if (substr(rest, 1, 1) == "/") { rest = substr(rest, 2); used = 1; glue = 1 }
  if (glue && rest ~ /^[A-Za-z0-9_.$-]/ && match(rest, "^" T "*")) { r = substr(rest, 1, RLENGTH); used += RLENGTH }
  after = substr(str, at + used); tail = ""
  if (r != "" && match(after, "^" TAIL)) tail = substr(after, 1, RLENGTH)
  if (r == "" && match(after, "^[\"\047`]+/?[A-Za-z0-9_.$-]+")) tail = substr(after, 1, RLENGTH)
  if (tail != "") print "U|unparsed:" folder (r == "" ? "" : "/" r) tail
  else if (r != "") print "P|" folder "|" r "|"
  return used + length(tail)
}
BEGIN {
  while ((getline l < mounts) > 0) {
    split(l, a, " ")
    if ((a[1] in mt) && mt[a[1]] != a[2]) mt[a[1]] = "collision:" a[1]; else mt[a[1]] = a[2]
  }
  while ((getline l < env) > 0) {
    nm = own(l); sub(/ .*/, "", nm); v = own(l); sub(/^[^ ]* ?/, "", v)
    def["", nm] = def["", nm] v "\n"; isdef["", nm] = 1
  }
  sc = ""
}
{
  if (sub(/\\$/, "")) { held = held $0 " "; next }
  $0 = held $0; held = ""
  n++; line[n] = $0; opened = 0
  if (sc == "" && match($0, /^(function[[:blank:]]+)?[A-Za-z_][A-Za-z0-9_]*[[:blank:]]*\(\)[[:blank:]]*\{/)) {
    sc = own(substr($0, 1, RLENGTH)); sub(/^function[[:blank:]]+/, "", sc); sub(/[[:blank:]]*\(.*$/, "", sc)
    opened = 1; fnbody[sc] = ""
  }
  lsc[n] = sc
  if (sc != "") fnbody[sc] = fnbody[sc] "\n" $0
  if (match($0, /^[[:blank:]]*(((local|readonly|export|declare)[[:blank:]]+)(-[A-Za-z]+[[:blank:]]+)*)*[A-Za-z_][A-Za-z0-9_]*\+?=/)) {
    nm = own(substr($0, RSTART, RLENGTH)); sub(/\+?=$/, "", nm); sub(/^.*[[:blank:]]/, "", nm)
    v = own(substr($0, RSTART + RLENGTH)); sub(/[[:blank:]]+#.*$/, "", v)
    def[sc, nm] = def[sc, nm] v "\n"; isdef[sc, nm] = 1
  }
  if (sc != "" && ($0 ~ /^\}/ || (opened && $0 ~ /\}[[:blank:]]*$/))) sc = ""
}
END {
  for (iter = 0; iter < 12; iter++) {
    changed = 0
    for (k in def) {
      split(k, ks, SUBSEP); f = folders(def[k], ks[1])
      if (!(k in fold) || !sameset(f, fold[k])) { fold[k] = f; changed = 1 }
    }
    for (fn in fnbody) {
      f = folders(fnbody[fn], fn)
      if (!(fn in ffold) || !sameset(f, ffold[fn])) { ffold[fn] = f; changed = 1 }
    }
    if (!changed) break
  }
  for (i = 1; i <= n; i++) {
    L = line[i]; sc = lsc[i]; m = L
    w = own(L); gsub(/\/run\/secrets/, "@@@@@@@@@@@@", w)
    # A literal path into a folder whose name says secret.
    p = w; off = 0
    while (match(p, /[A-Za-z0-9_.-]*[Ss][Ee][Cc][Rr][Ee][Tt][A-Za-z0-9_.-]*/)) {
      s = off + RSTART; len = RLENGTH; adv = RSTART + RLENGTH
      t = substr(w, s, len); prev = (s > 1 ? substr(w, s - 1, 1) : ""); nx = substr(w, s + len, 1)
      if (prev != "$" && prev != "{" && (prev == "/" || nx == "/")) {
        used = path(w, s + len, t, 0)
        m = blank(m, s, len + used); adv += used
      }
      p = substr(p, adv); off += adv - 1
    }
    # A path through a variable, or a function, that holds a folder.
    p = L; off = 0
    while (match(p, /\$\{[A-Za-z_][A-Za-z0-9_]*\}|\$[A-Za-z_][A-Za-z0-9_]*|\$\([[:blank:]]*[A-Za-z_][A-Za-z0-9_]*[[:blank:]]*\)/)) {
      s = off + RSTART; len = RLENGTH; adv = RSTART + RLENGTH
      t = own(substr(L, s, len)); nm = own(t)
      if (t ~ /^\$\(/) { gsub(/^\$\([[:blank:]]*|[[:blank:]]*\)$/, "", nm); f = ""; if (nm in ffold) f = own(ffold[nm]) }
      else { gsub(/^\$\{?|\}$/, "", nm); f = lookup(sc, nm) }
      if (f != "") {
        if (count(f) > 1) {
          used = 0
          if (match(substr(L, s + len), "^/" T "+")) { used = RLENGTH; print "U|collision:" t substr(L, s + len, used) }
        } else {
          f = substr(f, 1, length(f) - 1)
          used = path(L, s + len, f, t !~ /^\$[A-Za-z_]/)
        }
        m = blank(m, s, len + used); adv += used
      }
      p = substr(p, adv); off += adv - 1
    }
    # <variable> + "/<file>", as JavaScript in a deploy script builds a path.
    p = L; off = 0
    while (match(p, /[A-Za-z_][A-Za-z0-9_.]*(\?\.[A-Za-z]+\(\))?[[:blank:]]*\+[[:blank:]]*["\047`]\//)) {
      s = off + RSTART; len = RLENGTH; adv = RSTART + RLENGTH
      t = own(substr(L, s, len)); nm = own(t); sub(/(\?\.[A-Za-z]+\(\))?[[:blank:]]*\+.*$/, "", nm); sub(/^.*\./, "", nm)
      q = substr(t, length(t) - 1, 1); f = lookup(sc, nm)
      if (f != "" || tolower(nm) ~ /secret/) {
        rest = substr(L, s + len); used = 0
        if (match(rest, /^[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)*/) && substr(rest, RLENGTH + 1, 1) == q && substr(rest, RLENGTH + 2) !~ /^[[:blank:]]*\+/ && f != "" && count(f) == 1) {
          f = substr(f, 1, length(f) - 1); print "P|" f "|" substr(rest, 1, RLENGTH) "|"; used = RLENGTH + 1
        } else print "U|unparsed:" trim(t rest)
        m = blank(m, s, len + used); adv += used
      }
      p = substr(p, adv); off += adv - 1
    }
    # A cd into a secrets folder: the files read after it are not followed.
    p = L; off = 0
    while (match(p, /(^|[^A-Za-z0-9_])(cd|pushd)[[:blank:]]+[^;&|)]*/)) {
      s = off + RSTART; len = RLENGTH; adv = RSTART + RLENGTH
      t = own(substr(L, s, len)); sub(/^[^A-Za-z]*(cd|pushd)[[:blank:]]+/, "", t)
      if (tolower(t) ~ /secret/ || folders(t, sc) != "") {
        if (L !~ /\$\([[:blank:]]*cd[[:blank:]]+[^;&|)]*&&[[:blank:]]*pwd( -P)?[[:blank:]]*\)/) print "U|dynamic:cd " trim(t)
        m = blank(m, s, len)
      }
      p = substr(p, adv); off += adv - 1
    }
    # What absolute() reads.
    pats = "/run/secrets" SUBSEP "/etc/onyourleft"
    for (k in mt) pats = pats SUBSEP k
    np = split(pats, pa, SUBSEP)
    for (j = 1; j <= np; j++) {
      p = m; off = 0
      while ((s = index(p, pa[j])) > 0) {
        len = length(pa[j])
        if (match(substr(p, s + len), "^" T "*")) len += RLENGTH
        m = blank(m, off + s, len); p = substr(p, s + len); off += s + len - 1
      }
    }
    # Anything left that names secret beside a path operation.
    if (L !~ /^[[:blank:]]*(#|\/\/)/) {
      lc = tolower(m)
      if (lc ~ /secret[a-z0-9_.-]*(\(\))?\}?\// || lc ~ /\/[a-z0-9_.-]*secret/ || lc ~ /secret[a-z0-9_.$?]*(\(\))?[[:blank:]]*\+[[:blank:]]*["\047`]/ || lc ~ /(join|resolve|dirname|basename|readfile[a-z]*)[[:blank:]]*\([^)]*secret/ || lc ~ /(^|[^a-z0-9_])(cd|pushd)[[:blank:]][^;&|]*secret/)
        print "U|unparsed:" rel ": " trim(L)
    }
  }
}'

# The instance's own reader (#3894), in awk over every src/ file given twice:
# the first pass learns each name given a lone literal (`RELAY_KEY_NAME =
# 'relay-key'`, `relayKeyName = …`) and each file's aliases of the secrets
# folder (`const dir = secretsDirectory`); the second reads, one a line:
#   - every `*_FILES` map's values (SECRET_FILES and any second one);
#   - every constant or class field (with any modifiers, none, or `#`) named
#     `*_FILE`, `*_FILE_NAME`, `*_FILENAME`, `*_FILEPATH` or `*_PATH`, whose
#     value is one literal and nothing after it; a `*_PATH` that starts with
#     `/` is a route unless it names secret;
#   - every `join(`/`resolve(` whose first argument names secret or is an
#     alias, even wrapped across lines, `join(secretsDirectory(), …)` too, its
#     other arguments literals or names given one;
#   - every `${<secrets folder>}/<file>` template and `<folder> + '/<file>'`.
# What it cannot read whole comes out as `unparsed:`, and so does any line,
# not a comment or an import, still naming secret beside a path operation.
# shellcheck disable=SC2016 # an awk program, in single quotes on purpose
SRC_AWK='
# own <text>: a copy of its own, made before sub() or gsub() changes it in
# place: gawk 5.2 frees a string twice when one shared with an array element
# or another variable is changed in place.
function own(s) { return sprintf("%s", s) }
function trimv(s) { s = own(s); gsub(/^[[:blank:]]+|[[:blank:]]+$/, "", s); return s }
function litval(r) {
  r = own(trimv(r))
  if (!sub(/;[[:blank:]]*(\/\/.*)?$/, "", r)) sub(/,[[:blank:]]*$/, "", r)
  r = own(trimv(r)); sub(/[[:blank:]]+as[[:blank:]]+const$/, "", r)
  if (r ~ /^\047[^\047]*\047$/ || r ~ /^"[^"]*"$/ || r ~ /^`[^`$]*`$/) return substr(r, 2, length(r) - 2)
  return "\001"
}
function notsecret(nm) { return index(" " skip " ", " " nm " ") > 0 }
function secretish(e, f,   x) {
  x = own(e); sub(/(\?\.|\.)trim\(\)$/, "", x); sub(/\(\)$/, "", x); sub(/[!?]+$/, "", x)
  if (tolower(x) ~ /secret/) return 1
  return ((f SUBSEP x) in alias)
}
function declared(l) {
  return match(l, /^[[:blank:]]*((export|declare|public|private|protected|static|readonly|override|abstract|const|let|var)[[:blank:]]+)*#?[A-Za-z_$][A-Za-z0-9_$]*[[:blank:]]*[?!]?[[:blank:]]*(:[^=]*)?=([^=>]|$)/)
}
function nameof(l,   nm) {
  nm = own(substr(l, RSTART, RLENGTH)); sub(/[[:blank:]]*[?!]?[[:blank:]]*(:[^=]*)?=.?$/, "", nm)
  sub(/^.*[[:blank:]]/, "", nm); sub(/^#/, "", nm); return nm
}
# consumed <line> <file>: whether a reader below reads this line.
function consumed(l, f,   p, e) {
  if (index(l, "/run/secrets") || index(l, "/etc/onyourleft")) return 1
  p = l
  while (match(p, /(join|resolve)\([[:blank:]]*[A-Za-z_$#][A-Za-z0-9_$#.?!]*(\(\))?/)) {
    e = own(substr(p, RSTART, RLENGTH)); sub(/^(join|resolve)\([[:blank:]]*/, "", e)
    if (secretish(e, f)) return 1
    p = substr(p, RSTART + RLENGTH)
  }
  if (match(l, /\$\{[[:blank:]]*[A-Za-z_$#][A-Za-z0-9_$#.?!]*(\(\))?[[:blank:]]*\}\//)) {
    e = substr(l, RSTART + 2, RLENGTH - 4); if (secretish(trimv(e), f)) return 1
  }
  if (match(l, /[A-Za-z_$#][A-Za-z0-9_$#.?!]*(\(\))?[[:blank:]]*\+[[:blank:]]*["\047`]\//)) {
    e = own(substr(l, RSTART, RLENGTH)); sub(/[[:blank:]]*\+.*$/, "", e); if (secretish(e, f)) return 1
  }
  return 0
}
FNR == 1 {
  pass = (FILENAME in seen) ? 2 : 1; seen[FILENAME] = 1
  rel = FILENAME; if (index(rel, root "/") == 1) rel = "src/" substr(rel, length(root) + 2); inmap = ""
}
pass == 1 {
  if (declared($0)) {
    nm = nameof($0); rhs = substr($0, RSTART + RLENGTH - 1)
    if (substr($0, RSTART + RLENGTH - 1, 1) == "=") rhs = substr(rhs, 2)
    v = litval(rhs)
    if (v != "\001") { if ((nm in lit) && lit[nm] != v) lit[nm] = "\001"; else lit[nm] = v }
    if ($0 ~ /^[[:blank:]]*(export[[:blank:]]+)?(const|let|var)[[:blank:]]/ && match(rhs, /^[[:blank:]]*[A-Za-z0-9_$.?!()[:blank:]]*/) && tolower(substr(rhs, 1, RLENGTH)) ~ /secret/)
      alias[FILENAME, nm] = 1
  }
  l = own($0)
  if (l ~ /^[[:blank:]]*(\/\/|\*|\/\*)/) l = ""
  sub(/[[:blank:]]\/\/.*$/, "", l)
  flat[FILENAME] = flat[FILENAME] " " trimv(l)
  next
}
{
  if (inmap != "") {
    if ($0 ~ /^[[:blank:]]*\}/) inmap = ""
    else if ($0 ~ /^[[:blank:]]*[A-Za-z0-9_]+:[[:blank:]]*\047[^\047]*\047,?[[:blank:]]*$/) { v = own($0); sub(/^[^\047]*\047/, "", v); sub(/\047.*$/, "", v); print "secrets/" v }
    else if ($0 !~ /^[[:blank:]]*(\/\/.*)?$/) print "unparsed:" inmap
    next
  }
  if (match($0, /^[[:blank:]]*((export|declare|public|private|protected|static|readonly|override|const|let|var)[[:blank:]]+)*#?[A-Z][A-Z0-9_]*_FILES[[:blank:]]*(:[^=]*)?=/)) {
    nm = nameof($0)
    if (!notsecret(nm)) { if ($0 ~ /=[[:blank:]]*\{[[:blank:]]*$/) inmap = nm; else print "unparsed:" nm }
    next
  }
  if (declared($0) && $0 ~ /^[[:blank:]]*((export|declare|public|private|protected|static|readonly|override|abstract|const|let|var)[[:blank:]]+)*#?[A-Z][A-Z0-9_]*_(FILE|FILE_NAME|FILENAME|FILEPATH|PATH)[[:blank:]]*[?!]?[[:blank:]]*(:[^=]*)?=/) {
    nm = nameof($0)
    if (!notsecret(nm)) {
      rhs = substr($0, index($0, "=") + 1); v = litval(rhs)
      if (v == "\001") { if (rhs !~ /^[[:blank:]]*\//) print "unparsed:" nm }
      else if (nm ~ /_PATH$/ && v ~ /^\//) {
        if (tolower(v) ~ /secret/ && v !~ /^\/run\/secrets\// && v !~ /^\/etc\/onyourleft\//) print "unparsed:" nm
      } else print "secrets/" v
    }
    next
  }
  if ($0 !~ /^[[:blank:]]*(\/\/|\*|\/\*)/ && $0 !~ /(^|[^A-Za-z0-9_])(import|from)[[:blank:]]*[("\047]/) {
    lc = $0; nr = split(routes, ra, " ")
    for (k = 1; k <= nr; k++) while ((i = index(lc, ra[k])) > 0) lc = substr(lc, 1, i - 1) substr(lc, i + length(ra[k]))
    lc = tolower(lc)
    if ((lc ~ /(join|resolve|readfile[a-z]*)\([^)]*secret/ || lc ~ /secret[a-z0-9_$.?!]*(\(\))?[[:blank:]]*\}\// || lc ~ /secret[a-z0-9_$.?!]*(\(\))?[[:blank:]]*\+[[:blank:]]*["\047`]/ || lc ~ /["\047`][^"\047`]*\/[a-z0-9_.-]*secret/) && !consumed($0, FILENAME))
      print "unparsed:" rel ": " trimv($0)
  }
}
END {
  for (f in flat) {
    p = flat[f]
    while (match(p, /(^|[^A-Za-z0-9_$])(join|resolve)\([[:blank:]]*/)) {
      p = substr(p, RSTART + RLENGTH)
      if (!match(p, /^[A-Za-z_$#][A-Za-z0-9_$#.?!]*(\(\))?/)) continue
      a1 = substr(p, 1, RLENGTH); rest = substr(p, RLENGTH + 1)
      if (!secretish(a1, f)) continue
      if (!match(rest, /^[[:blank:]]*(,[^()]*)?\)/)) { print "unparsed:join"; continue }
      args = own(substr(rest, 1, RLENGTH)); sub(/^[[:blank:]]*,?/, "", args); sub(/\)$/, "", args)
      out = "secrets"; bad = 0
      while (args !~ /^[[:blank:]]*$/) {
        if (match(args, /^[[:blank:]]*(\047[^\047]*\047|"[^"]*"|`[^`$]*`)[[:blank:]]*(,|$)/)) {
          x = own(trimv(substr(args, RSTART, RLENGTH))); sub(/[[:blank:]]*,$/, "", x); x = substr(x, 2, length(x) - 2)
        } else if (match(args, /^[[:blank:]]*[A-Za-z_$][A-Za-z0-9_$]*[[:blank:]]*(,|$)/)) {
          x = own(trimv(substr(args, RSTART, RLENGTH))); sub(/[[:blank:]]*,$/, "", x)
          if ((x in lit) && lit[x] != "\001") x = lit[x]; else { bad = 1; break }
        } else { bad = 1; break }
        out = out "/" x; args = substr(args, RLENGTH + 1)
      }
      if (bad) print "unparsed:join"; else if (out != "secrets") print out
    }
    p = flat[f]
    while (match(p, /\$\{[[:blank:]]*[A-Za-z_$#][A-Za-z0-9_$#.?!]*(\(\))?[[:blank:]]*\}\//)) {
      e = substr(p, RSTART + 2, RLENGTH - 4); p = substr(p, RSTART + RLENGTH)
      if (!secretish(trimv(e), f)) continue
      if (match(p, /^[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)*`/)) print "secrets/" substr(p, 1, RLENGTH - 1)
      else print "unparsed:template"
    }
    p = flat[f]
    while (match(p, /[A-Za-z_$#][A-Za-z0-9_$#.?!]*(\(\))?[[:blank:]]*\+[[:blank:]]*["\047`]\//)) {
      e = own(substr(p, RSTART, RLENGTH)); q = substr(e, length(e) - 1, 1); sub(/[[:blank:]]*\+.*$/, "", e)
      p = substr(p, RSTART + RLENGTH)
      if (!secretish(e, f)) continue
      if (match(p, /^[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)*/) && substr(p, RLENGTH + 1, 1) == q && substr(p, RLENGTH + 2) !~ /^[[:blank:]]*\+/)
        print "secrets/" substr(p, 1, RLENGTH)
      else print "unparsed:plus"
    }
  }
}'

# derive <vps dir> <src dir>: every secret file the deploy reads, one a line,
# as the table names it (secrets-restic/repository), sorted. What the
# derivation cannot read comes out under a sentinel no row matches:
# `unmapped:`, `collision:`, `dynamic:` and `unparsed:` (#3889, #3894).
derive() {
  local vps="$1" src="$2" file text rec folder rest tail targets mounts secrets env files
  # Every volume of the compose files whose source is a folder named for
  # secrets beside them, as "<target> <folder>"; the /run/secrets/<name> ones
  # as "<name> <folder>"; every top-level `secrets:` entry with a `file:`, as
  # "<name> <file>"; and every environment entry, as "<name> <value>".
  targets="$(mktemp "${tmp}/targets.XXXXXX")"
  mounts="$(mktemp "${tmp}/mounts.XXXXXX")"
  secrets="$(mktemp "${tmp}/secrets.XXXXXX")"
  env="$(mktemp "${tmp}/env.XXXXXX")"
  find "${vps}" -type f \( -name '*.yaml' -o -name '*.yml' \) -exec cat {} + |
    grep -oE "\./[${N}]*[Ss][Ee][Cc][Rr][Ee][Tt][${N}]*/?:/[^:[:space:]\"']*" |
    sed -E 's#^\./([^:]*[^/:])/?:(/.*[^/])/?$#\2 \1#' | LC_ALL=C sort -u > "${targets}"
  sed -nE "s#^/run/secrets/([${N}]+) #\\1 #p" "${targets}" | LC_ALL=C sort -u > "${mounts}"
  find "${vps}" -type f \( -name '*.yaml' -o -name '*.yml' \) -exec awk '
      FNR == 1 { on = 0 }
      /^secrets:[[:blank:]]*(#.*)?$/ { on = 1; next }
      /^[^[:blank:]#]/ { on = 0 }
      on && /^[[:blank:]]+[A-Za-z0-9_.-]+:[[:blank:]]*$/ { name = $1; sub(/:$/, "", name) }
      on && /^[[:blank:]]+file:[[:blank:]]*[^[:blank:]]/ {
        value = $0; sub(/^[[:blank:]]+file:[[:blank:]]*/, "", value)
        gsub(/["'"'"']/, "", value); sub(/^\.\//, "", value); print name " " value
      }' {} + | LC_ALL=C sort -u > "${secrets}"
  find "${vps}" -type f \( -name '*.yaml' -o -name '*.yml' \) -exec cat {} + |
    sed -nE 's/^[[:blank:]]+([A-Z][A-Z0-9_]*):[[:blank:]]+([^[:blank:]].*)$/\1 \2/p' | LC_ALL=C sort -u > "${env}"
  {
    while IFS= read -r file; do
      text="$(cat "${file}")"
      while IFS= read -r rec; do
        case "${rec}" in
          U\|*) printf '%s\n' "${rec#U|}" ;;
          P\|*)
            IFS='|' read -r _ folder rest tail <<< "${rec}"
            entry "${folder}" "${rest}" "${text}"
            ;;
        esac
      done < <(awk -v mounts="${targets}" -v env="${env}" -v T="${T}" -v TAIL="${TAIL}" \
        -v rel="${file#"${vps}"/}" "${VPS_AWK}" "${file}")
      absolute "${text}" "${targets}" "${mounts}" "${secrets}"
    done < <(find "${vps}" -type f ! -name '*.test.sh' | LC_ALL=C sort)
    # The instance's own folder (secrets/ beside compose.yaml), as src/ names
    # its files, and any absolute path into a secrets folder.
    files="$(find "${src}" -type f -name '*.ts' ! -name '*.test.ts' | LC_ALL=C sort)"
    # shellcheck disable=SC2086 # one path a word: src/ has no space in a name
    awk -v skip="${NOT_SECRET_FILES}" -v routes="${NOT_SECRET_ROUTES}" -v root="${src}" "${SRC_AWK}" \
      ${files} ${files}
    # shellcheck disable=SC2086 # as above
    absolute "$(cat ${files})" "${targets}" "${mounts}" "${secrets}"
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
  /etc/onyourleft/ntfy-url /etc/onyourleft/ntfy-url-instance /etc/onyourleft/healthchecks-url; do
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

# #3894: the shapes outside #3889's list that still derived nothing, one
# fixture each.

# derives_like <what> <extended regular expression> <vps dir> [<src dir>]: a
# derived line matches it whole, for a sentinel that quotes a line.
derives_like() {
  local got
  got="$(derive "$3" "${4:-${SRC}}")"
  if grep -qxE -- "$2" <<< "${got}"; then
    ok "$1"
  else
    bad "$1" "nothing like \`$2\` in: $(grep -vxF -f <(printf '%s\n' "${derived}") <<< "${got}" | tr '\n' ' ')"
  fi
}

# A folder held in a variable, as the deploy already does it.
dir="$(fixture held)"
# shellcheck disable=SC2016 # the fixture script's own text, expanded when it runs
printf '%s\n' '' 'relay_source() {' '  local source' '  source="$(secrets_source)"' \
  '  cat "${R}${source}/relay-key"' '}' 'cat "${ALLOY_SECRETS_TARGET}/alloy-key"' >> "${dir}/check.sh"
# shellcheck disable=SC2016 # as above
printf '%s\n' '' 'relay_hygiene() {' '  local secrets' \
  "  secrets=\"\$(cd \"\${HERE}/secrets-restic\" 2> /dev/null && pwd -P)\" || secrets=''" \
  '  cat "${secrets}/drill-key"' '}' >> "${dir}/restore-drill.sh"
derives "check.sh's \${source}, from \$(secrets_source), is derived as the instance's folder" \
  secrets/relay-key "${dir}"
derives "check.sh's \${ALLOY_SECRETS_TARGET} is derived as the folder mounted there" \
  secrets-alloy/alloy-key "${dir}"
derives "restore-drill.sh's \${secrets}, from \$(cd … && pwd -P), is derived" \
  secrets-restic/drill-key "${dir}"

dir="$(fixture scoped)"
# shellcheck disable=SC2016 # as above
printf '%s\n' '#!/usr/bin/env bash' 'one() {' '  dir="${HERE}/secrets-one"' '  cat "${dir}/key-one"' '}' \
  'two() {' '  dir="${HERE}/secrets-two"' '  cat "${dir}/key-two"' '}' > "${dir}/scoped.sh"
derives "a function's own variable holds its own folder: one" secrets-one/key-one "${dir}"
derives "a function's own variable holds its own folder: two" secrets-two/key-two "${dir}"
derives_not "a function's variable does not leak into another function" secrets-one/key-two "${dir}"

dir="$(fixture assigned)"
# shellcheck disable=SC2016 # as above
printf '%s\n' '#!/usr/bin/env bash' \
  'A="${RELAY_DIR:-${HERE}/secrets-new}"' 'cat "${A}/a-key"' \
  'B="${HERE}/secrets-new" # the relay'"'"'s, from secrets-alloy/' 'cat "${B}/b-key"' \
  'C="${HERE}/secrets-new/"' 'cat "${C}c-key"' \
  'D="$(dirname "${HERE}/secrets-new/key")"' 'cat "${D}/d-key"' \
  'E="${B}"' 'cat "${E}/e-key"' \
  'ETC=/etc/onyourleft' 'cat "${ETC}/relay-url"' \
  'BOTH="${HERE}/secrets-new ${HERE}/secrets-old"' 'cat "${BOTH}/both-key"' > "${dir}/assigned.sh"
# shellcheck disable=SC2016 # the shapes' names quote the script
for shape in 'a default value:secrets-new/a-key' 'a trailing comment:secrets-new/b-key' \
  'a trailing slash:secrets-new/c-key' '$(dirname …):secrets-new/d-key' 'a second hop:secrets-new/e-key' \
  'ETC=/etc/onyourleft:/etc/onyourleft/relay-url'; do
  derives "a folder assigned with ${shape%%:*} is followed" "${shape#*:}" "${dir}"
done
# shellcheck disable=SC2016 # the derived line names the variable as the script does
derives "a variable holding two folders is derived as a collision" 'collision:${BOTH}/both-key' "${dir}"

dir="$(fixture folders)"
mkdir -p "${dir}/relay"
# shellcheck disable=SC2016 # as above
printf '%s\n' '#!/usr/bin/env bash' 'cat "${HERE}/secrets_new/u-key" "${HERE}/secrets.d/d-key"' \
  'cat relay-secrets/r-key /run/secrets-new/n-key' 'cd secrets-new' 'cat key' > "${dir}/folders.sh"
printf 'services:\n  relay:\n    volumes:\n      - ./secrets-relay:/etc/relay:ro\n    environment:\n      KEY_FILE: /etc/relay/relay-key\n' \
  > "${dir}/relay/relay.compose.yaml"
for shape in 'secrets_new/:secrets_new/u-key' 'secrets.d/:secrets.d/d-key' 'relay-secrets/:relay-secrets/r-key' \
  '/run/secrets-new/:unparsed:/run/secrets-new/n-key' 'a mount to /etc/relay:secrets-relay/relay-key' \
  'cd secrets-new:dynamic:cd secrets-new'; do
  derives "a folder shaped ${shape%%:*} is derived, or gives a sentinel" "${shape#*:}" "${dir}"
done

dir="$(fixture cut-onto)"
# shellcheck disable=SC2016 # as above
printf '%s\n' '#!/usr/bin/env bash' 'cat "${HERE}/secrets-restic/ping-backup"_old' \
  'cat secrets-restic/ping-check:old secrets-restic/ping-forget,old /etc/onyourleft/ntfy-url:old' \
  'cat "${HERE}/secrets-alloy"/remote-write-token' > "${dir}/cut.sh"
for shape in "a closing quote:unparsed:secrets-restic/ping-backup\"_old" \
  'a colon:unparsed:secrets-restic/ping-check:old' 'a comma:unparsed:secrets-restic/ping-forget,old' \
  'a colon, under /etc/onyourleft/:unparsed:/etc/onyourleft/ntfy-url:old' \
  "a quote before the slash:unparsed:secrets-alloy\"/remote-write-token"; do
  derives "a name cut onto a row by ${shape%%:*} gives a sentinel" "${shape#*:}" "${dir}"
done

dir="$(fixture catch-all)"
# shellcheck disable=SC2016 # as above
printf '%s\n' '#!/usr/bin/env bash' 'cat "${relay_secret_dir}/key"' \
  'node -e "require(\"node:fs\").readFileSync(process.env.RELAY_SECRETS_DIR + \"/key\")"' \
  '# a comment may name ${relay_secret_dir}/key' > "${dir}/catch.sh"
# shellcheck disable=SC2016 # the line the sentinel quotes
derives "a line naming secret beside a path that nothing read gives unparsed" \
  'unparsed:catch.sh: cat "${relay_secret_dir}/key"' "${dir}"
printf '%s\n' '#!/usr/bin/env bash' \
  "node -e 'require(\"node:fs\").readFileSync(process.env.OYL_INSTANCE_SECRETS_DIR + \"/plus-key\")'" \
  > "${dir}/plus.sh"
derives "a + path through a compose environment variable is derived as the folder it names" \
  secrets/plus-key "${dir}"
derives_like "a + path through a variable nothing sets gives unparsed" \
  'unparsed:catch\.sh: node -e .*RELAY_SECRETS_DIR \+ .*' "${dir}"
# shellcheck disable=SC2016 # the line the sentinel would quote
derives_not "a comment line is not read by the catch-all" \
  'unparsed:catch.sh: # a comment may name ${relay_secret_dir}/key' "${dir}"

# And on the src side.
mkdir -p "${tmp}/shapes3/setup" "${tmp}/shapes3/relay"
cp "${SRC}/setup/secrets.ts" "${tmp}/shapes3/setup/"
# shellcheck disable=SC2016 # TypeScript's own template literal
printf '%s\n' \
  'class Relay {' \
  "  RELAY_FIELD_FILE = 'field-file';" \
  "  #RELAY_PRIVATE_FILE = 'private-file';" \
  '}' \
  "export const RELAY_FILEPATH = 'filepath-file';" \
  "const relayKeyName = 'camel-file';" \
  "export const RELAY_KEY_NAME = 'key-name-file';" \
  'export const RELAY_FILES = {' \
  "  RELAY: 'map-file'," \
  '} as const;' \
  'function relay(options: { secretsDirectory: string }, name: string, base: string) {' \
  '  const secretsDirectory = (): string => options.secretsDirectory;' \
  '  const dir = options.secretsDirectory;' \
  '  readFileSync(join(options.secretsDirectory, relayKeyName));' \
  '  readFileSync(join(options.secretsDirectory, RELAY_KEY_NAME));' \
  "  readFileSync(join(secretsDirectory(), 'call-file'));" \
  "  readFileSync(join(dir, 'alias-file'));" \
  '  readFileSync(`${options.secretsDirectory}/template-file`);' \
  '  readFileSync(`${options.secretsDirectory}/${name}`);' \
  "  readFileSync(options.secretsDirectory + '/plus-file');" \
  "  readFileSync(options.secretsDirectory + '/' + name);" \
  '  readFileSync(' \
  '    join(' \
  '      options.secretsDirectory,' \
  "      'wrapped-file'," \
  '    ),' \
  '  );' \
  "  readFileSync(resolve(options.secretsDirectory, 'resolve-file'));" \
  '  readFileSync(join(options.secretsDirectory, unknownName));' \
  '  const p = `${base}/secrets/catch-file`;' \
  '}' \
  "export const RELAY_ABS_PATH = '/srv/oyl/secrets/abs-key';" \
  "export const RELAY_CUT_FILE = 'metrics-token' + '_v2';" \
  > "${tmp}/shapes3/relay/relay.ts"
shapes="$(derive "${HERE}" "${tmp}/shapes3")"
for shape in 'an unmodified class field:secrets/field-file' 'a #private class field:secrets/private-file' \
  '*_FILEPATH:secrets/filepath-file' 'a camelCase constant passed to join:secrets/camel-file' \
  'a *_KEY_NAME constant passed to join:secrets/key-name-file' 'a second *_FILES map:secrets/map-file' \
  'join(secretsDirectory(), …):secrets/call-file' 'a directory alias:secrets/alias-file' \
  'a template path:secrets/template-file' 'a template with a variable file:unparsed:template' \
  'a + path:secrets/plus-file' 'a + path with a variable file:unparsed:plus' \
  'a join wrapped across lines:secrets/wrapped-file' 'resolve(secretsDir, …):secrets/resolve-file' \
  'a join of a name given no literal:unparsed:join' 'a *_PATH into a secrets folder:unparsed:RELAY_ABS_PATH' \
  'a constant cut onto a row by what follows it:unparsed:RELAY_CUT_FILE'; do
  if grep -qxF -- "${shape#*:}" <<< "${shapes}"; then
    ok "src/: ${shape%%:*} is derived, or gives a sentinel"
  else
    bad "src/: ${shape%%:*} is derived, or gives a sentinel" "no \`${shape#*:}\`"
  fi
done
# shellcheck disable=SC2016 # the line the sentinel quotes
if grep -qxF 'unparsed:src/relay/relay.ts: const p = `${base}/secrets/catch-file`;' <<< "${shapes}"; then
  ok "src/: a line naming secret beside a path that nothing read gives unparsed"
else
  bad "src/: a line naming secret beside a path that nothing read gives unparsed"
fi

# Section 4 gates the first invite on what the hosted pages promise (#3515,
# the Fable 5.2 review's finding 6): the processing agreements dated, the
# model service named with zero retention ONLY read back (an account that still
# allows "Safety Retention" may keep any request, flagged or not, which the
# pages say it does not: the review of #5304), and /legal and /terms
# served; and, from the re-review's finding A and the delivery review's 5,
# that the 30-day backup bound waits on #3980 and no local picture model is
# configured; and, from the Fable check of the third push (finding 3), that
# section 5's monthly notice has a reminder; and that the admin pages about
# riders are on and the records of sign-ins off (#5120, #5122, ADR 0130 D-9).
# Read as one line of words, so a re-wrap does not turn it red.
go_no_go="$(awk '/^## 4\. Go\/no-go before the first invite/{on=1} on' "${DOC}" | tr -s ' \n' '  ')"
# shellcheck disable=SC2016 # the backticks are the document's own, not a command
for line in 'has its agreement **dated**' 'its account is set to **zero data retention only**' \
  'endpoints that keep prompts for safety ("Safety Retention") are not allowed for any model, and prompt logging and the use of inputs are off' \
  "All of it was read back in that provider's console, before Share mode is turned on" \
  '`/legal` on the hosted instance shows a contact address' 'Every promise the hosted pages make is true of the build on the box' \
  'no local picture model configured on the box' \
  "the 30-day backup bound, which holds only once [#3980](https://github.com/openzigs/onyourleft/issues/3980)'s pruning of pre-deploy snapshots is merged and on the box" \
  "A monthly reminder is set up for [section 5](#5-a-deletion-request)'s notice on the first day of each month" \
  "\`OYL_INSTANCE_ADMIN_RIDER_PAGES\` is \`'on'\` in \`apps/instance/deploy/vps/compose.yaml\`" \
  '`OYL_INSTANCE_ADMIN_PAGES=on` is in `.env`' \
  '**Riders** opens on them with a confirmed passkey' \
  'the push of `phone-alerts test` arrived under it' \
  'says what those pages show the owner, and that looking riders up is logged' \
  "\`OYL_INSTANCE_SIGN_IN_RECORDS\` and \`OYL_INSTANCE_COUNTRY_FILE\` are \`'off'\` in the same file, as it ships." \
  'Turning the records of sign-ins on is a reviewed change to that file'; do
  if grep -qF -- "${line}" <<< "${go_no_go}"; then
    ok "go/no-go: ${line}"
  else
    bad "go/no-go: ${line}" "section 4 of vps-runbooks.md has no such line"
  fi
done

# Section 5 is the step behind the Consumer Health Data page's promise to
# tell each processor of a deletion request (#3515, the owner's ruling of
# 2026-12-08 on the Fable 5.2 check's finding 1): a notice naming no rider,
# to each processor the data was shared with, also every month for deletions
# made in the app, with the fact and the date recorded and the rider kept out
# of both (the Fable check of the third push, findings 3 and 7). Read as one
# line of words, like section 4.
deletion="$(awk '/^## 5\. A deletion request/{on=1} on' "${DOC}" | tr -s ' \n' '  ')"
# shellcheck disable=SC2016 # the backticks are the page's Markdown, not a command
for line in 'send each processor we shared the data with a notice that names no rider' \
  'OVHcloud (the server and its own automatic backup), Backblaze (the encrypted backup copy) and the AI model service' \
  'Never put a name, an email address, an account id or a recovery code in it.' \
  "A rider's own deletion in the app tells you neither who nor, reliably, whether" \
  'record it only as `POST /v1/sealed`, the same as every other sealed request.' \
  'A `/v1/account` line or count is an unsealed attempt that was refused, not a deletion.' \
  'every month, whether or not you know of a deletion, send a notice on the first day of the month' \
  '**Record the fact and the date** of each notice' 'Nothing that names the rider.' \
  'Resend, the mail provider, gets no notice'; do
  if grep -qF -- "${line}" <<< "${deletion}"; then
    ok "deletion request: ${line}"
  else
    bad "deletion request: ${line}" "section 5 of vps-runbooks.md has no such line"
  fi
done

# Step 2 once said the request counter could show whether and when a rider
# deleted an account. On an instance that holds keys the erase arrives inside
# POST /v1/sealed, which the handler logs and counts by the outer route only
# (handler.ts dispatchInner), so neither the log nor the metric can (the Fable
# 5.2 check of b9f29fd51, findings 2 and 3). Refuse the claim's return.
for line in 'can show you whether' 'counts erase requests' 'tells you who' 'with the rider'; do
  if grep -qF -- "${line}" <<< "${deletion}"; then
    bad "deletion request refuses: ${line}" "section 5 of vps-runbooks.md says it"
  else
    ok "deletion request refuses: ${line}"
  fi
done

# --- docs/self-hosting/vps.md: commands that check the clone (#5165) --------------

# One form for each git command typed in the clone on the box: the clone's own
# hooks, file monitor and pager are off. The page says that this is all it
# covers, and that the checks of section 6.3, step 2 come first for the rest. A command is
# a line of a code block, or code in a sentence that gives git an argument;
# `git fsck` alone is a name.
GUIDE="${ROOT}/docs/self-hosting/vps.md"
# in_clone <file>: each git command in the guide that reads or changes the
# clone, one a line, with a sentence's line breaks read as spaces.
# shellcheck disable=SC2016 # the backticks are the page's Markdown, not a command
in_clone() {
  {
    awk '/^ *```/ { on = !on; next } on' "$1"
    awk '/^ *```/ { on = !on; next } !on' "$1" | tr -s ' \n' '  ' | grep -oE '`git [^`]+`' | tr -d '`'
  } | sed 's/^ *//' | grep -E '^git (-[^ ]+ |core\.[^ ]+ )*(status|diff|checkout|fetch|fsck|config|for-each-ref) .'
}
# loose <file>: those not in the form.
loose() {
  in_clone "$1" | grep -vE '^git --no-pager (-c core\.fsmonitor=false -c core\.hooksPath=/dev/null (status|diff) .*--ignore-submodules=dirty|-c core\.fsmonitor=false -c core\.hooksPath=/dev/null (checkout|fetch|fsck) |(config|for-each-ref) )'
}
found="$(in_clone "${GUIDE}" | grep -c .)"
wrong="$(loose "${GUIDE}")"
if [ "${found}" -ge 11 ] && [ -z "${wrong}" ]; then
  ok 'the guide: every git command that checks the clone is in the one form'
else
  bad 'the guide: every git command that checks the clone is in the one form' "${found} found
${wrong}"
fi

# The command deploy.sh prints is the guide's, letter for letter.
printed="$(grep -oE "remove it \(git [^)]* names it\)" "${HERE}/deploy.sh" | sed 's/^remove it (//; s/ names it)$//')"
if [ -n "${printed}" ] && grep -qF -- "nothing in its configuration runs a program: \`${printed}\`" "${GUIDE}"; then
  ok "the guide: section 6.3, step 2 and deploy.sh's refusal give the same git config command"
else
  bad "the guide: section 6.3, step 2 and deploy.sh's refusal give the same git config command" "${printed}"
fi

guide="$(tr -s ' \n' '  ' < "${GUIDE}")"
# shellcheck disable=SC2016 # the backticks are the page's Markdown, not a command
for line in '**If this clone is on no tag**' \
  'Replace it with a fresh clone of a signed tag before you deploy anything from it' \
  '**It compares content, not modes or owners**' \
  '**First decide whether somebody else may still be using the box**'; do
  if grep -qF -- "${line}" <<< "${guide}"; then ok "the guide: ${line}"; else bad "the guide: ${line}" 'vps.md has no such line'; fi
done

# The clone on no tag: the signature is judged before anything moves, and the
# block that moves it is run here as the page prints it, in folders of its own.
no_tag="$(awk '/\*\*If this clone is on no tag\*\*/ { on = 1 } /^   Then check that the clone has no changes/ { on = 0 } on' "${GUIDE}")"
# no_tag_block <n>: its nth code block.
no_tag_block() { awk -v n="$1" '/^ *```/ { if (!on) at++; on = !on; next } on && at == n' <<< "${no_tag}" | sed 's/^     //'; }
verified="$(no_tag_block 1)"
moves="$(no_tag_block 2)"
between="$(awk '/^ *```/ { if (!on) at++; on = !on; next } !on && at == 1' <<< "${no_tag}" | tr -s ' \n' '  ')"
if grep -qF 'tag -v <tag>' <<< "${verified}" && ! grep -qE '(^|[ ;&|(])(mv|rm|cp|sudo) ' <<< "${verified}" &&
  grep -qF '**Stop here, and go on only if it is right**' <<< "${between}" && grep -qF 'mv -T onyourleft-new' <<< "${moves}"; then
  ok 'a clone on no tag: the signature is judged in a block of its own, before the block that moves anything'
else
  bad 'a clone on no tag: the signature is judged in a block of its own, before the block that moves anything' "${verified}"
fi

mv_tmp="${tmp}/no-tag"
mkdir -p "${mv_tmp}/bin"
printf '#!/usr/bin/env bash\nexec "$@"\n' > "${mv_tmp}/bin/sudo"
# mv is the box's own; a Mac's has no -T, so there it is done by hand. Both
# fail a move that has ${FAIL_MV} in it, and run ${AFTER_MV} after each other.
cat > "${mv_tmp}/bin/mv" << 'EOF'
#!/usr/bin/env bash
if [ -n "${FAIL_MV:-}" ] && [[ "$*" == *"${FAIL_MV}"* ]]; then exit 1; fi
if /bin/mv --version > /dev/null 2>&1; then
  /bin/mv "$@" || exit 1
else
  if [ "$1" = -T ]; then
    shift
    [ ! -d "$2" ] || rmdir "$2" 2> /dev/null || exit 1
  fi
  /bin/mv "$@" || exit 1
fi
eval "${AFTER_MV:-:}"
EOF
# find, then ${AFTER_FIND}.
# shellcheck disable=SC2016 # the stand-in expands it
printf '#!/usr/bin/env bash\n/usr/bin/find "$@"\neval "${AFTER_FIND:-:}"\n' > "${mv_tmp}/bin/find"
chmod +x "${mv_tmp}"/bin/*
# replace_clone <case> [command run in the old deploy folder first]: the block,
# on a clone with settings and secrets and a new one beside it. Sets out, code,
# box (the folder both are in) and to (the deploy folder at the clone's path).
replace_clone() {
  mkdir -p "${mv_tmp}/$1"
  box="$(cd "${mv_tmp}/$1" && pwd -P)"
  to="${box}/clone/apps/instance/deploy/vps"
  mkdir -p "${to}/secrets" "${to}/secrets-restic" "${box}/onyourleft-new/apps/instance/deploy/vps"
  printf 'old\n' > "${to}/deploy.sh"
  printf 'new\n' > "${box}/onyourleft-new/apps/instance/deploy/vps/deploy.sh"
  for path in .env .deployed secrets/key secrets-restic/key; do printf '%s\n' "${path}" > "${to}/${path}"; done
  (cd "${to}" && eval "${2:-:}")
  out="$(BOX="${box}" PATH="${mv_tmp}/bin:${PATH}" bash -c "${moves//"<the clone's folder>"/${box}/clone}" 2>&1)"
  code=$?
}
# untouched: nothing moved.
untouched() { [ "$(cat "${to}/deploy.sh")" = old ] && [ -e "${to}/secrets/key" ] && [ -d "${box}/onyourleft-new" ]; }

replace_clone moved
if [ "${code}" -eq 0 ] && [ "$(cat "${to}/deploy.sh")" = new ] && [ "$(cat "${to}/.env")" = .env ] &&
  [ "$(cat "${to}/secrets/key")" = secrets/key ] && [ "$(cat "${box}/onyourleft-old/apps/instance/deploy/vps/deploy.sh")" = old ] &&
  [ "${out}" = "moved: .env
moved: .deployed
moved: secrets
moved: secrets-restic
done: everything arrived, as plain files and folders" ]; then
  ok 'a clone on no tag: the block puts the new clone in place, with the settings, the record and the secrets'
else
  bad 'a clone on no tag: the block puts the new clone in place, with the settings, the record and the secrets' "${out}"
fi
# shellcheck disable=SC2016 # replace_clone expands it
replace_clone twice 'mkdir "${box}/onyourleft-old"'
if [ "${code}" -ne 0 ] && [ "${out}" = 'STOP: onyourleft-old is already there; nothing was moved' ] && untouched; then
  ok 'a clone on no tag: an onyourleft-old that is already there stops it before anything moves'
else
  bad 'a clone on no tag: an onyourleft-old that is already there stops it before anything moves' "${out}"
fi
for link in .env secrets/key secrets-alloy; do
  replace_clone "link-${link//\//-}" "rm -rf ${link}; ln -s /nowhere ${link}"
  if [ "${code}" -ne 0 ] && grep -q '^STOP: not a plain file or folder: .*; nothing was moved$' <<< "${out}" &&
    [ "$(cat "${to}/deploy.sh")" = old ] && [ -d "${box}/onyourleft-new" ]; then
    ok "a clone on no tag: a link at ${link} stops it before anything moves"
  else
    bad "a clone on no tag: a link at ${link} stops it before anything moves" "${out}"
  fi
done
# shellcheck disable=SC2016 # replace_clone expands it
replace_clone no-new 'rm -rf "${box}/onyourleft-new"'
if [ "${code}" -ne 0 ] && [ "${out}" = 'STOP: onyourleft-new is not there; nothing was moved' ] && [ "$(cat "${to}/deploy.sh")" = old ]; then
  ok 'a clone on no tag: with no new clone to put in place it stops before anything moves'
else
  bad 'a clone on no tag: with no new clone to put in place it stops before anything moves' "${out}"
fi
# shellcheck disable=SC2016 # replace_clone expands it
replace_clone link-above 'cd "${box}/clone" && mv apps real && ln -s real apps'
if [ "${code}" -ne 0 ] && grep -q '^STOP: the way to the deploy folder has a link in it.*; nothing was moved$' <<< "${out}" &&
  [ "$(grep -c . <<< "${out}")" = 1 ] && untouched; then
  ok 'a clone on no tag: a link above the deploy folder stops it before anything moves'
else
  bad 'a clone on no tag: a link above the deploy folder stops it before anything moves' "${out}"
fi
# A file name can hold what a terminal obeys.
# shellcheck disable=SC2016 # replace_clone expands it
replace_clone escaped 'ln -s /nowhere "$(printf "secrets/a\033[2Jb\nSTOP: c")"'
if [ "${code}" -ne 0 ] && [ "$(grep -c . <<< "${out}")" = 1 ] && grep -qF '[2Jb\nSTOP: c' <<< "${out}" &&
  ! grep -q "$(printf '\033')" <<< "${out}"; then
  ok 'a clone on no tag: a name that find reports is printed escaped, on one line'
else
  bad 'a clone on no tag: a name that find reports is printed escaped, on one line' "$(cat -v <<< "${out}")"
fi
# onyourleft-old turns up after it was looked for.
# shellcheck disable=SC2016 # the stand-in for find expands it
AFTER_FIND='mkdir -p "${BOX}/onyourleft-old/x"' replace_clone late-old
if [ "${code}" -ne 0 ] && [ "$(tail -n 1 <<< "${out}")" = 'STOP: a command failed; nothing was moved' ] && untouched; then
  ok 'a clone on no tag: an onyourleft-old made meanwhile does not take the clone into it'
else
  bad 'a clone on no tag: an onyourleft-old made meanwhile does not take the clone into it' "${out}"
fi
# The same for the second folder move: the path is taken again meanwhile.
# shellcheck disable=SC2016 # the stand-in for mv expands it
AFTER_MV='mkdir -p "${BOX}/clone/x"' replace_clone late-clone
half='STOP: a command failed; the clone was moved: deploy nothing, and keep onyourleft-old'
if [ "${code}" -ne 0 ] && [ "$(tail -n 1 <<< "${out}")" = "${half}" ] && [ -d "${box}/onyourleft-new" ] && [ ! -e "${box}/clone/onyourleft-new" ]; then
  ok 'a clone on no tag: a folder made meanwhile at the path of the clone does not take the new one into it'
else
  bad 'a clone on no tag: a folder made meanwhile at the path of the clone does not take the new one into it' "${out}"
fi
FAIL_MV=secrets-restic replace_clone half-way
if [ "${code}" -ne 0 ] && [ "${out}" = "moved: .env
moved: .deployed
moved: secrets
${half}" ] && [ -e "${box}/onyourleft-old/apps/instance/deploy/vps/secrets-restic/key" ]; then
  ok 'a clone on no tag: a later move that fails half-way ends in one STOP line that says so'
else
  bad 'a clone on no tag: a later move that fails half-way ends in one STOP line that says so' "${out}"
fi
# The box as that try left it: another try moves nothing, and says so.
out="$(PATH="${mv_tmp}/bin:${PATH}" bash -c "${moves//"<the clone's folder>"/${box}/clone}" 2>&1)"
if [ "${out}" = 'STOP: onyourleft-old is already there; nothing was moved' ] &&
  [ -e "${box}/onyourleft-old/apps/instance/deploy/vps/secrets-restic/key" ] && [ -e "${to}/secrets/key" ]; then
  ok 'a clone on no tag: a second try after that moves nothing'
else
  bad 'a clone on no tag: a second try after that moves nothing' "${out}"
fi
# Somebody puts a link in after the look before the moves.
# shellcheck disable=SC2016 # the stand-in for mv expands it
AFTER_MV='d="${BOX}/clone/apps/instance/deploy/vps/secrets-restic"; if [ -d "$d" ]; then ln -sfn /nowhere "$d/late"; fi' replace_clone late-link
if [ "${code}" -ne 0 ] && grep -q '^STOP: not a plain file or folder: .*late; the clone was moved' <<< "${out}" && ! grep -q '^done' <<< "${out}"; then
  ok 'a clone on no tag: it looks for links again after the moves'
else
  bad 'a clone on no tag: it looks for links again after the moves' "${out}"
fi
# shellcheck disable=SC2016 # the stand-in for mv expands it
AFTER_MV='rm -rf "${BOX}/clone/apps/instance/deploy/vps/.env"' replace_clone lost
if [ "${code}" -ne 0 ] && grep -q '^STOP: not everything arrived; the clone was moved' <<< "${out}"; then
  ok 'a clone on no tag: a name that did not arrive is a STOP'
else
  bad 'a clone on no tag: a name that did not arrive is a STOP' "${out}"
fi
# shellcheck disable=SC2016 # the backticks are the page's Markdown, not a command
for line in "Their options switch off the clone's own hooks, file monitor and pager, and nothing else." \
  'So run the checks in section 6.3, step 2 first' \
  'The first check below looks for the keys that do, before any git runs, so do it first' \
  'no line that sets a `COMPOSE_` or `DOCKER_` name' \
  'if one is missing, deploy nothing and keep `onyourleft-old`' \
  'Go on only after the `done:` line.' \
  '**If a try ended part-way, finish it by hand.**' \
  'puts it back, and you can start again' \
  'read `.env` and `.deployed` again, now in the new clone**' \
  'Remove `onyourleft-old` only when `check.sh --inside` passes and'; do
  if grep -qF -- "${line}" <<< "${guide}"; then ok "the guide: ${line}"; else bad "the guide: ${line}" 'vps.md has no such line'; fi
done

printf '\n%d passed, %d failed\n' "${pass}" "${fail}"
[ "${fail}" -eq 0 ]
