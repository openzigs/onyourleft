#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# check-repo-rules.sh — enforce the repository rules that are checkable by path.
#
# ADR 0005 makes the licence boundary structural: everything under packages/ is
# Apache-2.0 and everything under apps/ is AGPL-3.0-or-later, decided by the
# directory a file sits in rather than by what a manifest claims. A path rule is
# worth having precisely because it cannot be mis-declared, so it has to be
# checked by a machine. This is that machine.
#
# It deliberately has no dependencies — no Node, no install, no lockfile — so it
# runs on a bare clone and in CI before any toolchain exists. #23 may reimplement
# these rules inside the workspace linter; #24 wires this into CI. Neither is a
# reason to leave the rule unenforced in the meantime.
#
# Rules:
#   LIC001  every source file under packages/ declares SPDX Apache-2.0
#   LIC002  every source file under apps/ declares SPDX AGPL-3.0-or-later
#   LIC006  every path in .spdx-exempt exists, and none of them is a glob
#   LIC003  every package manifest declares the licence its path requires
#   LIC004  every leaf package under packages/ or apps/ carries its own LICENSE
#   SCOPE001 no ANT+ reference in any source tree OR package manifest
#           (owner decision D2, and #15's fifth criterion)
#   WF001   no pull_request_target trigger in .github/workflows/
#   ADR001  no two ADRs share a number
#   ADR002  every ADR filename is NNNN-kebab-case.md
#   ADR003  an ADR's "## Amendments" section is single, last, dated, and in
#           date order -- and no unclosed fence hides it
#   ADR004  an ADR declares Status, Context, Decision and Consequences --
#           docs/agents/conventions.md section 7's sentence, which nothing enforced (#416)
#   SPIKE001 no two spike write-ups share a number (#493). A SIBLING of ADR001
#           rather than a widening of it: a spike is never renumbered, so the
#           remedy sentence differs
#   SPIKE002 every spike filename is NNNN-kebab-case.md -- ADR002 for the
#           directory docs/agents/conventions.md section 7 gives the same convention (#493)
#   SPIKE003 docs/spikes/ is there and holds a write-up, so the two rules above
#           cannot pass over an empty or renamed directory (#493)
#   REL001  no signing key material is committed anywhere (#95); since #1761
#           that names iOS's .mobileprovision and .cer as well
#   REL002  the Android build targets at least API 36 (#95)
#   REL003  no hosted-setup secret path is TRACKED by git: .mcp.json, SSH and TLS
#           keys, env files, every deploy's secrets, restic/rclone/B2 credential
#           files, Terraform state (#3724), in any case and as a backup; fails
#           closed when git cannot read a .git that is there (#3738). Derived
#           from `git ls-files`. Since #3726 also MCP and Claude configs at any
#           depth, check and drill logs, tokens, Grafana exports, the deploy's
#           SSH files, Caddy's state and Tailscale's state and access-control
#           exports
#   REL004  no real deployment value (a public address, a ping URL, an ntfy
#           topic, a tailnet name, a Grafana stack, a B2 or Resend key, the
#           project's hostname) in apps/instance/deploy/ or docs/self-hosting/,
#           and no real hostname in source or tests (#3726)
#   REL005  every image apps/instance/Dockerfile and apps/instance/deploy/vps/
#           name is a Docker Hardened Image from ghcr.io/openzigs/dhi/, pinned
#           by digest, or is named with its reason in
#           apps/instance/deploy/image-exceptions.txt (#3776); under
#           deploy/vps/ a compose image is an `image:` line or a finding, and
#           a file of a type it does not read is a finding (#3729)
#   WF002   the Docker Hub credential (DOCKERHUB_TOKEN, DOCKERHUB_USERNAME) is
#           read only by the `dhi` job of mirror-base-image.yml, which runs on
#           main and never on a pull request, from the `dhi-mirror`
#           environment's secrets (never a `vars.` fallback); no other job
#           names that environment, and no workflow that names the credential
#           has a pull_request or pull_request_target trigger (#3776, #3803)
#   WF003   rules.yml's `checks` job runs scripts/verify-dhi-pins.sh in its
#           `Checks, concurrently` step, the check that makes REL005's and
#           IMG008's trust in ghcr.io/openzigs/dhi/ sound (#3778)
#   XML001  no "--" inside an XML comment (#225)
#   XML002  no XML comment left unclosed (#225)
#   XML003  no CDATA section left unclosed -- the construct that used to switch
#           XML001 and XML002 off for the rest of the file (#229)
#   XML004  no processing instruction left unclosed (#229)
#   SH001   no shell script pipes into `grep -q`, which under `pipefail` can
#           read a match as "no match" (#743)
#   ASSET001 every committed binary is named in ASSETS.toml (#339)
#   ASSET002 every path ASSETS.toml names is really there (#339)
#   ASSET003 every named file reproduces its recorded SHA-256 (#339)
#   ASSET004 every entry's licence is permitted where the file lands (#339)
#   ASSET005 ASSETS.toml itself is present and parses (#339)
#   ASSET006 an entry under a licence that REQUIRES attribution records it
#           -- creator, url and whether it was modified (#357, ADR 0023)
#   ASSET007 a DERIVED entry records everything its derivation needs --
#           input, inputsha256, script and tool together, and modified -- and
#           the script it names is committed (#430, ADR 0026 D-5)
#   ASSET008 every vector or animation file under apps/ or packages/ -- an
#           `.svg`, `.lottie` or `.riv`, or a Lottie `.json` -- is named in
#           ASSETS.toml, text or not (#937)
#   ASSET009 a 3D MODEL under apps/ or packages/ is named in ASSETS.toml,
#           text or not, with an https link to where it came from, and under
#           apps/ its licence is CC0-1.0 or CC-BY-4.0 and no other (#3250,
#           ADR 0049 D-10, ADR 0099 D-5)
#   AGENT001 every topic file under docs/agents/ is named in the root
#           CLAUDE.md, so no agent instruction sits where the index cannot
#           send anybody
#   AGENT002 the root CLAUDE.md stays an index: at most 15 KiB, because every
#           agent session loads it whole on every turn (48 KiB until #1170)
#   AGENT003 an area CLAUDE.md anywhere below the root stays short: at most
#           8 KiB, because Claude Code loads it whenever a session works
#           beneath it (#1170)
#   PRESET001 a built-in preset route file is at most 512 KiB as committed,
#           and the files together at most 2 MiB (#4335, ADR 0112 D-2.3,
#           owner ruling 2026-12-13)
#
# Usage: scripts/check-repo-rules.sh [ROOT]   (ROOT defaults to the repo root)
# Exit:  0 clean, 1 if any rule is violated.

set -uo pipefail

ROOT="${1:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
findings=0

report() {
  printf '%s: %s\n' "$1" "$2" >&2
  findings=$((findings + 1))
}

# --- The trees this repository does not author --------------------------------
#
# `find` arguments, in ONE place, because more than one rule needs them and a
# second copy is a fourth list to keep in step. `.prettierignore` and
# `eslint.config.js` already carry their own for reasons of their own -- Prettier
# reads only the ROOT `.gitignore` and not Capacitor's nested one, and ESLint
# needs Gradle's build output out of its project service -- and #225 asked for
# XML001/XML002 to prune "the same list check-repo-rules.sh already applies
# rather than retyping it". Retyping it here would have made a FOURTH copy that
# could disagree with the other three; an array makes it one copy inside this
# file, used by every walk in it.
#
# `dist`, `build` and `coverage` are build output. `node_modules` and `.git` are
# not ours at all. The last three are the Capacitor trees that `cap sync`
# regenerates and that Capacitor's own nested `.gitignore` therefore keeps out
# of the repository: they are pruned rather than exempted because they do not
# exist in a clean clone, and an entry in `.spdx-exempt` naming an absent file is
# itself a LIC006 violation. The copied web build -- full of bundled `.js` and
# `.css` -- would otherwise make this checker green in CI and red for anyone who
# has run a sync.
#
# ⚠️ An indexed array rather than an associative one, and expanded with
# `"${GENERATED[@]}"` rather than interpolated into a string: this script targets
# the bash on a bare macOS clone, which is 3.2, and a `find` expression that went
# through word splitting would break on the first path containing a space.
#
# ⚠️ `fixtures` is deliberately NOT here, and #229 is where that was settled.
# REL001 used to walk its own inline list which excluded it, beside this one
# which does not; the two disagreed and nobody could say which was right. A
# fixture tree is code this repository AUTHORS and commits, so a key committed
# there is exactly as permanent as a key committed anywhere else -- and the
# content half of REL001 never excluded it in the first place, so the rule
# already disagreed with itself. The resolution is one list: generated output is
# pruned, authored trees are not.
#
# ⚠️ `.claude`, `.gradle` and `.DS_Store` were added by #339, and the reason is
# worth stating because the first two were invisible until a rule walked for
# CONTENT rather than for an extension. All three are ignored -- `.gitignore`
# names `.claude/` and `.DS_Store`, and Capacitor's `apps/mobile/android/
# .gitignore` names `.gradle/` -- so nothing under any of them can be committed
# from this repository, which is the property every rule here is really asking
# about. They are pruned rather than exempted for the same reason the Capacitor
# trees are: they are absent from a clean clone.
#
# What made them worth finding: `.claude/worktrees/` holds git worktrees of
# OTHER branches, which is whole checkouts of this repository. Before #339 this
# walk descended into all of them, so `check-repo-rules.sh` on a machine with
# six worktrees read 3194 files instead of 893 and took 18 s instead of 2 s --
# and REL001's `PRIVATE KEY` grep ran over every one of them. Nothing went red,
# because another branch of this repository passes this repository's rules, so
# there was no symptom until #339's ASSET001 reported another branch's binaries
# as unnamed. `.prettierignore` already carries `.claude/` for the same reason
# and says so at length; this is the same local-only red, one gate across.
#
# ⚠️ REL001 is the rule this costs something, and the cost is named rather than
# glossed: it is the rule whose violation cannot be undone, and #229 resolved an
# earlier disagreement about its reach "towards scanning MORE". Pruning here
# scans less. It is still right, because all three are ignored wholesale -- a key
# under any of them cannot reach a commit from this checkout at all, and a key
# committed on the branch a worktree holds is REL001's business on that branch,
# where this same script runs.
#
# ⚠️ The last three since #1756 are the iOS counterparts of the three Android
# trees, for the same reason: `cap sync ios` copies the web build to
# `ios/App/App/public`, writes `ios/App/App/config.xml` and fills
# `ios/capacitor-cordova-ios-plugins/`, and Capacitor's own
# `apps/mobile/ios/.gitignore` keeps all three out of the repository. Unpruned,
# one local sync made this script report 252 violations, nearly all ASSET001
# over the copied realistic-world binaries.
#
# ⚠️ `__pycache__` since #900: Python writes one beside any module a script
# imports, and the realistic pipeline's Blender scripts import siblings
# (`rider_kit.py`, `gltf_import.py`). Until #900 the only thing keeping a
# stray `.pyc` out of ASSET001 was each script setting
# `sys.dont_write_bytecode` before its import -- one forgotten line from a
# red build with no fix but deleting a directory nobody made on purpose.
# `.gitignore` names it too, which is what every entry here rests on.
GENERATED=(
  -name node_modules -o -name dist -o -name build -o -name coverage -o -name .git
  -o -name .claude -o -name .gradle -o -name .DS_Store -o -name __pycache__
  -o -name capacitor-cordova-android-plugins
  -o -path '*/main/assets/public'
  -o -path '*/main/res/xml/config.xml'
  -o -name capacitor-cordova-ios-plugins
  -o -path '*/ios/App/App/public'
  -o -path '*/ios/App/App/config.xml'
)

# Every file this repository authors: the walk above, with nothing else added.
# REL001 uses it for both of its halves and the XML rules use the same prune, so
# a tree that is invisible to one rule is invisible to all of them rather than
# to whichever list was edited last.
repo_files() {
  find "${ROOT}" \( "${GENERATED[@]}" \) -prune -o -type f -print
}

# The same walk, NUL-separated, for the one consumer that hands its output to
# another program rather than reading it line by line. A newline is a legal
# character in a filename, and `tr '\n' '\0'` over the list above would turn one
# such name into two arguments that match nothing -- a file silently skipped by
# the rule whose violation cannot be undone.
repo_files_z() {
  find "${ROOT}" \( "${GENERATED[@]}" \) -prune -o -type f -print0
}

# Source files we expect to carry an SPDX header. Data and generated formats are
# excluded because a header cannot be added to them without corrupting them.
#
# ⚠️ The Kotlin, Java, Gradle and Android XML extensions are here for #87's
# Android shell. XML is the one that needed a decision rather than a line: an
# `AndroidManifest.xml` we hand-edit is ours and carries the header, and a
# launcher icon that `cap add android` wrote from `@capacitor/cli`'s MIT
# template is not ours and must not claim to be. Those are named, one exact path
# at a time, in `.spdx-exempt` -- see LIC006, which is what stops that list
# growing into a blanket.
#
# ⚠️ `.py` since #430. ADR 0026 D-5 puts the asset pipeline's Blender scripts
# under `apps/` -- a script that does `import bpy` is the one place a GPL
# program's API is named, and `apps/` is the AGPL tree whose licence is
# compatible with it -- and until this line a Python file there passed with no
# header at all. `# SPDX-License-Identifier: ...` is the comment form, and a
# shebang on line 1 leaves four lines for it, which `spdx_of` already reads.
#
# ⚠️ `.swift` since #1756, the first `apps/mobile/ios/` tree. Swift's comment is
# `//`, so the header is the TypeScript one. The four Swift files `cap add ios`
# wrote from Capacitor's MIT template are named in `.spdx-exempt`, one exact
# path at a time, as the Android ones are; a Swift file this repository writes
# carries the header.
source_files() {
  local dir="$1"
  [ -d "${dir}" ] || return 0
  find "${dir}" \
    \( "${GENERATED[@]}" \) -prune -o \
    -type f \( -name '*.ts' -o -name '*.tsx' -o -name '*.js' -o -name '*.jsx' \
               -o -name '*.mjs' -o -name '*.cjs' -o -name '*.css' -o -name '*.sh' \
               -o -name '*.kt' -o -name '*.kts' -o -name '*.java' \
               -o -name '*.gradle' -o -name '*.xml' -o -name '*.py' \
               -o -name '*.swift' \) -print
}

# --- .spdx-exempt: generated scaffolding, named one exact path at a time ------
#
# `cap add android` writes about twenty files from `@capacitor/cli`'s MIT
# template. Stamping `AGPL-3.0-or-later` on them would be wrong twice over: they
# are not our authorship, and MIT requires its notice to travel with a
# substantial portion of the work, which an AGPL header replacing it does not do.
# So they are exempt -- and the exemption is a list of exact paths, with no glob
# syntax accepted, because a glob is how an exemption for twenty files silently
# becomes an exemption for the twenty-first that somebody should have read.
EXEMPT_FILE="${ROOT}/.spdx-exempt"

exempt_paths() {
  [ -f "${EXEMPT_FILE}" ] || return 0
  sed -e 's/#.*//' -e 's/[[:space:]]*$//' "${EXEMPT_FILE}" | grep -v '^$'
}

# ⚠️ The list is read ONCE, and the comparison is still whole-line string
# equality (#1051). `is_exempt` runs for every source file under `apps/` and
# `packages/`, and it used to re-run `exempt_paths` -- a `sed` and a `grep` --
# for each of them: two processes per file, about 2 000 files, on a CI step
# whose commands share two cores. The `case` below matches the quoted path
# between two newlines, so it is literal (a `*` in a path is a character, not
# a glob) and a path that is a prefix or a suffix of an entry is not one.
EXEMPT_LIST=''
EXEMPT_LIST_READ=0

is_exempt() {
  local relative="$1"
  if [ "${EXEMPT_LIST_READ}" -eq 0 ]; then
    EXEMPT_LIST="$(exempt_paths)"
    EXEMPT_LIST_READ=1
  fi
  case $'\n'"${EXEMPT_LIST}"$'\n' in
    *$'\n'"${relative}"$'\n'*) return 0 ;;
  esac
  return 1
}

# The SPDX identifier must appear in the file's opening comment block. We allow
# the first five lines rather than only the first, because a shebang and a
# generated-file banner both legitimately precede it.
#
# One `sed` rather than `head | sed | head` (#1051): the first of the first five
# lines that names an identifier is the one read, and `5q` stops the read there,
# which is what the two `head`s did in three processes.
spdx_of() {
  sed -n \
    -e '/SPDX-License-Identifier:/{' \
    -e 's/.*SPDX-License-Identifier:[[:space:]]*\([A-Za-z0-9.+-]*\).*/\1/p' \
    -e 'q' \
    -e '}' \
    -e '5q' \
    "$1"
}

# --- LIC001 / LIC002: SPDX header matches the directory ----------------------

check_headers() {
  local dir="$1" want="$2" rule="$3" file got relative
  while IFS= read -r file; do
    [ -n "${file}" ] || continue
    relative="${file#"${ROOT}"/}"
    is_exempt "${relative}" && continue
    got="$(spdx_of "${file}")"
    if [ -z "${got}" ]; then
      report "${rule}" "${file#"${ROOT}"/}: no SPDX-License-Identifier in the first 5 lines (expected ${want})"
    elif [ "${got}" != "${want}" ]; then
      report "${rule}" "${file#"${ROOT}"/}: SPDX header is ${got}, but its path requires ${want}"
    fi
  done < <(source_files "${dir}")
}

check_headers "${ROOT}/packages" "Apache-2.0" LIC001
check_headers "${ROOT}/apps" "AGPL-3.0-or-later" LIC002

# --- LIC006: every exemption names a file that is really there ---------------
#
# An exemption list is the classic vacuous pass: it costs nothing to add a line
# and nothing ever tells you the line stopped meaning something. So a stale
# entry is a violation. Two things follow, and both are the point. A file
# regenerated under a new name lands OUTSIDE the list and fails LIC001/LIC002
# until somebody rules on it, which is the fail-closed direction. And a
# speculative entry -- exempting a path before the file exists -- cannot be
# added at all.
#
# A directory is refused for the same reason a glob is, and separately, because
# `[ -e ]` would happily accept one: an entry naming `apps/mobile/android` reads
# in review as a blanket over the tree, and whether it behaves as one is then a
# property of how `is_exempt` happens to compare strings. Refusing it makes the
# list mean one thing.
check_exemptions() {
  local entry
  while IFS= read -r entry; do
    case "${entry}" in
      *'*'* | *'?'* | *'['*)
        report LIC006 ".spdx-exempt: ${entry}: glob syntax is not accepted; name each file"
        continue
        ;;
      /* | *'..'*)
        report LIC006 ".spdx-exempt: ${entry}: entries are repository-relative paths"
        continue
        ;;
    esac
    if [ -d "${ROOT}/${entry}" ]; then
      report LIC006 ".spdx-exempt: ${entry}: names a directory; exempt each file"
      continue
    fi
    [ -e "${ROOT}/${entry}" ] || \
      report LIC006 ".spdx-exempt: ${entry}: no such file; a stale exemption is not an exemption"
  done < <(exempt_paths)
}

check_exemptions

# --- LIC003: manifest licence field matches the directory --------------------

check_manifests() {
  local dir="$1" want="$2" manifest declared
  [ -d "${dir}" ] || return 0
  while IFS= read -r manifest; do
    [ -n "${manifest}" ] || continue
    declared="$(sed -n 's/.*"license"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "${manifest}" | head -n 1)"
    if [ -z "${declared}" ]; then
      report LIC003 "${manifest#"${ROOT}"/}: no \"license\" field (expected \"${want}\")"
    elif [ "${declared}" != "${want}" ]; then
      report LIC003 "${manifest#"${ROOT}"/}: declares \"${declared}\", but its path requires \"${want}\""
    fi
  done < <(find "${dir}" -name node_modules -prune -o -type f -name package.json -print)
}

check_manifests "${ROOT}/packages" "Apache-2.0"
check_manifests "${ROOT}/apps" "AGPL-3.0-or-later"

# --- LIC004: each leaf package carries its own LICENSE ------------------------
# ADR 0001: "A package that does not do both is AGPL by default." The path rule
# does not replace the per-package file, it backs it up.
#
# Both trees, not only packages/. docs/agents/licence-boundary.md section 3 says "each package still
# carries its own LICENSE file AND a matching license manifest field -- belt and
# braces", and it says it of apps/ as well. Checking only one tree meant deleting
# apps/web/LICENSE failed nothing.

check_package_licences() {
  local dir="$1" licence="$2" manifest pkgdir
  [ -d "${dir}" ] || return 0
  while IFS= read -r manifest; do
    [ -n "${manifest}" ] || continue
    pkgdir="$(dirname "${manifest}")"
    if [ ! -f "${pkgdir}/LICENSE" ] && [ ! -f "${pkgdir}/LICENSE.txt" ]; then
      report LIC004 "${pkgdir#"${ROOT}"/}: no LICENSE file; every ${licence} leaf package carries its own"
    fi
  done < <(find "${dir}" -name node_modules -prune -o -type f -name package.json -print)
}

check_package_licences "${ROOT}/packages" "Apache-2.0"
check_package_licences "${ROOT}/apps" "AGPL-3.0-or-later"

# --- SCOPE001: no ANT+ anywhere in a source tree ------------------------------
# Owner decision D2. Documentation may name ANT+ to explain why it is excluded;
# a source tree may not, because naming it there means someone started building it.

# The pattern is anchored on a non-word character rather than bare `ant[+]`.
# Without that anchor `quadrant+1` and `CONSTANT+2` both match -- and the package
# where that arithmetic lives, packages/physics, is the one place it is certain
# to appear. `[[:<:]]`/`\b` are not portable between GNU and BSD grep, so the
# boundary is spelled out as "start of line, or a character that is not part of
# an identifier".
ANTPLUS_RE='(^|[^[:alnum:]_])(ant[+]|ant-plus|antplus|thisisant)'

# Scoped to SOURCE files, not to the whole tree. CLAUDE.md and ADR 0005 both say
# documentation may name ANT+ to explain why it is excluded; scanning every file
# under packages/ made `packages/sensors/README.md` doing exactly that fail the
# build, so the checker contradicted the rule it exists to enforce.
for dir in "${ROOT}/packages" "${ROOT}/apps"; do
  [ -d "${dir}" ] || continue
  while IFS= read -r file; do
    [ -n "${file}" ] || continue
    if grep -qiE "${ANTPLUS_RE}" "${file}" 2>/dev/null; then
      report SCOPE001 "${file#"${ROOT}"/}: ANT+ is out of scope permanently (owner decision D2, ADR 0005 \"Scope exclusions\")"
    fi
  done < <(source_files "${dir}")
done

# ⚠️ **And the manifests, which `source_files` does not return.** #15's fifth
# acceptance criterion is that "no ANT+ code, dependency, permission or string
# appears anywhere in the client, asserted by grep in CI", and it calls that the
# thing "that stops the scope quietly returning". Three of those four were
# covered: code by the extension list, permission by `*.xml` reaching an
# `AndroidManifest.xml` since #87, string by both. **A dependency was not** --
# `source_files` returns no `.json` at all, so `"ant-plus": "^1.0.0"` in a
# `package.json` passed a rule written to forbid exactly that.
#
# It is a separate loop rather than a `.json` entry in `source_files`, because
# that function's other caller is the SPDX header check and a `package.json`
# carries no header. Scoped to manifests rather than to every `.json` for the
# same reason the loop above is scoped to source: a fixture or a lockfile may
# legitimately mention a name it is not adopting.
for dir in "${ROOT}/packages" "${ROOT}/apps"; do
  [ -d "${dir}" ] || continue
  while IFS= read -r file; do
    [ -n "${file}" ] || continue
    if grep -qiE "${ANTPLUS_RE}" "${file}" 2>/dev/null; then
      report SCOPE001 "${file#"${ROOT}"/}: an ANT+ dependency is out of scope permanently (owner decision D2)"
    fi
  done < <(find "${dir}" -name node_modules -prune -o -type f -name package.json -print)
done

# --- WF001: pull_request_target is banned in workflows ------------------------
# CLAUDE.md section 8. That trigger runs against the base repository with access
# to secrets, and unlike `pull_request` it is not covered by the fork approval
# gate at all -- so a fork's workflow change executes before anyone reviews it.
# This repository is public, which is exactly the population that vector needs.
#
# Scoped to .github/workflows/ rather than the whole tree, for the same reason
# SCOPE001 is scoped to source: CLAUDE.md and CONTRIBUTING.md have to be able to
# name the trigger in order to ban it. A checker that fails on the file stating
# the rule contradicts the rule.
#
# Matched as a fixed string with no word boundary. Unlike ANT+ there is no
# benign substring to collide with, and a bare occurrence anywhere in a workflow
# -- including inside a comment, ready to be uncommented -- is what we want to
# catch.

if [ -d "${ROOT}/.github/workflows" ]; then
  while IFS= read -r workflow; do
    [ -n "${workflow}" ] || continue
    if grep -qF 'pull_request_target' "${workflow}" 2>/dev/null; then
      report WF001 "${workflow#"${ROOT}"/}: pull_request_target is banned (CLAUDE.md section 8); use pull_request, which cannot read secrets from a fork"
    fi
  done < <(find "${ROOT}/.github/workflows" -type f \( -name '*.yml' -o -name '*.yaml' \) -print)
fi

# --- WF002: the Docker Hub credential belongs to one job (#3776) --------------
# The owner's update of 2026-12-05 on #3776: the read-only Docker Hub token
# (the repository secret DOCKERHUB_TOKEN and the variable DOCKERHUB_USERNAME)
# is used only by mirror-base-image.yml's `dhi` job, on main (a push, a
# schedule or by hand), never on a pull request, and no other workflow may
# name either. A repository secret is readable by any workflow on a push or a
# same-repo pull request, so this is the only lock there is: without it a
# later workflow could read the token, or the `dhi` job could lose its `if:`
# and run beside a pull request's code.
#
# The `if:` is not enough on its own: a same-repository pull request that
# edits the workflow runs its OWN copy, `if:` included, with the repository's
# secrets. So a workflow that names the credential may not have a
# `pull_request` or `pull_request_target` trigger at all -- as a key under
# `on:`, an item of an `on:` list, or inline (`on: pull_request`,
# `on: [push, pull_request]`). An `if:` that compares github.event_name with
# 'pull_request' is not a trigger and is not matched.
#
# Since the owner's ruling of 2026-12-05 on #3803 the credential is the
# secrets of the GitHub environment `dhi-mirror`, which only `main` can deploy
# to. So the `dhi` job must carry `environment: dhi-mirror` (without it the
# job would read nothing, or a repository secret of the same name, which the
# owner deletes after the first mirror run with the environment), must not
# fall back to a `vars.` value, and no other job in any workflow may name the
# environment.
#
# Comment lines are skipped, because a workflow's header may name the secret
# to explain who may use it; a use is on a line that is not a comment.
# Scoped to .github/workflows/, like WF001.
WF002_MIRROR='mirror-base-image.yml'
WF002_NAMES='DOCKERHUB_(TOKEN|USERNAME)'
WF002_ENVIRONMENT='dhi-mirror'
WF002_PR_EVENT="[\"']?pull_request(_target)?[\"']?"
WF002_TRIGGERS="^[[:space:]]*(-[[:space:]]*)?${WF002_PR_EVENT}[[:space:]]*(:.*)?\$|^[\"']?on[\"']?:.*(^|[^A-Za-z0-9_])pull_request"

check_dockerhub_credential() {
  local workflow relative number start end job guarded uses
  [ -d "${ROOT}/.github/workflows" ] || return 0
  while IFS= read -r workflow; do
    [ -n "${workflow}" ] || continue
    relative="${workflow#"${ROOT}"/}"
    start=0
    end=0
    if [ "${workflow##*/}" = "${WF002_MIRROR}" ]; then
      start="$(grep -nE '^  dhi:[[:space:]]*$' "${workflow}" | head -n 1 | cut -d: -f1)"
      start="${start:-0}"
      if [ "${start}" -gt 0 ]; then
        end="$(tail -n +"$((start + 1))" "${workflow}" | grep -nE '^  [A-Za-z0-9_-]+:' | head -n 1 | cut -d: -f1)"
        if [ -n "${end}" ]; then end=$((start + end)); else end=$(($(wc -l < "${workflow}") + 1)); fi
        job="$(sed -n "${start},$((end - 1))p" "${workflow}")"
        guarded=1
        [[ "${job}" == *"github.event_name != 'pull_request'"* ]] || guarded=0
        [[ "${job}" == *"github.ref == 'refs/heads/main'"* ]] || guarded=0
        if [ "${guarded}" -eq 0 ]; then
          report WF002 "${relative}:${start}: the dhi job reads the Docker Hub credential but is not limited to main and refused on a pull request (if: github.event_name != 'pull_request' && github.ref == 'refs/heads/main'); a pull request's code would run beside the token (#3776)"
        fi
        if ! grep -qE "^    environment:[[:space:]]*${WF002_ENVIRONMENT}[[:space:]]*\$" <<< "${job}"; then
          report WF002 "${relative}:${start}: the dhi job does not run in the ${WF002_ENVIRONMENT} environment (environment: ${WF002_ENVIRONMENT}); the Docker Hub credential is that environment's secrets, which only main can deploy to (#3803)"
        fi
      fi
    fi
    uses="$(grep -vE '^[[:space:]]*#' "${workflow}" | grep -cE "${WF002_NAMES}" || true)"
    if [ "${uses:-0}" -gt 0 ]; then
      while IFS=: read -r number _; do
        [ -n "${number}" ] || continue
        report WF002 "${relative}:${number}: a workflow that names the Docker Hub credential has a pull_request or pull_request_target trigger; a same-repository pull request runs its own copy of the workflow, if: and all, beside the repository secret (#3776)"
      done < <(grep -nE "${WF002_TRIGGERS}" "${workflow}" | grep -vE '^[0-9]+:[[:space:]]*#' || true)
    fi
    while IFS=: read -r number _; do
      [ -n "${number}" ] || continue
      if [ "${start}" -gt 0 ] && [ "${number}" -gt "${start}" ] && [ "${number}" -lt "${end}" ]; then
        continue
      fi
      report WF002 "${relative}:${number}: names the Docker Hub credential outside the dhi job of ${WF002_MIRROR}; only that job, on main, may read DOCKERHUB_TOKEN and DOCKERHUB_USERNAME (#3776)"
    done < <(grep -nE "${WF002_NAMES}" "${workflow}" | grep -vE '^[0-9]+:[[:space:]]*#' || true)
    while IFS=: read -r number _; do
      [ -n "${number}" ] || continue
      report WF002 "${relative}:${number}: reads the Docker Hub credential from vars.; it is the ${WF002_ENVIRONMENT} environment's secrets only, with no fallback (#3803)"
    done < <(grep -nE "vars\.${WF002_NAMES}" "${workflow}" | grep -vE '^[0-9]+:[[:space:]]*#' || true)
    while IFS=: read -r number _; do
      [ -n "${number}" ] || continue
      if [ "${start}" -gt 0 ] && [ "${number}" -gt "${start}" ] && [ "${number}" -lt "${end}" ]; then
        continue
      fi
      report WF002 "${relative}:${number}: names the ${WF002_ENVIRONMENT} environment outside the dhi job of ${WF002_MIRROR}; only that job may use it, since its secrets are the Docker Hub credential (#3803)"
    done < <(grep -nE "(^|[^A-Za-z0-9_-])${WF002_ENVIRONMENT}([^A-Za-z0-9_-]|\$)" "${workflow}" | grep -vE '^[0-9]+:[[:space:]]*#' || true)
  done < <(find "${ROOT}/.github/workflows" -type f \( -name '*.yml' -o -name '*.yaml' \) -print | LC_ALL=C sort)
}

check_dockerhub_credential

# --- WF003: the DHI pins are verified in the required check (#3778) ----------
# REL005 and IMG008 accept an image because its NAME is under
# ghcr.io/openzigs/dhi/, and that is sound only because
# scripts/verify-dhi-pins.sh verifies every such pin in the required `checks`
# shard: any branch's workflow with `packages: write` could push to that path.
# Without this rule, deleting the one line that runs it from rules.yml left
# every other check green (#3803's review). So the `checks` job's
# `Checks, concurrently` step must carry it, as its own entry. Skipped when
# rules.yml or scripts/verify-dhi-pins.sh is absent: without the first there
# is no required check for the line to be missing from, and without the
# second the line would run nothing, which the shard itself fails on.
WF003_WORKFLOW='.github/workflows/rules.yml'
WF003_ENTRY="^[[:space:]]+'DHI pins'[[:space:]]+'bash scripts/verify-dhi-pins\.sh'[[:space:]]*\$"

check_dhi_pins_step() {
  local workflow="${ROOT}/${WF003_WORKFLOW}" job step
  [ -f "${workflow}" ] && [ -f "${ROOT}/scripts/verify-dhi-pins.sh" ] || return 0
  job="$(awk '/^  checks:[[:space:]]*$/ { inside = 1; next } inside && /^  [A-Za-z0-9_-]+:/ { exit } inside' "${workflow}")"
  step="$(printf '%s\n' "${job}" | awk '/^      - name: Checks, concurrently[[:space:]]*$/ { inside = 1; next } inside && /^      - / { exit } inside')"
  if ! grep -qE "${WF003_ENTRY}" <<< "${step}"; then
    report WF003 "${WF003_WORKFLOW}: the checks job's 'Checks, concurrently' step does not run 'DHI pins' 'bash scripts/verify-dhi-pins.sh'; without it a pin under ghcr.io/openzigs/dhi/ is trusted unverified (#3778)"
  fi
}

check_dhi_pins_step

# --- ADR001 / ADR002: ADR numbering and naming --------------------------------
#
# ADR001 reports BOTH colliding paths and tells the reader neither of them is
# the one to renumber. That is not politeness: this loop walks `find | sort`, so
# the file it reaches second is whichever slug sorts later, which carries no
# information at all about which file is new. The message it used to print --
# "<the second one>: ADR number NNNN is already taken; renumber before merging"
# -- was therefore wrong about half the time, and its wrong half named a MERGED
# ADR. Those are cited by number from other ADRs and from docs/architecture.md,
# so renumbering one is precisely the thing the ownership table exists to
# prevent. Found in #118, from ADR 0009's own mutation test.
#
# The pairs are accumulated in a space-delimited string rather than an
# associative array: this script targets the bash on a bare macOS clone, which
# is 3.2 and has none. Both fields are safe to pack that way because ADR002 runs
# FIRST and `continue`s, so anything reaching here matches NNNN-kebab-case.md
# and can contain neither a space nor a colon.

if [ -d "${ROOT}/docs/adr" ]; then
  seen_pairs=" "
  while IFS= read -r adr; do
    [ -n "${adr}" ] || continue
    base="$(basename "${adr}")"
    if ! grep -qE '^[0-9]{4}-[a-z0-9]+(-[a-z0-9]+)*\.md$' <<< "${base}"; then
      report ADR002 "docs/adr/${base}: filename must be NNNN-kebab-case.md"
      continue
    fi
    number="${base%%-*}"
    case "${seen_pairs}" in
      *" ${number}:"*)
        rest="${seen_pairs#* "${number}":}"
        first="${rest%% *}"
        report ADR001 "docs/adr/${first} and docs/adr/${base} share ADR number ${number}; the one that is not yet merged must be renumbered -- see the ownership table in docs/architecture.md" ;;
      *)
        seen_pairs="${seen_pairs}${number}:${base} " ;;
    esac
  done < <(find "${ROOT}/docs/adr" -type f -name '*.md' | sort)
fi

# --- ADR003: an amendment is appended, and only appended -----------------------
#
# ADR 0013 (#147) establishes the one lighter-than-supersession mechanism this
# repository has: a dated entry APPENDED to an "## Amendments" section at the
# end of an accepted ADR, recording that a statement of fact in the body has
# become false. The body itself is still never edited.
#
# That convention needs a gate for the reason CLAUDE.md section 8 gives for
# banning pull_request_target with a rule rather than a paragraph: the two
# things it distinguishes -- appending a note, and editing the body while
# calling it an amendment -- produce diffs that look similar in review and are
# opposites in what they do to the record. Three properties are checkable from
# the file alone:
#
#   one section   a second "## Amendments" heading is a pile, not a log
#   last section  anything after it means the note went INTO the body
#   dated entries an undated note cannot be placed against the ADR's own date
#
# Whether the change was literally an append is a property of the diff, not of
# the file, and is deliberately NOT checked here -- a rule that reads git
# history would not run on the bare clone this script is written for.
#
# Matched on '^## Amendments' anchored at a level-2 heading. An ADR that
# DISCUSSES the convention -- 0013 does -- names it as a '### Amendments'
# sub-heading, and shows the shape it prescribes inside a fence. Neither is the
# section, so the fences are blanked before anything is matched: without that,
# the rule would make its own ADR unwritable, because 0013's worked example puts
# '## Amendments' at column one and '## Consequences' after it.

# Replace every fenced line, and the fence markers, with a blank line. Line
# NUMBERING is preserved -- the section's position matters and an editor's line
# numbers are what a reader has -- so this blanks rather than deletes. Only
# backtick fences: this repository writes no tilde-fenced block, and a rule that
# guesses at a syntax nobody uses is a rule nobody can predict.
strip_fences() {
  awk '
    /^[[:space:]]*```/ { infence = !infence; print ""; next }
    { print (infence ? "" : $0) }
  ' "$1"
}

#
# Every message carries the line the reader has to go and look at. An ADR here
# runs to several hundred lines, and "something follows it" without a number
# sends the reader back to scroll for what -- the same complaint #118 made of
# ADR001's old message. The numbers are the FILE's, which is what `strip_fences`
# blanking rather than deleting is for.

# A numbered (`grep -n`) amendment entry that opens with a bold ISO date. ONE
# definition, used with `grep -E` to select the dated entries and with `grep -vE`
# to select the undated ones, because two spellings of "dated" drift and the
# pair are each other's complement by construction.
DATED_ENTRY='^[0-9]+:-[[:space:]]+\*\*[0-9]{4}-[0-9]{2}-[0-9]{2}\*\*[[:space:]]'

check_adr_amendments() {
  local adr base body start after following entries numbered undated
  local fences date previous
  while IFS= read -r adr; do
    [ -n "${adr}" ] || continue
    base="$(basename "${adr}")"

    # An UNCLOSED fence would blank the whole rest of the file, which does not
    # weaken this rule -- it switches it off, silently, for that ADR. The
    # heading disappears, so `start` is empty and the file is skipped whole:
    # a section that is not last, an entry with no date and a second section
    # all pass. Reported before anything else is read, because everything
    # after it is read through `strip_fences`. #150's review found the same
    # shape in the test harness (a guard that printed a failure and could not
    # fail the build); a rule a typo can disable is worse than one that misses
    # a case, because nothing tells you it happened.
    fences="$(grep -c '^[[:space:]]*```' "${adr}")"
    if [ $((fences % 2)) -ne 0 ]; then
      report ADR003 "docs/adr/${base}: unclosed code fence (${fences} fence lines, an odd number); everything after the last one is read as code, which would hide an '## Amendments' section and anything wrong inside it (ADR 0013)"
      continue
    fi

    body="$(strip_fences "${adr}")"

    # Line numbers of every level-2 Amendments heading, oldest first.
    start="$(printf '%s\n' "${body}" | grep -n '^## Amendments[[:space:]]*$' | cut -d: -f1)"
    [ -n "${start}" ] || continue

    if [ "$(printf '%s\n' "${start}" | wc -l | tr -d '[:space:]')" -gt 1 ]; then
      report ADR003 "docs/adr/${base}: two '## Amendments' sections, at lines $(printf '%s' "${start}" | tr '\n' ' ' | sed 's/ $//' | sed 's/ / and /g'); an amendment is a new dated entry in the one section, not a second section (ADR 0013)"
      continue
    fi

    after="$(printf '%s\n' "${body}" | tail -n +"$((start + 1))")"

    # ANY heading at column one, not only a level-2 one. "Nothing follows the
    # section" is the rule; a '# Appendix' or a '### Postscript' after it is the
    # same defect as a '## Notes', and matching '^## ' alone let the first of
    # those through (#150's review). An entry is a bullet, so no legitimate
    # amendment puts a heading here.
    #
    # A setext heading -- 'Notes' underlined with hyphens -- is deliberately NOT
    # matched. This repository writes none, a row of hyphens at column one is
    # also a horizontal rule and a table separator, and `strip_fences` already
    # settles the same question the same way: a rule that guesses at a syntax
    # nobody uses is a rule nobody can predict.
    following="$(printf '%s\n' "${after}" | grep -n -m 1 -E '^#{1,6} ')"
    if [ -n "${following}" ]; then
      report ADR003 "docs/adr/${base}: '## Amendments' (line ${start}) must be the last section, but '${following#*:}' follows it at line $((start + ${following%%:*})); an amendment is appended to the end of the file, never inserted into the body (ADR 0013)"
      continue
    fi

    entries="$(printf '%s\n' "${after}" | grep -n '^-[[:space:]]')"
    if [ -z "${entries}" ]; then
      report ADR003 "docs/adr/${base}: '## Amendments' (line ${start}) has no entries; a section that records nothing reads as though it records something (ADR 0013)"
      continue
    fi

    # Every top-level bullet is an entry and every entry is dated. A wrapped
    # entry continues on an INDENTED line, which is not matched here, so a
    # paragraph-length amendment is not read as a pile of undated ones.
    #
    # The date's SHAPE is checked, not its validity: "2026-13-99" passes. A
    # calendar in bash 3.2 without GNU date is not worth the lines, and the
    # failure it would catch -- a typo in a date nobody disputes -- is not the
    # one this rule exists for.
    #
    # `-[[:space:]]` here and in the entry match above, not `- `: a tab after
    # the bullet hyphen is a list item in every Markdown renderer, and matching
    # it as an entry while requiring a literal space to see its date reported a
    # correctly dated entry as undated (#150's review). The two patterns have to
    # admit the same whitespace or the second is judging a line the first
    # already misread.
    while IFS= read -r numbered; do
      [ -n "${numbered}" ] || continue
      undated="${numbered#*:}"
      report ADR003 "docs/adr/${base}: line $((start + ${numbered%%:*})): amendment entry must open with a bold ISO date, as in \"- **2026-09-05** — ...\"; found \"${undated}\" (ADR 0013)"
    done < <(printf '%s\n' "${entries}" | grep -vE "${DATED_ENTRY}")

    # Dates never go backwards. This is the one part of "it was an append" that
    # IS visible in the file: an entry put at the TOP of the section -- the
    # natural move if you read the section as a newest-first changelog -- leaves
    # an older date below a newer one, and D-4 makes the section an append-only
    # log. It cannot catch an append carrying a backdated date, and does not
    # claim to; ISO dates sort lexically, which is why no date parsing happens.
    #
    # A STRING comparison, deliberately, not `-lt` on the digits: this text
    # comes from a fork's tree, and arithmetic is the one context where a
    # `$(( ))` inside it would be evaluated. Both operands are fixed-width and
    # matched by DATED_ENTRY, so they are digits and hyphens in the same
    # positions, and no locale collates ASCII digits out of order.
    previous=""
    while IFS= read -r numbered; do
      [ -n "${numbered}" ] || continue
      date="${numbered#*\*\*}"
      date="${date:0:10}"
      if [ -n "${previous}" ] && [[ "${date}" < "${previous}" ]]; then
        report ADR003 "docs/adr/${base}: line $((start + ${numbered%%:*})): amendment entry dated ${date} follows one dated ${previous}; the section is an append-only log, so its dates never go backwards (ADR 0013 D-4)"
      fi
      previous="${date}"
    done < <(printf '%s\n' "${entries}" | grep -E "${DATED_ENTRY}")
  done < <(find "${ROOT}/docs/adr" -type f -name '*.md' | sort)
}

if [ -d "${ROOT}/docs/adr" ]; then
  check_adr_amendments
fi

# --- ADR004: an ADR declares the four sections docs/agents/conventions.md section 7 requires ---
#
# docs/agents/conventions.md section 7: *"ADRs: docs/adr/NNNN-kebab-case.md, with **Status,
# Context, Decision, Consequences**"*. Until #416 that sentence was enforced by
# nothing. ADR001 checks numbers, ADR002 checks filenames and ADR003 checks the
# shape of an Amendments section -- all three are about numbering and
# amendments, and none of them reads the document's own required structure.
# Measured on 2026-09-20: deleting the `- **Status**: Accepted` line from
# docs/adr/0024-offline-and-caching-posture.md left this script reporting clean
# at exit 0.
#
# That is the "a rule that cannot fire" shape this file already carries five
# instances of (DOC002, XML002, XML003, XML004, LIC006's stale entry) -- sitting
# this time INSIDE the rule written because of it. ADR003 exists to stop an
# amendment section being malformed, and the document around it could be
# missing every section the convention names.
#
# Status is the one that costs something. It is how a reader knows whether a
# decision is Accepted, Proposed or Superseded, and this repository's whole
# practice rests on it: section 7 says an ADR is amended by a NEW ADR that
# supersedes it and that Status does not change on an amendment, so a document
# with no Status cannot be read against that rule at all.
#
# ## The matcher, decided deliberately (#416's fourth criterion)
#
# Section 7's wording is prose; the documents on disk are not. All 23 ADRs in
# the tree write Status as a bold label line -- `- **Status**: Accepted` -- and
# the other three as level-2 headings. A rule accepting only one of those
# spellings rejects a valid document; a rule accepting any line that CONTAINS
# the word passes a document that merely mentions it, which is most of them
# (every ADR here discusses its own consequences in prose). So:
#
#   Context, Decision, Consequences   a level-2 heading whose text is the word,
#                                     as a WHOLE word: `## Decision` and
#                                     `## Decision: what was chosen` both count,
#                                     `## Decisions` and a sentence containing
#                                     "the decision" do not.
#   Status                            the same heading form, OR a bold label at
#                                     the start of a line, with or without a
#                                     list bullet: `- **Status**:` and
#                                     `**Status**:` both count. It is metadata
#                                     rather than a section of prose, which is
#                                     why it alone gets the second form -- and
#                                     why the other three deliberately do not:
#                                     a `- **Decision**: yes` line would be a
#                                     summary, not the section section 7 asks
#                                     for.
#
# Level 2 exactly, not `#{1,6}`: `## ` is what every ADR here uses and what
# ADR003 anchors its own matching on, and a `### Decision` inside a Context
# section is a sub-heading rather than the decision.
#
# ## What it deliberately does not check
#
# Whether the Decision section says anything sensible. This is a shape rule, and
# #416 says so in as many words.
#
# ⚠️ It also does not reach docs/spikes/ or docs/validation/, and until #493 the
# whole ADR00* family said the same -- which was right for THIS rule and wrong
# for the numbering one. Section 7 scopes the ADR00* rules to docs/adr/ because a
# spike "is not an ADR and does not decide anything": it has no Status, no
# Decision and no Consequences, so asking it for them would be asking a
# measurement to be a decision. Nothing about that argument reaches number
# UNIQUENESS. A spike is cited by number exactly as an ADR is, and section 7
# forbids renumbering one at all, so a collision there is worse than a collision
# here. So half the family moved and half did not:
#
#   ADR003, ADR004   still docs/adr/ only, and deliberately. A spike has none of
#                    the sections they read.
#   ADR001, ADR002   have SIBLINGS -- SPIKE001 and SPIKE002 below -- rather than
#                    a widened scope, because the two failures want different
#                    words. ADR001 tells the reader to renumber the unmerged
#                    file; that sentence is wrong for a spike, where the unmerged
#                    file takes the next free number and NOTHING is renumbered.
#
# docs/validation/ is deliberately left out of both (#493's own scope note): its
# numbers are cited by nothing outside itself, so a collision there is cheap, and
# widening to it is a decision to take rather than a side effect.
#
# ⚠️ Fences are blanked first, for ADR003's reason and with the same
# consequence. ADR 0013 shows the shape it prescribes inside a fence, and #416's
# own successor would want to quote `## Decision` in one; a fenced example is an
# example, not a section. An UNCLOSED fence would blank the rest of the file and
# make every section after it vanish -- so this rule would fire on a document
# that is fine, blaming the wrong thing. ADR003 already reports an odd fence
# count and the build is red either way, so this skips the file and says so
# rather than reporting a second, misleading finding. `check-repo-rules.test.sh`
# carries the case that proves the build still goes red there.
ADR_REQUIRED_SECTIONS="Status Context Decision Consequences"

# Appended to the message for Status alone, which is the one section with a
# second accepted spelling and therefore the one whose failure message would
# otherwise send an author to add a heading no ADR in the tree has.
ADR_STATUS_HINT=" (or a '- **Status**:' line)"

check_adr_sections() {
  local adr base body fences section hint
  while IFS= read -r adr; do
    [ -n "${adr}" ] || continue
    base="$(basename "${adr}")"

    fences="$(grep -c '^[[:space:]]*```' "${adr}")"
    if [ $((fences % 2)) -ne 0 ]; then
      # ADR003 owns this one. See the note above.
      continue
    fi

    body="$(strip_fences "${adr}")"

    # ⚠️ A HERE-STRING rather than `printf ... | grep -q`, and this one cost a
    # red CI run. `grep -q` exits at the first match and closes the pipe, and a
    # producer still writing then dies of SIGPIPE; this script runs under
    # `set -o pipefail`, so the PIPELINE reports the producer's failure -- and
    # the `if` reads as "no match" for a document that matched. ⚠️ It is NOT
    # about the pipe buffer, which is what this comment said until #743: on
    # Linux bash's `printf` builtin writes a multi-line argument one LINE per
    # `write(2)`, so ANY producer of two or more lines can still be writing
    # when grep exits on a match that is not on its last line. How often that
    # loses the race depends on the scheduler, which is why it passed on a Mac
    # and on the Ubuntu runner reported `printf: write error: Broken pipe` and
    # then said six ADRs with a Status line had none. Only a producer of ONE
    # line is safe, and since #743 no `| grep -q` is left in scripts/ at all:
    # SH001 below refuses one, so this is not a rule anybody has to remember.
    for section in ${ADR_REQUIRED_SECTIONS}; do
      hint=""
      if grep -qE "^##[[:space:]]+${section}([[:space:]]*$|[[:space:]]|:)" <<< "${body}"; then
        continue
      fi
      if [ "${section}" = "Status" ]; then
        if grep -qE '^-?[[:space:]]*\*\*Status\*\*[[:space:]]*:' <<< "${body}"; then
          continue
        fi
        hint="${ADR_STATUS_HINT}"
      fi
      report ADR004 "docs/adr/${base}: no '${section}' section; docs/agents/conventions.md section 7 requires Status, Context, Decision and Consequences in every ADR, as a '## ${section}' heading${hint}"
    done
  done < <(find "${ROOT}/docs/adr" -type f -name '*.md' | sort)
}

if [ -d "${ROOT}/docs/adr" ]; then
  check_adr_sections
fi

# --- SPIKE001 / SPIKE002 / SPIKE003: spike numbering and naming (#493) ---------
#
# ADR001 and ADR002 walk docs/adr/ alone, and until #493 nothing replaced the
# half of that scoping which had no reason behind it. The note above
# ADR_REQUIRED_SECTIONS says which half moved and why; this is the half that
# moved.
#
# The defect is this repository's own recurring shape, arrived at from a new
# direction: THE GREEN RESULT IS INDISTINGUISHABLE FROM THE CORRECT ONE. Two
# spike write-ups at one number are two differently-named NEW files, so git has
# no conflict to report and merges them clean; no gate read docs/spikes/ at all;
# and the only accidental signal was an adjacent-row conflict in
# docs/architecture.md's spike table, which depends on where the rows happen to
# land. It is not hypothetical -- both live collisions were caught by a person
# reading two diffs:
#
#   0005   main carries 0005-live-racing-patent-read.md (#466); PR #471 adds
#          0005-realism-on-the-device-floor.md
#   0006   two branches running in parallel on 2026-09-22 each took 0006
#
# And it is STRICTLY WORSE than the ADR case ADR001 exists for. An ADR that
# collides can be renumbered before it merges; docs/agents/conventions.md section 7 says of a
# spike "Do not renumber one", full stop, so a collision discovered after merge
# has no cheap repair at all.
#
# ⚠️ SPIKE001 is a new id rather than a widening of ADR001, and the reason is in
# the two messages. ADR001 says the unmerged file "must be renumbered"; for a
# spike that sentence is wrong -- the unmerged file takes the NEXT FREE number,
# and neither file is renumbered. A rule whose message tells a contributor to do
# the one thing the convention forbids is worse than no message.
#
# ⚠️ SPIKE003 is what stops the other two passing over nothing, and it is the
# LIC006 argument applied to a directory: a rule that walks a path which is not
# there reports clean for ever. Renaming docs/spikes/ would silence SPIKE001 and
# SPIKE002 completely while every run stayed green -- which is #142's defect
# shape (a gate whose selector fails closed against deletion and OPEN against
# renaming), and check-wiring.mjs's WATCHED_PREFIXES takes the same position for
# the same reason. So the directory is ASSERTED to exist and to hold at least one
# write-up, exactly as ASSET005 asserts ASSETS.toml is present rather than
# treating an absent manifest as nothing to check. The cost is that every fixture
# tree has to carry one, which check-repo-rules.test.sh's `new_fixture` does in
# one line -- the same cost ASSET005 already charges.
#
# The pairs are accumulated in a space-delimited string for ADR001's reason: this
# script targets the bash on a bare macOS clone, which is 3.2 and has no
# associative arrays. Both fields are safe to pack that way because SPIKE002 runs
# FIRST and `continue`s, so anything reaching the collision test matches
# NNNN-kebab-case.md and can contain neither a space nor a colon.

SPIKE_DIR="docs/spikes"

check_spikes() {
  local spike base number rest first seen_pairs found

  if [ ! -d "${ROOT}/${SPIKE_DIR}" ]; then
    report SPIKE003 "${SPIKE_DIR}/: the directory is not there, so SPIKE001 and SPIKE002 would walk nothing and report clean for ever; if the spike write-ups have moved, move this rule with them (#493)"
    return
  fi

  seen_pairs=" "
  found=0
  while IFS= read -r spike; do
    [ -n "${spike}" ] || continue
    found=$((found + 1))
    base="$(basename "${spike}")"
    if ! grep -qE '^[0-9]{4}-[a-z0-9]+(-[a-z0-9]+)*\.md$' <<< "${base}"; then
      report SPIKE002 "${SPIKE_DIR}/${base}: filename must be NNNN-kebab-case.md (docs/agents/conventions.md section 7)"
      continue
    fi
    number="${base%%-*}"
    case "${seen_pairs}" in
      *" ${number}:"*)
        rest="${seen_pairs#* "${number}":}"
        first="${rest%% *}"
        report SPIKE001 "${SPIKE_DIR}/${first} and ${SPIKE_DIR}/${base} share spike number ${number}; the one that has not merged yet must take the next free number -- a spike is NEVER renumbered once it lands (docs/agents/conventions.md section 7), so neither of these may be renumbered if both have. See the spike table in docs/architecture.md" ;;
      *)
        seen_pairs="${seen_pairs}${number}:${base} " ;;
    esac
  done < <(find "${ROOT}/${SPIKE_DIR}" -type f -name '*.md' | sort)

  if [ "${found}" -eq 0 ]; then
    report SPIKE003 "${SPIKE_DIR}/: no write-up found, so SPIKE001 and SPIKE002 checked nothing; a rule that walks an empty directory reports clean whatever is wrong elsewhere (#493)"
  fi
}

check_spikes

# --- REL001: no signing key material, anywhere ---------------------------------
# #95's first acceptance criterion: *"signing keys are in CI secrets and NEVER in
# the repo -- a test or scan asserts no keystore or key material is committed"*.
#
# ⚠️ This is the one rule in this file whose violation cannot be undone by fixing
# it. A pushed commit is permanent regardless of what a later commit deletes, and
# an Android upload key that leaks is not rotatable: Play identifies the app by
# the key, so a compromised one is a compromised app identity. Secret scanning
# with push protection is on for this repository and would catch some of these,
# but it runs server-side after a push is attempted -- this runs on a bare clone,
# before, and with no toolchain.
#
# Matched by NAME rather than by content, deliberately. A keystore is a binary
# blob with no reliable magic this can grep for, and a rule that tried to read
# them would fail open on the one that was encrypted or renamed. Names are what a
# build tool requires, so a key that is actually usable by Gradle has one of
# them.
#
# `.mobileprovision` and `.cer` since #1761, for iOS signing (#1778 keeps all of
# it in repository secrets): a provisioning profile and the distribution
# certificate. Neither is a private key, so the content half below never sees
# them, and each is a binary DER blob with nothing in it to grep for. An App
# Store Connect `.p8` key is NOT named here, because it does not need to be: it
# is a PKCS#8 PEM whose banner is `-----BEGIN PRIVATE KEY-----`, which the
# content half's pattern matches with an empty `[A-Z ]*`, and the suite pins
# that case with a fixture written at test time.
KEY_MATERIAL_NAMES='.*\.(jks|keystore|p12|pfx|key|mobileprovision|cer)$|^keystore\.properties$|^(release|upload)-key\.'

#
# ⚠️ Both halves walk `repo_files`, which is the shared prune list and nothing
# else (#229). They used to walk two different lists -- an inline one here that
# skipped `fixtures` and kept `coverage`, and the shared one that does the
# opposite -- and the two halves of this one rule therefore disagreed with each
# other: a PEM under `fixtures/` was reported while a `.jks` beside it was not.
# The disagreement is resolved towards scanning MORE, because this is the rule
# whose violation cannot be undone: `fixtures` is authored and committed, and
# `coverage` is build output that exists only on a machine that has run the
# suite, so reporting it would be a red that only ever appears locally.
check_no_key_material() {
  local candidates
  # The name and the match are bash's own, not `basename` and `grep` (#1051):
  # this loop visits every file the walk reaches, and two processes per file
  # was most of this rule's time. `[[ =~ ]]` takes the same POSIX extended
  # regular expression `grep -E` does, and a walked path never ends in `/`.
  while IFS= read -r file; do
    [ -n "${file}" ] || continue
    base="${file##*/}"
    relative="${file#"${ROOT}"/}"
    if [[ "${base}" =~ ${KEY_MATERIAL_NAMES} ]]; then
      report REL001 "${relative}: looks like signing key material; keys belong in CI secrets and never in the repository (#95)"
    fi
  done < <(repo_files | sort)

  # A PEM private key carries its own banner, so this one IS checkable by
  # content -- and it is the case a name rule misses, because a private key
  # pasted into a config file has whatever name that file had.
  #
  # `grep` is handed the same walk's output rather than being asked to recurse
  # with an exclusion list of its own, because `--exclude-dir` cannot express
  # the two path-shaped prunes at all.
  #
  # ⚠️ The guard on an empty walk is where the two `xargs` disagree, and the
  # disagreement is the reason it is here rather than a taste. Given no input at
  # all, the BSD one on macOS does not run the utility -- observed -- and the
  # GNU one on the CI runner runs it once with no operands, which is what
  # `--no-run-if-empty` exists to prevent and is a GNU extension this script
  # cannot use. `grep` with no file operands reads standard input. Whether that
  # returns immediately or waits forever then depends on what standard input
  # happens to be, which is not a thing a gate should depend on.
  candidates="$(repo_files)"
  [ -n "${candidates}" ] || return 0
  while IFS= read -r hit; do
    [ -n "${hit}" ] || continue
    relative="${hit#"${ROOT}"/}"
    # This script and its own suite name the banner in order to look for it.
    case "${relative}" in
      scripts/check-repo-rules.sh | scripts/check-repo-rules.test.sh) continue ;;
    esac
    report REL001 "${relative}: contains a PRIVATE KEY block (#95)"
  done < <(repo_files_z \
    | xargs -0 grep -lE -- '-----BEGIN [A-Z ]*PRIVATE KEY-----' 2>/dev/null | sort)
}

check_no_key_material

# --- REL002: the Android build targets a current API level --------------------
# #95: *"The app targets API 36 and the build fails if the target level regresses
# below it."* Google requires new apps and updates to target Android 16 (API 36);
# #95 records that sources disagree on the exact enforcement date and that Play
# Console is authoritative for the account.
#
# ⚠️ Checked here rather than in Gradle, and that is the point of the criterion.
# A Gradle assertion fails for whoever runs a build -- and CI does not build
# Android at all (docs/agents/ci.md section 4c). A rule that only fires inside a build
# nobody runs is a rule that never fires. This one runs on a bare clone, in the
# same CI step as every other repository rule.
#
# ⚠️ It reads every Gradle file under the Android project, not variables.gradle
# alone, and #95 is where that changed. The rule used to open ONE file, take the
# FIRST `targetSdkVersion` in it, and `return 0` the moment that file was
# absent -- which is the #142 shape (docs/agents/accessibility.md section 4e): a selector ASSERTED
# to exist rather than discovered, failing closed against editing the value it
# names and open against every other way the number reaches the build. Three
# regressions were green under it, and each is now a fixture:
#
#   * deleting variables.gradle and inlining the values into app/build.gradle --
#     a supported Capacitor layout -- removed the floor while looking like
#     tidying;
#   * a literal beside `targetSdkVersion` in app/build.gradle OVERRIDES the ext
#     property, so variables.gradle could say 36 while the shipped app targeted
#     33;
#   * `head -1` read the first assignment and Gradle applies the last, so a
#     lower value appended below a compliant one was invisible.
#
# The floor therefore follows the VALUE rather than a filename: a project that
# declares a compliant level anywhere passes, one that declares none at all
# fails, and every numeric declaration has to clear the floor.
MINIMUM_TARGET_SDK=36

# Every numeric target-API declaration in one Gradle file, as "<spelling> <n>".
#
# ⚠️ `targetSdk` as well as `targetSdkVersion`: the short spelling is the
# current Android Gradle Plugin DSL and sets the same thing, so a rule that knew
# only the old one would be switched off by a routine Gradle modernisation.
#
# ⚠️ A NUMERIC declaration. `targetSdkVersion rootProject.ext.targetSdkVersion`
# is the shipped app/build.gradle and is not a declaration of a level at all; a
# sweep that flagged it would be reverted within a day and the rule would go
# with it. Line comments are stripped first for the same reason -- a Gradle file
# is allowed to say what it used to target. A block comment is NOT stripped, so
# a commented-out literal inside one is a false positive: a loud one, which is
# the side to fail on.
target_sdk_declarations() {
  sed 's|//.*||' "$1" \
    | grep -oE '(^|[^A-Za-z0-9_])targetSdk(Version)?[[:space:]]*(=|\()?[[:space:]]*[0-9]+' \
    | grep -oE 'targetSdk(Version)?[[:space:]]*(=|\()?[[:space:]]*[0-9]+' \
    | sed -E 's/[[:space:]]*(=|\()?[[:space:]]*([0-9]+)$/ \2/'
}

check_android_target_sdk() {
  local android="${ROOT}/apps/mobile/android"
  local file relative declaration spelling level found=0 gradle_files=0
  # A clone with no Android project is not a violation: this rule is about
  # apps/mobile and must not fail every other tree.
  [ -d "${android}" ] || return 0

  while IFS= read -r file; do
    # `find` printing nothing still yields one empty line through a here-doc,
    # and passing that to `sed` reports a missing file rather than iterating
    # zero times.
    [ -n "${file}" ] || continue
    gradle_files=$((gradle_files + 1))
    relative="${file#"${ROOT}"/}"
    while IFS= read -r declaration; do
      [ -n "${declaration}" ] || continue
      found=1
      spelling="${declaration% *}"
      level="${declaration##* }"
      if [ "${level}" -lt "${MINIMUM_TARGET_SDK}" ]; then
        report REL002 "${relative}: ${spelling} ${level} is below the required ${MINIMUM_TARGET_SDK} (#95)"
      fi
    done <<EOF
$(target_sdk_declarations "${file}")
EOF
  done <<EOF
$(find "${android}" \( "${GENERATED[@]}" \) -prune -o \
    -type f \( -name '*.gradle' -o -name '*.gradle.kts' \) -print | sort)
EOF

  # ⚠️ "No Gradle file at all" is not "no target level": a directory named
  # android/ that holds no build script is not an Android project, and a
  # fixture tree built for some other rule is exactly that. The violation is a
  # project that HAS build scripts and declares no level in any of them.
  if [ "${gradle_files}" -gt 0 ] && [ "${found}" -eq 0 ]; then
    report REL002 "apps/mobile/android: declares no targetSdkVersion in any Gradle file, so nothing sets the target API level (#95)"
  fi
}

check_android_target_sdk

# --- REL003: no hosted-setup secret path is tracked (#3724, #3738) -------------
# The hosted beta's setup (epic #3504) creates provider tokens, MCP keys, the B2
# application key, the restic password, SSH keys and more, and the owner's ruling
# is that none of them may reach GitHub. `.gitignore` keeps them out of an
# ordinary `git add`; this is the half that still holds when someone runs
# `git add -f`, or when an ignore line is later edited away. The tracked hooks in
# `.githooks/` refuse the same paths before a commit or a push, and CI refuses
# any a pull request's commits added, even one a later commit deleted
# (`scripts/check-secret-paths.sh`).
#
# DERIVED FROM `git ls-files`, not from the filesystem walk the rules above use:
# what matters is what a commit would carry, and an ignored file that happens to
# sit in the working tree (the owner's real `.mcp.json`) is not a violation. A
# forced add puts it in the index, and the index is what this reads.
#
# The paths are in `scripts/hosted-secret-paths.txt` and the matching in
# `scripts/hosted-secret-paths.sh`, next to this script, which say how a glob, a
# `!` line, case and a backup suffix are read.
#
# ⚠️ FAILS CLOSED (#3738). Only a tree with no `.git` at all -- a source
# tarball, or a fixture tree that is not a repository -- has nothing a commit
# could carry, and only there is the rule silent. Where `.git` is present and
# git cannot read it (a corrupt index, a bad `GIT_DIR`, no git on PATH), that is
# a finding: it used to be a silent pass, and a check that could not run is not
# a check that passed. The same for a matcher, list or glob set that is missing.
HOSTED_SECRET_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

check_no_hosted_secrets_tracked() {
  local tracked index status
  # shellcheck source=scripts/hosted-secret-paths.sh
  if ! . "${HOSTED_SECRET_DIR}/hosted-secret-paths.sh" 2> /dev/null \
    || ! declare -F hosted_secret_match > /dev/null; then
    report REL003 "scripts/hosted-secret-paths.sh: could not be loaded, so no tracked path was checked (#3738)"
    return 0
  fi
  hosted_secret_load "${HOSTED_SECRET_DIR}/hosted-secret-paths.txt"
  status=$?
  case "${status}" in
    0) ;;
    1)
      report REL003 "scripts/hosted-secret-paths.txt: not found, so no tracked path was checked against it (#3724)"
      return 0
      ;;
    *)
      report REL003 "scripts/hosted-secret-paths.txt: names no path, so the rule would pass over everything (#3724)"
      return 0
      ;;
  esac

  # No repository, nothing to carry: see the note above. `-e`, not `-d`: in a
  # linked worktree `.git` is a file.
  [ -e "${ROOT}/.git" ] || return 0

  if ! git -C "${ROOT}" rev-parse --is-inside-work-tree > /dev/null 2>&1; then
    report REL003 ".git: present, but git could not open the repository (git missing, or a bad GIT_DIR), so no tracked path was checked (#3738)"
    return 0
  fi
  # The index goes to a file first so that git's exit status is seen: a read
  # loop over a process substitution would take a failed `ls-files` for an
  # empty index, and pass.
  if ! index="$(mktemp)"; then
    report REL003 "could not create a temporary file, so no tracked path was checked (#3738)"
    return 0
  fi
  if ! git -C "${ROOT}" ls-files -z > "${index}" 2> /dev/null; then
    rm -f "${index}"
    report REL003 ".git: present, but git could not list the index (is it corrupt?), so no tracked path was checked (#3738)"
    return 0
  fi
  while IFS= read -r -d '' tracked; do
    if hosted_secret_match "${tracked}"; then
      report REL003 "${tracked}: tracked, and it matches the hosted-secret path \`${HOSTED_SECRET_MATCHED}\`; secrets live on the box and in a password manager, never in git, and a pushed commit is permanent (#3724)"
    fi
  done < "${index}"
  rm -f "${index}"
}

check_no_hosted_secrets_tracked

# Not a rule, a notice (#3761): the hooks in `.githooks/` refuse a secret path
# and a deployment value BEFORE a commit leaves the machine, and they run only
# once a clone sets `core.hooksPath` to `.githooks`. Nothing else says when a
# clone has not, so this does, on stderr, without changing the exit status.
# Only for this script's own checkout (not a fixture the suite points it at),
# and not in CI, which runs no hooks and checks the range instead.
notice_hooks_path() {
  local hooks_path
  [ -z "${CI:-}" ] || return 0
  [ "${ROOT}" = "$(cd "${HOSTED_SECRET_DIR}/.." && pwd)" ] || return 0
  [ -e "${ROOT}/.git" ] && [ -d "${ROOT}/.githooks" ] || return 0
  hooks_path="$(git -C "${ROOT}" config --get core.hooksPath 2> /dev/null)"
  case "${hooks_path}" in .githooks | .githooks/ | "${ROOT}/.githooks" | "${ROOT}/.githooks/") return 0 ;; esac
  printf 'check-repo-rules: note: core.hooksPath is %s, not .githooks, so the hooks that refuse a secret path or a deployment value before a commit leaves this machine (REL003, REL004) do not run. Turn them on: git config core.hooksPath .githooks (CONTRIBUTING.md; git then reads no hook from .git/hooks).\n' \
    "${hooks_path:-unset}" >&2
}
notice_hooks_path

# --- REL004: no real deployment value in a host-neutral template (#3726) ------
# The security review of 2026-12-04 let the hosted server build-out be public
# only as HOST-NEUTRAL templates carrying no value from the real deployment.
# REL003 refuses the paths secrets are written to; a value pasted into a script
# or a guide has an innocent path, so this reads content:
#
#   * every kind in scripts/deploy-values.sh -- a public IPv4 or IPv6 address,
#     a healthchecks ping URL with a UUID, an ntfy.sh topic, a *.ts.net name, a
#     *.grafana.net stack, a Backblaze key ID or key, a Resend key, the
#     project's real hostname -- over DEPLOY_VALUE_TREES (recursively),
#     DEPLOY_VALUE_TOP_DIRS (the files directly inside, not below) and
#     DEPLOY_VALUE_FILES. Since #3737 that is also the workflows, the agent
#     docs, the operator's guide and apps/instance's own top-level files (its
#     README and env template): no workflow gains a hostname or a deploy step,
#     and an agent doc or the guide is where an operator's notes get pasted;
#   * the project's real hostname alone over HOSTNAME_TREES, source and tests,
#     which stay host-neutral for self-hosters. ADRs and issues may name it,
#     and docs/ outside the paths above is not read.
#   * one exception (#3965): DEPLOY_VALUE_CARD_FILE, the hosted instance's card
#     compiled into the app, is read for every kind, and the hostname is
#     admitted on its one card line alone, when that line is a well-formed card
#     (deploy_value_card_line in scripts/deploy-values.sh).
#
# The patterns, the placeholders that pass and the addresses that are allowed
# are in scripts/deploy-values.sh, which scripts/check-pr-text.sh reads too, so
# a pull request's text is checked by the same list.
#
# ⚠️ A finding names the file, the line and the kind, never the value: these
# lines are printed in a public CI log.
#
# ⚠️ Fail closed, three ways (#3737). A file read for every kind that is not
# plain text (a NUL byte: UTF-16, or a binary) is itself a finding, because no
# pattern can see a value in it. Every grep reads with `-a`, so a stray byte
# cannot make grep call a file binary and skip it. And a library that does not
# load is a finding, not a rule that silently has no patterns.
#
# ⚠️ Every path read for every kind is asserted present. A rule that walks a
# path which is not there reports clean for ever (SPIKE003's reason), and
# renaming docs/self-hosting/ would otherwise switch this off without a word.
#
# The walk under those paths prunes only `.git` and `node_modules`, not
# GENERATED: a deploy tree may well hold a `build/` directory (an image's build
# context), and GENERATED would skip it.
# The four path lists (DEPLOY_VALUE_TREES, DEPLOY_VALUE_TOP_DIRS,
# DEPLOY_VALUE_FILES, HOSTNAME_TREES) are in scripts/deploy-values.sh since
# #3738, so the pre-commit and pre-push hooks read the same paths as this rule.

deploy_values_loaded=1
# shellcheck source=scripts/deploy-values.sh
if ! . "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/deploy-values.sh"; then
  deploy_values_loaded=0
  report REL004 "scripts/deploy-values.sh did not load, so no deployment value was checked anywhere (#3726)"
fi

# _rel004_every_kind <file>: report every kind of deployment value in one file,
# and the file itself when it is not text or the patterns fail on it.
_rel004_every_kind() {
  local file="$1" relative line kind out
  relative="${file#"${ROOT}"/}"
  if deploy_value_nontext "${file}"; then
    report REL004 "${relative}: not plain text (it holds a NUL byte, as UTF-16 does), so no deployment value in it can be checked; save it as UTF-8 text (#3737)"
  fi
  if ! out="$(deploy_value_path_findings "${relative}" "${file}")"; then
    report REL004 "${relative}: the deployment-value patterns failed on this file, so it was not checked (#3726)"
  fi
  while IFS=$'\t' read -r line kind; do
    [ -n "${line}" ] || continue
    if [ "${relative}" = "${DEPLOY_VALUE_CARD_FILE}" ] && [ "${kind}" = hostname ]; then
      report REL004 "${relative}:${line}: $(deploy_value_describe "${kind}"); this file admits it only as its one card line, a well-formed oyl-instance:https://<host>#<52 base32> card with nothing else on the line, and nowhere else in it (#3965)"
      continue
    fi
    report REL004 "${relative}:${line}: $(deploy_value_describe "${kind}"); the hosted deploy, its guides, the agent docs and the workflows are host-neutral, so write a placeholder (<...>, \${...} or your-...) in its place, and treat a real value that reached a pushed commit as leaked (#3726)"
  done < <(printf '%s\n' "${out}" | LC_ALL=C sort -n -k1,1)
}

# _rel004_read_whole <relative path>: true when the path is read for every kind
# above, so the hostname pass below need not read it again.
_rel004_read_whole() {
  deploy_value_read_whole "$1"
}

# Every file read for every kind, one per line.
_rel004_every_kind_paths() {
  local tree
  for tree in "${DEPLOY_VALUE_TREES[@]}"; do
    [ -d "${ROOT}/${tree}" ] || continue
    find "${ROOT}/${tree}" \( -name .git -o -name node_modules \) -prune -o -type f -print
  done
  for tree in "${DEPLOY_VALUE_TOP_DIRS[@]}"; do
    [ -d "${ROOT}/${tree}" ] || continue
    find "${ROOT}/${tree}" -mindepth 1 -maxdepth 1 -type f -print
  done
  for tree in "${DEPLOY_VALUE_FILES[@]}" "${DEPLOY_VALUE_CARD_FILE}"; do
    if [ -f "${ROOT}/${tree}" ]; then printf '%s\n' "${ROOT}/${tree}"; fi
  done
}

check_no_deployment_values() {
  local tree file relative line kind roots=() candidates
  [ "${deploy_values_loaded}" -eq 1 ] || return 0
  for tree in "${DEPLOY_VALUE_TREES[@]}" "${DEPLOY_VALUE_TOP_DIRS[@]}"; do
    if [ ! -d "${ROOT}/${tree}" ]; then
      report REL004 "${tree}/: not found, so no deployment value there was checked; if it moved, move the REL004 path list with it (#3726)"
    fi
  done
  for tree in "${DEPLOY_VALUE_FILES[@]}"; do
    if [ ! -f "${ROOT}/${tree}" ]; then
      report REL004 "${tree}: not found, so no deployment value there was checked; if it moved, move the REL004 path list with it (#3737)"
    fi
  done
  # #3978: the card is read only as a regular file. A symbolic link there -- a
  # dangling one whose target names a host, which no walk reads -- or anything
  # else that is not a regular file is a finding, as the hooks refuse it. The
  # link's target is never printed.
  file="${ROOT}/${DEPLOY_VALUE_CARD_FILE}"
  if [ -L "${file}" ] || { [ -e "${file}" ] && [ ! -f "${file}" ]; }; then
    report REL004 "${DEPLOY_VALUE_CARD_FILE}: not a regular file (a symbolic link, a directory or another kind), so the card the app compiles in cannot be checked; commit it as a plain text file (#3978)"
  fi
  while IFS= read -r file; do
    [ -n "${file}" ] || continue
    _rel004_every_kind "${file}"
  done < <(_rel004_every_kind_paths | LC_ALL=C sort -u)

  for tree in "${HOSTNAME_TREES[@]}"; do
    [ -d "${ROOT}/${tree}" ] && roots+=("${ROOT}/${tree}")
  done
  [ "${#roots[@]}" -gt 0 ] || return 0
  # One grep over the whole walk picks the files worth asking about; the guard
  # on an empty walk is REL001's, for the same two `xargs`. `-a`, not `-I`: a
  # file grep would call binary is read too, so one stray byte does not hide it.
  candidates="$(find "${roots[@]}" \( "${GENERATED[@]}" \) -prune -o -type f -print)"
  [ -n "${candidates}" ] || return 0
  while IFS= read -r file; do
    [ -n "${file}" ] || continue
    relative="${file#"${ROOT}"/}"
    # Already read above, with every kind.
    _rel004_read_whole "${relative}" && continue
    while IFS=$'\t' read -r line kind; do
      [ -n "${line}" ] || continue
      report REL004 "${relative}:${line}: $(deploy_value_describe "${kind}"); source and tests stay host-neutral for self-hosters, so read the origin from configuration or use example.org, and name the real host only in an ADR or an issue (#3726)"
    done < <(deploy_value_findings "${file}" hostname)
  done < <(find "${roots[@]}" \( "${GENERATED[@]}" \) -prune -o -type f -print0 \
    | LC_ALL=C xargs -0 grep -laiE -- "${DEPLOY_VALUE_HOSTNAME_PATTERN}" 2> /dev/null | LC_ALL=C sort)
}

check_no_deployment_values

# --- REL005: the hosted box runs Docker Hardened Images (#3776) ----------------
# The owner's ruling of 2026-12-05 on #3776: every container the hosted box
# runs is a Docker Hardened Image (DHI), copied by digest, with its signature
# and attestations, to ghcr.io/openzigs/dhi/ by mirror-base-image.yml -- the
# one place that logs in to dhi.io -- after scripts/verify-dhi-image.sh has
# verified it. The box, CI and every Dockerfile pull only that copy.
#
# So every image reference in apps/instance/Dockerfile and under
# apps/instance/deploy/vps/ -- a Dockerfile's (or Containerfile's) `FROM`,
# `COPY --from=`, `RUN --mount=...,from=` and `# syntax=` (#3778), and a
# compose file's `image:` -- must be one of:
#
#   * `ghcr.io/openzigs/dhi/<name>:<tag>@sha256:<64 hex>`, one path segment
#     and the tag required since #3778: that is the shape the mirror writes
#     and the shape scripts/verify-dhi-pins.sh lists and verifies in the
#     required check, so a pin this accepts is a pin that is verified, signed
#     name and tag included;
#   * an earlier stage of the same Dockerfile (or a `COPY --from=` stage
#     index);
#   * in a compose file, the instance image itself, `${OYL_INSTANCE_IMAGE}` or
#     `${OYL_INSTANCE_IMAGE:?message}` (a `:-` default would run an unpinned image),
#     which is built from apps/instance/Dockerfile and so held to this rule
#     there; and the same two forms of `${OYL_RESTIC_IMAGE}`, the restic image
#     built from deploy/vps/restic/Dockerfile (#3731), whose FROM lines this
#     rule reads as it reads every Dockerfile under deploy/vps/;
#   * an image whose repository is named in IMAGE_EXCEPTIONS, with the issue
#     that approved it and the reason -- still pinned by digest.
#
# Anything else is a finding: a Docker Hub image, a tag without a digest,
# `scratch`, an image from a build argument this cannot read, an unlisted
# repository. A malformed exception line is a finding too, and so is a
# missing exception file or Dockerfile, for SPIKE003's reason: a rule over a
# path that is not there reports clean for ever.
#
# Not the home deploy (apps/instance/deploy/home/): it is not the hosted box,
# and its cloudflared, tailscale, ollama and valhalla images are out of
# #3776's scope.
IMAGE_EXCEPTIONS='apps/instance/deploy/image-exceptions.txt'
DHI_MIRROR_SHAPE='^ghcr\.io/openzigs/dhi/[a-z0-9]+([._-][a-z0-9]+)*:[A-Za-z0-9_][A-Za-z0-9._-]*@sha256:[0-9a-f]{64}$'
rel005_exceptions=' '
# A flag REL005 reads (#3803's second review): `--name` or `--name=value`, the
# value without a quote, a backslash or a backtick (either escape character).
REL005_FLAG='^--[a-z]+(-[a-z]+)*(=[^"'"'"'\\`]*)?$'

# _rel005_repository <reference>: the repository a reference names, without
# its tag or digest, with Docker Hub's implicit registry and `library/` made
# explicit, so `restic/restic:0.18` and `docker.io/restic/restic` are one.
_rel005_repository() {
  local reference="${1%%@*}" last first
  last="${reference##*/}"
  case "${last}" in
    *:*) reference="${reference%:*}" ;;
  esac
  first="${reference%%/*}"
  if [ "${first}" = "${reference}" ]; then
    reference="docker.io/library/${reference}"
  else
    case "${first}" in
      *.* | *:* | localhost) ;;
      *) reference="docker.io/${reference}" ;;
    esac
  fi
  printf '%s' "${reference}" | tr '[:upper:]' '[:lower:]'
}

_rel005_load_exceptions() {
  local file="${ROOT}/${IMAGE_EXCEPTIONS}" line number=0 repository issue reason
  if [ ! -f "${file}" ]; then
    report REL005 "${IMAGE_EXCEPTIONS}: not found; it is where an image that is not a Docker Hardened Image is named, with the issue that approved it, and without it every such image is refused (#3776)"
    return 0
  fi
  while IFS= read -r line || [ -n "${line}" ]; do
    number=$((number + 1))
    case "${line}" in
      '' | '#'*) continue ;;
    esac
    read -r repository issue reason <<< "${line}"
    # Lower case, no digest, and no tag: a colon only in a registry's port.
    if ! [[ "${repository}" =~ ^[a-z0-9]+([._:/-][a-z0-9]+)*$ ]] || [[ "${repository##*/}" == *:* ]] ||
      ! [[ "${issue}" =~ ^#[0-9]+$ ]] || [ -z "${reason}" ]; then
      report REL005 "${IMAGE_EXCEPTIONS}:${number}: not '<repository> #<issue> <reason>' (a repository without tag or digest, the issue that approved it, and why it has no Docker Hardened Image) (#3776)"
      continue
    fi
    rel005_exceptions+="$(_rel005_repository "${repository}") "
  done < "${file}"
}

# _rel005_image <relative path> <line> <reference> <what>: one reference.
_rel005_image() {
  local relative="$1" number="$2" reference="$3" what="$4"
  case "${reference}" in
    '')
      report REL005 "${relative}:${number}: ${what} names no image (#3776)"
      return 0 ;;
    *'$'*)
      report REL005 "${relative}:${number}: ${what} ${reference} comes from a variable, so which image it is cannot be checked; name the image (#3776)"
      return 0 ;;
  esac
  if ! [[ "${reference}" =~ @sha256:[0-9a-f]{64}$ ]]; then
    report REL005 "${relative}:${number}: ${what} ${reference} is not pinned by digest (@sha256:...); a tag is mutable (#3776)"
    return 0
  fi
  [[ "${reference}" =~ ${DHI_MIRROR_SHAPE} ]] && return 0
  case "${rel005_exceptions}" in
    *" $(_rel005_repository "${reference}") "*) return 0 ;;
  esac
  report REL005 "${relative}:${number}: ${what} ${reference} is not a Docker Hardened Image from the project's mirror (ghcr.io/openzigs/dhi/<name>:<tag>@sha256:...), nor named in ${IMAGE_EXCEPTIONS} (#3776)"
}

# _rel005_ascii <line>: true when it holds only printable ASCII and tabs.
# _rel005_no_control <line>: true when it holds no control character but tab.
# In the C locale, so a byte is a byte whatever the caller's locale is.
_rel005_ascii() {
  local LC_ALL=C
  [[ "$1" != *[!\ -~$'\t']* ]]
}
_rel005_no_control() {
  local LC_ALL=C line="${1//$'\t'/}"
  [[ "${line}" != *[[:cntrl:]]* ]]
}

# _rel005_stage_or_image <relative> <line> <reference> <what> <stages>: a
# `--from=` or `from=` value, which may name an earlier stage (or a stage
# index) instead of an image.
_rel005_stage_or_image() {
  local lowered
  lowered="$(printf '%s' "$3" | tr '[:upper:]' '[:lower:]')"
  [[ "${lowered}" =~ ^[0-9]+$ ]] && return 0
  case "$5" in
    *" ${lowered} "*) [ -n "${lowered}" ] && return 0 ;;
  esac
  _rel005_image "$1" "$2" "$3" "$4"
}

# _rel005_instruction <instruction>: one instruction, its continuation lines
# already joined, read for the images it pulls. Called from _rel005_dockerfile,
# whose relative, first and stages it reads and writes.
_rel005_instruction() {
  local words index image lowered earlier option field fields instruction
  read -r -a words <<< "$1"
  [ "${#words[@]}" -gt 0 ] || return 0
  instruction="$(printf '%s' "${words[0]}" | tr '[:upper:]' '[:lower:]')"
  if [ "${instruction}" = onbuild ]; then
    words=("${words[@]:1}")
    instruction="$(printf '%s' "${words[0]:-}" | tr '[:upper:]' '[:lower:]')"
  fi
  # Fail closed (#3778, #3803's review): a line whose first word is not an
  # instruction is something this reader does not understand -- `// syntax=`,
  # which BuildKit runs as the frontend, a heredoc's body, a continuation
  # Docker joined and this did not -- so it is a finding, not a pass.
  case "${instruction}" in
    add | arg | cmd | copy | entrypoint | env | expose | from | healthcheck | label | maintainer | \
      run | shell | stopsignal | user | volume | workdir) ;;
    *)
      report REL005 "${relative}:${first}: '${words[0]:-}' is not a Dockerfile instruction, so what the line pulls cannot be read; REL005 refuses a line it cannot read rather than pass it (#3778)"
      return 0 ;;
  esac
  # A heredoc anywhere (#3778; #3803's second review): BuildKit takes any word
  # shaped `[digits]<<[-]name` as one, so `<<` in an instruction is refused
  # outright rather than matched against a pattern that might miss a form.
  for option in "${words[@]:1}"; do
    case "${option}" in
      *'<<'*)
        report REL005 "${relative}:${first}: a heredoc (${option}) is not read by REL005, so its lines cannot be checked; write the instruction without one (#3778)"
        return 0 ;;
    esac
  done
  # The flags, as Docker finds them: the leading words that start with `--`.
  # Each must be a plain lower-case name and, after `=`, a value with no
  # quote, no backslash and no backtick (#3803's second review): BuildKit
  # strips quotes from a flag (`--"from"=<image>`) and reads `--mount`'s value
  # as CSV (`"from=<image>"`), and this reader does neither.
  for option in "${words[@]:1}"; do
    case "${option}" in
      --*) ;;
      *) break ;;
    esac
    if ! [[ "${option}" =~ ${REL005_FLAG} ]]; then
      report REL005 "${relative}:${first}: the flag ${option} is not a plain --name=value (a quote, a backslash or a backtick in it, or a name that is not lower case); BuildKit unquotes a flag and this reader does not, so it is refused (#3778)"
      return 0
    fi
  done
  case "${instruction}" in
    from)
      index=1
      while [ "${index}" -lt "${#words[@]}" ] && [[ "${words[${index}]}" == --* ]]; do
        index=$((index + 1))
      done
      image="${words[${index}]:-}"
      lowered="$(printf '%s' "${image}" | tr '[:upper:]' '[:lower:]')"
      earlier="${stages}"
      if [ "$(printf '%s' "${words[$((index + 1))]:-}" | tr '[:upper:]' '[:lower:]')" = as ] &&
        [ -n "${words[$((index + 2))]:-}" ]; then
        stages+="$(printf '%s' "${words[$((index + 2))]}" | tr '[:upper:]' '[:lower:]') "
      fi
      case "${earlier}" in
        *" ${lowered} "*) [ -n "${lowered}" ] && return 0 ;;
      esac
      _rel005_image "${relative}" "${first}" "${image}" FROM ;;
    copy | add)
      for option in "${words[@]:1}"; do
        case "${option}" in
          --from=*) _rel005_stage_or_image "${relative}" "${first}" "${option#--from=}" 'COPY --from=' "${stages}" ;;
        esac
      done ;;
    run)
      for option in "${words[@]:1}"; do
        case "${option}" in
          --mount=*) ;;
          --*) continue ;;
          *) break ;;
        esac
        IFS=, read -r -a fields <<< "${option#--mount=}"
        for field in ${fields[@]+"${fields[@]}"}; do
          case "$(printf '%s' "${field}" | tr '[:upper:]' '[:lower:]')" in
            from=*) _rel005_stage_or_image "${relative}" "${first}" "${field#*=}" 'RUN --mount from=' "${stages}" ;;
          esac
        done
      done ;;
  esac
}

# _rel005_dockerfile <file>: every image it pulls. #3778 (#3779's review, F3,
# and #3803's): read as Docker reads it, checked with `docker buildx build
# --check` on each form below --
#   * the leading parser directives, before the first instruction, comment or
#     blank line, and nowhere else: `# syntax=<image>`, which BuildKit RUNS as
#     the frontend that reads the rest of the file, and `# escape=`, which
#     changes the continuation character. Any other directive there
#     (`# check=`, a new one) is a finding: this reader does not know it;
#   * a `# syntax=` line anywhere else is checked as well, though Docker
#     ignores it there: a comment shaped like one costs a reword, a directive
#     missed costs an unchecked image;
#   * an instruction continued over several lines (`COPY \` then
#     `--from=<image> ...`) is joined first, as Docker joins it, comment lines
#     and blank lines inside it skipped as Docker skips them, and is reported
#     at its first line; one still open at the end of the file is read too;
#   * `RUN --mount=...,from=<image>,...`, which mounts an image's files;
#   * `ONBUILD`, which carries any of these into a later build;
#   * and a line whose first word is not an instruction -- `// syntax=` and
#     `{"syntax": ...}` among them -- is a finding (_rel005_instruction).
# #3803's second review found five more forms (a word split by a
# continuation, in a stage name or a flag name; a quoted --mount field; a form
# feed between flags), so the reader no longer tries to follow every form
# BuildKit accepts. It accepts a narrow language and refuses the rest: a
# continuation between two words only, a flag with no quote, backslash or
# backtick, no control character, a printable-ASCII instruction line, and no
# `<<` at all. It is the fast, local check. The authoritative one is IMG012
# (scripts/check-instance-image.sh, scripts/check-build-provenance.sh), which
# reads BuildKit's own provenance of the build in the required check.
_rel005_dockerfile() {
  local file="$1" relative line number=0 first=0 joined='' escape="\\" leading=1 key value split=0
  local stages=' '
  relative="${file#"${ROOT}"/}"
  while IFS= read -r line || [ -n "${line}" ]; do
    number=$((number + 1))
    line="${line%$'\r'}"
    # Space and tab are the only whitespace this reader splits on, and Docker
    # splits on any Unicode space (#3803's second review: a form feed between
    # two flags). So a control character anywhere is a finding, and an
    # instruction line must be printable ASCII; a comment may hold other text.
    if ! _rel005_no_control "${line}"; then
      report REL005 "${relative}:${number}: a control character (a form feed, a vertical tab, a carriage return mid-line); Docker reads it as a space and this reader does not, so the file is refused (#3778)"
    elif ! [[ "${line}" =~ ^[\ $'\t']*# ]] && ! _rel005_ascii "${line}"; then
      report REL005 "${relative}:${number}: an instruction line that is not printable ASCII; Docker splits words on any Unicode space and this reader on space and tab only, so it is refused (#3778)"
    fi
    if [ "${leading}" = 1 ]; then
      if [[ "${line}" =~ ^[\ $'\t']*#[\ $'\t']*([A-Za-z][A-Za-z0-9]*)[\ $'\t']*=[\ $'\t']*(.*[^\ $'\t'])[\ $'\t']*$ ]]; then
        key="$(printf '%s' "${BASH_REMATCH[1]}" | tr '[:upper:]' '[:lower:]')"
        value="${BASH_REMATCH[2]}"
        case "${key}" in
          syntax) _rel005_image "${relative}" "${number}" "${value}" '# syntax=' ;;
          escape)
            case "${value}" in
              "\\") escape="\\" ;;
              '`') escape='`' ;;
              *) report REL005 "${relative}:${number}: # escape= names neither \\ nor \`, which Docker refuses (#3778)" ;;
            esac ;;
          *) report REL005 "${relative}:${number}: parser directive # ${key}= is not one REL005 reads (# syntax= and # escape= are), so the file is refused rather than read differently from Docker (#3778)" ;;
        esac
        continue
      fi
      leading=0
    fi
    if [[ "${line}" =~ ^[\ $'\t']*#[\ $'\t']*[Ss][Yy][Nn][Tt][Aa][Xx][\ $'\t']*=[\ $'\t']*([^\ $'\t']*) ]]; then
      _rel005_image "${relative}" "${number}" "${BASH_REMATCH[1]}" '# syntax='
      continue
    fi
    # A comment line, and a blank one, is dropped, as Docker drops it, inside
    # a continued instruction or outside one: a comment ending in the escape
    # character continues nothing, and a blank line ends nothing.
    if [[ "${line}" =~ ^[\ $'\t']*(#|$) ]]; then
      continue
    fi
    # Docker joins a continued line to the next with NOTHING between them, so
    # `--fr\` then `om=<image>` is `--from=<image>`, and `FROM install\` then
    # `er.example/x` is another image (#3803's second review). The join below
    # is Docker's, and a continuation must also fall between two words: the
    # continued line ends in a space or tab before the escape character, or the
    # next line starts with one. Anything else is refused, not re-read.
    if [ -n "${joined}" ]; then
      if [ "${split}" = 1 ] && ! [[ "${line}" =~ ^[\ $'\t'] ]]; then
        report REL005 "${relative}:${number}: a line continuation splits a word (Docker joins the two lines with nothing between them); end the line before with a space before the escape character, or indent this one (#3778)"
      fi
    else
      first="${number}"
    fi
    if [[ "${line}" =~ ^(.*)"${escape}"[\ $'\t']*$ ]]; then
      joined+="${BASH_REMATCH[1]}"
      split=1
      [[ "${BASH_REMATCH[1]}" =~ [\ $'\t']$ ]] && split=0
      continue
    fi
    _rel005_instruction "${joined}${line}"
    joined=''
    split=0
  done < "${file}"
  [ -z "${joined}" ] || _rel005_instruction "${joined}"
}

# _rel005_compose <file>: every `image:` in it, its anchor and quotes read
# past. A line reader cannot read YAML, so since #3729 (#3779's review, F4)
# it reads ONE form and refuses the rest, failing closed:
#
#   * `image: <reference>` on a line of its own, the key bare, is the form;
#   * an alias as the value (`image: *name`) is refused: its anchor may be set
#     on a key that is not `image:`, where nothing here reads it;
#   * any other line with `image` as a key -- quoted (`"image":`), a space
#     before the colon (`image :`), a complex key (`? image`), or inside a
#     flow mapping (`{image: ...}`) -- is refused as a form REL005 does not
#     read;
#   * `build:` (with `dockerfile_inline:` or any Dockerfile name),
#     `extends:` and `include:` are refused under deploy/vps/, wherever on the
#     line the key stands (a flow mapping, a `? build` complex key): each can
#     bring an image in from text or a file this does not read;
#   * a double-quoted key with an escape (`"\x69mage":`) is refused, for it
#     can spell any key.
#   * since #3806's security review, before a comment is skipped: a line with a
#     control character (a carriage return) or anything but printable ASCII
#     (U+0085, U+2028) is refused, for YAML ends a line, and so a comment, at
#     each of those and this reader does not;
#   * a complex key (`?`) in any form (`? |-`, `? >-`, a bare `?` with the key
#     on the next line) is refused: its key can be written over several lines;
#   * an alias anywhere but a merge key's `<<: *name` (`*name : ...` uses an
#     anchored scalar as the key) and a tag (`!!binary aW1hZ2U=:` is `image`)
#     are refused, for each can make a key this reader does not see.
#
# A merge key (`<<: *name`) is not refused: the mapping its anchor names is
# in the same file, and its own `image:` line is read where it is written.
REL005_COMPOSE_REFUSED='(^|[^A-Za-z0-9_.-])["'"'"']?(build|extends|include)["'"'"']?[[:space:]]*:'
REL005_COMPLEX_REFUSED='^[[:space:]]*(-[[:space:]]+)*[?][[:space:]]+["'"'"']?(build|extends|include)(["'"'"'[:space:]]|$)'
REL005_IMAGE_KEY='(^|[^A-Za-z0-9_.-])["'"'"']?image["'"'"']?[[:space:]]*:'
REL005_COMPLEX_IMAGE_KEY='^[[:space:]]*(-[[:space:]]+)?[?][[:space:]]*["'"'"']?image(["'"'"'[:space:]]|$)'
# A double-quoted key with an escape (`"\x69mage":`) spells any name YAML
# can, so what it names cannot be read here.
REL005_ESCAPED_KEY='"[^"]*[\\][^"]*"[[:space:]]*:|^[[:space:]]*(-[[:space:]]+)*[?][[:space:]]+"[^"]*[\\]'
REL005_COMPLEX_KEY='(^[[:space:]]*(-[[:space:]]+)*|[{,[][[:space:]]*)[?]([[:space:]]|$)'
# A `type:` key (a long-form volume's) whose value is not, on the same line, a
# type that mounts no image: `type: image` mounts one and runs its files
# (#3806's second security review), and a value on the next line or behind an
# anchor or a tag is a form this reader does not read.
REL005_TYPE_KEY='(^|[^A-Za-z0-9_.-])["'"'"']?type["'"'"']?[[:space:]]*:'
REL005_TYPE_OK='(^|[^A-Za-z0-9_.-])type:[[:space:]]+(volume|bind|tmpfs)([[:space:]]*[,}]|[[:space:]]*$|[[:space:]]+#)'
REL005_TYPE_IMAGE='(^|[^A-Za-z0-9_.-])["'"'"']?type["'"'"']?[[:space:]]*:[[:space:]]*["'"'"']?image(["'"'"'[:space:],}]|$)'
REL005_ALIAS='(^|[[:space:]{,[])[*][^][:space:]{},[]'
REL005_MERGE='^[[:space:]]*(-[[:space:]]+)?<<:[[:space:]]*[*][A-Za-z0-9_.-]+[[:space:]]*$'
REL005_TAG='(^|[[:space:]{,[])!'
# _rel005_flow_open <line>: true when a `{` or `[` on the line is not closed on
# it (or a `}` or `]` closes one opened before), counted outside quotes, a
# `${...}` and a comment. A flow collection over several lines can hold a
# complex key whose `?`, name and `:` are each on their own line (#3806's
# second security review), and the committed file has none.
_rel005_flow_open() {
  local LC_ALL=C line="$1" depth=0 quote='' variable=0 i c previous=' '
  for ((i = 0; i < ${#line}; i++)); do
    c="${line:i:1}"
    if [ -n "${quote}" ]; then
      if [ "${quote}" = '"' ] && [ "${c}" = "\\" ]; then
        i=$((i + 1))
      elif [ "${c}" = "${quote}" ]; then
        quote=''
      fi
    elif [ "${variable}" -gt 0 ]; then
      case "${c}" in
        '{') variable=$((variable + 1)) ;;
        '}') variable=$((variable - 1)) ;;
      esac
    else
      case "${c}" in
        '"' | "'") quote="${c}" ;;
        '$') [ "${line:i+1:1}" = '{' ] && { variable=1; i=$((i + 1)); } ;;
        '#') [[ "${previous}" == [[:space:]] ]] && break ;;
        '{' | '[') depth=$((depth + 1)) ;;
        '}' | ']') depth=$((depth - 1)) ;;
      esac
    fi
    previous="${c}"
  done
  [ "${depth}" -ne 0 ] || [ "${variable}" -ne 0 ]
}

_rel005_compose() {
  local file="$1" relative line number=0 value
  relative="${file#"${ROOT}"/}"
  while IFS= read -r line || [ -n "${line}" ]; do
    number=$((number + 1))
    if ! _rel005_no_control "${line}"; then
      report REL005 "${relative}:${number}: a control character (a carriage return mid-line); YAML ends a line there, a comment with it, and this reader does not, so the file is refused (#3729)"
      continue
    elif ! _rel005_ascii "${line}"; then
      report REL005 "${relative}:${number}: a line that is not printable ASCII; YAML ends a line, a comment with it, at U+0085, U+2028 and U+2029 and this reader does not, so the file is refused (#3729)"
      continue
    fi
    [[ "${line}" =~ ^[[:space:]]*# ]] && continue
    if [[ "${line}" =~ ${REL005_ESCAPED_KEY} ]]; then
      report REL005 "${relative}:${number}: a double-quoted key with an escape can spell \`image\` or \`build\` in a way REL005 does not read; write the key bare (#3729)"
      continue
    fi
    if [[ "${line}" =~ ${REL005_COMPOSE_REFUSED} ]] || [[ "${line}" =~ ${REL005_COMPLEX_REFUSED} ]]; then
      report REL005 "${relative}:${number}: \`${BASH_REMATCH[2]}:\` can bring in an image REL005 does not read; under deploy/vps/ every image is an \`image:\` line (#3729)"
      continue
    fi
    if [[ "${line}" =~ ${REL005_TYPE_KEY} ]] && ! [[ "${line}" =~ ${REL005_TYPE_OK} ]]; then
      report REL005 "${relative}:${number}: a \`type:\` that is not \`volume\`, \`bind\` or \`tmpfs\` on its own line; \`type: image\` mounts an image REL005 does not read, and runs its files (#3729)"
      continue
    fi
    if _rel005_flow_open "${line}"; then
      report REL005 "${relative}:${number}: a \`{\` or \`[\` that does not close on its line; a flow collection over several lines can hold a key REL005 does not read (\`{ ?\` / \`image\` / \`: ...\`); write it on one line or as a block (#3729)"
      continue
    fi
    if ! [[ "${line}" =~ ^[[:space:]]*(-[[:space:]]+)?image:[[:space:]]*(.*)$ ]]; then
      if [[ "${line}" =~ ${REL005_IMAGE_KEY} ]] || [[ "${line}" =~ ${REL005_COMPLEX_IMAGE_KEY} ]]; then
        report REL005 "${relative}:${number}: names \`image\` as a key in a form REL005 does not read; write \`image: <reference>\` on a line of its own (#3729)"
      elif [[ "${line}" =~ ${REL005_COMPLEX_KEY} ]]; then
        report REL005 "${relative}:${number}: a complex key (\`?\`) can write \`image\` or \`build\` over several lines, which REL005 does not read; write the key bare (#3729)"
      elif [[ "${line}" =~ ${REL005_ALIAS} ]] && ! [[ "${line}" =~ ${REL005_MERGE} ]]; then
        report REL005 "${relative}:${number}: an alias other than a merge key's \`<<: *name\` can make a key REL005 does not read (\`*name : ...\`); write the key (#3729)"
      elif [[ "${line}" =~ ${REL005_TAG} ]]; then
        report REL005 "${relative}:${number}: a tag (\`!...\`) can make a key REL005 does not read (\`!!binary\` spells any name); write the key bare (#3729)"
      fi
      continue
    fi
    value="${BASH_REMATCH[2]}"
    value="${value%%[[:space:]]#*}"
    value="${value%"${value##*[![:space:]]}"}"
    if [[ "${value}" =~ ^\&[^[:space:]]+[[:space:]]+(.*)$ ]]; then
      value="${BASH_REMATCH[1]}"
    fi
    value="${value#[\"\']}"
    value="${value%[\"\']}"
    case "${value}" in
      '*'*)
        report REL005 "${relative}:${number}: image: ${value} is an alias, whose anchor REL005 may not read; write the image (#3729)"
        continue ;;
    esac
    if [[ "${value}" =~ ^\$\{OYL_(INSTANCE|RESTIC)_IMAGE(:\?[^}]*)?\}$ ]]; then
      continue
    fi
    _rel005_image "${relative}" "${number}" "${value}" 'image:'
  done < "${file}"
}

check_hardened_images() {
  local file line number
  _rel005_load_exceptions
  if [ -f "${ROOT}/apps/instance/Dockerfile" ]; then
    _rel005_dockerfile "${ROOT}/apps/instance/Dockerfile"
  else
    report REL005 "apps/instance/Dockerfile: not found, so no base image was checked; if it moved, move REL005 with it (#3776)"
  fi
  # #3806's security review: find -type f passes a symbolic link by, and docker
  # compose follows one, so `compose.override.yaml -> ../elsewhere.yaml` ran
  # an image no line here read. No link anywhere under deploy/.
  while IFS= read -r file; do
    _rel005_ignored "${file}" ||
      report REL005 "${file#"${ROOT}"/}: a symbolic link, which compose and Docker follow to a file REL005 does not read; commit the file itself (#3729)"
  done < <([ -d "${ROOT}/apps/instance/deploy" ] && find "${ROOT}/apps/instance/deploy" \( -name .git -o -name node_modules \) -prune -o -type l -print | LC_ALL=C sort)
  # #3806's second security review: a long-form volume of `type: image`
  # mounts an image and runs its files. deploy/vps/'s compose files are read
  # line by line below; every other file under deploy/ is held to no such
  # line at all.
  while IFS= read -r file; do
    case "${file}" in
      "${ROOT}/apps/instance/deploy/vps/"*.yaml | "${ROOT}/apps/instance/deploy/vps/"*.yml) continue ;;
    esac
    number=0
    while IFS= read -r line || [ -n "${line}" ]; do
      number=$((number + 1))
      [[ "${line}" =~ ^[[:space:]]*# ]] && continue
      if [[ "${line}" =~ ${REL005_TYPE_IMAGE} ]]; then
        report REL005 "${file#"${ROOT}"/}:${number}: \`type: image\` mounts an image no rule reads, and runs its files; under deploy/ no volume is an image (#3729)"
      fi
    done < "${file}"
  done < <([ -d "${ROOT}/apps/instance/deploy" ] && find "${ROOT}/apps/instance/deploy" \( -name .git -o -name node_modules \) -prune -o -type f -print | LC_ALL=C sort)
  [ -d "${ROOT}/apps/instance/deploy/vps" ] || return 0
  while IFS= read -r file; do
    case "${file##*/}" in
      *.dockerignore) ;;
      Dockerfile | Dockerfile.* | *.Dockerfile | Containerfile | Containerfile.* | *.Containerfile)
        _rel005_dockerfile "${file}" ;;
      *.yaml | *.yml) _rel005_compose "${file}" ;;
      # The types that hold no image REL005 must read: scripts, Caddy's
      # config, the .env template, prose (#3729), and Grafana Alloy's config
      # (#3732), whose language has no component that runs a container.
      *.sh | Caddyfile | *.env.example | *.md | *.txt | *.alloy) ;;
      *)
        # Fail closed (#3779's review, F4): a type REL005 does not read may
        # name an image it never sees -- a compose.json, a Kubernetes or
        # Nomad file. What git ignores is the box's own (`.env`, secrets)
        # and never in a commit, so it is left alone.
        _rel005_ignored "${file}" ||
          report REL005 "${file#"${ROOT}"/}: a file type REL005 does not read, so an image in it would not be checked; give it a type REL005 reads, or teach REL005 to read it (#3729)" ;;
    esac
  done < <(find "${ROOT}/apps/instance/deploy/vps" \( -name .git -o -name node_modules \) -prune -o -type f -print | LC_ALL=C sort)
}

# _rel005_ignored <file>: true when git ignores the file. False when there is
# no git, so a bare tree reports it.
_rel005_ignored() {
  git -C "${ROOT}" check-ignore -q -- "${1#"${ROOT}"/}" 2> /dev/null
}

# _rel005_build_contexts: no workflow passes a named build context
# (`docker build --build-context`, docker/build-push-action's
# `build-contexts:`). One can replace a stage or an image the Dockerfile names
# without touching the Dockerfile, so REL005 would read one build and the
# workflow run another (#3729, #3803's third review).
_rel005_build_contexts() {
  local file relative line number
  [ -d "${ROOT}/.github/workflows" ] || return 0
  while IFS= read -r file; do
    relative="${file#"${ROOT}"/}"
    number=0
    while IFS= read -r line || [ -n "${line}" ]; do
      number=$((number + 1))
      [[ "${line}" =~ ^[[:space:]]*# ]] && continue
      case "${line}" in
        *--build-context* | *build-contexts:*)
          report REL005 "${relative}:${number}: a named build context can replace a stage or an image the Dockerfile names, past REL005 and the image check's provenance; build from the Dockerfile alone (#3729)" ;;
      esac
    done < "${file}"
  done < <(find "${ROOT}/.github/workflows" -type f \( -name '*.yml' -o -name '*.yaml' \) | LC_ALL=C sort)
}

check_hardened_images
_rel005_build_contexts

# --- XML001 / XML002 / XML003 / XML004: XML a parser will accept --------------
#
# #225. `apps/mobile/android/app/src/main/AndroidManifest.xml` shipped in #87 as
# XML that NO parser accepts: three of its prose comments contained `--`, which
# XML 1.0 section 2.5 forbids inside a comment. The first Gradle build ever run
# against this repository -- on 2026-09-09, months after the file landed --
# failed on it with `ManifestMerger2$MergeFailureException: Error parsing`.
#
# ⚠️ Nothing here caught it, and the reason is the shape this repository keeps
# shipping. LIC001/LIC002 DO scan `.xml` files -- but only for an SPDX
# identifier in the first five lines. Nothing in `check:repo` parsed XML or
# looked past line five, so a manifest no parser accepts passed every gate, and
# the only thing that would have noticed is a build nobody in the original
# environment could run (`apps/mobile/README.md` section 5). That is the one
# file whose correctness under merge IS #87's first acceptance criterion.
#
# The precedent is DOC002, not a new idea. `check-doc-links.sh` already carries
# a rule of exactly this shape -- a code fence that is never closed -- for
# exactly this reason: without it the fence state machine STICKS, everything
# after it is skipped, and the file reports clean. An unclosed XML comment does
# the same thing to a manifest, and it does something worse to a parser: every
# element after it disappears from the document. XML002 is that rule.
#
# The scan is a delimiter state machine rather than a regular expression,
# because a comment spans lines and `grep` sees one line at a time -- a per-line
# match for `--` would fire on every `--` in a table separator, an SPDX header
# comment's rule, or an Android `tools:` attribute, none of which are inside a
# comment at all.
#
# ⚠️ CDATA is tracked for one reason: a `<!--` inside `<![CDATA[ ... ]]>` is
# TEXT, not a comment. Without this, a well-formed file carrying one in a CDATA
# section would open a comment that never closes and fail XML002 -- a gate going
# red on a correct file, which is the failure mode that teaches people to stop
# running the gate. A processing instruction, `<?target ... ?>`, is tracked for
# exactly the same reason: `Comment` is not a production inside `PIContent`, so
# `<?php <!-- a -- b --> ?>` is valid XML that `xmllint` accepts and that #228
# reported as XML001. #228's body claimed zero false positives; that one is the
# exception, and this is where it was fixed rather than restated.
#
# ⚠️ XML003 and XML004 are why the two above can be believed at all (#229).
# Tracking a region that suppresses scanning is tracking a way to switch the
# scanner OFF: before #229 an unclosed `<![CDATA[` set the CDATA state, nothing
# ever cleared it, and XML001 and XML002 both went silent for the remainder of
# the file -- which is DOC002's sticking-fence failure, in the rule that exists
# because of DOC002. The reproduction is in #229: `xmllint` says "CData section
# not finished" and this checker said "clean", while a real `--` violation on
# the next line went unreported.
#
# The fix is not a rule bolted on at EOF. It is that closure is decided WHEN THE
# REGION OPENS, by asking whether its terminator occurs anywhere after it:
#
#   * terminator found  -- enter the region, exactly as before. A CDATA section
#     spanning twenty lines is legal and its contents are text.
#   * no terminator at all -- report it, treat the rest of THAT LINE as the
#     region's text, and carry on scanning the next line.
#
# That is what makes the difference reportable rather than silent, and it is why
# the second half matters as much as the first: a rule that only said "unclosed
# CDATA" at EOF would fail the build and STILL hide every violation after it.
#
# ⚠️ Recovering at the end of the opening line, rather than dropping the opener
# entirely, keeps the conservative reading: up to the newline those characters
# really are the region's content, so nothing there is reported. Recovery is
# conditional on there being no terminator in the whole file, which is what
# stops it firing on a perfectly legal multi-line CDATA section.
#
# ⚠️ **This is deliberately NOT full well-formedness validation, and the limits
# are recorded here rather than discovered later.** A stray `<`, a mismatched
# tag, an unquoted attribute and a bad character reference all still pass. Nor
# does it undo every blinding: a STRAY `<![CDATA[` or `<?` that does have a
# terminator later in the file suppresses the span between the two, and no
# amount of state machinery can tell that apart from a section somebody meant.
# What #229 removes is the case where the region never ends and the file reports
# clean regardless. Full validation needs `xmllint`, which is a tool rather than
# coreutils, and this is the bare-clone gate -- docs/agents/commands.md section 4a: *bash and
# coreutils only, no install, no network*. A narrow rule that always runs is
# worth more than a broad one that is skipped wherever the tool is missing.
# Whether to ALSO add `xmllint` as a CI step, on the `shellcheck` precedent, is
# a follow-up and was out of scope for #225 and #229 alike.
#
# ⚠️ The line is tokenised by marking its delimiters rather than walked with a
# moving position, and that is a cost fix rather than a style one (#229). The
# version this replaced took `substr($0, pos)` on every iteration, copying the
# whole remainder of the line each time: O(k x len) for k delimiters on one
# line. Measured on this repository's awk (one-true-awk 20200816, macOS) against
# a single line of `<!-- x --><a/>` repeated:
#
#              delimiters       before        after
#              40 002           2.4 s         0.23 s
#              80 002           8.5 s         0.61 s
#             160 002          37.5 s         1.9 s
#             320 002          (not run)      6.5 s
#
# Four times the time for twice the input is the quadratic curve rather than a
# constant factor, and it put a 1 MB minified document in the tens of seconds
# and an 8 MB one out of reach. ⚠️ The replacement is NOT flat either -- about
# three times for twice the input at these sizes, which is awk allocating one
# field per token and not the scan re-reading the line -- so the honest claim is
# that the delimiter count no longer multiplies the line length, not that the
# cost is linear. No `.xml` this repository authors is within three orders of
# magnitude of these numbers; the case they are here for is a generator writing
# one long line.
#
# ⚠️ `split` will not say WHICH delimiter it matched -- the fourth argument that
# reports the separators is a GNU extension, and this has to run under the awk
# on a bare macOS clone. Marking each delimiter and splitting on the marker is
# how the delimiter ends up being read rather than located, which matters
# because `substr(s, pos, 9)` is not a constant-time operation in this awk
# either: it counts UTF-8 characters from the start of the string, so a scan
# built on absolute positions stays quadratic however it finds them. That was
# measured too -- a position-based version of this same tokeniser took 20 s on
# the 160 002 line, against 1.9 s for this one.
xml_comment_findings() {
  awk '
    function flag(kind, line, opened) {
      printf "%s\t%d\t%d\n", kind, line, opened
    }

    # A line with every delimiter wrapped in a marker, so that splitting on the
    # marker yields alternating text and delimiters and the delimiter can be
    # READ rather than located. Seven passes over the line, then one split, all
    # of them linear in its length.
    #
    # ⚠️ The markers are U+0001, which XML 1.0 forbids in a document at all --
    # not merely discourages -- so a line carrying one is already not XML. Any
    # that are there are replaced with a space first, because a marker arriving
    # in the input would otherwise be read as a delimiter boundary.
    #
    # ⚠️ The passes run longest delimiter first, and that ordering is safe
    # rather than lucky: no delimiter here is a substring of another, and each
    # pass leaves behind only text the later passes cannot match inside. The
    # result is the same token sequence a single leftmost-first scan produces --
    # `<!-->` is `<!--` followed by a stray `>`, and `<?>` is `<?` followed by a
    # stray `>`, in both readings.
    function marked(s) {
      gsub(/\001/, " ", s)
      gsub(/<!\[CDATA\[/, "\001<![CDATA[\001", s)
      gsub(/<!--/, "\001<!--\001", s)
      gsub(/-->/, "\001-->\001", s)
      gsub(/\]\]>/, "\001]]>\001", s)
      gsub(/<\?/, "\001<?\001", s)
      gsub(/\?>/, "\001?>\001", s)
      return s
    }

    # Pass one over a line: the index of its LAST CDATA and processing
    # instruction terminator, so that an opener can ask whether one follows it
    # without searching the rest of the file from where it stands.
    function survey(n,   part, m, i) {
      lastcdataclose[n] = 0
      lastpiclose[n] = 0
      m = split(text[n], part, "\001")
      for (i = 1; i <= m; i++) {
        if (part[i] == "]]>") lastcdataclose[n] = i
        else if (part[i] == "?>") lastpiclose[n] = i
      }
    }

    # Pass two: the state machine itself.
    #
    # ⚠️ The content of a comment is judged as it goes rather than assembled.
    # Both things XML001 asks about survive that -- a `--` is either inside one
    # field or straddles two, and the only delimiter that can begin with a
    # hyphen is the one that CLOSES the comment -- and assembling it would put
    # the quadratic cost back, one comment instead of one line: appending k
    # fields to a growing string copies that string k times.
    #
    # ⚠️ `linebad` and `last` are reset at the start of every line, which is not
    # tidiness: a hyphen ending one line and another opening the next is NOT a
    # double hyphen, because the line break is a character between them and
    # libxml2 accepts it. That is a case in the suite, found by running the rule
    # against xmllint over four hundred generated documents.
    function scan(n,   part, m, i, f, linebad, last) {
      linebad = 0
      last = ""
      m = split(text[n], part, "\001")
      for (i = 1; i <= m; i++) {
        f = part[i]
        if (incdata) {
          if (f == "]]>") incdata = 0
          continue
        }
        if (inpi) {
          if (f == "?>") inpi = 0
          continue
        }
        if (incomment) {
          if (f != "-->") {
            if (index(f, "--") > 0) linebad = 1
            else if (last == "-" && substr(f, 1, 1) == "-") linebad = 1
            if (f != "") last = substr(f, length(f), 1)
            continue
          }
          # "--->": the content ends on a hyphen that abuts the terminator,
          # which the XML grammar (Comment ::= *(Char - "-" | "-" (Char - "-"))
          # "-->") forbids for the same reason.
          if (linebad || last == "-") flag("XML001", n, opened)
          incomment = 0
          linebad = 0
          last = ""
          continue
        }
        if (f == "<!--") {
          incomment = 1
          opened = n
          linebad = 0
          last = ""
          continue
        }
        if (f == "<![CDATA[") {
          if (lastcdataclose[n] > i || cdatacloseafter[n]) { incdata = 1; continue }
          flag("XML003", n, n)
          return
        }
        if (f == "<?") {
          if (lastpiclose[n] > i || picloseafter[n]) { inpi = 1; continue }
          flag("XML004", n, n)
          return
        }
        # A "-->" or a "]]>" outside any region is ordinary text.
      }
      # A comment still open at the end of the line: the trailing-hyphen rule is
      # deliberately NOT applied here. It is about the character that abuts the
      # terminator, and there is no terminator on this line.
      if (incomment && linebad) flag("XML001", n, opened)
    }

    { text[NR] = marked($0) }

    END {
      for (n = 1; n <= NR; n++) survey(n)
      # Does a terminator appear on any LATER line? Accumulated backwards, so
      # the question costs nothing at the point an opener asks it.
      cdatacloseafter[NR] = 0
      picloseafter[NR] = 0
      for (n = NR - 1; n >= 1; n--) {
        cdatacloseafter[n] = (lastcdataclose[n + 1] > 0) || cdatacloseafter[n + 1]
        picloseafter[n] = (lastpiclose[n + 1] > 0) || picloseafter[n + 1]
      }
      incomment = 0; incdata = 0; inpi = 0; opened = 0
      for (n = 1; n <= NR; n++) scan(n)
      # Only a comment can still be open here. A CDATA section or a processing
      # instruction is entered ONLY when its terminator was already known to
      # follow, so neither can reach the end of the file unclosed -- which is
      # why there is no branch for them: a branch that cannot fire is the thing
      # this rule set exists to stop shipping.
      if (incomment) flag("XML002", opened, opened)
    }
  ' "$1"
}

check_xml_comments() {
  local file relative kind line opened tab
  # A literal tab, built rather than typed: an editor that expands tabs would
  # silently turn this field separator into spaces, and the failure would be a
  # rule that reports nothing rather than a syntax error.
  tab="$(printf '\t')"
  while IFS= read -r file; do
    [ -n "${file}" ] || continue
    relative="${file#"${ROOT}"/}"
    while IFS="${tab}" read -r kind line opened; do
      [ -n "${kind}" ] || continue
      case "${kind}" in
        XML001)
          report XML001 "${relative}:${line}: \"--\" inside the XML comment opened at line ${opened}; XML 1.0 section 2.5 forbids it and no parser will read this file (#225)" ;;
        XML002)
          report XML002 "${relative}:${line}: XML comment is never closed; everything after it is swallowed, so the file parses as something other than what it looks like -- or not at all (#225)" ;;
        XML003)
          report XML003 "${relative}:${line}: <![CDATA[ opened here and never closed; a parser stops reading the document at this point, and before #229 it stopped this checker too (#229)" ;;
        XML004)
          report XML004 "${relative}:${line}: processing instruction opened here and never closed with \"?>\"; everything after it is read as instruction data (#229)" ;;
      esac
    done < <(xml_comment_findings "${file}")
  done < <(find "${ROOT}" \( "${GENERATED[@]}" \) -prune -o -type f -name '*.xml' -print | sort)
}

check_xml_comments

# --- SH001: no shell pipeline into `grep -q` (#743) ---------------------------
#
# `producer | grep -q pattern` under `set -o pipefail` is a race. `grep -q`
# exits at its first match and closes the pipe; a producer still writing then
# dies of SIGPIPE, and `pipefail` makes the PIPELINE report that death -- so a
# MATCH reads as "no match". On Linux bash's `printf` builtin writes a
# multi-line argument one line per `write(2)`, so any producer of two or more
# lines can lose the race whenever the match is not on its last line. It is not
# a question of the pipe buffer, which is what this repository believed until
# #743.
#
# ⚠️ The NEGATED form is the one that matters. `! printf ... | grep -q x`, and
# every "the output must NOT say x" assertion built on it, turns a lost race into
# a silent PASS: a fixture suite reports a rule as working when it checked
# nothing -- this repository's recurring "guard that cannot fire" shape. The
# positive form is a flaky false FAIL on a busy runner. #741 fixed one in
# check-env-example.sh after it went red on main; #743 found about thirty more
# in the checkers' own suites.
#
# The remedy is a here-string, `grep -q pattern <<< "${text}"`, which has no
# second process to kill. Every `| grep -q` is refused, a one-line producer
# included: telling a one-line producer from a many-line one needs the value at
# run time, and an allowlist of the "safe" ones is the list this repository
# keeps learning grows until the rule stops firing. `--quiet` is the same flag.
# A comment line may name the pipeline, so this file and its suite can explain
# it; the pattern is assembled from pieces so that no line here is a finding.
SH001_PIPE='|'
SH001_PATTERN="(^|[^|])\\${SH001_PIPE}[[:space:]]*grep[[:space:]]([^|]*[[:space:]])?(-[a-zA-Z]*q|--quiet)"
#
# ⚠️ The pattern reads one line at a time, so a pipe that ENDS a line escaped
# it until #758: `x=$(printf a |` with `grep -q a)` on the next line. The
# second pass below reads a `grep -q` that OPENS a line whose last code line
# before it ends in a single pipe -- blank and comment lines between are
# skipped, as bash skips them. A pipe that opens the grep's own line, after a
# backslash continuation, is the pattern above's; a pipe FOLLOWED by a
# backslash continuation is this pass's too (#864), which drops the backslash
# before it asks whether the line ends in a pipe.
SH001_GREP_OPENS="^[[:space:]]*grep[[:space:]]([^|]*[[:space:]])?(-[a-zA-Z]*q|--quiet)"
# A bracket, never a backslash: `awk -v` processes escapes in the value, and
# `\|` came out as a bare `|` -- an alternation that matched every line.
SH001_PIPE_ENDS="(^|[^|])[${SH001_PIPE}][[:space:]]*$"

# Every `grep -q` line in "$1" that a trailing pipe on the line before feeds,
# as `number:text`.
sh001_trailing_pipes() {
  awk -v opens="${SH001_GREP_OPENS}" -v ends="${SH001_PIPE_ENDS}" '
    /^[[:space:]]*(#|$)/ { next }
    piped && $0 ~ opens { print NR ":" $0 }
    {
      # A backslash continuation after the pipe (#864) joins the next line
      # just the same: `x=$(printf a |` then a backslash, then `grep -q a)`.
      line = $0
      sub(/[[:space:]]*\\[[:space:]]*$/, "", line)
      piped = (line ~ ends)
    }
  ' "$1"
}

check_no_pipe_into_grep_quiet() {
  local file relative number text
  while IFS= read -r file; do
    [ -n "${file}" ] || continue
    relative="${file#"${ROOT}"/}"
    while IFS=: read -r number text; do
      [ -n "${number}" ] || continue
      # A comment line, and only a line that IS a comment: a glob here would
      # also skip any indented line with a `#` anywhere in it (`${#array[@]}`).
      [[ "${text}" =~ ^[[:space:]]*# ]] && continue
      report SH001 "${relative}:${number}: a pipeline into \`grep -q\`; under \`pipefail\` grep's early exit can kill the producer with SIGPIPE and turn a match into \"no match\" -- read a here-string instead: grep -q ... <<< \"\${text}\" (#743)"
    done < <(grep -nE "${SH001_PATTERN}" "${file}"; sh001_trailing_pipes "${file}")
  done < <(find "${ROOT}" \( "${GENERATED[@]}" \) -prune -o -type f -name '*.sh' -print | sort)
}

check_no_pipe_into_grep_quiet

# --- ASSET001..ASSET005: provenance for every committed binary ----------------
#
# #339, filed before the first model file exists rather than after. The owner
# has ruled on #302 that the game adopts a CC0 model pack, and a `.glb` landing
# in this tree would arrive with no SPDX header (it is a binary, and the header
# has to be in the first five lines of a text file), no licence check (DEP001
# reads npm manifests, and a committed file is in none), no provenance and no
# integrity. Every gate in this repository would have been green about it.
#
# That is the shape this repository has now refused four times -- #299 (a
# generated artefact nothing verified), #318 (a manifest test reading the wrong
# file), #142 (a gate selecting on the wrong thing), #278 (a unit nothing calls)
# -- and its common property is that the green result is indistinguishable from
# the correct one.
#
# So: one text record, `ASSETS.toml` at the repository root, with one entry per
# committed binary. Text, so that `git diff` shows a provenance change in review
# and so that this checker can read it with no toolchain at all.
#
# ⚠️ **Discovery is a walk for BINARIES, not a list of known extensions**, and
# that is the whole design. An extension list fails closed against DELETING a
# format and open against ADDING one: name `.glb` and the `.gltf` beside it is
# invisible, which is #142's defect exactly. Asking whether a file could carry
# an SPDX header at all is a question about the file, so a format nobody has
# thought of is covered on the day it arrives.
#
# ⚠️ Why at the repository ROOT rather than `assets/MANIFEST.toml`, which #339
# floats: the assets themselves will land under `apps/web` (§4h -- the Android
# shell ships apps/web's build), so an `assets/` directory holding only a
# manifest would read as the place the assets live. Root is where `.spdx-exempt`
# already keeps the other list of exact paths this repository maintains by hand.
#
# ⚠️ **§Limits -- read these before taking a green run for more than it is.**
#
#   * "Binary" is decided by CONTENT: a NUL byte in the first
#     ASSET_SNIFF_BYTES. That is git's own rule for the same question, and it
#     is why `.glb`, `.png`, `.jar` and `.fit` are all found without being
#     named. It also means a TEXT-format asset is NOT discovered by this rule.
#     ⚠️ Since #937 the vector and animation half of that IS discovered, by
#     ASSET008 below -- an `.svg`, `.lottie`, `.riv` or Lottie `.json` under
#     `apps/` or `packages/` -- and a reviewer who remembers this line saying
#     an `.svg` is undiscovered is reading the old file. ⚠️ Since #3250 a
#     text-format 3D MODEL is discovered too, by ASSET009 below -- a `.gltf`,
#     an `.obj` and the rest of ASSET009's list -- and a reviewer who remembers
#     this line saying a `.gltf` or an `.obj` is undiscovered is reading the
#     old file. Any other text format still is not.
#   * A zero-byte file carries no NUL and is therefore text by this rule. It
#     also carries nothing to licence. `packages/fit/fixtures/corpus/
#     zero-length.fit` is named in the manifest anyway, because naming it is
#     free and it keeps the corpus's twelve files together.
#   * A recorded SHA-256 pins WHAT IS COMMITTED. It does not prove the bytes
#     are the upstream artefact they claim to be -- nothing here can, without
#     the network this gate refuses to need. `apps/mobile/README.md` §4 records
#     that `gradle-wrapper.jar` is exactly such a file; the manifest makes a
#     later SUBSTITUTION visible, which is the half that is checkable here.
#   * A `path` must be repository-relative and may contain no `..`, so an entry
#     cannot reach outside this tree -- but a committed SYMLINK inside it can,
#     and `[ -f ]` and `shasum` both follow one. Discovery never does (`find
#     -type f` does not match a symlink), so this only affects a file somebody
#     deliberately named. What such an entry can produce is a SHA-256 of the
#     link's target in a failure message, which is why it is recorded here
#     rather than guarded against: the job this runs in holds no secrets (§8),
#     and a digest of a file is not its contents.
#   * Discovery is a filesystem walk, not `git ls-files`, because the fixture
#     suite runs this checker against throwaway directories that are not git
#     repositories. So an ignored-but-present binary is excluded by the
#     GENERATED prune list above rather than by consulting `.gitignore`, and a
#     generated tree that is not on that list produces a local-only red. The
#     fix for one is a line up there, not a line here.
ASSET_MANIFEST_NAME="ASSETS.toml"
ASSET_MANIFEST="${ROOT}/${ASSET_MANIFEST_NAME}"

# git reads the first 8000 bytes when it decides whether a blob is binary. The
# same window here, for the same reason: it bounds the read on a file that may
# be very large, and every container format in the world puts a version or a
# length field carrying a zero byte in its first few.
ASSET_SNIFF_BYTES=8000

# The licence sets, and the path they are judged against. This mirrors
# ADR 0015 D-2's DISTRIBUTED closure table -- permissive anywhere, weak under
# `apps/` only -- because the reasoning transfers exactly: an Apache-2.0 leaf
# package under `packages/` exists to be droppable into someone else's project,
# and a shipped CC0 or MPL file carries obligations (or a public-domain
# dedication whose fallback licence is not Apache-2.0) that the package's own
# LICENSE does not describe. #339 says as much: CC0 requires no attribution,
# and "where the asset lands is already constrained; the manifest is what makes
# that checkable".
#
# ⚠️ It FAILS CLOSED, like DEP001. A licence in neither set is a violation, not
# a pass -- this gate exists for the licence nobody has considered yet. GPL and
# AGPL are deliberately absent from BOTH sets, including under `apps/`: §3
# permits a GPL DEPENDENCY there, and whether a GPL-licensed creative asset is
# the same question is an owner's decision rather than a side effect of writing
# a checker.
#
# ⚠️ **`CC-BY-4.0` was absent for the same reason and no longer is**, and a
# reader who remembers this paragraph citing it as the example of an unruled
# licence is reading the old file. Its condition -- "nothing in the tree needs
# it" -- arrived with #302's better-looking scenery, and ADR 0023 ruled on it.
# It is `ASSET_LICENCES_ATTRIBUTED` below rather than a seventh name in the weak
# set, because it is the first identifier here that asks for something back.
# `Zlib` and `CC-BY-SA-4.0` are still absent, on the posture ADR 0016 took
# towards `Zlib`: a licence nobody has an asset for is a licence nobody has read.
ASSET_LICENCES_PERMISSIVE="Apache-2.0 MIT BSD-2-Clause BSD-3-Clause ISC"
ASSET_LICENCES_WEAK="CC0-1.0 MPL-2.0 BlueOak-1.0.0 MIT-0 0BSD Unlicense"

# ADR 0023 D-1 and D-3, #357. Admitted in exactly the place the weak set is --
# under `apps/` only -- and additionally OWING something: CC BY 4.0 §3(a)(1)
# requires the creator's name and a link to the material whenever the work is
# shared, and §3(a)(1)(B) requires indicating whether it was modified.
#
# ⚠️ Every other identifier above is discharged by the manifest row simply
# existing. This one is not -- it is a CONTINUING obligation, and the manifest is
# where the data that discharges it lives, because #358 generates the in-app
# credits from these keys rather than from somebody maintaining a second list.
# So an entry under one of these licences that records no attribution is
# `ASSET006`, and ADR 0023 §Consequences says why widening a list alone would
# have been the vacuous half of this change.
#
# ⚠️ `CC-BY-NC-4.0` is deliberately NOT here and is two letters away. It is
# non-OSI -- CLAUDE.md §3 names it beside BUSL and SSPL as failing everywhere --
# and every set here is matched by string EQUALITY rather than by prefix, so it
# falls through to the branch above. ADR 0023 D-4 says so in terms, and
# `check-repo-rules.test.sh` asserts it. `CC-BY-3.0` and `CC-BY-SA-4.0` are
# absent too: a different version and a different suffix are different terms.
#
# ⚠️ The three keys such an entry must carry -- `creator`, `url` and
# `modified` -- are named in `asset_manifest_records` below and NOT in a variable
# here. A second list would be a second place to keep them, and the parser is the
# only thing that can read a key at all; this half only knows which licences care.
ASSET_LICENCES_ATTRIBUTED="CC-BY-4.0"

# ADR 0043, #991. The SIL Open Font License 1.1, admitted for a FONT FILE under
# `apps/` and for nothing else -- not a picture, not a model, not a file under
# `packages/`. Most free display faces are OFL, and until #991 a bundled
# display face could only be Apache-2.0 or CC0 (docs/agents/web-client.md §2 on the map's
# Roboto, pinned at v2.138 for exactly this reason).
#
# ⚠️ Matched on the identifier by EQUALITY, like every set here, so
# `OFL-1.1-RFN` and `OFL-1.1-no-RFN` fall through to the fail-closed branch:
# a face that declares a Reserved Font Name obliges a modified copy to be
# renamed, and ADR 0043 D-3 says that is ruled on face by face rather than
# admitted by a suffix. And the extension list is the whole of "a font file":
# OFL §1's "Font Software" is a font, and an OFL-licensed picture of a font
# specimen, or code that happens to carry the licence, is not what the ADR
# admitted.
ASSET_LICENCES_FONT="OFL-1.1"
ASSET_FONT_FILES="woff2 woff ttf otf"

# ADR 0064 D-6.2, #2293. The Open Database License 1.0, admitted for the
# built-in lap-race circuits' `.json` files, directly in their one directory,
# and for nothing else -- not a file in a subdirectory of it, not another
# extension there, not a file anywhere else under `apps/`, and never under
# `packages/`, whose consumers must be able to take a package with no ODbL
# obligation. Each circuit's line follows streets drawn from OpenStreetMap,
# so the file is a database derived from it and is offered under ODbL 1.0
# (D-3). The licence fields inside each file and the notice beside them are
# held by `apps/web/src/game/circuits/circuits.test.ts`, because nothing here
# reads JSON.
#
# ADR 0065 D-7.2, #2361. And for the built-in Delivery levels' `.json` files,
# directly in THEIR one directory, on the same terms: a second directory and
# nothing else, held by `apps/web/src/game/delivery/levels/levels.test.ts`.
#
# ADR 0112 D-6.2, #4335. And for the built-in preset routes' `.json` files,
# directly in THEIR one directory, on the same terms: a third directory and
# nothing else, held by `apps/web/src/game/presets/presets.test.ts`.
#
# ADR 0118's amendment of 2026-12-25, #4645. And for the compositions' `.json`
# files (what is planted beside a built-in route), directly in THEIR one
# directory, on the same terms: a fourth directory and nothing else, held by
# `apps/web/src/game/composed/composition-file.test.ts`.
#
# ADR 0118 D-4, #4846. And for the stored light of a built-in route: its
# indexes, `.json` files directly in THEIR one directory, the fifth here; and
# the blocks and the notice beside them, a `.light` file or `LICENCE.txt`
# directly in a route's own directory under `ASSET_LIGHT_DIR`. Held by
# `apps/web/tools/light/shipped.test.ts`.
# Five directories, space-separated; no path holds a space.
ASSET_LICENCES_DATABASE="ODbL-1.0"
ASSET_DATABASE_DIRS="apps/web/src/game/circuits/data apps/web/src/game/delivery/levels/data apps/web/src/game/presets/data apps/web/src/game/composed/data apps/web/src/game/light-data"
ASSET_LIGHT_DIR="apps/web/public/light"

# `shasum` is what docs/agents/commands.md §4a documents and what macOS ships; `sha256sum` is
# what the GNU coreutils on the CI runner ship. The same pair, and the same
# order, as check-licence-hashes.sh -- a second spelling of "take a digest"
# would be a second thing to keep in step.
if command -v shasum >/dev/null 2>&1; then
  asset_digest() { shasum -a 256 "$1" | cut -d' ' -f1; }
  ASSET_DIGEST_TOOL=1
elif command -v sha256sum >/dev/null 2>&1; then
  asset_digest() { sha256sum "$1" | cut -d' ' -f1; }
  ASSET_DIGEST_TOOL=1
else
  asset_digest() { printf ''; }
  ASSET_DIGEST_TOOL=0
fi

# A file no SPDX header could ever be added to. Decided by reading it rather
# than by its name, so that the rule covers a format that does not exist yet.
#
# The read is bounded by `head` and the test is "did `tr` throw anything away",
# which is three processes per file. A command substitution cannot be used to
# hold the bytes themselves: bash drops NUL from one, which is the byte being
# looked for. Since #1051 the count is read by bash arithmetic, which takes the
# padding BSD `wc` puts before it, rather than by a fourth process (`tr`) that
# removed it; an empty count (nothing read) is 0, which is "not binary", as it
# was.
#
# `< "$1"` rather than `head -c N -- "$1"`, because a redirection cannot mistake
# a filename beginning with a hyphen for an option bundle.
asset_is_binary() {
  local nuls
  nuls="$(head -c "${ASSET_SNIFF_BYTES}" < "$1" 2>/dev/null \
    | LC_ALL=C tr -dc '\000' | wc -c)"
  [ "$(( ${nuls:-0} ))" -ne 0 ]
}

# --- ASSET008: a vector or animation file is an asset, text or not ------------
#
# #937. The NUL sniff above finds every BINARY and deliberately no text file,
# so an `.svg` or a Lottie `.json` -- both text, both exactly what a
# third-party illustration or animation kit ships -- passed every gate here
# with no provenance at all: no SPDX header (LIC001/LIC002 do not scan either,
# and a header in an SVG is not a licence record anyway), no manifest row and
# no digest. This is the "separate decision" §Limits left open, taken for
# VECTOR AND ANIMATION formats only. It is an extension list, which is the
# thing ASSET001 exists to avoid, and it is one for a reason: a text file
# carries no signal that it is somebody else's work, so what a rule can key on
# is what KIND of file it is. It therefore fails open against a format it does
# not name. `.gltf` and `.obj` were left undiscovered by #937, on purpose, and
# since #3250 they are ASSET009's, below.
#
#   * `.svg`, `.lottie` and `.riv`, matched case-insensitively, whatever their
#     content. A `.lottie` is a ZIP and a `.riv` is a binary, so this runs
#     BEFORE the binary sniff: one file, one finding, and the finding that names
#     the file's kind.
#   * A `.json` only when it IS a Lottie document: its top-level object has a
#     `"v"`, an `"fr"` and a `"layers"` key. Top-level is decided by a brace
#     walk that skips strings (`asset_is_lottie` below), so a nested object that
#     happens to carry those names is not one, and a `package.json` never is.
#   * Under `apps/` and `packages/` only -- the two trees anything ships from --
#     and through `repo_files`, so every GENERATED tree (`node_modules`, `dist`
#     and the rest) is pruned exactly as it is for every other rule.
#
# Art this project draws IN CODE lives in a `.tsx` with an SPDX header and is
# not matched. Naming a file in ASSETS.toml buys it ASSET002-ASSET004 like any
# other entry, so a named `CC-BY-SA-4.0` SVG is still red, by ASSET004.
asset_is_vector_name() {
  case "$1" in
    *.[sS][vV][gG] | *.[lL][oO][tT][tT][iI][eE] | *.[rR][iI][vV]) return 0 ;;
  esac
  return 1
}

# Whether a `.json` file is a Lottie document. A character walk in awk rather
# than a grep for the three keys, because a grep cannot tell a top-level key
# from one three objects down, nor a key from the same word inside a string
# value. Depth counts `{` and `[` alike, so a key at depth 1 is a key of the
# top-level OBJECT, and a document whose top level is an array has none.
# LC_ALL=C so the walk is over bytes on every awk this runs under.
asset_is_lottie() {
  LC_ALL=C awk '
    BEGIN { depth = 0; instr = 0; esc = 0; buf = ""; key = ""; v = 0; fr = 0; ly = 0 }
    {
      line = $0 "\n"; n = length(line)
      for (i = 1; i <= n; i++) {
        c = substr(line, i, 1)
        if (instr) {
          if (esc) { esc = 0; buf = buf c; continue }
          if (c == "\\") { esc = 1; buf = buf c; continue }
          if (c == "\"") { instr = 0; key = (depth == 1) ? buf : ""; continue }
          buf = buf c; continue
        }
        if (c == "\"") { instr = 1; buf = ""; continue }
        if (c == " " || c == "\t" || c == "\n" || c == "\r") continue
        if (c == ":" && key != "") {
          if (key == "v") v = 1; else if (key == "fr") fr = 1; else if (key == "layers") ly = 1
          key = ""
          if (v && fr && ly) exit
          continue
        }
        key = ""
        if (c == "{" || c == "[") depth++
        else if (c == "}" || c == "]") depth--
      }
    }
    END { exit !(v && fr && ly) }
  ' < "$1" 2>/dev/null
}

# Whether ASSET008 is about this file at all: under apps/ or packages/, and a
# vector or animation file by name, or a Lottie document by content.
asset_is_vector() {
  local relative="$1"
  case "${relative}" in
    apps/* | packages/*) ;;
    *) return 1 ;;
  esac
  asset_is_vector_name "${relative}" && return 0
  case "${relative}" in
    *.[jJ][sS][oO][nN]) asset_is_lottie "${ROOT}/${relative}" ;;
    *) return 1 ;;
  esac
}

# --- ASSET009: a 3D model is an asset, text or not, under one of two licences --
#
# #3250, ADR 0099 D-5. Three things no rule above holds for a MODEL:
#
#   * A TEXT-format model -- a `.gltf` with its buffers beside it, an `.obj` --
#     carries no NUL byte, so ASSET001 never saw it, and ASSET008 names vector
#     and animation formats only. An unnamed one is reported here. A BINARY
#     model nobody named is still ASSET001's: one file, one finding, and that
#     rule already says the true thing about it.
#   * ASSET004 admits a committed file under any licence ADR 0015 D-2 admits
#     for a dependency, so a model under MIT or Apache-2.0 passed it. A model
#     is CC0-1.0 or CC-BY-4.0 and nothing else (ADR 0026 D-4, ADR 0049 D-10,
#     ADR 0099 D-2), and ASSET_MODEL_LICENCES is that sentence. It is reported
#     only for a licence ASSET004 has just PERMITTED, for ASSET006's reason:
#     the licence is fine for a file and wrong for a model, and one finding
#     says which. Under `apps/` ONLY: under `packages/` ASSET004 already
#     admits a permissive licence and nothing else (CLAUDE.md section 3), so no
#     model from any of those sources can land there, and a fixture this
#     repository makes itself is Apache-2.0 like everything beside it.
#   * `source` is free prose and ASSET005 asks only that it is not empty. A
#     model's row must carry an `https://` link in its `source`, `url` or
#     `input`, so that where it came from can be opened and read again.
#
# An extension list, for ASSET008's reason, and it fails open in the same way:
# a model format it does not name is not a model to this rule. Under `apps/`
# and `packages/` only, as ASSET008 is.
ASSET_MODEL_LICENCES="CC0-1.0 CC-BY-4.0"

asset_is_model() {
  case "$1" in
    apps/* | packages/*) ;;
    *) return 1 ;;
  esac
  case "$1" in
    *.[gG][lL][bB] | *.[gG][lL][tT][fF] | *.[oO][bB][jJ] | *.[fF][bB][xX] | *.[dD][aA][eE] | \
      *.[bB][lL][eE][nN][dD] | *.[sS][tT][lL] | *.[pP][lL][yY] | *.3[dD][sS] | \
      *.[uU][sS][dD] | *.[uU][sS][dD][aA] | *.[uU][sS][dD][cC] | *.[uU][sS][dD][zZ]) return 0 ;;
  esac
  return 1
}

asset_model_licence_permitted() {
  local candidate
  for candidate in ${ASSET_MODEL_LICENCES}; do
    [ "${candidate}" = "$1" ] && return 0
  done
  return 1
}

# --- Reading ASSETS.toml ------------------------------------------------------
#
# A deliberately small subset of TOML: whole-line `#` comments, `[[asset]]`
# headers, and `key = "value"` lines whose value is a double-quoted string
# containing no quote and no tab. Anything else is a parse ERROR rather than a
# line to skip.
#
# ⚠️ **An unrecognised key is refused, not ignored**, which is the opposite of
# the usual convention and is the same choice ADR 0017 D-4 made for the workout
# file. The reasoning is the same too: a key nobody reads is a claim about an
# asset that silently has no effect, and this file exists precisely so that a
# claim about an asset is checked.
#
# ⚠️ And every parse failure is REPORTED rather than skipped, because a parser
# that skips what it cannot read is how a manifest ends up naming nothing while
# the gate reports clean -- DOC002's sticking fence and XML003's unclosed CDATA
# are the same defect in two other file formats, and this repository has now
# shipped that shape five times.
#
# Emits tab-separated records on stdout:
#   E <line> <message>                     a structural problem  (ASSET005)
#   A <line> <path> <licence> <sha256> <absent> <derived> <linked> <script>
#                                          one entry; licence and digest
#                                          possibly empty for ASSET004/ASSET003,
#                                          <absent> the attribution keys it
#                                          does not carry, for ASSET006, and
#                                          <linked> whether its source, url or
#                                          input carries an https link, for
#                                          ASSET009
asset_manifest_records() {
  awk -v SEP='|' '
    function reset() {
      k_path = ""; k_source = ""; k_licence = ""; k_read = ""; k_sha = ""
      k_creator = ""; k_url = ""; k_modified = ""
      k_input = ""; k_inputsha = ""; k_script = ""; k_tool = ""
    }

    # Whether this entry is DERIVED -- ADR 0026 D-5 -- and if so, what its
    # record lacks: "none" for an entry that names no derivation key at all,
    # "complete" for one that names all of them, and otherwise the missing
    # keys. The four travel together because each is useless without the
    # others: an input digest nobody can reproduce without the script, a script
    # whose tool version is unknown, a tool with no input to run it on. And a
    # derived file is by construction a modified one, so `modified` is required
    # here whatever the licence -- which `absentAttribution` asks only of CC-BY.
    function derivation(  named, missing) {
      named = (k_input != "") + (k_inputsha != "") + (k_script != "") + (k_tool != "")
      if (named == 0) return "none"
      missing = ""
      if (k_input == "") missing = "input"
      if (k_inputsha == "") missing = missing (missing == "" ? "" : ", ") "inputsha256"
      else if (k_inputsha !~ /^[0-9a-f]+$/ || length(k_inputsha) != 64) missing = missing (missing == "" ? "" : ", ") "inputsha256 as 64 lowercase hex digits"
      if (k_script == "") missing = missing (missing == "" ? "" : ", ") "script"
      if (k_tool == "") missing = missing (missing == "" ? "" : ", ") "tool"
      if (k_modified == "") missing = missing (missing == "" ? "" : ", ") "modified"
      return missing == "" ? "complete" : missing
    }

    # Which of the attribution keys this entry does NOT carry, as a comma-
    # separated list. Computed for EVERY entry and judged by the caller, because
    # awk here knows the keys and the shell knows the licence sets -- putting
    # the licence question in both places is how two lists drift apart.
    function absentAttribution(  missing) {
      missing = ""
      if (k_creator == "") missing = "creator"
      if (k_url == "") missing = missing (missing == "" ? "" : ", ") "url"
      if (k_modified == "") missing = missing (missing == "" ? "" : ", ") "modified"
      return missing
    }

    function flush() {
      if (!inentry) return
      inentry = 0
      if (k_path == "") {
        print "E" SEP startline SEP "the [[asset]] opened here names no path"
        reset(); return
      }
      if (k_source == "") {
        print "E" SEP startline SEP "the entry for " k_path " records no source; where it came from is the point of this file"
        reset(); return
      }
      # The SHAPE of the date, not its validity -- the same line ADR003 draws,
      # for the same reason: a calendar in bash 3.2 is not worth the lines, and
      # a typo in a date nobody disputes is not the failure this is here for.
      # Spelled out digit by digit rather than with an interval expression,
      # because `{4}` is not portable to every awk this has to run under.
      if (k_read !~ /^[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]$/) {
        print "E" SEP startline SEP "the entry for " k_path " records no read date in the form YYYY-MM-DD"
        reset(); return
      }
      linked = (index(k_source, "https://") > 0 || index(k_url, "https://") > 0 || index(k_input, "https://") > 0) ? "linked" : "unlinked"
      print "A" SEP startline SEP k_path SEP k_licence SEP k_sha SEP absentAttribution() SEP derivation() SEP linked SEP k_script
      reset()
    }

    BEGIN { inentry = 0; startline = 0; reset() }

    {
      line = $0
      sub(/\r$/, "", line)
      t = line
      sub(/^[ \t]+/, "", t)
      sub(/[ \t]+$/, "", t)
      if (t == "") next
      if (substr(t, 1, 1) == "#") next
      if (t == "[[asset]]") { flush(); inentry = 1; startline = NR; reset(); next }
      if (substr(t, 1, 1) == "[") {
        print "E" SEP NR SEP "expected an [[asset]] header, found \"" t "\""
        next
      }
      if (t !~ /^[a-z][a-z0-9]*[ \t]*=[ \t]*"[^"]*"$/) {
        print "E" SEP NR SEP "not a comment, an [[asset]] header or a key = \"value\" line: \"" t "\""
        next
      }
      k = t; sub(/[ \t]*=.*$/, "", k)
      v = t; sub(/^[a-z][a-z0-9]*[ \t]*=[ \t]*"/, "", v); sub(/"$/, "", v)
      if (!inentry) {
        print "E" SEP NR SEP "key \"" k "\" appears before any [[asset]] header"
        next
      }
      if (v == "") { print "E" SEP NR SEP "key \"" k "\" has an empty value"; next }
      # The three keys named in the pattern below are emitted as fields of a
      # "|"-separated record, so neither character may appear in one. Every
      # other key is free
      # prose that is never emitted -- `source`, and since #357 `creator`, `url`
      # and `modified` -- so the restriction names what it restricts rather than
      # exempting what it does not, which is what stops a key added later
      # inheriting a rule that has nothing to do with it.
      if (k ~ /^(path|licence|sha256|script)$/ && (index(v, "|") > 0 || index(v, "\t") > 0)) {
        print "E" SEP NR SEP "key \"" k "\" has a \"|\" or a tab in its value"
        next
      }
      if (k == "path") {
        if (k_path != "") { print "E" SEP NR SEP "duplicate key \"path\" in one entry"; next }
        k_path = v; next
      }
      if (k == "source") {
        if (k_source != "") { print "E" SEP NR SEP "duplicate key \"source\" in one entry"; next }
        k_source = v; next
      }
      if (k == "licence") {
        if (k_licence != "") { print "E" SEP NR SEP "duplicate key \"licence\" in one entry"; next }
        k_licence = v; next
      }
      if (k == "read") {
        if (k_read != "") { print "E" SEP NR SEP "duplicate key \"read\" in one entry"; next }
        k_read = v; next
      }
      if (k == "sha256") {
        if (k_sha != "") { print "E" SEP NR SEP "duplicate key \"sha256\" in one entry"; next }
        k_sha = v; next
      }
      # The three keys ADR 0023 D-3 names. Accepted on ANY entry -- recording
      # more than a licence demands is never the failure -- and REQUIRED on one
      # whose licence is in ASSET_LICENCES_ATTRIBUTED, which only the shell
      # knows. No apostrophe anywhere in this awk program: it is a single-quoted
      # shell string, so one would end it.
      if (k == "creator") {
        if (k_creator != "") { print "E" SEP NR SEP "duplicate key \"creator\" in one entry"; next }
        k_creator = v; next
      }
      if (k == "url") {
        if (k_url != "") { print "E" SEP NR SEP "duplicate key \"url\" in one entry"; next }
        k_url = v; next
      }
      if (k == "modified") {
        if (k_modified != "") { print "E" SEP NR SEP "duplicate key \"modified\" in one entry"; next }
        k_modified = v; next
      }
      # The four keys ADR 0026 D-5 names for a derived asset (#430). `input` is
      # the upstream page, `inputsha256` the digest of everything downloaded
      # from it, `script` the committed file that made the output, and `tool`
      # the pinned version of what ran it.
      if (k == "input") {
        if (k_input != "") { print "E" SEP NR SEP "duplicate key \"input\" in one entry"; next }
        k_input = v; next
      }
      if (k == "inputsha256") {
        if (k_inputsha != "") { print "E" SEP NR SEP "duplicate key \"inputsha256\" in one entry"; next }
        k_inputsha = v; next
      }
      if (k == "script") {
        if (k_script != "") { print "E" SEP NR SEP "duplicate key \"script\" in one entry"; next }
        k_script = v; next
      }
      if (k == "tool") {
        if (k_tool != "") { print "E" SEP NR SEP "duplicate key \"tool\" in one entry"; next }
        k_tool = v; next
      }
      print "E" SEP NR SEP "unknown key \"" k "\"; an unrecognised key is refused rather than ignored, so that a claim about an asset cannot be one nothing reads (ADR 0017 D-4)"
    }

    END { flush() }
  ' "$1"
}

# Is this licence permitted for a file at this repository-relative path?
# A loop rather than a `case` over a packed string: a licence identifier is
# interpolated into the pattern there, and a pattern is not a literal.
asset_licence_permitted() {
  local licence="$1" path="$2" candidate extension
  for candidate in ${ASSET_LICENCES_PERMISSIVE}; do
    [ "${candidate}" = "${licence}" ] && return 0
  done
  case "${path}" in
    packages/*) return 1 ;;
  esac
  for candidate in ${ASSET_LICENCES_WEAK} ${ASSET_LICENCES_ATTRIBUTED}; do
    [ "${candidate}" = "${licence}" ] && return 0
  done
  # A font licence admits a font file and nothing else (ADR 0043 D-1).
  for candidate in ${ASSET_LICENCES_FONT}; do
    [ "${candidate}" = "${licence}" ] || continue
    for extension in ${ASSET_FONT_FILES}; do
      [ "${path##*.}" = "${extension}" ] && return 0
    done
    return 1
  done
  # A database licence admits a circuit file or a level file in its own
  # directory and nothing else (ADR 0064 D-6.2, ADR 0065 D-7.2): the directory
  # is the path's whole parent, so a file one level further up or down is
  # refused, and the name must end `.json`. Stored light's blocks and their
  # notice are one directory down, a route's own, and no further (ADR 0118 D-4).
  for candidate in ${ASSET_LICENCES_DATABASE}; do
    [ "${candidate}" = "${licence}" ] || continue
    case "${path#"${ASSET_LIGHT_DIR}"/}" in
      "${path}" | */*/*) ;;
      ?*/?*.light | ?*/LICENCE.txt) return 0 ;;
    esac
    [ "${path##*.}" = "json" ] || return 1
    for directory in ${ASSET_DATABASE_DIRS}; do
      [ "${path%/*}" = "${directory}" ] && return 0
    done
    return 1
  done
  return 1
}

# Does this licence oblige the entry to carry the attribution keys? Asked
# WITHOUT reference to the path, deliberately: a CC-BY file under `packages/`
# is refused by the rule above, and answering "so it owes no attribution"
# would be the wrong reason for the right outcome.
asset_attribution_required() {
  local licence="$1" candidate
  for candidate in ${ASSET_LICENCES_ATTRIBUTED}; do
    [ "${candidate}" = "${licence}" ] && return 0
  done
  return 1
}

check_assets() {
  local record kind line rest path licence sha absent derived linked script got relative errors=0
  local -a asset_paths=() asset_lines=()
  local i named vector model

  # ⚠️ ASSET005 first, and it returns. A manifest that is not there is not "no
  # entries": it is the gate removed. `check-env-example.sh` sets the precedent
  # in as many words -- "a template that is not there documents nothing" -- and
  # the four rules below would all pass vacuously over an absent file.
  #
  # It does NOT then list every binary as unnamed. One cause, one finding; the
  # build is red either way and forty lines about a single deletion buries it.
  if [ ! -f "${ASSET_MANIFEST}" ]; then
    report ASSET005 "${ASSET_MANIFEST_NAME}: not found; it records the provenance, licence and SHA-256 of every committed binary, and without it ASSET001-ASSET004 check nothing (#339)"
    return 0
  fi

  # ⚠️ **Split by hand rather than with `IFS=<sep> read -r a b c d e`, and both
  # halves of that are findings the fixture suite made rather than preferences.**
  #
  # A TAB separator is wrong because a tab is IFS *whitespace*: `read` collapses
  # a RUN of them into one delimiter, and a record whose licence field is empty
  # because the entry records none is exactly such a run. Every field after it
  # shifted left, so an entry with no `licence` key was read as one whose licence
  # was its SHA-256 -- ASSET004 reported an unintelligible licence, ASSET003
  # reported a missing digest, and the one true finding, "no licence recorded",
  # was the only thing that did not appear.
  #
  # U+0001 is the obvious answer -- not IFS whitespace, and the character
  # `xml_comment_findings` already uses for "cannot occur in the input". It does
  # not work: **bash 3.2.57, which is what a bare macOS clone runs, does not
  # split on it at all.** Measured -- `printf 'A\001B\001C' | IFS=$'\001' read -r
  # a b c` yields `a=ABC`, where the same line with `|` splits correctly. So an
  # exotic separator would have made this parser silently return no entries on
  # one of the two platforms this gate has to run on, which is the vacuous pass
  # the whole rule set exists to stop.
  #
  # `|` it is, refused inside the three values that become fields, and the free
  # text of an E record is the LAST field so it may contain anything.
  while IFS= read -r record; do
    [ -n "${record}" ] || continue
    kind="${record%%|*}"
    rest="${record#*|}"
    line="${rest%%|*}"
    rest="${rest#*|}"
    case "${kind}" in
      E)
        report ASSET005 "${ASSET_MANIFEST_NAME}:${line}: ${rest}"
        errors=$((errors + 1))
        ;;
      A)
        path="${rest%%|*}"
        rest="${rest#*|}"
        licence="${rest%%|*}"
        rest="${rest#*|}"
        sha="${rest%%|*}"
        rest="${rest#*|}"
        absent="${rest%%|*}"
        rest="${rest#*|}"
        derived="${rest%%|*}"
        rest="${rest#*|}"
        linked="${rest%%|*}"
        script="${rest#*|}"
        asset_paths[${#asset_paths[@]}]="${path}"
        asset_lines[${#asset_lines[@]}]="${line}"

        # ⚠️ Refused for the reason LIC006 refuses them in `.spdx-exempt`: an
        # entry has to name one file inside this repository, and an absolute or
        # `..` path names something outside it -- which would also hand the
        # digest step a file the repository does not contain. A glob is NOT
        # refused separately here, because the lookup below is string equality
        # rather than matching: `models/*.glb` simply names no file and is
        # reported as ASSET002, which is the true statement about it.
        case "${path}" in
          /* | *'..'*)
            report ASSET005 "${ASSET_MANIFEST_NAME}:${line}: ${path}: entries are repository-relative paths"
            errors=$((errors + 1))
            continue
            ;;
        esac

        if [ -z "${licence}" ]; then
          report ASSET004 "${ASSET_MANIFEST_NAME}:${line}: ${path}: no licence recorded; an asset whose terms nobody wrote down is an asset nobody has read (#339)"
        elif ! asset_licence_permitted "${licence}" "${path}"; then
          report ASSET004 "${ASSET_MANIFEST_NAME}:${line}: ${path}: licence ${licence} is not permitted at this path; permissive (${ASSET_LICENCES_PERMISSIVE}) anywhere, weak (${ASSET_LICENCES_WEAK}) and attribution-requiring (${ASSET_LICENCES_ATTRIBUTED}) under apps/ only, a font licence (${ASSET_LICENCES_FONT}) for a font file (${ASSET_FONT_FILES}) under apps/ only, a database licence (${ASSET_LICENCES_DATABASE}) for a .json file directly in one of ${ASSET_DATABASE_DIRS// //, }/ and for a .light file or LICENCE.txt in a route's directory under ${ASSET_LIGHT_DIR}/ only, and anything else needs a decision recorded in an ADR first (ADR 0015 D-2, ADR 0023 D-1, ADR 0043 D-1, ADR 0064 D-6.2, ADR 0065 D-7.2, ADR 0118 D-4)"
        elif asset_attribution_required "${licence}" && [ -n "${absent}" ]; then
          # ⚠️ Reported for a PERMITTED licence, which is what makes it a rule
          # of its own rather than a branch of ASSET004: the entry's licence is
          # fine and the entry is not, and the fix is three keys rather than a
          # different asset. The obligation is continuing -- if the credits
          # screen #358 generates ever drops this asset, the app is shipping it
          # unlicensed -- so the data it is generated FROM is checked here.
          report ASSET006 "${ASSET_MANIFEST_NAME}:${line}: ${path}: licence ${licence} requires attribution wherever the work is shared, and this entry records no ${absent}; CC BY 4.0 §3(a)(1) wants the creator and a link to the material, §3(a)(1)(B) wants any modification indicated, and #358 generates the in-app credits from exactly these keys (ADR 0023 D-3)"
        fi

        # ASSET009 -- what a MODEL's row owes beyond any other file's.
        if asset_is_model "${path}"; then
          if [ -n "${licence}" ] && [ "${path#apps/}" != "${path}" ] \
            && asset_licence_permitted "${licence}" "${path}" \
            && ! asset_model_licence_permitted "${licence}"; then
            report ASSET009 "${ASSET_MANIFEST_NAME}:${line}: ${path}: licence ${licence} is not one a 3D model may be committed under; a model is ${ASSET_MODEL_LICENCES// / or } and nothing else, whatever ASSET004 admits for another kind of file (ADR 0049 D-10, ADR 0099 D-2)"
          fi
          if [ "${linked}" != "linked" ]; then
            report ASSET009 "${ASSET_MANIFEST_NAME}:${line}: ${path}: a 3D model's entry carries no https link in its source, url or input; where a model came from is recorded as an address that can be opened and read again (ADR 0099 D-5)"
          fi
        fi

        # ASSET007 -- a derived file's record is its reproduction recipe, so an
        # incomplete one is a file nobody can make again, and a script that is
        # not committed is a recipe that exists only on somebody's machine.
        if [ "${derived}" != "none" ] && [ "${derived}" != "complete" ]; then
          report ASSET007 "${ASSET_MANIFEST_NAME}:${line}: ${path}: a derived asset records no ${derived}; ADR 0026 D-5 makes a derived file reproducible from a recorded input by a committed script, and these keys are that record (#430)"
        elif [ "${derived}" = "complete" ]; then
          case "${script}" in
            /* | *'..'*)
              report ASSET007 "${ASSET_MANIFEST_NAME}:${line}: ${path}: script ${script} is not a repository-relative path"
              ;;
            *)
              [ -f "${ROOT}/${script}" ] || \
                report ASSET007 "${ASSET_MANIFEST_NAME}:${line}: ${path}: script ${script} is not in the repository; a derivation whose script is not committed cannot be repeated (ADR 0026 D-5)"
              ;;
          esac
        fi

        if [ ! -f "${ROOT}/${path}" ]; then
          report ASSET002 "${ASSET_MANIFEST_NAME}:${line}: ${path}: no such file; a stale entry records the provenance of nothing (#339)"
          continue
        fi

        if [ "${ASSET_DIGEST_TOOL}" -eq 0 ]; then
          report ASSET003 "${ASSET_MANIFEST_NAME}:${line}: ${path}: neither shasum nor sha256sum is available, so no asset's integrity can be checked (#339)"
          continue
        fi
        if [ -z "${sha}" ]; then
          report ASSET003 "${ASSET_MANIFEST_NAME}:${line}: ${path}: no SHA-256 recorded; nothing would notice this file being replaced (#339)"
          continue
        fi
        got="$(asset_digest "${ROOT}/${path}")"
        if [ "${got}" != "${sha}" ]; then
          report ASSET003 "${ASSET_MANIFEST_NAME}:${line}: ${path}: SHA-256 is ${got}, but the manifest records ${sha} (#339)"
        fi
        ;;
    esac
  done < <(asset_manifest_records "${ASSET_MANIFEST}")

  # ⚠️ A partially parsed manifest is not a manifest. Walking the tree against
  # a half-read entry list would report every asset whose entry sat after the
  # bad line as unnamed, so the one real finding arrives buried under
  # consequences of itself. The build is already red; ASSET005 is what to fix.
  [ "${errors}" -eq 0 ] || return 0

  while IFS= read -r file; do
    [ -n "${file}" ] || continue
    relative="${file#"${ROOT}"/}"
    vector=0
    model=0
    if asset_is_vector "${relative}"; then
      vector=1
    elif ! asset_is_binary "${file}"; then
      # A text file is an asset to this walk only when it is a 3D model.
      asset_is_model "${relative}" || continue
      model=1
    fi
    named=0
    for (( i = 0; i < ${#asset_paths[@]}; i++ )); do
      if [ "${asset_paths[i]}" = "${relative}" ]; then named=1; break; fi
    done
    [ "${named}" -eq 1 ] && continue
    if [ "${vector}" -eq 1 ]; then
      report ASSET008 "${relative}: a vector or animation file that ${ASSET_MANIFEST_NAME} does not name; an illustration or animation is somebody's work until a row there says whose, under what licence, and with what digest (#937)"
      continue
    fi
    if [ "${model}" -eq 1 ]; then
      report ASSET009 "${relative}: a 3D model that ${ASSET_MANIFEST_NAME} does not name; a model in a text format carries no SPDX header and is no binary, so its source, its licence and its digest are recorded there or nowhere (#3250, ADR 0099 D-5)"
      continue
    fi
    report ASSET001 "${relative}: a committed binary that ${ASSET_MANIFEST_NAME} does not name; no SPDX header can be put in it, so its licence, its source and its integrity are recorded there or nowhere (#339)"
  done < <(repo_files | sort)

  ASSET_NAMED_COUNT="${#asset_paths[@]}"
}

ASSET_NAMED_COUNT=0
check_assets

# --- AGENT001 / AGENT002: the root CLAUDE.md is an index ----------------------
#
# CLAUDE.md was one file of about 650 KB until 2026-10-05, and every agent
# session -- and every subagent it dispatched -- loaded all of it, on every
# turn. It is now an index of the rules every task needs, with everything else
# MOVED into topic files under docs/agents/ that an agent reads when its work
# reaches that area. Two things keep that true, and both are checkable by path:
#
#   AGENT001  a topic file the index does not name is an instruction no agent
#             will be sent to read -- worse than a long index, because it looks
#             written down and is never read
#   AGENT002  an index that grows back is the old cost arriving one paragraph at
#             a time; 48 KiB is the ceiling, about 12 000 tokens. New text goes
#             in the topic file whose area it is, and the index gets a line
#             ⚠️ 15 KiB since #1170 (about 3 800 tokens), when the root became
#             the always-on rules and a map, and everything else moved out
#   AGENT003  an area CLAUDE.md (apps/web/, apps/instance/, apps/mobile/,
#             packages/, or any other CLAUDE.md below the root, at any depth and
#             in any directory -- scripts/, docs/, .github/ as much as apps/) is
#             loaded by Claude Code whenever a session works beneath it, so it
#             is the same cost one directory down: 8 KiB each, and the detail
#             goes in the topic file it points at. The walk is every other
#             rule's (GENERATED pruned), not apps/ and packages/ alone: an area
#             file anywhere else used to be held to no budget at all
#
# Both are skipped where there is nothing to check: a tree with no
# docs/agents/ has no topic files, and one with no CLAUDE.md has no index.
AGENT_INDEX="CLAUDE.md"
AGENT_DIR="docs/agents"
AGENT_INDEX_MAX_BYTES=15360
AGENT_AREA_MAX_BYTES=8192

if [ -d "${ROOT}/${AGENT_DIR}" ]; then
  while IFS= read -r topic_file; do
    topic_rel="${topic_file#"${ROOT}"/}"
    if [ ! -f "${ROOT}/${AGENT_INDEX}" ]; then
      report AGENT001 "${topic_rel}: there is no ${AGENT_INDEX} to name it, so no agent is sent to read it"
    elif ! grep -qF -- "](${topic_rel})" "${ROOT}/${AGENT_INDEX}"; then
      report AGENT001 "${topic_rel}: not linked from ${AGENT_INDEX}; add it to the topic map there with a line saying when to read it, or no agent will"
    fi
  done < <(find "${ROOT}/${AGENT_DIR}" -type f -name '*.md' | LC_ALL=C sort)
fi

if [ -f "${ROOT}/${AGENT_INDEX}" ]; then
  index_bytes="$(wc -c < "${ROOT}/${AGENT_INDEX}" | tr -d ' ')"
  if [ "${index_bytes}" -gt "${AGENT_INDEX_MAX_BYTES}" ]; then
    report AGENT002 "${AGENT_INDEX}: ${index_bytes} bytes, over the ${AGENT_INDEX_MAX_BYTES}-byte (15 KB) budget for the index every agent session loads; put the detail in the relevant topic file under ${AGENT_DIR}/ or the area CLAUDE.md, and add at most a one-line pointer to the index"
  fi
fi

while IFS= read -r area_file; do
  [ "${area_file}" = "${ROOT}/${AGENT_INDEX}" ] && continue
  area_bytes="$(wc -c < "${area_file}" | tr -d ' ')"
  if [ "${area_bytes}" -gt "${AGENT_AREA_MAX_BYTES}" ]; then
    report AGENT003 "${area_file#"${ROOT}"/}: ${area_bytes} bytes, over the ${AGENT_AREA_MAX_BYTES}-byte (8 KB) budget for an area CLAUDE.md, which every session working beneath it loads; move the detail into a topic file under ${AGENT_DIR}/ and point at it"
  fi
done < <(find "${ROOT}" \( "${GENERATED[@]}" \) -prune -o -type f -name CLAUDE.md -print | LC_ALL=C sort)

# --- PRESET001: the built-in preset routes have a size ceiling ---------------
#
# #4335, ADR 0112 D-2.3: each preset is a `.json` file in one directory, every
# one of them shipped in the app and precached, so the owner set a ceiling on
# them (2026-12-13): 512 KiB a file and 2 MiB for all of them together. It is
# the bytes on disk as committed (`wc -c`), not the gzip a browser is sent,
# because those are what the repository and the app's install carry. The
# files counted are the ones the app's loader reads, `data/*.json` directly in
# the directory (`src/game/presets/presets.ts`, `import.meta.glob`, which
# `presets-rule.test.ts` holds to this directory and extension): not a dotfile,
# which Vite's glob skips, and through `data/` when it is itself a link, which
# the glob follows (the trailing slash on `find`'s starting point). A link
# among them is counted by what it points at. Anything that is not a regular
# file, or a link to one, is a finding and is never read, so a link to a
# device cannot hang the check; one that cannot be read is a finding, not a
# file of no size. Skipped where there is no such directory.
PRESET_DIR="apps/web/src/game/presets/data"
PRESET_FILE_MAX_BYTES=524288
PRESET_TOTAL_MAX_BYTES=2097152

if [ -d "${ROOT}/${PRESET_DIR}" ]; then
  preset_total=0
  while IFS= read -r preset_file; do
    preset_rel="${preset_file#"${ROOT}"/}"
    if [ -e "${preset_file}" ] && [ ! -f "${preset_file}" ]; then
      report PRESET001 "${preset_rel}: not a regular file or a link to one, so it is not read and its size cannot be checked against the ${PRESET_FILE_MAX_BYTES}-byte (512 KiB) ceiling"
      continue
    fi
    if ! preset_bytes="$(wc -c < "${preset_file}" 2>/dev/null | tr -d ' ')" \
      || [ -z "${preset_bytes}" ]; then
      report PRESET001 "${preset_rel}: cannot be read, so its size cannot be checked against the ${PRESET_FILE_MAX_BYTES}-byte (512 KiB) ceiling"
      continue
    fi
    preset_total=$((preset_total + preset_bytes))
    if [ "${preset_bytes}" -gt "${PRESET_FILE_MAX_BYTES}" ]; then
      report PRESET001 "${preset_rel}: ${preset_bytes} bytes, over the ${PRESET_FILE_MAX_BYTES}-byte (512 KiB) ceiling for one preset file (ADR 0112 D-2.3); draw it with fewer points or split the route"
    fi
  done < <(find "${ROOT}/${PRESET_DIR}/" -mindepth 1 -maxdepth 1 -name '*.json' ! -name '.*' | LC_ALL=C sort)
  if [ "${preset_total}" -gt "${PRESET_TOTAL_MAX_BYTES}" ]; then
    report PRESET001 "${PRESET_DIR}: ${preset_total} bytes of preset files in all, over the ${PRESET_TOTAL_MAX_BYTES}-byte (2 MiB) ceiling for them together (ADR 0112 D-2.3)"
  fi
fi

# --- Result -------------------------------------------------------------------

if [ "${findings}" -gt 0 ]; then
  printf '\n%s repository-rule violation(s). See docs/adr/0005-tech-stack.md and CONTRIBUTING.md.\n' \
    "${findings}" >&2
  exit 1
fi

# The asset count is on the success line deliberately. A rule whose population
# can be empty reads identically whether it checked forty files or none, which
# is the complaint #278 records against a gate that reports only "clean"; this
# is the cheapest possible answer to it.
printf 'check-repo-rules: clean (%s); %s binary asset(s) named in %s\n' \
  "${ROOT}" "${ASSET_NAMED_COUNT}" "${ASSET_MANIFEST_NAME}"
