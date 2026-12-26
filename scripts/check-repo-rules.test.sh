#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Tests for scripts/check-repo-rules.sh.
#
# Each case builds a throwaway fixture tree, runs the checker against it, and
# asserts on the exit code and on the rule id the checker reported. Asserting
# the rule id matters: a checker that fails for the wrong reason is a checker
# that will pass for the wrong reason later.
#
# Run: bash scripts/check-repo-rules.test.sh

set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CHECKER="${SCRIPT_DIR}/check-repo-rules.sh"

pass=0
fail=0

fixture_root=""
# #3776: images REL005 accepts, and the same digest for the ones it refuses.
SHA='sha256:0e0ff40c39bc087845bfb27465a0df4ea419520094bc35842ff83dd8cbe6f9b6'
DHI_DEV="ghcr.io/openzigs/dhi/node:26.14.0-debian13-dev@${SHA}"
DHI_RUN="ghcr.io/openzigs/dhi/node:26.14.0-debian13@${SHA}"
new_fixture() {
  fixture_root="$(mktemp -d)"
  mkdir -p "${fixture_root}/docs/adr"
  # ASSET005 requires the asset manifest to be PRESENT, the way
  # check-env-example.sh requires `.env.example` to be: a record that is not
  # there documents nothing, and ASSET001-ASSET004 would all pass vacuously
  # over an absent file. Every fixture therefore starts with one, carrying no
  # entries because a fixture has no binaries until a case writes one. The
  # case that deletes it again is below, under ASSET005.
  printf '# Committed binary assets. See scripts/check-repo-rules.sh ASSET001.\n' \
    > "${fixture_root}/ASSETS.toml"
  # SPIKE003 requires docs/spikes/ to be there AND to hold a write-up, for the
  # reason ASSET005 requires the asset manifest to be present: SPIKE001 and
  # SPIKE002 walk that directory, and a walk over a path that is not there
  # reports clean for ever. So every fixture starts with one valid spike, and
  # the cases that delete it again are below under SPIKE003.
  #
  # ⚠️ The name matters. The ADR004 case "a spike write-up is not held to the
  # ADR sections" writes docs/spikes/0001-segment-matching.md itself; giving
  # this one any OTHER number would make that case a SPIKE001 collision, and
  # giving it any other slug at 0001 would too. It writes the same path, so it
  # overwrites this file rather than joining it.
  mkdir -p "${fixture_root}/docs/spikes"
  printf '# Spike 0001\n\nA dated measurement.\n' \
    > "${fixture_root}/docs/spikes/0001-segment-matching.md"
  # REL004 requires every path it reads for every kind to be there, for the
  # same reason (#3726, #3737). Empty is enough; the cases under REL004 fill
  # them.
  mkdir -p "${fixture_root}/apps/instance/deploy" "${fixture_root}/docs/self-hosting" \
    "${fixture_root}/.github" "${fixture_root}/docs/agents"
  printf '# Operating an instance\n' > "${fixture_root}/docs/operating-an-instance.md"
  # REL005 requires apps/instance/Dockerfile and the image exception list to
  # be there (#3776), so every fixture starts with a Dockerfile built only from
  # the project's DHI mirror and a list naming restic. The cases under REL005
  # change them.
  printf 'FROM %s AS install\nRUN true\nFROM %s\nCOPY --from=install /srv /srv\n' \
    "${DHI_DEV}" "${DHI_RUN}" > "${fixture_root}/apps/instance/Dockerfile"
  printf '# exceptions\n\ndocker.io/restic/restic #3776 DHI has no restic image\n' \
    > "${fixture_root}/apps/instance/deploy/image-exceptions.txt"
}

cleanup_fixture() {
  [ -n "${fixture_root}" ] && rm -rf "${fixture_root}"
  fixture_root=""
}

# assert_clean <name>
assert_clean() {
  local name="$1" out status
  out="$(bash "${CHECKER}" "${fixture_root}" 2>&1)"
  status=$?
  if [ "${status}" -eq 0 ]; then
    pass=$((pass + 1))
    printf 'ok   %s\n' "${name}"
  else
    fail=$((fail + 1))
    printf 'FAIL %s\n     expected exit 0, got %s\n%s\n' "${name}" "${status}" "${out}"
  fi
  cleanup_fixture
}

# assert_violation <name> <expected-rule-id> <expected-substring>
#
# The substring is not decoration. Asserting only "some line mentions LIC001"
# passes whenever *any* file in the fixture violates the rule, so a checker that
# flags the wrong file still looks correct. Mutation testing caught exactly that:
# inverting the header comparison kept these cases green because the fixture's
# well-formed file was then the one being reported. The assertion must name the
# file the rule is supposed to catch.
#
# `grep -qF -- "${needle}"`, with the `--`, because a needle beginning with a
# hyphen is otherwise read as a bundle of options. ADR003 quotes the offending
# Markdown bullet back at the reader, so "- Decision C drifted too." is a needle
# a caller will reasonably pass; without the `--` that case reports a checker
# failure that is really a harness failure, which is the most expensive red
# there is.
assert_violation() {
  local name="$1" rule="$2" needle="$3" out status
  out="$(bash "${CHECKER}" "${fixture_root}" 2>&1)"
  status=$?
  if [ "${status}" -ne 0 ] \
     && grep -qF -- "${needle}" <<< "$(grep "^${rule}: " <<< "${out}")"; then
    pass=$((pass + 1))
    printf 'ok   %s\n' "${name}"
  else
    fail=$((fail + 1))
    printf 'FAIL %s\n     expected exit != 0 and a "%s: " line containing "%s"; got exit %s\n%s\n' \
      "${name}" "${rule}" "${needle}" "${status}" "${out}"
  fi
  cleanup_fixture
}

# assert_violation_all <name> <expected-rule-id> <expected-substring>...
#
# assert_violation with more than one needle, all of which must appear on the
# SAME reported line. ADR001 needs it: the rule's whole point after #118 is that
# one finding names both colliding files, and two separate single-needle
# assertions would also pass against a checker that emitted two findings naming
# one file each -- which is the behaviour being replaced.
#
# It asks whether ANY ONE reported line carries every needle, not whether the
# FIRST one does. #147: it used to take `head -1`, which made it silently
# order-dependent -- a fixture in which the checker legitimately reports two
# findings for the rule failed whenever the line being asserted was the second,
# and the failure read as a checker bug. That is the same shape as the defect
# #118 fixed in ADR001 itself: a helper deciding from `sort` order, which
# carries no information about what is being looked for. `needle` is `local`
# for the same reason every other variable here is; it was the one that was not,
# and a loop variable left in the global scope is a cross-test coupling waiting
# to be depended on.
assert_violation_all() {
  local name="$1" rule="$2" out status line needle missing="" matched=""
  shift 2
  out="$(bash "${CHECKER}" "${fixture_root}" 2>&1)"
  status=$?
  while IFS= read -r line; do
    [ -n "${line}" ] || continue
    missing=""
    for needle in "$@"; do
      grep -qF -- "${needle}" <<< "${line}" || missing="${missing} \"${needle}\""
    done
    if [ -z "${missing}" ]; then
      matched="${line}"
      break
    fi
  done < <(printf '%s\n' "${out}" | grep "^${rule}: ")
  if [ "${status}" -ne 0 ] && [ -n "${matched}" ]; then
    pass=$((pass + 1))
    printf 'ok   %s\n' "${name}"
  else
    fail=$((fail + 1))
    printf 'FAIL %s\n     no single "%s: " line carried every needle; got exit %s\n%s\n' \
      "${name}" "${rule}" "${status}" "${out}"
  fi
  cleanup_fixture
}

# assert_violations <name> <rule> <needle> [<rule> <needle>]...
#
# assert_violation with more than one (rule, needle) pair, each of which must be
# satisfied by SOME reported line -- and deliberately NOT by the same one. It is
# the complement of `assert_violation_all`, which requires one line to carry
# every needle; here every pair must find its own.
#
# #229 is what needs it, and needs exactly this shape. The defect was that an
# unclosed `<![CDATA[` switched XML001/XML002 off for the rest of the file, so a
# real violation after it was never reported. A fixture asserting only "the
# unclosed CDATA is reported" would pass against a checker that still went blind
# straight afterwards -- which is the fix that looks like a fix and is not. The
# case that pins it is one file reporting TWO findings, on two lines, under two
# rule ids, and no existing helper could ask for that.
assert_violations() {
  local name="$1" out status rule needle missing=""
  shift
  out="$(bash "${CHECKER}" "${fixture_root}" 2>&1)"
  status=$?
  while [ "$#" -ge 2 ]; do
    rule="$1"
    needle="$2"
    shift 2
    grep -qF -- "${needle}" <<< "$(grep "^${rule}: " <<< "${out}")" \
      || missing="${missing} ${rule}/\"${needle}\""
  done
  if [ "${status}" -ne 0 ] && [ -z "${missing}" ]; then
    pass=$((pass + 1))
    printf 'ok   %s\n' "${name}"
  else
    fail=$((fail + 1))
    printf 'FAIL %s\n     nothing reported for%s; got exit %s\n%s\n' \
      "${name}" "${missing:- (none missing)}" "${status}" "${out}"
  fi
  cleanup_fixture
}

# assert_violation_and_silence <name> <rule> <needle> <silent-rule>
#
# assert_violation, plus the requirement that a SECOND rule reported nothing at
# all.
#
# #339 needs it and no existing helper can ask for it. When `ASSETS.toml` does
# not parse, the entry list this checker built from it is partial -- so walking
# the tree against that list would report every asset whose entry sat after the
# bad line as one the manifest does not name. Each of those lines is a FALSE
# statement, and the one real finding arrives buried under consequences of
# itself. The checker therefore reports the parse error and stops, and
# "ASSET005 fires" on its own passes equally well against a checker that emits
# the avalanche as well. This is what asks for the absence.
assert_violation_and_silence() {
  local name="$1" rule="$2" needle="$3" silent="$4" out status
  out="$(bash "${CHECKER}" "${fixture_root}" 2>&1)"
  status=$?
  # The ABSENCE is read from a here-string, not `printf | grep -q` (#651's
  # review): under `pipefail`, `grep -q` exiting on its first match can leave
  # `printf` dead of SIGPIPE, the pipeline then fails, and `!` turns a FOUND
  # line into a pass. Every negated read in this file takes this form.
  if [ "${status}" -ne 0 ] \
     && grep -qF -- "${needle}" <<< "$(grep "^${rule}: " <<< "${out}")" \
     && ! grep -q "^${silent}: " <<< "${out}"; then
    pass=$((pass + 1))
    printf 'ok   %s\n' "${name}"
  else
    fail=$((fail + 1))
    printf 'FAIL %s\n     expected exit != 0, a "%s: " line containing "%s", and no "%s: " line at all; got exit %s\n%s\n' \
      "${name}" "${rule}" "${needle}" "${silent}" "${status}" "${out}"
  fi
  cleanup_fixture
}

# assert_helper_fails <name> <helper> <helper-arg>...
#
# Runs an assertion helper that is EXPECTED to report a failure, and turns that
# report into a pass. Every "the helper must still be able to say no" case goes
# through here, so there is exactly ONE place that has to remember to increment
# `fail` -- and that place is exercised by `assert_helper_passes` below.
#
# #150's review found the hand-written version of this: its `else` branch
# printed `FAIL` and never touched the counter, so the guard proving the helper
# could still fail was itself unable to fail the build. The suite printed a FAIL
# line, tallied "0 failed", and exited 0; CI judges the step by exit code alone.
#
# The helper runs inside a command substitution, which is a SUBSHELL, so its own
# pass=/fail= increments cannot reach this script's tally and no counter has to
# be unwound by hand afterwards. `cleanup_fixture` still removes the fixture,
# because `rm -rf` in a subshell is a real `rm -rf`.
assert_helper_fails() {
  local name="$1" out
  shift
  out="$("$@" 2>&1)"
  if grep -q '^FAIL ' <<< "${out}"; then
    pass=$((pass + 1))
    printf 'ok   %s\n' "${name}"
  else
    fail=$((fail + 1))
    printf 'FAIL %s\n     %s accepted it; expected the helper to report a failure\n%s\n' \
      "${name}" "$1" "${out}"
  fi
}

# assert_helper_passes <name> <helper> <helper-arg>...
#
# The complement, and the reason `assert_helper_fails` is not itself a guard
# that cannot fire: without this, `assert_helper_fails` would pass for a helper
# that reported FAIL unconditionally -- which is exactly as useless as the
# helper that can never report one. Same subshell, same reasoning.
assert_helper_passes() {
  local name="$1" out
  shift
  out="$("$@" 2>&1)"
  if grep -q '^FAIL ' <<< "${out}"; then
    fail=$((fail + 1))
    printf 'FAIL %s\n     %s rejected it; expected the helper to pass\n%s\n' \
      "${name}" "$1" "${out}"
  else
    pass=$((pass + 1))
    printf 'ok   %s\n' "${name}"
  fi
}

# A Markdown code fence and a bare dollar, as variables rather than literals:
# three backticks, and a `$(`, inside single quotes both read as an unexpanded
# expression to shellcheck (SC2016), and CI treats an info-level finding as a
# failure. Both are wanted verbatim in a fixture -- one is Markdown, the other
# is the hostile input the ADR003 probe feeds the checker.
FENCE='```'
DOLLAR='$'

# A minimal well-formed Apache-2.0 leaf package.
# The four sections docs/agents/conventions.md section 7 requires, which ADR004 checks for
# (#416). Fourteen lines, ending in a blank one.
#
# Every fixture below that has to pass carries them, because ADR004 reads every
# file under docs/adr/ and a fixture written for ADR001 or ADR003 is not exempt
# from the rest of the checker -- the same reason `new_fixture` writes an
# ASSETS.toml. One helper rather than a dozen copies, so that a change to the
# required set is one edit here; and the LINE COUNT is fixed, which is what the
# ADR003 cases below quote line numbers against.
adr_sections() {
  printf -- '- **Status**: Accepted\n\n## Context\n\nSomething was true.\n\n'
  printf '## Decision\n\nDo the thing.\n\n## Consequences\n\nThe thing is done.\n\n'
}

write_good_package() {
  local name="$1"
  mkdir -p "${fixture_root}/packages/${name}/src"
  printf '// SPDX-License-Identifier: Apache-2.0\nexport const x = 1;\n' \
    > "${fixture_root}/packages/${name}/src/index.ts"
  printf '{ "name": "@onyourleft/%s", "license": "Apache-2.0" }\n' "${name}" \
    > "${fixture_root}/packages/${name}/package.json"
  printf 'Apache License 2.0\n' > "${fixture_root}/packages/${name}/LICENSE"
}

# A minimal well-formed AGPL application.
write_good_app() {
  local name="$1"
  mkdir -p "${fixture_root}/apps/${name}/src"
  printf '// SPDX-License-Identifier: AGPL-3.0-or-later\nexport const y = 2;\n' \
    > "${fixture_root}/apps/${name}/src/main.ts"
  printf '{ "name": "@onyourleft/%s", "license": "AGPL-3.0-or-later" }\n' "${name}" \
    > "${fixture_root}/apps/${name}/package.json"
  printf 'GNU Affero General Public License v3\n' > "${fixture_root}/apps/${name}/LICENSE"
}

# --- LIC001: source under packages/ must be Apache-2.0 -----------------------

new_fixture
write_good_package domain
write_good_app web
assert_clean "clean tree passes"

new_fixture
write_good_package domain
printf '// SPDX-License-Identifier: AGPL-3.0-or-later\nexport const z = 3;\n' \
  > "${fixture_root}/packages/domain/src/leaked.ts"
assert_violation "AGPL header inside packages/ is rejected" LIC001 \
  "packages/domain/src/leaked.ts: SPDX header is AGPL-3.0-or-later"

new_fixture
write_good_package domain
printf 'export const z = 3;\n' > "${fixture_root}/packages/domain/src/nohdr.ts"
assert_violation "missing SPDX header inside packages/ is rejected" LIC001 \
  "packages/domain/src/nohdr.ts: no SPDX-License-Identifier"

# --- LIC002: source under apps/ must be AGPL-3.0-or-later --------------------

new_fixture
write_good_app web
printf '// SPDX-License-Identifier: Apache-2.0\nexport const z = 3;\n' \
  > "${fixture_root}/apps/web/src/wrong.ts"
assert_violation "Apache-2.0 header inside apps/ is rejected" LIC002 \
  "apps/web/src/wrong.ts: SPDX header is Apache-2.0"

# --- LIC003: manifest licence field must match the path ----------------------

new_fixture
write_good_package domain
printf '{ "name": "@onyourleft/domain", "license": "MIT" }\n' \
  > "${fixture_root}/packages/domain/package.json"
assert_violation "packages/ manifest declaring a non-Apache licence is rejected" LIC003 \
  "packages/domain/package.json: declares \"MIT\""

new_fixture
write_good_app web
printf '{ "name": "@onyourleft/web", "license": "Apache-2.0" }\n' \
  > "${fixture_root}/apps/web/package.json"
assert_violation "apps/ manifest declaring a non-AGPL licence is rejected" LIC003 \
  "apps/web/package.json: declares \"Apache-2.0\""

new_fixture
write_good_package domain
printf '{ "name": "@onyourleft/domain" }\n' \
  > "${fixture_root}/packages/domain/package.json"
assert_violation "packages/ manifest with no licence field is rejected" LIC003 \
  "packages/domain/package.json: no \"license\" field"

# --- LIC004: every leaf package carries its own LICENSE file -----------------

new_fixture
write_good_package domain
rm "${fixture_root}/packages/domain/LICENSE"
assert_violation "leaf package without its own LICENSE is rejected" LIC004 \
  "packages/domain: no LICENSE file"

# Both trees. docs/agents/licence-boundary.md section 3 says "each package" carries its own LICENSE and
# means apps/ too; until this case existed, deleting apps/web/LICENSE outright
# failed nothing at all.
new_fixture
write_good_app web
rm "${fixture_root}/apps/web/LICENSE"
assert_violation "app without its own LICENSE is rejected" LIC004 \
  "apps/web: no LICENSE file"

# --- SCOPE001: no ANT+ anywhere in the source trees --------------------------

new_fixture
write_good_package sensors
printf '// SPDX-License-Identifier: Apache-2.0\n// ANT+ FE-C transport\n' \
  > "${fixture_root}/packages/sensors/src/antplus.ts"
assert_violation "ANT+ reference in a source tree is rejected" SCOPE001 \
  "packages/sensors/src/antplus.ts"

new_fixture
write_good_package sensors
{
  printf '# ADR 0003: Platform support\n\n'
  adr_sections
  printf 'ANT+ is out of scope permanently; see ADR 0005.\n'
} > "${fixture_root}/docs/adr/0003-platform-support.md"
assert_clean "ANT+ named in docs/ to explain its exclusion is allowed"

# ⚠️ **A dependency, which is the word #15's fifth criterion uses and the one
# the rule did not cover.** `source_files` returns no `.json`, so this passed a
# checker written to forbid exactly it. The other three words in that criterion
# -- code, permission, string -- were already covered; this is the fourth.
new_fixture
mkdir -p "${fixture_root}/apps/mobile"
printf 'AGPL\n' > "${fixture_root}/apps/mobile/LICENSE"
printf '{"license":"AGPL-3.0-or-later","dependencies":{"ant-plus":"^1.0.0"}}\n' \
  > "${fixture_root}/apps/mobile/package.json"
assert_violation "an ANT+ dependency in a package manifest is rejected" SCOPE001 \
  "apps/mobile/package.json"

# The same anchoring the source loop needs: a manifest may legitimately depend
# on something whose name merely ends in those letters.
new_fixture
mkdir -p "${fixture_root}/packages/physics"
printf 'Apache\n' > "${fixture_root}/packages/physics/LICENSE"
printf '{"license":"Apache-2.0","dependencies":{"quadrant-solver":"^2.0.0"}}\n' \
  > "${fixture_root}/packages/physics/package.json"
assert_clean "a dependency whose name merely contains 'ant' is not a violation"

# --- ADR001: ADR numbers are unique ------------------------------------------

new_fixture
printf '# ADR 0005\n' > "${fixture_root}/docs/adr/0005-tech-stack.md"
printf '# ADR 0005\n' > "${fixture_root}/docs/adr/0005-local-first-architecture.md"
assert_violation "two ADRs sharing a number are rejected" ADR001 \
  "share ADR number 0005"

new_fixture
{ printf '# ADR 0005\n\n'; adr_sections; } > "${fixture_root}/docs/adr/0005-tech-stack.md"
{ printf '# ADR 0006\n\n'; adr_sections; } \
  > "${fixture_root}/docs/adr/0006-fit-codec-licensing.md"
assert_clean "distinct ADR numbers pass"

# --- ADR001 regressions found in #118 ----------------------------------------
#
# The checker iterated `find | sort` and reported whichever of two colliding
# files sorted SECOND, with a message telling the reader to renumber it. Sort
# order carries no information about which file is new, so about half the time
# that named the MERGED ADR -- and told the contributor to renumber the one file
# that must never be renumbered, since ADRs are cited by number from other ADRs
# and from docs/architecture.md. The build failed correctly and advised wrongly.
#
# Both orderings are asserted, because the old behaviour was right by accident
# in one of them and a single case cannot tell the two apart.

# The new file's slug sorts BEFORE the merged one -- the case that produced the
# wrong advice. `find | sort` reports 0002-local-first-architecture.md, which is
# the merged ADR cited by ADR 0001, ADR 0004 and ADR 0005.
new_fixture
printf '# ADR 0002\n' > "${fixture_root}/docs/adr/0002-clean-room-posture.md"
printf '# ADR 0002\n' > "${fixture_root}/docs/adr/0002-local-first-architecture.md"
assert_violation_all "a collision names BOTH paths when the new file sorts first" ADR001 \
  "docs/adr/0002-clean-room-posture.md" \
  "docs/adr/0002-local-first-architecture.md" \
  "share ADR number 0002"

# The same collision the other way round, where the old message happened to be
# correct. It must keep naming both, or the fix is only half applied.
new_fixture
printf '# ADR 0002\n' > "${fixture_root}/docs/adr/0002-local-first-architecture.md"
printf '# ADR 0002\n' > "${fixture_root}/docs/adr/0002-zzz-probe.md"
assert_violation_all "a collision names BOTH paths when the new file sorts second" ADR001 \
  "docs/adr/0002-local-first-architecture.md" \
  "docs/adr/0002-zzz-probe.md" \
  "share ADR number 0002"

# The checker cannot know which file is new, so it must not imply that it does.
# Asserted as the ABSENCE of the old instruction plus the presence of the
# pointer that replaces it: the ownership table is where the answer actually is.
new_fixture
printf '# ADR 0002\n' > "${fixture_root}/docs/adr/0002-clean-room-posture.md"
printf '# ADR 0002\n' > "${fixture_root}/docs/adr/0002-local-first-architecture.md"
out="$(bash "${CHECKER}" "${fixture_root}" 2>&1)"
status=$?
if [ "${status}" -ne 0 ] \
   && grep -q '^ADR001: ' <<< "${out}" \
   && ! grep -qF 'is already taken' <<< "${out}" \
   && grep -qF 'docs/architecture.md' <<< "${out}"; then
  pass=$((pass + 1))
  printf 'ok   ADR001 points at the ownership table instead of naming a file to renumber\n'
else
  fail=$((fail + 1))
  printf 'FAIL ADR001 points at the ownership table instead of naming a file to renumber\n     got exit %s\n%s\n' \
    "${status}" "${out}"
fi
cleanup_fixture

# Three files on one number: every collision is reported, not just the first.
new_fixture
printf '# ADR 0002\n' > "${fixture_root}/docs/adr/0002-alpha.md"
printf '# ADR 0002\n' > "${fixture_root}/docs/adr/0002-beta.md"
printf '# ADR 0002\n' > "${fixture_root}/docs/adr/0002-gamma.md"
out="$(bash "${CHECKER}" "${fixture_root}" 2>&1)"
status=$?
count="$(printf '%s\n' "${out}" | grep -c '^ADR001: ')"
if [ "${status}" -ne 0 ] && [ "${count}" -eq 2 ]; then
  pass=$((pass + 1))
  printf 'ok   three ADRs on one number report two collisions\n'
else
  fail=$((fail + 1))
  printf 'FAIL three ADRs on one number report two collisions\n     expected 2 ADR001 lines, got %s at exit %s\n%s\n' \
    "${count}" "${status}" "${out}"
fi
cleanup_fixture

# --- assert_violation_all's own regressions, found in the #144 review (#147) --
#
# Two collisions on two different numbers, so the checker reports two ADR001
# lines and the one being asserted is the SECOND. `find | sort` puts
# 0002-alpha, 0002-beta, 0003-delta, 0003-gamma in that order, so the 0002
# finding is printed first. The helper used to read `head -1` and compare the
# needles against that line alone, so this case failed -- reporting a checker
# defect that did not exist. A helper that is right only when the checker
# reports exactly one finding is a helper whose name overstates it, which is
# what #147 raised.
new_fixture
printf '# ADR 0002\n' > "${fixture_root}/docs/adr/0002-alpha.md"
printf '# ADR 0002\n' > "${fixture_root}/docs/adr/0002-beta.md"
printf '# ADR 0003\n' > "${fixture_root}/docs/adr/0003-delta.md"
printf '# ADR 0003\n' > "${fixture_root}/docs/adr/0003-gamma.md"
assert_violation_all "a collision is found on a line that is not the first reported" ADR001 \
  "docs/adr/0003-delta.md" \
  "docs/adr/0003-gamma.md" \
  "share ADR number 0003"

# ...and it must still be able to FAIL. Needles that no single line carries --
# one file from each collision -- must not pass merely because both appear
# somewhere in the output.
new_fixture
printf '# ADR 0002\n' > "${fixture_root}/docs/adr/0002-alpha.md"
printf '# ADR 0002\n' > "${fixture_root}/docs/adr/0002-beta.md"
printf '# ADR 0003\n' > "${fixture_root}/docs/adr/0003-delta.md"
printf '# ADR 0003\n' > "${fixture_root}/docs/adr/0003-gamma.md"
assert_helper_fails "assert_violation_all rejects needles spread across two reported lines" \
  assert_violation_all "(expected to fail) needles spread across two lines" ADR001 \
  "docs/adr/0002-alpha.md" "docs/adr/0003-gamma.md"
cleanup_fixture

# And `assert_helper_fails` must not be a guard that cannot fire either. It
# reads its verdict off the helper's OUTPUT, so a helper that passes has to be
# distinguishable from one that fails -- same fixture, needles that DO share a
# line, expected to pass.
new_fixture
printf '# ADR 0002\n' > "${fixture_root}/docs/adr/0002-alpha.md"
printf '# ADR 0002\n' > "${fixture_root}/docs/adr/0002-beta.md"
printf '# ADR 0003\n' > "${fixture_root}/docs/adr/0003-delta.md"
printf '# ADR 0003\n' > "${fixture_root}/docs/adr/0003-gamma.md"
assert_helper_passes "assert_helper_fails can tell a passing helper from a failing one" \
  assert_violation_all "(expected to pass) needles on one line" ADR001 \
  "docs/adr/0002-alpha.md" "docs/adr/0002-beta.md"
cleanup_fixture

# `assert_violations` (#229) gets the same pair of guards, because the whole
# reason it exists is to prove a checker reported TWO things -- and a helper
# that passes whatever it is handed would prove neither. One collision only, so
# the second pair names a rule id nothing reported: a helper that answered
# "something failed, near enough" would accept it.
new_fixture
printf '# ADR 0002\n' > "${fixture_root}/docs/adr/0002-alpha.md"
printf '# ADR 0002\n' > "${fixture_root}/docs/adr/0002-beta.md"
assert_helper_fails "assert_violations rejects a pair that nothing reported" \
  assert_violations "(expected to fail) one pair unreported" \
  ADR001 "docs/adr/0002-alpha.md" \
  LIC001 "docs/adr/0002-alpha.md"
cleanup_fixture

new_fixture
printf '# ADR 0002\n' > "${fixture_root}/docs/adr/0002-alpha.md"
printf '# ADR 0002\n' > "${fixture_root}/docs/adr/0002-beta.md"
printf '# ADR 0003\n' > "${fixture_root}/docs/adr/0003-delta.md"
printf '# ADR 0003\n' > "${fixture_root}/docs/adr/0003-gamma.md"
assert_helper_passes "assert_violations accepts two pairs satisfied by two different lines" \
  assert_violations "(expected to pass) two pairs, two lines" \
  ADR001 "docs/adr/0002-beta.md" \
  ADR001 "docs/adr/0003-gamma.md"
cleanup_fixture

# `needle` is declared local. A loop variable surviving into the global scope is
# a coupling a later case can come to depend on without anyone deciding to.
#
# This one CANNOT go through assert_helper_passes: that runs the helper in a
# subshell, where no variable could leak into this scope whatever the helper
# did, so the probe would pass vacuously. So the call is made here, in this
# shell, and its own tally is unwound explicitly -- both counters restored to
# what they were, rather than `pass` decremented on the assumption that the call
# went that way (#150's review). Its output goes to a log rather than to
# /dev/null, so a probe call that itself failed is reported instead of swallowed
# -- a leak check run against a call that never reached the loop proves nothing.
new_fixture
printf '# ADR 0002\n' > "${fixture_root}/docs/adr/0002-alpha.md"
printf '# ADR 0002\n' > "${fixture_root}/docs/adr/0002-beta.md"
unset needle
before_pass="${pass}"
before_fail="${fail}"
probe_log="$(mktemp)"
assert_violation_all "a collision names both paths (scope probe)" ADR001 \
  "docs/adr/0002-alpha.md" "docs/adr/0002-beta.md" > "${probe_log}" 2>&1
pass="${before_pass}"
fail="${before_fail}"
if grep -q '^FAIL ' "${probe_log}"; then
  fail=$((fail + 1))
  printf 'FAIL assert_violation_all scope probe: the probe call itself failed\n%s\n' \
    "$(cat "${probe_log}")"
elif [ -n "${needle+set}" ]; then
  fail=$((fail + 1))
  printf 'FAIL assert_violation_all does not leak needle into the global scope\n     needle survived the call as "%s"\n' "${needle}"
else
  pass=$((pass + 1))
  printf 'ok   assert_violation_all does not leak needle into the global scope\n'
fi
rm -f "${probe_log}"

# --- ADR002: ADR filenames follow NNNN-kebab-case.md -------------------------

new_fixture
printf '# ADR\n' > "${fixture_root}/docs/adr/tech-stack.md"
assert_violation "ADR filename without a number is rejected" ADR002 \
  "docs/adr/tech-stack.md"

new_fixture
printf '# ADR\n' > "${fixture_root}/docs/adr/0005-Tech_Stack.md"
assert_violation "ADR filename that is not kebab-case is rejected" ADR002 \
  "docs/adr/0005-Tech_Stack.md"

# --- ADR003: an amendment is appended, and only appended (#147) --------------
#
# ADR 0013 establishes the section. The rule exists because the convention is
# otherwise the honour system applied to a protected path: "append a dated note"
# and "edit the body and call it an amendment" produce diffs that look alike in
# review and are opposites in what they do to the record. The three things the
# rule can check from the file alone are that there is ONE section, that NOTHING
# follows it, and that every entry carries a date. Whether a change was actually
# an append is a property of the diff, not of the file, and is not checked here.

# The shape ADR 0013 prescribes, which must pass.
#
# Lines: the title is 1, `adr_sections` runs 3-16, '## Amendments' is 17 and
# the first entry is 19. The ADR003 cases below quote those numbers.
write_amended_adr() {
  local path="$1"
  {
    printf '# ADR 0011: Stream storage\n\n'
    adr_sections
    printf '## Amendments\n\n'
    printf -- '- **2026-09-05** — Decision H: the sentence is no longer true (#147).\n'
  } > "${path}"
}

new_fixture
write_amended_adr "${fixture_root}/docs/adr/0011-stream-storage.md"
assert_clean "an ADR whose last section is a dated ## Amendments passes"

# The failure the rule exists for: a section AFTER Amendments means the note was
# inserted into the body rather than appended to the end of the file.
new_fixture
write_amended_adr "${fixture_root}/docs/adr/0011-stream-storage.md"
printf '\n## Notes\n\nStill here.\n' >> "${fixture_root}/docs/adr/0011-stream-storage.md"
assert_violation "a section after ## Amendments is rejected" ADR003 \
  "docs/adr/0011-stream-storage.md: '## Amendments' (line 17) must be the last section"

# The offending heading is named, for the same reason ADR001 names both
# colliding files: a message that says only "something follows it" sends the
# reader back to scroll a 300-line ADR looking for what.
new_fixture
write_amended_adr "${fixture_root}/docs/adr/0011-stream-storage.md"
printf '\n## Notes\n\nStill here.\n' >> "${fixture_root}/docs/adr/0011-stream-storage.md"
assert_violation "the section that follows ## Amendments is named, with its line" ADR003 \
  "'## Notes' follows it at line 21"

# Two sections rather than two entries. Appending a second heading each time is
# the shape that turns an append-only log into a pile.
new_fixture
write_amended_adr "${fixture_root}/docs/adr/0011-stream-storage.md"
{
  printf '\n## Amendments\n\n'
  printf -- '- **2026-09-06** — And another thing.\n'
} >> "${fixture_root}/docs/adr/0011-stream-storage.md"
assert_violation "two ## Amendments sections are rejected" ADR003 \
  "docs/adr/0011-stream-storage.md: two '## Amendments' sections"

# An undated entry. The date is the whole point: it is what tells a reader
# whether the amendment predates the thing they are holding.
new_fixture
write_amended_adr "${fixture_root}/docs/adr/0011-stream-storage.md"
printf -- '- Decision C drifted too.\n' >> "${fixture_root}/docs/adr/0011-stream-storage.md"
assert_violation_all "an amendment entry without a date is rejected, and its line named" ADR003 \
  "line 20: amendment entry must open with a bold ISO date" \
  "- Decision C drifted too."

# The same fixture through `assert_violation`, with the hyphen-leading needle
# ALONE. That is what covers the `--` in that helper's `grep -qF`: pass a needle
# beginning with a hyphen as the third argument and, without the `--`, grep
# exits 2 complaining about an invalid option and the case goes red.
#
# It is a separate case rather than a fourth argument to the one above, because
# `assert_violation` binds exactly three (`name rule needle`) -- #150's review
# found a fourth needle passed here and silently dropped, so both the "and its
# line named" promise and this `--` were asserting nothing while the suite read
# green.
new_fixture
write_amended_adr "${fixture_root}/docs/adr/0011-stream-storage.md"
printf -- '- Decision C drifted too.\n' >> "${fixture_root}/docs/adr/0011-stream-storage.md"
assert_violation "the undated entry is quoted back, hyphen and all" ADR003 \
  "- Decision C drifted too."

# An empty section records nothing while looking like it records something.
new_fixture
{ printf '# ADR 0011\n\n'; adr_sections; printf '## Amendments\n'; } \
  > "${fixture_root}/docs/adr/0011-stream-storage.md"
assert_violation "an empty ## Amendments section is rejected" ADR003 \
  "docs/adr/0011-stream-storage.md: '## Amendments' (line 17) has no entries"

# Over-strictness guard: an entry is a paragraph, not a line. A continuation
# line is indented and carries no date of its own, and must not be read as a
# second, undated entry. The INDENTED BULLET is the case that matters: a rule
# that matched a bullet anywhere in the line rather than at column one would
# reject a nested list inside an entry, which is how an amendment naming two
# drifted lines would reasonably be written.
new_fixture
write_amended_adr "${fixture_root}/docs/adr/0011-stream-storage.md"
{
  printf '  It named a value it no longer names, since #104.\n'
  printf '  - Decision H, second paragraph.\n'
  printf '  - Decision H, the sentence about the codec.\n'
} >> "${fixture_root}/docs/adr/0011-stream-storage.md"
assert_clean "an indented continuation line or sub-bullet is not a second entry"

# Over-strictness guard: the section is a level-2 heading. A '### Amendments'
# inside a body -- an ADR discussing this very convention, for instance -- is
# not the section and must not be checked as one.
new_fixture
{
  printf '# ADR 0013\n\n- **Status**: Accepted\n\n## Context\n\nA convention.\n\n'
  printf '## Decision\n\n### Amendments\n\nHow the section works.\n\n'
  printf '## Consequences\n\nIt is enforced.\n'
} > "${fixture_root}/docs/adr/0013-adr-amendments.md"
assert_clean "a level-3 Amendments heading in a body is not the section"

# Over-strictness guard: a FENCED EXAMPLE of the section is not the section.
# Without this the rule makes its own ADR unwritable -- 0013 has to show the
# shape it prescribes, and a heading at column one inside a fence would be read
# as the real thing, with '## Consequences' then "following" it.
new_fixture
{
  printf '# ADR 0013\n\n- **Status**: Accepted\n\n## Context\n\nA convention.\n\n'
  printf '## Decision\n\nAppend a section shaped like this:\n\n'
  printf '%smarkdown\n## Amendments\n\n- **2026-09-05** — What became false (#147).\n%s\n\n' "${FENCE}" "${FENCE}"
  printf '## Consequences\n\nIt is enforced.\n'
} > "${fixture_root}/docs/adr/0013-adr-amendments.md"
assert_clean "a fenced example of ## Amendments is not the section"

# ...and the fence must not blind the checker to the real section further down.
# A rule that skipped everything after the first fence would pass this file,
# which carries a genuinely undated entry.
new_fixture
{
  printf '# ADR 0013\n\n## Decision\n\n'
  printf '%smarkdown\n## Amendments\n%s\n\n' "${FENCE}" "${FENCE}"
  printf '## Amendments\n\n- No date on this one.\n'
} > "${fixture_root}/docs/adr/0013-adr-amendments.md"
assert_violation_all "an undated entry is still caught after a fenced example" ADR003 \
  "line 11: amendment entry must open with a bold ISO date" \
  "- No date on this one."

# This checker runs on a bare clone of a FORK's tree in CI, so ADR content is
# untrusted input. The rule quotes the offending line back into a message and
# derives line numbers from it; both would be an execution vector if the text
# ever reached `eval`, a printf FORMAT, or bash arithmetic -- `$(( ))` evaluates
# a command substitution inside an array subscript. It reaches none of them:
# `report` uses `%s`, and the line numbers come from `grep -n`, which always
# prefixes digits. Asserted rather than reasoned about, because the reasoning is
# what goes stale when someone reformats a message.
new_fixture
canary="${fixture_root}/CANARY"
{
  printf '# ADR 0011\n\n## Amendments\n\n'
  printf -- '- %s(touch %s) not a date\n' "${DOLLAR}" "${canary}"
  printf -- '- x[0%s(touch %s)] also not a date\n' "${DOLLAR}" "${canary}"
} > "${fixture_root}/docs/adr/0011-stream-storage.md"
out="$(bash "${CHECKER}" "${fixture_root}" 2>&1)"
status=$?
if [ "${status}" -ne 0 ] \
   && [ ! -e "${canary}" ] \
   && grep -q '^ADR003: ' <<< "${out}"; then
  pass=$((pass + 1))
  printf 'ok   a command substitution in an amendment entry is reported, not executed\n'
else
  fail=$((fail + 1))
  printf 'FAIL a command substitution in an amendment entry is reported, not executed\n     canary present: %s; exit %s\n%s\n' \
    "$(if [ -e "${canary}" ]; then printf yes; else printf no; fi)" "${status}" "${out}"
fi
cleanup_fixture

# The date's SHAPE is what is checked, not its validity. Recorded as a test so
# that "ADR003 validates dates" is never claimed on this rule's behalf.
new_fixture
{
  printf '# ADR 0011\n\n'
  adr_sections
  printf '## Amendments\n\n'
  printf -- '- **2026-13-99** — a date that does not exist, and is accepted.\n'
} > "${fixture_root}/docs/adr/0011-stream-storage.md"
assert_clean "an impossible-but-well-shaped date is accepted; the rule checks shape"

# --- ADR003 findings from the review of PR #150 ------------------------------
#
# All four were probed against the checker before they were fixed, and all four
# passed a rule that was supposed to reject them (or rejected one it was
# supposed to accept).

# "Nothing follows the section" means no heading at all, not no level-2 heading.
# A '# Appendix' after the amendments is the same defect as a '## Notes' and the
# rule matched only '^## '.
new_fixture
write_amended_adr "${fixture_root}/docs/adr/0011-stream-storage.md"
printf '\n# Appendix\n\nStill here.\n' >> "${fixture_root}/docs/adr/0011-stream-storage.md"
assert_violation "a LEVEL-1 heading after ## Amendments is rejected too" ADR003 \
  "'# Appendix' follows it at line 21"

new_fixture
write_amended_adr "${fixture_root}/docs/adr/0011-stream-storage.md"
printf '\n### Postscript\n\nStill here.\n' >> "${fixture_root}/docs/adr/0011-stream-storage.md"
assert_violation "a level-3 heading after ## Amendments is rejected too" ADR003 \
  "'### Postscript' follows it at line 21"

# Over-strictness guard for the same change: a SETEXT heading is deliberately
# not matched, because a row of hyphens at column one is also a horizontal rule
# and a table separator, and this repository writes no setext heading. Recorded
# so the limit is a decision rather than an oversight.
new_fixture
write_amended_adr "${fixture_root}/docs/adr/0011-stream-storage.md"
printf '\nNotes\n-----\n\nStill here.\n' >> "${fixture_root}/docs/adr/0011-stream-storage.md"
assert_clean "a setext heading after ## Amendments is not matched, by decision"

# A tab after the bullet hyphen is a list item everywhere, and the entry match
# admitted it while the date filter required a literal space -- so a correctly
# dated entry was reported as undated. The two patterns are now one constant.
new_fixture
write_amended_adr "${fixture_root}/docs/adr/0011-stream-storage.md"
printf -- '-\t**2026-09-06** — tab after the hyphen, and dated.\n' \
  >> "${fixture_root}/docs/adr/0011-stream-storage.md"
assert_clean "a tab after the bullet hyphen is not read as an undated entry"

# ...and the same whitespace must not become a way to smuggle an undated entry
# past the rule: the complement of the pattern above has to catch it.
new_fixture
write_amended_adr "${fixture_root}/docs/adr/0011-stream-storage.md"
printf -- '-\tno date, tab after the hyphen.\n' \
  >> "${fixture_root}/docs/adr/0011-stream-storage.md"
assert_violation "a tab-bulleted entry with no date is still rejected" ADR003 \
  "line 20: amendment entry must open with a bold ISO date"

# D-4 makes the section an append-only log, and an append never puts an older
# date below a newer one. This is the only part of "it was an append" that is
# visible in the file rather than only in the diff, and it catches the natural
# mistake: reading the section as a newest-first changelog and PREPENDING.
new_fixture
write_amended_adr "${fixture_root}/docs/adr/0011-stream-storage.md"
printf -- '- **2026-09-04** — dated before the entry above it.\n' \
  >> "${fixture_root}/docs/adr/0011-stream-storage.md"
assert_violation "an entry dated before the one above it is rejected" ADR003 \
  "line 20: amendment entry dated 2026-09-04 follows one dated 2026-09-05"

# Two entries on the SAME day are an append, not a reordering.
new_fixture
write_amended_adr "${fixture_root}/docs/adr/0011-stream-storage.md"
printf -- '- **2026-09-05** — the same day, appended after it.\n' \
  >> "${fixture_root}/docs/adr/0011-stream-storage.md"
assert_clean "two entries dated the same day are accepted"

# An UNCLOSED fence blanks the rest of the file, which does not weaken ADR003 --
# it switches it off for that ADR. This fixture carries three separate
# violations below the fence (an undated entry, a second section, a section
# after it) and reported none of them before the fence count was checked.
new_fixture
{
  printf '# ADR 0011\n\n## Context\n\n'
  printf '%ssh\necho never closed\n\n' "${FENCE}"
  printf '## Amendments\n\n- no date at all\n\n## Notes\n\nand a section after it\n'
} > "${fixture_root}/docs/adr/0011-stream-storage.md"
assert_violation "an unclosed code fence is reported, not silently obeyed" ADR003 \
  "unclosed code fence (1 fence lines, an odd number)"

# The date-order loop is a SECOND path through the entries, so the untrusted
# input case above does not cover it: that fixture's entries are undated and
# never reach here. This one is dated -- so it passes the date check, enters the
# ordering loop, and carries a command substitution in the text after the date.
new_fixture
canary="${fixture_root}/CANARY"
{
  printf '# ADR 0011\n\n## Amendments\n\n'
  printf -- '- **2026-09-09** — newest first %s(touch %s)\n' "${DOLLAR}" "${canary}"
  printf -- '- **2026-09-05** — x[0%s(touch %s)] older, so out of order\n' "${DOLLAR}" "${canary}"
} > "${fixture_root}/docs/adr/0011-stream-storage.md"
out="$(bash "${CHECKER}" "${fixture_root}" 2>&1)"
status=$?
if [ "${status}" -ne 0 ] \
   && [ ! -e "${canary}" ] \
   && grep -q 'dated 2026-09-05 follows one dated 2026-09-09' <<< "${out}"; then
  pass=$((pass + 1))
  printf 'ok   a command substitution in a DATED entry is reported, not executed\n'
else
  fail=$((fail + 1))
  printf 'FAIL a command substitution in a DATED entry is reported, not executed\n     canary present: %s; exit %s\n%s\n' \
    "$(if [ -e "${canary}" ]; then printf yes; else printf no; fi)" "${status}" "${out}"
fi
cleanup_fixture

# Over-strictness guard: a file with BALANCED fences is unaffected, including
# one with several of them.
new_fixture
{
  printf '# ADR 0011\n\n'
  adr_sections
  printf '%ssh\necho one\n%s\n\n' "${FENCE}" "${FENCE}"
  printf '%sts\nconst x = 1;\n%s\n\n' "${FENCE}" "${FENCE}"
  printf '## Amendments\n\n- **2026-09-05** — fine (#147).\n'
} > "${fixture_root}/docs/adr/0011-stream-storage.md"
assert_clean "balanced fences are not reported, however many"

# --- ADR004: the four sections docs/agents/conventions.md section 7 requires (#416) -----------
#
# The rule exists because that sentence was enforced by nothing: deleting
# `- **Status**: Accepted` from a real ADR left the checker reporting clean at
# exit 0 on 2026-09-20. One fixture per missing section, each going red, is
# #416's second acceptance criterion -- and the two guards after them are the
# other half, because a rule that accepted any line containing the word would
# pass every ADR in the tree without reading one of them.

# The shape every ADR in the tree has, which must pass. `adr_sections` writes
# it, so this case is also what says that helper is not itself the reason the
# eleven fixtures above went green.
new_fixture
{ printf '# ADR 0011: Stream storage\n\n'; adr_sections; } \
  > "${fixture_root}/docs/adr/0011-stream-storage.md"
assert_clean "an ADR carrying all four required sections passes"

# The defect as it was measured: Context, Decision and Consequences all there,
# and no Status at all.
new_fixture
{
  printf '# ADR 0011: Stream storage\n\n## Context\n\nSomething.\n\n'
  printf '## Decision\n\nDo it.\n\n## Consequences\n\nDone.\n'
} > "${fixture_root}/docs/adr/0011-stream-storage.md"
assert_violation_all "an ADR with no Status is rejected" ADR004 \
  "docs/adr/0011-stream-storage.md" "no 'Status' section"

new_fixture
{
  printf '# ADR 0011: Stream storage\n\n- **Status**: Accepted\n\n'
  printf '## Decision\n\nDo it.\n\n## Consequences\n\nDone.\n'
} > "${fixture_root}/docs/adr/0011-stream-storage.md"
assert_violation_all "an ADR with no Context is rejected" ADR004 \
  "docs/adr/0011-stream-storage.md" "no 'Context' section"

new_fixture
{
  printf '# ADR 0011: Stream storage\n\n- **Status**: Accepted\n\n'
  printf '## Context\n\nSomething.\n\n## Consequences\n\nDone.\n'
} > "${fixture_root}/docs/adr/0011-stream-storage.md"
assert_violation_all "an ADR with no Decision is rejected" ADR004 \
  "docs/adr/0011-stream-storage.md" "no 'Decision' section"

new_fixture
{
  printf '# ADR 0011: Stream storage\n\n- **Status**: Accepted\n\n'
  printf '## Context\n\nSomething.\n\n## Decision\n\nDo it.\n'
} > "${fixture_root}/docs/adr/0011-stream-storage.md"
assert_violation_all "an ADR with no Consequences is rejected" ADR004 \
  "docs/adr/0011-stream-storage.md" "no 'Consequences' section"

# ⚠️ The guard that makes the four above mean something. A rule matching any
# line that CONTAINS the word would pass this file, which names all four in
# prose and has none of them as a section. Every ADR in the tree discusses its
# own consequences in a sentence, so this is the shape the rule would otherwise
# be permanently green against.
new_fixture
{
  printf '# ADR 0011: Stream storage\n\n'
  printf 'The status of this is settled. In this context the decision was taken,\n'
  printf 'and the consequences are recorded below.\n'
} > "${fixture_root}/docs/adr/0011-stream-storage.md"
assert_violation_all "the four words in prose are not the four sections" ADR004 \
  "docs/adr/0011-stream-storage.md" "no 'Decision' section"

# Over-strictness guard: Status is METADATA and has a second accepted spelling.
# `## Status` is the form ADR practice outside this repository uses, and a rule
# that rejected it would reject a valid document -- #416's fourth criterion.
new_fixture
{
  printf '# ADR 0011: Stream storage\n\n## Status\n\nAccepted\n\n'
  printf '## Context\n\nSomething.\n\n## Decision\n\nDo it.\n\n## Consequences\n\nDone.\n'
} > "${fixture_root}/docs/adr/0011-stream-storage.md"
assert_clean "Status as a level-2 heading is accepted"

# ...and without the list bullet, which is the other way the label is written.
new_fixture
{
  printf '# ADR 0011: Stream storage\n\n**Status**: Accepted\n\n'
  printf '## Context\n\nSomething.\n\n## Decision\n\nDo it.\n\n## Consequences\n\nDone.\n'
} > "${fixture_root}/docs/adr/0011-stream-storage.md"
assert_clean "a bold Status label with no bullet is accepted"

# Over-strictness guard: a heading may say more than the word. ADR 0007 already
# writes 'Accepted -- on the strength of D4' after its Status label, and a
# heading qualified the same way is a valid document.
new_fixture
{
  printf '# ADR 0011: Stream storage\n\n- **Status**: Accepted\n\n'
  printf '## Context\n\nSomething.\n\n## Decision: what was chosen\n\nDo it.\n\n'
  printf '## Consequences for everything else\n\nDone.\n'
} > "${fixture_root}/docs/adr/0011-stream-storage.md"
assert_clean "a required heading may carry trailing words"

# ...and the matcher is a WHOLE word, which is what stops the line above
# widening into "any heading starting with those letters".
new_fixture
{
  printf '# ADR 0011: Stream storage\n\n- **Status**: Accepted\n\n'
  printf '## Context\n\nSomething.\n\n## Decisions\n\nDo it.\n\n## Consequences\n\nDone.\n'
} > "${fixture_root}/docs/adr/0011-stream-storage.md"
assert_violation_all "'## Decisions' is not the '## Decision' section" ADR004 \
  "docs/adr/0011-stream-storage.md" "no 'Decision' section"

# A FENCED heading is an example, not a section -- ADR003's rule, which this one
# inherits by sharing `strip_fences`. An ADR documenting this convention has to
# be able to show the shape it prescribes.
new_fixture
{
  printf '# ADR 0011: Stream storage\n\n- **Status**: Accepted\n\n'
  printf '## Context\n\nSomething.\n\n## Decision\n\nAn ADR looks like this:\n\n'
  printf '%smarkdown\n## Consequences\n\nWhat follows.\n%s\n' "${FENCE}" "${FENCE}"
} > "${fixture_root}/docs/adr/0011-stream-storage.md"
assert_violation_all "a fenced ## Consequences is an example, not the section" ADR004 \
  "docs/adr/0011-stream-storage.md" "no 'Consequences' section"

# ⚠️ An UNCLOSED fence blanks everything after it, so every section below one
# would read as absent. ADR003 already reports the fence and the build is red;
# a second ADR004 finding would blame the sections instead, and send the author
# to add headings that are already there. This asserts BOTH halves: the build
# goes red, and no ADR004 line is printed.
new_fixture
{
  printf '# ADR 0011: Stream storage\n\n'
  printf '%ssh\necho never closed\n\n' "${FENCE}"
  printf -- '- **Status**: Accepted\n\n## Context\n\nSomething.\n\n'
  printf '## Decision\n\nDo it.\n\n## Consequences\n\nDone.\n'
} > "${fixture_root}/docs/adr/0011-stream-storage.md"
out="$(bash "${CHECKER}" "${fixture_root}" 2>&1)"
status=$?
if [ "${status}" -ne 0 ] \
   && grep -q '^ADR003: ' <<< "${out}" \
   && ! grep -q '^ADR004: ' <<< "${out}"; then
  pass=$((pass + 1))
  printf 'ok   an unclosed fence is ADR003 alone, not a misleading ADR004\n'
else
  fail=$((fail + 1))
  printf 'FAIL an unclosed fence is ADR003 alone, not a misleading ADR004\n     exit %s\n%s\n' \
    "${status}" "${out}"
fi
cleanup_fixture

# ⚠️ A LONG ADR, which is the case a red CI run produced and this suite could
# not have found on the machine it was written on.
#
# The first version of ADR004 asked `printf '%s\n' "${body}" | grep -q ...`.
# `grep -q` exits at the first match and closes the pipe; a producer still
# writing then gets EPIPE -- and on Linux ANY multi-line producer can be, since
# bash's `printf` writes one line per `write(2)` (#743; a large document makes
# the race near-certain, not possible), and this script runs under
# `set -o pipefail`, so the whole pipeline reports a failure for a document that
# MATCHED. On the Ubuntu runner that printed `printf: write error: Broken pipe`
# and reported six real ADRs as having no Status. On macOS, where `printf` is a
# builtin that does not fail the same way, every case here stayed green --
# including "this repository passes its own rules", over the very ADRs that
# failed in CI.
#
# So this fixture is deliberately larger than a 64 KiB pipe buffer, and it is
# honest about what it can do: on Linux it is what turns that mistake red, and
# on macOS it passes either way. The checker uses a here-string now.
new_fixture
{
  printf '# ADR 0002: A long one\n\n- **Status**: Accepted\n\n## Context\n\n'
  index=0
  while [ "${index}" -lt 3000 ]; do
    printf 'Padding line %s, which exists only to make this document big.\n' "${index}"
    index=$((index + 1))
  done
  printf '\n## Decision\n\nDo the thing.\n\n## Consequences\n\nThe thing is done.\n'
} > "${fixture_root}/docs/adr/0002-a-long-one.md"
assert_clean "an ADR larger than a pipe buffer passes"

# The rule is scoped to docs/adr/. A spike decides nothing and CLAUDE.md
# section 7 says so, so it has no sections to be missing.
new_fixture
mkdir -p "${fixture_root}/docs/spikes"
printf '# Spike 0001\n\nA dated measurement.\n' \
  > "${fixture_root}/docs/spikes/0001-segment-matching.md"
assert_clean "a spike write-up is not held to the ADR sections"

# --- SPIKE001 / SPIKE002 / SPIKE003: spike numbering and naming (#493) --------
#
# ADR001 and ADR002 walk docs/adr/ alone, so two spike write-ups at one number
# merged clean and green. It happened twice, both live on 2026-09-22 (0005 and
# 0006), and both were caught by a person reading two diffs rather than by a
# gate.
#
# The FIRST case below is the one that decides whether this rule is worth
# anything. A uniqueness check written against FILENAMES rather than against the
# NNNN prefix passes it -- the two files are differently named, which is exactly
# why git merged them without a conflict. It is the shape that shipped.

new_fixture
printf '# Spike 0005\n' \
  > "${fixture_root}/docs/spikes/0005-live-racing-patent-read.md"
printf '# Spike 0005\n' \
  > "${fixture_root}/docs/spikes/0005-realism-on-the-device-floor.md"
assert_violation "two differently-named spikes at one number are rejected" SPIKE001 \
  "share spike number 0005"

# Both paths on ONE line, for ADR001's own #118 reason: this loop walks
# `find | sort`, so the file it reaches second is whichever slug sorts later,
# which carries no information at all about which one is new. A message naming
# one file would be wrong about half the time -- and its wrong half would name
# the MERGED spike, which docs/agents/conventions.md section 7 forbids renumbering outright.
# Twice, so that neither sort order is the one that happens to pass.

new_fixture
printf '# Spike 0006\n' \
  > "${fixture_root}/docs/spikes/0006-camera-bike-fit-patent-read.md"
printf '# Spike 0006\n' \
  > "${fixture_root}/docs/spikes/0006-race-room-under-workerd.md"
assert_violation_all "a spike collision names BOTH paths when the new file sorts first" SPIKE001 \
  "docs/spikes/0006-camera-bike-fit-patent-read.md" \
  "docs/spikes/0006-race-room-under-workerd.md"

new_fixture
printf '# Spike 0006\n' \
  > "${fixture_root}/docs/spikes/0006-race-room-under-workerd.md"
printf '# Spike 0006\n' \
  > "${fixture_root}/docs/spikes/0006-camera-bike-fit-patent-read.md"
assert_violation_all "a spike collision names BOTH paths when the new file sorts second" SPIKE001 \
  "docs/spikes/0006-camera-bike-fit-patent-read.md" \
  "docs/spikes/0006-race-room-under-workerd.md"

# The remedy sentence is the whole reason SPIKE001 is a new id rather than a
# widening of ADR001. ADR001 tells the reader to renumber the unmerged file;
# that instruction is WRONG for a spike, which is never renumbered. If this
# assertion ever fails because the message was harmonised with ADR001's, the
# harmonisation is the defect.
new_fixture
printf '# Spike 0007\n' > "${fixture_root}/docs/spikes/0007-alpha.md"
printf '# Spike 0007\n' > "${fixture_root}/docs/spikes/0007-beta.md"
assert_violation "a spike collision says take the next free number, never renumber" SPIKE001 \
  "must take the next free number"

new_fixture
printf '# Spike 0002\n' > "${fixture_root}/docs/spikes/0002-background-recording.md"
printf '# Spike 0003\n' > "${fixture_root}/docs/spikes/0003-segment-prefilter-margin.md"
assert_clean "distinct spike numbers pass"

# The two directories are numbered independently and must not contaminate each
# other. docs/adr/0001-licence.md and docs/spikes/0001-segment-matching.md are
# both real files in this repository, today.
new_fixture
{ printf '# ADR 0002\n\n'; adr_sections; } > "${fixture_root}/docs/adr/0002-local-first.md"
printf '# Spike 0002\n' > "${fixture_root}/docs/spikes/0002-background-recording.md"
assert_clean "an ADR and a spike may share a number"

# --- SPIKE002: spike filenames follow NNNN-kebab-case.md ----------------------

new_fixture
printf '# Spike\n' > "${fixture_root}/docs/spikes/segment-matching.md"
assert_violation "a spike filename without a number is rejected" SPIKE002 \
  "docs/spikes/segment-matching.md"

new_fixture
printf '# Spike\n' > "${fixture_root}/docs/spikes/0005-Live_Racing.md"
assert_violation "a spike filename that is not kebab-case is rejected" SPIKE002 \
  "docs/spikes/0005-Live_Racing.md"

# SPIKE002 runs first and `continue`s, which is what makes the collision test's
# string packing safe -- nothing reaching it can contain a space or a colon. A
# malformed name at a number that is ALSO taken is therefore reported as
# SPIKE002 and does not also become half of a SPIKE001 pair.
new_fixture
printf '# Spike\n' > "${fixture_root}/docs/spikes/0001-Segment Matching.md"
assert_violation "a malformed spike name at a taken number is SPIKE002" SPIKE002 \
  "docs/spikes/0001-Segment Matching.md"

# --- SPIKE003: the two rules above cannot walk nothing and report clean -------
#
# LIC006's reason, applied to a directory instead of to a list. SPIKE001 and
# SPIKE002 name a path; a path that is not there is a rule that can never fire,
# and every run stays green while nothing is checked. That is #142's shape --
# a selector failing closed against deletion and OPEN against renaming -- and
# check-wiring.mjs's WATCHED_PREFIXES takes the same position.
#
# ⚠️ Measured on 2026-09-23 rather than asserted: removing SPIKE003's two
# `report` calls from the checker turns exactly the two cases below red and
# nothing else in the 206-case suite. Without them, `mv docs/spikes
# docs/measurements` would be a silent, permanent switch-off of SPIKE001 and
# SPIKE002 with every run still green.

new_fixture
rm -f "${fixture_root}/docs/spikes/0001-segment-matching.md"
assert_violation "an empty docs/spikes is a violation, not a clean run" SPIKE003 \
  "no write-up found"

new_fixture
rm -rf "${fixture_root}/docs/spikes"
assert_violation "a missing docs/spikes is a violation, not a clean run" SPIKE003 \
  "the directory is not there"

# --- SCOPE001 regressions found in review of PR #98 --------------------------
#
# All four cases below existed as surviving mutants or reproduced false
# positives before this block was written. Each names the specific way the
# checker was wrong, because a test whose name does not say what broke is a
# test nobody trusts when it goes red.

# Reproduced in review: `ant[+]` had no word boundary, so ordinary arithmetic
# matched -- in packages/physics, the one package guaranteed to contain it.
new_fixture
mkdir -p "${fixture_root}/packages/physics"
printf '# Apache\n' > "${fixture_root}/packages/physics/LICENSE"
printf '{"license":"Apache-2.0"}\n' > "${fixture_root}/packages/physics/package.json"
printf '// SPDX-License-Identifier: Apache-2.0\nconst q = quadrant+1;\nconst r = CONSTANT+2;\n' \
  > "${fixture_root}/packages/physics/gradient.ts"
assert_clean "arithmetic containing 'quadrant+1' is not an ANT+ violation"

# Reproduced in review: SCOPE001 scanned the whole tree, so documentation
# explaining the ANT+ exclusion failed the build -- contradicting the rule the
# checker exists to enforce.
new_fixture
mkdir -p "${fixture_root}/packages/sensors"
printf '# Apache\n' > "${fixture_root}/packages/sensors/LICENSE"
printf '{"license":"Apache-2.0"}\n' > "${fixture_root}/packages/sensors/package.json"
printf 'This package is Bluetooth only. ANT+ is excluded permanently; see ADR 0005.\n' \
  > "${fixture_root}/packages/sensors/README.md"
assert_clean "documentation may name ANT+ to explain the exclusion"

# The rule must still fire on real source.
new_fixture
mkdir -p "${fixture_root}/packages/sensors"
printf '# Apache\n' > "${fixture_root}/packages/sensors/LICENSE"
printf '{"license":"Apache-2.0"}\n' > "${fixture_root}/packages/sensors/package.json"
printf '// SPDX-License-Identifier: Apache-2.0\nimport { openAntPlus } from "ant-plus";\n' \
  > "${fixture_root}/packages/sensors/radio.ts"
assert_violation "ANT+ in package source is rejected" SCOPE001 \
  "packages/sensors/radio.ts"

# Surviving mutant: dropping `apps/` from the SCOPE001 loop left 15/15 green,
# so half the rule could be deleted without a test noticing.
new_fixture
mkdir -p "${fixture_root}/apps/web"
printf '// SPDX-License-Identifier: AGPL-3.0-or-later\nconst s = "thisisant.com";\n' \
  > "${fixture_root}/apps/web/pair.ts"
assert_violation "ANT+ under apps/ is rejected, not only under packages/" SCOPE001 \
  "apps/web/pair.ts"

# --- source_files() regressions found in review of PR #98 --------------------

# Surviving mutant: narrowing the extension list to '*.ts' alone left 15/15
# green, so nothing proved .tsx was scanned at all -- and .tsx is the dominant
# extension in a React apps/web, which is where the AGPL header rule matters most.
new_fixture
mkdir -p "${fixture_root}/apps/web"
printf 'export const App = () => null;\n' > "${fixture_root}/apps/web/App.tsx"
assert_violation ".tsx files are scanned for SPDX headers" LIC002 \
  "apps/web/App.tsx"

# Surviving mutant: `head -n 5` -> `head -n 1` left 15/15 green. The five-line
# window is deliberate -- a shebang and a generated-file banner both legitimately
# precede the identifier.
new_fixture
mkdir -p "${fixture_root}/apps/web"
printf '#!/usr/bin/env node\n// generated -- do not edit\n//\n// SPDX-License-Identifier: AGPL-3.0-or-later\n' \
  > "${fixture_root}/apps/web/tool.js"
assert_clean "an SPDX header on line 4 is accepted, not only line 1"

# Surviving mutant: deleting the node_modules/dist/build/coverage prune left
# 15/15 green, so vendored code could fail the build for lacking our header.
new_fixture
mkdir -p "${fixture_root}/packages/domain/node_modules/dep" "${fixture_root}/packages/domain/dist"
printf '# Apache\n' > "${fixture_root}/packages/domain/LICENSE"
printf '{"license":"Apache-2.0"}\n' > "${fixture_root}/packages/domain/package.json"
printf 'module.exports = {};\n' > "${fixture_root}/packages/domain/node_modules/dep/index.js"
printf 'export const x = 1;\n' > "${fixture_root}/packages/domain/dist/index.js"
assert_clean "node_modules and dist are pruned, not scanned for headers"

# --- WF001: pull_request_target is banned in .github/workflows/ --------------
#
# CLAUDE.md section 8: "pull_request_target is banned. It receives secrets and is
# not subject to the first-time contributor approval gate." A ban stated in prose
# is not a gate -- this repository is public and anyone may propose a workflow
# change -- so the ban is checked by a machine.

write_workflow() {
  local name="$1" body="$2"
  mkdir -p "${fixture_root}/.github/workflows"
  printf '%s' "${body}" > "${fixture_root}/.github/workflows/${name}"
}

new_fixture
write_workflow rules.yml 'on:
  pull_request_target:
jobs:
  x:
    runs-on: ubuntu-latest
'
assert_violation "pull_request_target in a workflow is rejected" WF001 \
  ".github/workflows/rules.yml"

# A workflow triggered by the safe `pull_request` event must not match. Without
# this case a checker grepping for the shorter prefix would ban every workflow
# in the repository and look correct doing it.
new_fixture
write_workflow rules.yml 'on:
  pull_request:
  push:
    branches: [main]
jobs:
  x:
    runs-on: ubuntu-latest
'
assert_clean "a workflow using only pull_request passes"

# Surviving-mutant guard, the same shape as the `.tsx` case above: narrowing the
# scan to '*.yml' leaves every other case green, and GitHub honours '*.yaml'
# identically -- so half the rule could be deleted unnoticed.
new_fixture
write_workflow rules.yaml 'on: [pull_request_target]
'
assert_violation ".yaml workflows are scanned too, not only .yml" WF001 \
  ".github/workflows/rules.yaml"

# The mirror of the SCOPE001 documentation case, and the reason the rule is
# scoped to .github/workflows/ rather than to the whole tree: CLAUDE.md and
# CONTRIBUTING.md both name pull_request_target in order to ban it. A checker
# that fails on the file stating the rule contradicts the rule it enforces.
new_fixture
mkdir -p "${fixture_root}/docs"
printf 'pull_request_target is banned; see CLAUDE.md section 8.\n' \
  > "${fixture_root}/docs/ci.md"
write_workflow rules.yml 'on:
  pull_request:
'
assert_clean "documentation may name pull_request_target to ban it"

# The directory scope needs its own case. The one above is killed by widening
# the scan to the whole tree, but not by widening it to every .yml in .github/ --
# and issue-form templates and dependabot.yml both live there and are not
# workflows. Without this case the scope could be loosened to `.github/` and
# every test would stay green.
new_fixture
mkdir -p "${fixture_root}/.github/ISSUE_TEMPLATE"
printf 'name: Bug\nbody:\n  - type: input\n    id: pull_request_target\n' \
  > "${fixture_root}/.github/ISSUE_TEMPLATE/bug.yml"
write_workflow rules.yml 'on:
  pull_request:
'
assert_clean "a .yml under .github/ that is not a workflow is not scanned"

# --- WF002: the Docker Hub credential belongs to one job (#3776) -------------
# The owner's update of 2026-12-05 on #3776: DOCKERHUB_TOKEN and
# DOCKERHUB_USERNAME are used only in mirror-base-image.yml's `dhi` job, on
# main, never on a pull request, and no other workflow may name them.
# The literal ${{ ... }} is the workflow's expression, not this shell's.
# shellcheck disable=SC2016
dhi_job='  dhi:
    if: github.event_name != '"'"'pull_request'"'"' && github.ref == '"'"'refs/heads/main'"'"'
    environment: dhi-mirror
    runs-on: ubuntu-latest
    steps:
      - env:
          T: ${{ secrets.DOCKERHUB_TOKEN }}
          U: ${{ secrets.DOCKERHUB_USERNAME }}
        run: true
'
mirror_head='on:
  push:
    branches: [main]
  workflow_dispatch:
jobs:
  hub:
    runs-on: ubuntu-latest
    steps:
      - run: true
'

new_fixture
write_workflow mirror-base-image.yml "${mirror_head}${dhi_job}"
assert_clean "the dhi job of mirror-base-image.yml may read the Docker Hub credential"

new_fixture
# The literal ${{ ... }} is the workflow's expression, not this shell's.
# shellcheck disable=SC2016
write_workflow release.yml 'on:
  push:
jobs:
  x:
    runs-on: ubuntu-latest
    steps:
      - run: echo ${{ secrets.DOCKERHUB_TOKEN }}
'
assert_violation "another workflow reading DOCKERHUB_TOKEN is rejected" WF002 \
  ".github/workflows/release.yml:7"

new_fixture
# The literal ${{ ... }} is the workflow's expression, not this shell's.
# shellcheck disable=SC2016
write_workflow rules.yml 'on:
  pull_request:
jobs:
  x:
    runs-on: ubuntu-latest
    env:
      U: ${{ vars.DOCKERHUB_USERNAME }}
'
assert_violation "another workflow reading DOCKERHUB_USERNAME is rejected" WF002 \
  ".github/workflows/rules.yml:7"

new_fixture
write_workflow mirror-base-image.yml "$(printf '%s' "${mirror_head}" | sed 's/- run: true/- run: echo ${{ secrets.DOCKERHUB_TOKEN }}/')${dhi_job}"
assert_violation "another job of mirror-base-image.yml may not read it" WF002 \
  ".github/workflows/mirror-base-image.yml:9"

new_fixture
write_workflow mirror-base-image.yml "${mirror_head}$(printf '%s' "${dhi_job}" | grep -v 'if: github.event_name')"
assert_violation "a dhi job with no pull_request refusal is rejected" WF002 \
  "dhi job"

new_fixture
write_workflow mirror-base-image.yml "${mirror_head}$(printf '%s' "${dhi_job}" | sed "s/ && github.ref == 'refs\/heads\/main'//")"
assert_violation "a dhi job not limited to main is rejected" WF002 \
  "dhi job"

new_fixture
# The literal ${{ ... }} is the workflow's expression, not this shell's.
# shellcheck disable=SC2016
write_workflow mirror-base-image.yml "${mirror_head}"'  other:
    runs-on: ubuntu-latest
    steps:
      - run: echo ${{ secrets.DOCKERHUB_TOKEN }}
'
assert_violation "a job after dhi: that reads it is rejected" WF002 \
  "mirror-base-image.yml"

# A same-repository pull request runs its OWN copy of a workflow, `if:` and
# all, with the repository's secrets, so a workflow that names the credential
# may have no pull request trigger in any YAML spelling. Each spelling is its
# own case: one regex alternative lost is silent. The fixtures are written out
# rather than made with sed, whose newline in a replacement is not portable.
mirror_jobs='jobs:
  hub:
    runs-on: ubuntu-latest
    steps:
      - run: true
'

new_fixture
write_workflow mirror-base-image.yml 'on:
  push:
    branches: [main]
  pull_request:
    paths: [x]
  workflow_dispatch:
'"${mirror_jobs}${dhi_job}"
assert_violation "mirror-base-image.yml with a pull_request trigger is rejected, its if: notwithstanding" WF002 \
  ".github/workflows/mirror-base-image.yml:4: a workflow that names the Docker Hub credential has a pull_request"

new_fixture
write_workflow mirror-base-image.yml 'on:
  push:
    branches: [main]
  pull_request_target: {}
'"${mirror_jobs}${dhi_job}"
assert_violation "mirror-base-image.yml with a pull_request_target trigger is rejected" WF002 \
  ".github/workflows/mirror-base-image.yml:4: a workflow that names the Docker Hub credential has a pull_request"

new_fixture
write_workflow mirror-base-image.yml 'on: [push, pull_request]
'"${mirror_jobs}${dhi_job}"
assert_violation "an inline on: [push, pull_request] list is rejected" WF002 \
  ".github/workflows/mirror-base-image.yml:1: a workflow that names the Docker Hub credential has a pull_request"

new_fixture
write_workflow mirror-base-image.yml 'on:
  - push
  - "pull_request"
'"${mirror_jobs}${dhi_job}"
assert_violation "a quoted pull_request item of an on: list is rejected" WF002 \
  ".github/workflows/mirror-base-image.yml:3: a workflow that names the Docker Hub credential has a pull_request"

new_fixture
write_workflow other.yml 'on:
  pull_request:
jobs:
  x:
    if: github.event_name != '"'"'pull_request'"'"'
    runs-on: ubuntu-latest
    steps:
      - run: true
'
assert_clean "a pull_request trigger on a workflow that never names the credential is not WF002"

# #3803 (owner ruling 2026-12-05): the credential is the dhi-mirror
# environment's secrets, which only main can deploy to.
new_fixture
write_workflow mirror-base-image.yml "${mirror_head}$(printf '%s' "${dhi_job}" | grep -v 'environment: dhi-mirror')"
assert_violation "a dhi job outside the dhi-mirror environment is rejected" WF002 \
  ".github/workflows/mirror-base-image.yml:10: the dhi job does not run in the dhi-mirror environment"

new_fixture
write_workflow mirror-base-image.yml "${mirror_head}$(printf '%s' "${dhi_job}" | sed 's/environment: dhi-mirror/environment: dhi-mirror-2/')"
assert_violation "a dhi job in another environment is rejected" WF002 \
  "the dhi job does not run in the dhi-mirror environment"

new_fixture
# The literal ${{ ... }} is the workflow's expression, not this shell's.
# shellcheck disable=SC2016
write_workflow mirror-base-image.yml "${mirror_head}$(printf '%s' "${dhi_job}" | sed 's/U: \${{ secrets.DOCKERHUB_USERNAME }}/U: ${{ secrets.DOCKERHUB_USERNAME || vars.DOCKERHUB_USERNAME }}/')"
assert_violation "a vars. fallback for the username is rejected" WF002 \
  ".github/workflows/mirror-base-image.yml:17: reads the Docker Hub credential from vars."

new_fixture
write_workflow mirror-base-image.yml "$(printf '%s' "${mirror_head}" | sed 's/    runs-on: ubuntu-latest/    environment: dhi-mirror\
    runs-on: ubuntu-latest/')${dhi_job}"
assert_violation "another job of mirror-base-image.yml in the dhi-mirror environment is rejected" WF002 \
  ".github/workflows/mirror-base-image.yml:7: names the dhi-mirror environment outside the dhi job"

new_fixture
write_workflow mirror-base-image.yml "${mirror_head}${dhi_job}"
write_workflow other.yml 'on:
  push:
jobs:
  x:
    environment:
      name: dhi-mirror
    runs-on: ubuntu-latest
    steps:
      - run: true
'
assert_violation "a job of another workflow in the dhi-mirror environment is rejected, in the name: form too" WF002 \
  ".github/workflows/other.yml:6: names the dhi-mirror environment outside the dhi job"

new_fixture
mkdir -p "${fixture_root}/.github/workflows"
cp "${SCRIPT_DIR}/../.github/workflows/mirror-base-image.yml" "${fixture_root}/.github/workflows/"
assert_clean "the committed mirror-base-image.yml passes WF002"

new_fixture
mkdir -p "${fixture_root}/.github/workflows"
grep -vE '^    environment: dhi-mirror$' "${SCRIPT_DIR}/../.github/workflows/mirror-base-image.yml" \
  > "${fixture_root}/.github/workflows/mirror-base-image.yml"
assert_violation "the committed mirror-base-image.yml without its environment line fails" WF002 \
  "the dhi job does not run in the dhi-mirror environment"

# --- WF003: the DHI pins are verified in the required check (#3778) ---------
# #3803's review: deleting the `DHI pins` line from rules.yml left every check
# green, though that line is what makes REL005's and IMG008's trust in
# ghcr.io/openzigs/dhi/ sound. Read on the committed workflow, so the case
# moves with it. Each fixture carries a stand-in verify-dhi-pins.sh: WF003
# holds a repository that has the script.
dhi_pins_script() {
  mkdir -p "${fixture_root}/scripts"
  printf '#!/usr/bin/env bash\n# SPDX-License-Identifier: AGPL-3.0-or-later\n' > "${fixture_root}/scripts/verify-dhi-pins.sh"
}
new_fixture
dhi_pins_script
mkdir -p "${fixture_root}/.github/workflows"
cp "${SCRIPT_DIR}/../.github/workflows/rules.yml" "${fixture_root}/.github/workflows/rules.yml"
assert_clean "the committed rules.yml runs the DHI pins check"

new_fixture
dhi_pins_script
mkdir -p "${fixture_root}/.github/workflows"
grep -vF "'DHI pins' 'bash scripts/verify-dhi-pins.sh'" "${SCRIPT_DIR}/../.github/workflows/rules.yml" \
  > "${fixture_root}/.github/workflows/rules.yml"
assert_violation "the committed rules.yml without its DHI pins line fails" WF003 \
  ".github/workflows/rules.yml: the checks job's 'Checks, concurrently' step does not run 'DHI pins' 'bash scripts/verify-dhi-pins.sh'"

new_fixture
dhi_pins_script
write_workflow rules.yml "on:
  push:
jobs:
  checks:
    runs-on: ubuntu-latest
    steps:
      - name: Checks, concurrently
        run: >-
          bash scripts/run-concurrently.sh
          'check-repo-rules' 'bash scripts/check-repo-rules.sh'
      - name: Later
        run: >-
          bash scripts/run-concurrently.sh
          'DHI pins' 'bash scripts/verify-dhi-pins.sh'
  lint:
    runs-on: ubuntu-latest
    steps:
      - name: Checks, concurrently
        run: >-
          bash scripts/run-concurrently.sh
          'DHI pins' 'bash scripts/verify-dhi-pins.sh'
"
assert_violation "the line in another step or another job does not count" WF003 \
  "does not run 'DHI pins' 'bash scripts/verify-dhi-pins.sh'"

# --- LIC001/LIC002 reach Kotlin, Java, Gradle and Android XML (#87) ----------
#
# `apps/mobile` is the first tree in this repository that is not TypeScript, and
# until #87 the header rules could not see a single file in it. Each extension
# gets its own case: a glob is one token and losing one token is silent.

new_fixture
write_good_app mobile
printf 'class Probe\n' > "${fixture_root}/apps/mobile/Probe.kt"
assert_violation "a .kt file without a header is rejected" LIC002 \
  "apps/mobile/Probe.kt: no SPDX-License-Identifier"

new_fixture
write_good_app mobile
printf '// SPDX-License-Identifier: Apache-2.0\nclass Probe\n' \
  > "${fixture_root}/apps/mobile/Probe.kt"
assert_violation "a .kt file carrying the WRONG identifier is rejected" LIC002 \
  "apps/mobile/Probe.kt: SPDX header is Apache-2.0"

new_fixture
write_good_package sensors
printf 'class Probe {}\n' > "${fixture_root}/packages/sensors/Probe.java"
assert_violation "a .java file under packages/ without a header is rejected" LIC001 \
  "packages/sensors/Probe.java: no SPDX-License-Identifier"

new_fixture
write_good_app mobile
printf 'apply plugin: "com.android.application"\n' \
  > "${fixture_root}/apps/mobile/probe.gradle"
assert_violation "a .gradle file without a header is rejected" LIC002 \
  "apps/mobile/probe.gradle: no SPDX-License-Identifier"

new_fixture
write_good_app mobile
mkdir -p "${fixture_root}/apps/mobile/res"
printf '<?xml version="1.0" encoding="utf-8"?>\n<manifest />\n' \
  > "${fixture_root}/apps/mobile/res/probe.xml"
assert_violation "an .xml file without a header is rejected" LIC002 \
  "apps/mobile/res/probe.xml: no SPDX-License-Identifier"

# The shape the Android files actually take: an XML declaration MUST be the
# first thing in the document, so the header can only be on line 2. `spdx_of`
# reads five lines, and this is the case that says so on purpose rather than by
# luck -- a checker narrowed to line 1 would reject every conforming manifest in
# `apps/mobile`.
new_fixture
write_good_app mobile
mkdir -p "${fixture_root}/apps/mobile/res"
printf '<?xml version="1.0" encoding="utf-8"?>\n<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->\n<manifest />\n' \
  > "${fixture_root}/apps/mobile/res/probe.xml"
assert_clean "an .xml header on line 2, after the XML declaration, is accepted"

# --- LIC001/LIC002 reach Swift (#1756) ---------------------------------------
#
# The first `apps/mobile/ios/` tree. Until #1756 a `.swift` file was in no
# scanned extension, so a Swift file this repository wrote passed with no
# header at all. One case per direction, and the comment form Swift uses.
new_fixture
write_good_app mobile
mkdir -p "${fixture_root}/apps/mobile/ios/App/App"
printf 'import UIKit\n' > "${fixture_root}/apps/mobile/ios/App/App/Probe.swift"
assert_violation "a .swift file without a header is rejected" LIC002 \
  "apps/mobile/ios/App/App/Probe.swift: no SPDX-License-Identifier"

new_fixture
write_good_app mobile
mkdir -p "${fixture_root}/apps/mobile/ios/App/App"
printf '// SPDX-License-Identifier: AGPL-3.0-or-later\nimport UIKit\n' \
  > "${fixture_root}/apps/mobile/ios/App/App/Probe.swift"
assert_clean "a .swift file carrying the AGPL header passes"

# --- LIC001/LIC002 reach Python (#430, ADR 0026 D-5) -------------------------
#
# The asset pipeline's Blender scripts are the first Python in the tree, and
# ADR 0026 D-5 says outright that LIC001/LIC002 did not scan `.py`: a script
# under `apps/` with no header, or with a header claiming Blender's GPL, would
# have passed. One case per direction, and the comment form a Python file uses.

new_fixture
write_good_app web
mkdir -p "${fixture_root}/apps/web/tools"
printf 'import bpy\n' > "${fixture_root}/apps/web/tools/process.py"
assert_violation "a .py file without a header is rejected" LIC002 \
  "apps/web/tools/process.py: no SPDX-License-Identifier"

new_fixture
write_good_app web
mkdir -p "${fixture_root}/apps/web/tools"
printf '# SPDX-License-Identifier: GPL-3.0-or-later\nimport bpy\n' \
  > "${fixture_root}/apps/web/tools/process.py"
assert_violation "a .py file under apps/ carrying the WRONG identifier is rejected" LIC002 \
  "apps/web/tools/process.py: SPDX header is GPL-3.0-or-later"

new_fixture
write_good_package fit
printf 'print(1)\n' > "${fixture_root}/packages/fit/probe.py"
assert_violation "a .py file under packages/ without a header is rejected" LIC001 \
  "packages/fit/probe.py: no SPDX-License-Identifier"

# The shape the pipeline's scripts actually take: a shebang, then the header.
new_fixture
write_good_app web
mkdir -p "${fixture_root}/apps/web/tools"
printf '#!/usr/bin/env python3\n# SPDX-License-Identifier: AGPL-3.0-or-later\nimport bpy\n' \
  > "${fixture_root}/apps/web/tools/process.py"
assert_clean "a .py header after a shebang is accepted"

# --- LIC006: .spdx-exempt, and the ways it must not become a blanket ---------

new_fixture
write_good_app mobile
printf '<?xml version="1.0"?>\n<vector />\n' > "${fixture_root}/apps/mobile/icon.xml"
printf 'apps/mobile/icon.xml\n' > "${fixture_root}/.spdx-exempt"
assert_clean "a file named in .spdx-exempt is not required to carry a header"

# The case that says the list is an EXACT path match rather than a prefix or a
# directory. Two generated-looking files side by side, one exempt: the other
# must still fail. Without this, an entry naming a directory's first file would
# quietly cover everything beside it.
new_fixture
write_good_app mobile
printf '<?xml version="1.0"?>\n<vector />\n' > "${fixture_root}/apps/mobile/icon.xml"
printf '<?xml version="1.0"?>\n<vector />\n' > "${fixture_root}/apps/mobile/icon2.xml"
printf 'apps/mobile/icon.xml\n' > "${fixture_root}/.spdx-exempt"
assert_violation "an exemption covers only the path it names" LIC002 \
  "apps/mobile/icon2.xml: no SPDX-License-Identifier"

# #1051 reads the list once and matches a path between two newlines. An entry
# the scanned path is a PREFIX of, and one it is a SUFFIX of, both name real
# files (so LIC006 is silent) and neither may exempt it: without the trailing
# newline in that match the first would, and without the leading one the second.
new_fixture
write_good_app mobile
printf '<?xml version="1.0"?>\n<vector />\n' > "${fixture_root}/apps/mobile/icon.xml"
printf 'notes\n' > "${fixture_root}/apps/mobile/icon.xml.orig"
mkdir -p "${fixture_root}/nested/apps/mobile"
printf 'notes\n' > "${fixture_root}/nested/apps/mobile/icon.xml"
printf 'apps/mobile/icon.xml.orig\nnested/apps/mobile/icon.xml\n' > "${fixture_root}/.spdx-exempt"
assert_violation "an exemption is the whole path, not a prefix or a suffix of one" LIC002 \
  "apps/mobile/icon.xml: no SPDX-License-Identifier"

new_fixture
write_good_app mobile
printf 'apps/mobile/gone.xml\n' > "${fixture_root}/.spdx-exempt"
assert_violation "an exemption naming a file that is not there is rejected" LIC006 \
  "apps/mobile/gone.xml: no such file"

# A glob would defeat the whole mechanism in one line, so it is refused rather
# than merely unsupported -- an unsupported glob matches nothing, which reads in
# CI as a stale entry and in review as a working exemption.
new_fixture
write_good_app mobile
printf '<?xml version="1.0"?>\n<vector />\n' > "${fixture_root}/apps/mobile/icon.xml"
printf 'apps/mobile/*.xml\n' > "${fixture_root}/.spdx-exempt"
assert_violation "a glob in .spdx-exempt is rejected" LIC006 \
  "glob syntax is not accepted"

# A directory entry. `[ -e ]` accepts one, so without this branch an entry
# naming a tree passes LIC006 while exempting nothing under it -- a list that
# reads in review as a blanket and behaves as a no-op is the worst of both.
new_fixture
write_good_app mobile
mkdir -p "${fixture_root}/apps/mobile/res"
printf '<?xml version="1.0"?>\n<vector />\n' > "${fixture_root}/apps/mobile/res/icon.xml"
printf 'apps/mobile/res\n' > "${fixture_root}/.spdx-exempt"
assert_violation "a directory in .spdx-exempt is rejected" LIC006 \
  "names a directory; exempt each file"

# The exact-match case that a DIRECTORY fixture cannot make, because a directory
# entry is refused outright: two real files where one path is a prefix of the
# other. `build.gradle` and `build.gradle.kts` are the pair a Gradle project
# actually produces, so a prefix comparison would exempt the Kotlin build script
# the moment somebody exempted the Groovy one.
new_fixture
write_good_app mobile
printf 'ext {}\n' > "${fixture_root}/apps/mobile/probe.gradle"
printf 'ext {}\n' > "${fixture_root}/apps/mobile/probe.gradle.kts"
printf 'apps/mobile/probe.gradle\n' > "${fixture_root}/.spdx-exempt"
assert_violation "an exemption does not extend to a path it is a prefix of" LIC002 \
  "apps/mobile/probe.gradle.kts: no SPDX-License-Identifier"

new_fixture
write_good_app mobile
printf '/etc/passwd\n' > "${fixture_root}/.spdx-exempt"
assert_violation "an absolute path in .spdx-exempt is rejected" LIC006 \
  "entries are repository-relative paths"

new_fixture
write_good_app mobile
printf '../elsewhere/icon.xml\n' > "${fixture_root}/.spdx-exempt"
assert_violation "a path escaping the repository is rejected" LIC006 \
  "entries are repository-relative paths"

# Comments and blank lines are not paths. Until this case existed, a `#` line
# would have been reported as a missing file -- a checker whose own comment
# syntax fails the build teaches people to delete the comments.
new_fixture
write_good_app mobile
printf '<?xml version="1.0"?>\n<vector />\n' > "${fixture_root}/apps/mobile/icon.xml"
printf '# why this file is exempt\n\n   \napps/mobile/icon.xml   # trailing note\n' \
  > "${fixture_root}/.spdx-exempt"
assert_clean "comments, blank lines and trailing notes in .spdx-exempt are not paths"

# --- The Capacitor trees that `cap sync` regenerates are pruned, not exempted -
#
# All three are gitignored by Capacitor's own template, so they are absent from
# a clean clone and an entry in .spdx-exempt naming one would be a LIC006
# violation. Pruning is what keeps this checker's answer the same in CI and on
# the machine of somebody who has just run a sync -- and the copied web build is
# the one that matters, because it is a bundle full of `.js` and `.css`.

new_fixture
write_good_app mobile
mkdir -p "${fixture_root}/apps/mobile/android/app/src/main/assets/public"
printf 'console.log(1);\n' \
  > "${fixture_root}/apps/mobile/android/app/src/main/assets/public/index-abc123.js"
assert_clean "the copied web build under assets/public is not scanned"

new_fixture
write_good_app mobile
mkdir -p "${fixture_root}/apps/mobile/android/capacitor-cordova-android-plugins/src"
printf 'ext {}\n' \
  > "${fixture_root}/apps/mobile/android/capacitor-cordova-android-plugins/cordova.variables.gradle"
assert_clean "the generated Cordova plugin project is not scanned"

new_fixture
write_good_app mobile
mkdir -p "${fixture_root}/apps/mobile/android/app/src/main/res/xml"
printf '<?xml version="1.0"?>\n<widget />\n' \
  > "${fixture_root}/apps/mobile/android/app/src/main/res/xml/config.xml"
assert_clean "the generated res/xml/config.xml is not scanned"

# #1756: the iOS counterparts, which `cap sync ios` writes and Capacitor's
# `apps/mobile/ios/.gitignore` keeps out of the repository.
new_fixture
write_good_app mobile
mkdir -p "${fixture_root}/apps/mobile/ios/App/App/public/assets"
printf 'console.log(1);\n' \
  > "${fixture_root}/apps/mobile/ios/App/App/public/assets/index-abc123.js"
assert_clean "the copied web build under ios/App/App/public is not scanned"

new_fixture
write_good_app mobile
mkdir -p "${fixture_root}/apps/mobile/ios/App/App"
printf '<?xml version="1.0"?>\n<widget />\n' \
  > "${fixture_root}/apps/mobile/ios/App/App/config.xml"
assert_clean "the generated ios/App/App/config.xml is not scanned"

new_fixture
write_good_app mobile
mkdir -p "${fixture_root}/apps/mobile/ios/capacitor-cordova-ios-plugins/sources"
printf 'import UIKit\n' \
  > "${fixture_root}/apps/mobile/ios/capacitor-cordova-ios-plugins/sources/Probe.swift"
assert_clean "the generated Cordova plugin tree for iOS is not scanned"

new_fixture
write_good_app mobile
mkdir -p "${fixture_root}/apps/mobile/ios/App/Other"
printf '<?xml version="1.0"?>\n<widget />\n' \
  > "${fixture_root}/apps/mobile/ios/App/Other/config.xml"
assert_violation "a config.xml one directory across from the pruned one is scanned" LIC002 \
  "apps/mobile/ios/App/Other/config.xml: no SPDX-License-Identifier"

# --- REL001: signing key material must never be committed (#95) --------------
#
# The one rule here whose violation cannot be undone by fixing it: a pushed
# commit is permanent regardless of what a later commit deletes, and an Android
# upload key is not rotatable — Play identifies the app by the key.

new_fixture
mkdir -p "${fixture_root}/apps/mobile/android/app"
printf 'not really a keystore\n' > "${fixture_root}/apps/mobile/android/app/release.jks"
assert_violation "a committed .jks keystore is rejected" REL001 "release.jks"

new_fixture
mkdir -p "${fixture_root}/apps/mobile/android"
printf 'storePassword=hunter2\n' > "${fixture_root}/apps/mobile/android/keystore.properties"
assert_violation "a committed keystore.properties is rejected" REL001 "keystore.properties"

new_fixture
mkdir -p "${fixture_root}/apps/mobile"
printf 'binary\n' > "${fixture_root}/apps/mobile/upload.keystore"
assert_violation "a committed .keystore is rejected" REL001 "upload.keystore"

new_fixture
mkdir -p "${fixture_root}/apps/mobile"
printf 'binary\n' > "${fixture_root}/apps/mobile/service-account.p12"
assert_violation "a committed .p12 is rejected" REL001 "service-account.p12"

# iOS signing material (#1761). A provisioning profile and the distribution
# certificate are both binary DER with no banner, so only the name half can see
# them; #1778 keeps both in repository secrets.
new_fixture
mkdir -p "${fixture_root}/apps/mobile/ios/App"
printf 'binary\n' > "${fixture_root}/apps/mobile/ios/App/OnYourLeft_AppStore.mobileprovision"
assert_violation "a committed .mobileprovision is rejected" REL001 \
  "apps/mobile/ios/App/OnYourLeft_AppStore.mobileprovision"

new_fixture
mkdir -p "${fixture_root}/apps/mobile/ios"
printf 'binary\n' > "${fixture_root}/apps/mobile/ios/distribution.cer"
assert_violation "a committed .cer is rejected" REL001 "apps/mobile/ios/distribution.cer"

# An App Store Connect key is a `.p8`, which the name half deliberately does not
# list: it is a PKCS#8 PEM, and its banner names no algorithm, so it is the
# content half's `[A-Z ]*` matching nothing that catches it. The banner is
# assembled at run time from two pieces, so this file gains no PRIVATE KEY block
# of its own for the content half's self-exemption to have to cover.
new_fixture
mkdir -p "${fixture_root}/apps/mobile/ios"
printf -- '-----BEGIN %s-----\nAAAA\n-----END %s-----\n' 'PRIVATE KEY' 'PRIVATE KEY' \
  > "${fixture_root}/apps/mobile/ios/AuthKey_TESTKEY000.p8"
assert_violation "a committed App Store Connect .p8 key is caught by its content" REL001 \
  "apps/mobile/ios/AuthKey_TESTKEY000.p8: contains a PRIVATE KEY block"

# The case a name rule cannot catch: a private key pasted into a file whose name
# says nothing. This is why REL001 has a content half as well as a name half.
new_fixture
mkdir -p "${fixture_root}/apps/mobile"
printf 'signing:\n  pem: |\n    -----BEGIN RSA PRIVATE KEY-----\n    AAAA\n    -----END RSA PRIVATE KEY-----\n' \
  > "${fixture_root}/apps/mobile/config.yml"
assert_violation "a PRIVATE KEY block in an innocently-named file is rejected" REL001 \
  "config.yml"

# And the false positive that would make the rule unusable: ordinary files whose
# names merely resemble the pattern, and a PUBLIC key, which is not a secret.
new_fixture
mkdir -p "${fixture_root}/packages/domain/src"
printf '// SPDX-License-Identifier: Apache-2.0\nexport const monkey = 1;\n' \
  > "${fixture_root}/packages/domain/src/monkey.ts"
printf '# Apache\n' > "${fixture_root}/packages/domain/LICENSE"
printf '{"license":"Apache-2.0"}\n' > "${fixture_root}/packages/domain/package.json"
printf -- '-----BEGIN PUBLIC KEY-----\nAAAA\n-----END PUBLIC KEY-----\n' \
  > "${fixture_root}/packages/domain/device.pub"
assert_clean "a public key and a file named monkey.ts are not key material"

# --- REL003: no hosted-setup secret path is tracked (#3724, #3738) -----------
#
# The paths a hosted instance's setup writes secrets to. The rule reads
# scripts/hosted-secret-paths.txt, and so does this section: every line's two
# samples are tracked in fixture repositories -- as written, in upper case, and
# as a `.bak` and a `~` backup -- so a path added to the list is proved without
# anybody remembering to add a case. Files are added with `git add -f`, because
# that is the act the rule exists for: .gitignore keeps an ordinary `git add`
# out, and the rule is what still holds after a force. The rule reads
# `git ls-files`, so a fixture needs an index, not a commit.
#
# One fixture per KIND of sample rather than per sample, and the checker run
# once over each: each sample is asserted by its own line of output, so a
# missing one is still a failure of its own, at a fraction of the runs.
SECRET_LIST="${SCRIPT_DIR}/hosted-secret-paths.txt"
SECRET_LIB="${SCRIPT_DIR}/hosted-secret-paths.sh"
SECRET_PATHS="${SCRIPT_DIR}/check-secret-paths.sh"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

# secret_entries: "glob sample second" per line of the shared list.
secret_entries() {
  grep -v -e '^[[:space:]]*#' -e '^[[:space:]]*$' "${SECRET_LIST}"
}
# refusing_entries / allowing_entries: the lines without and with a leading `!`.
refusing_entries() { secret_entries | grep -v '^!'; }
allowing_entries() { secret_entries | grep '^!'; }

ok() {
  pass=$((pass + 1))
  printf 'ok   %s\n' "$1"
}
not_ok() {
  fail=$((fail + 1))
  printf 'FAIL %s\n%s' "$1" "${2:+     $2
}"
}

# track_in_fixture <path>...: write each file and force-add it to the fixture,
# making the fixture a repository first if it is not one yet.
track_in_fixture() {
  local path
  [ -e "${fixture_root}/.git" ] || git -C "${fixture_root}" init -q
  for path in "$@"; do
    mkdir -p "${fixture_root}/$(dirname "${path}")"
    printf 'placeholder, not a secret\n' > "${fixture_root}/${path}"
    git -C "${fixture_root}" add -f -- "${path}"
  done
}

upper() { printf '%s' "$1" | tr '[:lower:]' '[:upper:]'; }

# rel003_reported <output> <path>: whether a REL003 line opens with the path.
# A prefix match, not a substring: `.env.example: tracked` is a substring of
# `apps/x/.env.example: tracked`.
rel003_reported() {
  local line
  while IFS= read -r line; do
    case "${line}" in "REL003: $2: tracked"*) return 0 ;; esac
  done <<< "$1"
  return 1
}

# expect_refused <label> <path>... / expect_allowed: run the checker once over
# the current fixture and assert each path's own REL003 line, or its absence.
# Both read the output of the last `run_fixture`.
fixture_out=""
run_fixture() {
  fixture_out="$(bash "${CHECKER}" "${fixture_root}" 2>&1)"
  cleanup_fixture
}
expect_refused() {
  local label="$1" path
  shift
  for path in "$@"; do
    if rel003_reported "${fixture_out}" "${path}"; then
      ok "REL003 refuses ${label} ${path}"
    else
      not_ok "REL003 refuses ${label} ${path}" "no REL003 line for it in:
${fixture_out}"
    fi
  done
}
expect_allowed() {
  local label="$1" path
  shift
  for path in "$@"; do
    if rel003_reported "${fixture_out}" "${path}"; then
      not_ok "REL003 allows ${label} ${path}" "${fixture_out}"
    else
      ok "REL003 allows ${label} ${path}"
    fi
  done
}

# The list cannot be emptied or thinned without a case going red here: the
# loops below pass vacuously over an empty list, so pin the paths #3724 and
# #3738 name.
listed_globs="$(secret_entries | awk '{print $1}')"
for required in '.mcp.json' '**/.cursor/mcp.json' '**/.vscode/mcp.json' '.claude.json' \
  '*.pem' '*.ppk' 'id_rsa*' 'id_dsa*' 'id_ecdsa*' 'id_ed25519*' '*_ed25519' \
  '*.env' '.env.*' 'apps*/instance*/deploy*/*/secrets*' '.deployed*' \
  'instance-secret-key' 'setup-code' 'metrics-token' 'smtp-password' 'discord-bot-token' \
  'application-key' \
  'restic-password*' '.restic-password*' 'restic_password*' 'rclone.conf' \
  '.b2_account_info' 'b2_account_info' '*.tfstate*' '*.tfvars' '*.tfvars.json' \
  '.dev.vars' '.netrc'; do
  if grep -qxF -- "${required}" <<< "${listed_globs}"; then
    ok "hosted-secret-paths.txt names ${required}"
  else
    not_ok "hosted-secret-paths.txt names ${required}"
  fi
done

# The allow-list is EXACTLY these (#3738 criterion 3). `!*.example` let
# `id_rsa.example` through, and one more `!` line is how that comes back.
# #3805 added the one directory the deploy prefix `secrets*` must not refuse.
expected_allowing="$(printf '%s\n' '!apps*/instance*/deploy*/*/secrets-docs/' \
  '!*.env.example' '!.mcp.json.example' \
  '!restic-password*.example' '!*.tfstate*.example' '!id_*.pub')"
if [ "$(allowing_entries | awk '{print $1}')" = "${expected_allowing}" ]; then
  ok "hosted-secret-paths.txt re-allows exactly secrets-docs/, the templates and id_*.pub"
else
  not_ok "hosted-secret-paths.txt re-allows exactly secrets-docs/, the templates and id_*.pub" \
    "got: $(allowing_entries | awk '{print $1}' | tr '\n' ' ')"
fi

# No glob twice: #3726 adds to this list too, and whichever change merges
# second must take its duplicate out rather than keep both.
duplicates="$(printf '%s\n' "${listed_globs}" | sort | uniq -d)"
if [ -z "${duplicates}" ]; then
  ok "hosted-secret-paths.txt names no glob twice"
else
  not_ok "hosted-secret-paths.txt names no glob twice" "twice: ${duplicates}"
fi

# A `*` in the last part of an anchored glob stops at `/` (#3805), which loses
# nothing only while that last part ends in `*` (a directory it matches is
# refused first) or follows `**/` (which crosses directories still). A glob
# such as `apps/instance/deploy/*/x*.key` would lose `vps/xa/b.key`.
while read -r glob _; do
  glob="${glob#!}"
  case "${glob%/}" in '**/'*) continue ;; */*) ;; *) continue ;; esac
  last="${glob%/}"
  last="${last##*/}"
  case "${last}" in *'*'*) ;; *) continue ;; esac
  case "${glob%/}" in
    *'*' | *'/**/'"${last}") ok "hosted-secret-paths.txt: ${glob} loses nothing to the last part's stop at /" ;;
    *) not_ok "hosted-secret-paths.txt: ${glob} loses nothing to the last part's stop at /" \
      "a * in its last part neither ends it nor follows **/" ;;
  esac
done < <(secret_entries)

# Every line has two samples, the second in another directory, and for a glob
# not anchored at the root, at another depth: a rule matched against the whole
# path instead of the name (root-only) passes one sample and not both.
while read -r glob sample second extra; do
  depth_one="${sample//[!\/]/}"
  depth_two="${second//[!\/]/}"
  # Anchored at the root: a `/` with something after it, and no `**/` before.
  anchored=0
  case "${glob#!}" in '**/'*) ;; *?/?*) anchored=1 ;; esac
  if [ -z "${second}" ] || [ -n "${extra}" ]; then
    not_ok "hosted-secret-paths.txt gives ${glob} two samples" "got: ${sample} ${second} ${extra}"
  elif [ "$(dirname "${sample}")" = "$(dirname "${second}")" ]; then
    not_ok "hosted-secret-paths.txt gives ${glob} samples in two directories"
  elif [ "${anchored}" -eq 0 ] && [ "${depth_one}" = "${depth_two}" ]; then
    not_ok "hosted-secret-paths.txt gives ${glob} samples at two depths"
  else
    ok "hosted-secret-paths.txt gives ${glob} two samples, ${sample} and ${second}"
  fi
done < <(secret_entries)

# Every sample of a refusing line is refused, and every sample of a `!` line is
# allowed: as written, at its second depth, and in upper case (#3738 criterion
# 2: `nocasematch`). A case-insensitive file system opens `.MCP.JSON` as
# `.mcp.json`. Separate fixtures, because on one the two names are one file.
refusing_samples=()
refusing_seconds=()
allowing_samples=()
allowing_seconds=()
while read -r _ sample second; do
  refusing_samples+=("${sample}")
  refusing_seconds+=("${second}")
done < <(refusing_entries)
while read -r _ sample second; do
  allowing_samples+=("${sample}")
  allowing_seconds+=("${second}")
done < <(allowing_entries)

new_fixture
track_in_fixture "${refusing_samples[@]}" "${allowing_samples[@]}"
run_fixture
expect_refused "a tracked" "${refusing_samples[@]}"
expect_allowed "a tracked" "${allowing_samples[@]}"

new_fixture
track_in_fixture "${refusing_seconds[@]}" "${allowing_seconds[@]}"
run_fixture
expect_refused "at another depth" "${refusing_seconds[@]}"
expect_allowed "at another depth" "${allowing_seconds[@]}"

upper_refusing=()
upper_allowing=()
for sample in "${refusing_samples[@]}" "${refusing_seconds[@]}"; do
  upper_refusing+=("$(upper "${sample}")")
done
for sample in "${allowing_samples[@]}" "${allowing_seconds[@]}"; do
  upper_allowing+=("$(upper "${sample}")")
done
new_fixture
track_in_fixture "${upper_refusing[@]}" "${upper_allowing[@]}"
run_fixture
expect_refused "in upper case" "${upper_refusing[@]}"
expect_allowed "in upper case" "${upper_allowing[@]}"

# A backup of a refused name is refused (#3738 criterion 4).
backups=()
for sample in "${refusing_samples[@]}"; do backups+=("${sample}.bak"); done
for sample in "${refusing_seconds[@]}"; do backups+=("${sample}~"); done
new_fixture
track_in_fixture "${backups[@]}"
run_fixture
expect_refused "a backup" "${backups[@]}"

# An editor's or merge tool's copy of a refused name is refused as well (the
# #3758 security review): it holds the file's content, and `git add -A` while
# the file is open stages vim's swap file with no force needed. Every sample as
# vim's `.name.swp`, `.name.swo` and `.name.swn`, Emacs's `#name#`, a merge
# tool's `.orig`, nano's `.save`, `.old`, a rejected hunk's `.rej`, `.tmp`, and
# a backup of a backup (`.bak~`), which unwraps twice (#3761 added four). #3780
# added `.backup`, a file manager's ` copy`, logrotate's `.1`, `-old`, the
# numbered `.~1~` of `cp --backup=numbered`, and vim's undo file `.name.un~`.
# `sample_copy <sample> <prefix> <suffix>`: the sample's name wrapped, in the
# sample's own directory.
sample_copy() {
  local dir="" name="${1##*/}"
  case "$1" in */*) dir="${1%/*}/" ;; esac
  printf '%s%s%s%s' "${dir}" "$2" "${name}" "$3"
}
editor_copies=()
for sample in "${refusing_samples[@]}"; do
  editor_copies+=("$(sample_copy "${sample}" . .swp)" "$(sample_copy "${sample}" '#' '#')" \
    "${sample}.orig" "${sample}.old" "${sample}.tmp" "${sample}.backup" "${sample} copy" \
    "${sample}.1")
done
for sample in "${refusing_seconds[@]}"; do
  editor_copies+=("$(sample_copy "${sample}" . .swo)" "$(sample_copy "${sample}" . .swn)" \
    "${sample}.save" "${sample}.bak~" "${sample}.rej" "${sample}-old" "${sample}.~1~" \
    "$(sample_copy "${sample}" . .un~)")
done
new_fixture
track_in_fixture "${editor_copies[@]}"
run_fixture
expect_refused "an editor copy" "${editor_copies[@]}"

# The copies that need the unwrapping itself, not a glob that happens to match
# the copy's own name: vim's swap file for `id_rsa` is `.id_rsa.swp`, which
# `id_rsa*` does not match until the leading `.` is off; the same in upper
# case, which `nocasematch` must reach in the unwrapping too.
# #3780: vim's undo file, which needs the leading `.` off too; a numbered copy,
# and one whose stem holds a `.N` of its own, which must not be read as `.N`
# with `pem.~1~` for its number.
named_copies=(deploy/.id_rsa.swp deploy/.id_ed25519.swo '#.mcp.json#' 'deploy/#id_rsa#'
  .mcp.json.swp .mcp.json.bak~ deploy/server.pem.orig deploy/rclone.conf.save
  deploy/.id_rsa.un~ 'deploy/.mcp.json.~2~' 'deploy/id.2.pem.~1~' deploy/rclone.conf.3
  'deploy/.netrc copy' deploy/rclone.conf-old deploy/rclone.conf.backup)
new_fixture
track_in_fixture "${named_copies[@]}"
run_fixture
expect_refused "an editor copy" "${named_copies[@]}"
# Any number of digits, in REL003; `.gitignore` ignores one (`*.[0-9]`), and
# `*~` every `.~N~`, so these are not among the `.gitignore` cases below.
numbered_copies=(deploy/rclone.conf.12 'deploy/server.pem.~123~'
  apps/instance/deploy/vps/secrets.10/instance-secret-key)
new_fixture
track_in_fixture "${numbered_copies[@]}"
run_fixture
expect_refused "a numbered copy:" "${numbered_copies[@]}"
new_fixture
track_in_fixture DEPLOY/.ID_RSA.SWP DEPLOY/SERVER.PEM.BAK '#.MCP.JSON#' RCLONE.CONF.ORIG \
  DEPLOY/RCLONE.CONF.BACKUP 'DEPLOY/.NETRC COPY' DEPLOY/.ID_RSA.UN~ DEPLOY/RCLONE.CONF-OLD
run_fixture
expect_refused "an editor copy in upper case" DEPLOY/.ID_RSA.SWP DEPLOY/SERVER.PEM.BAK \
  '#.MCP.JSON#' RCLONE.CONF.ORIG DEPLOY/RCLONE.CONF.BACKUP 'DEPLOY/.NETRC COPY' \
  DEPLOY/.ID_RSA.UN~ DEPLOY/RCLONE.CONF-OLD
# And not a copy of a name the list does not refuse.
ordinary_copies=(notes.md.orig .notes.md.swp '#notes.md#' notes.md.save docs/.readme.swo
  notes.md.backup 'notes.md copy' notes.md.1 readme-old 'notes.md.~1~' docs/.readme.un~
  notes.md.12 'v1.2.pem-notes.~1~')
new_fixture
track_in_fixture "${ordinary_copies[@]}"
run_fixture
expect_allowed "an editor copy of an ordinary name" "${ordinary_copies[@]}"

# The `.example` exemption is an allow-list now, not a suffix (#3738 criterion
# 3). A key name with `.example` on it is a key; anything under a deploy's
# `secrets/` is refused whatever its name, even one the allow-list names; and a
# directory named like a template exempts nothing under it -- the exemption is
# read from the file's own name, not from anywhere in its path.
new_fixture
track_in_fixture deploy/id_rsa.example \
  apps/instance/deploy/vps/secrets/key.example \
  apps/instance/deploy/vps/secrets/instance.env.example \
  apps/instance/deploy/vps/secrets/id_ed25519.pub \
  deploy/instance.env.example/server.pem \
  .mcp.json.example/.netrc
run_fixture
expect_refused "a template that is not on the allow-list:" deploy/id_rsa.example
expect_refused "under secrets/, even an allowed name:" \
  apps/instance/deploy/vps/secrets/key.example \
  apps/instance/deploy/vps/secrets/instance.env.example \
  apps/instance/deploy/vps/secrets/id_ed25519.pub
expect_refused "below a directory named like a template:" \
  deploy/instance.env.example/server.pem .mcp.json.example/.netrc

# No `!` line re-allows anything below a directory a refusing directory glob
# matched, any directory glob and not only `secrets/` (the #3758 security
# review): git cannot re-include a file below an ignored directory, so
# `caddy_data/x.env.example` is ignored there and must be refused here.
below_ignored_dir=(caddy_data/x.env.example ops/caddy_data/id_foo.pub
  caddy_config/.mcp.json.example apps/instance/deploy/vps/caddy_config/restic-password.example)
# And no `!` line re-allows a key name (#3738 criterion 3): `!*.env.example`
# and `!*.tfstate*.example` match `id_rsa.env.example` too.
key_templates=(id_rsa.env.example deploy/id_dsa.env.example ops/id_ecdsa.tfstate.example
  id_ed25519.env.example deploy/id_rsa_backup.tfstate.example)
new_fixture
track_in_fixture "${below_ignored_dir[@]}" "${key_templates[@]}"
run_fixture
expect_refused "below an ignored directory, even an allowed name:" "${below_ignored_dir[@]}"
expect_refused "a key name with a template's suffix:" "${key_templates[@]}"

# A listed NAME used as a directory (#3761): `.gitignore` ignores a directory a
# glob with no trailing `/` matches, and everything under it, so the rule
# refuses it too. Each directory is decided as a directory, shallowest first;
# below one that is refused, no `!` line re-allows even a template name. And a
# copied directory (`secrets.bak/`, `caddy_data~/`) is a copy like a file's.
name_as_dir=(id_rsa_keys/notes.txt .env.local/x.txt deploy/id_ed25519_old/readme.md
  certs/server.pem/notes.txt ops/.netrc/config backup/rclone.conf/remote.txt
  id_rsa_keys/instance.env.example apps/web/.cursor/mcp.json/notes.txt
  apps/instance/deploy/vps/.deployed/log.txt)
copied_dirs=(apps/instance/deploy/vps/secrets.bak/instance-secret-key
  apps/instance/deploy/home/secrets~/b2/application-key ops/caddy_data.old/caddy/account.json
  caddy_config.orig/autosave.json deploy/server.pem.tmp/notes.txt
  apps/instance/deploy/vps/secrets.backup/instance-secret-key
  apps/instance/deploy/vps/secrets-old/instance-secret-key
  'apps/instance/deploy/vps/secrets copy/instance-secret-key'
  apps/instance/deploy/vps/secrets.1/instance-secret-key)
new_fixture
track_in_fixture "${name_as_dir[@]}" "${copied_dirs[@]}"
run_fixture
expect_refused "below a directory a name glob matches:" "${name_as_dir[@]}"
expect_refused "below a copied directory:" "${copied_dirs[@]}"
# Not a directory that merely contains a listed name, nor one a `!` line
# re-allows as a directory (`.gitignore` re-includes `id_rsa.pub/` too).
dir_near_misses=(my_id_rsa/notes.md .envrc.d/notes.md docs/env/readme.md
  apps/instance/deploy/vps/secrets-docs/readme.md id_rsa.pub/readme.md)
new_fixture
track_in_fixture "${dir_near_misses[@]}"
run_fixture
expect_allowed "below a directory that is not refused:" "${dir_near_misses[@]}"

# Under a deploy, a secret name is refused BY PREFIX (#3805): any file or
# directory whose name starts with `secrets` or `.deployed`. Two rounds of copy
# suffixes kept missing names (an archive, `secrets copy 2/`, `secrets (copy)/`),
# so the list stopped naming them. The one name meant to be committed,
# `secrets-docs/`, is re-allowed by a `!` line, as a directory only; a file of
# that name, and anything under it the list refuses by its own name, is not.
deploy_prefix=(apps/instance/deploy/vps/secrets.tar.gz apps/instance/deploy/home/secrets.zip
  apps/instance/deploy/vps/secrets apps/instance/deploy/vps/.deployed-2026-12-05
  'apps/instance/deploy/vps/secrets copy 2/instance-secret-key'
  'apps/instance/deploy/vps/secrets (copy)/instance-secret-key'
  'apps/instance/deploy/home/secrets - Copy/b2/application-key'
  apps/instance/deploy/vps/secrets_old/instance-secret-key
  apps/instance/deploy/home/secrets-backup/b2/application-key
  apps/instance/deploy/vps/secrets-docs/server.pem)
# Not a name that only holds `secrets` somewhere else in it, nor one outside a
# deploy's own directory, nor a template under `secrets-docs/`.
deploy_prefix_near_misses=(apps/instance/deploy/vps/rotate-secrets.sh
  apps/instance/deploy/vps/my.secrets apps/instance/deploy/secrets.md docs/secrets.md
  apps/instance/src/secrets.ts apps/instance/deploy/vps/deployed.txt
  apps/instance/deploy/home/secrets-docs/instance.env.example apps/instance/src/setup/setup-code.ts
  apps/instance/src/setup/setup-code.test.ts)
new_fixture
track_in_fixture "${deploy_prefix[@]}" "${deploy_prefix_near_misses[@]}"
run_fixture
expect_refused "a deploy name that starts with a secret name:" "${deploy_prefix[@]}"
expect_allowed "a deploy name that does not start with a secret name:" \
  "${deploy_prefix_near_misses[@]}"
# A FILE named `secrets-docs`: the `!` line is a directory glob, so it does not
# re-allow it. On its own fixture: the path above is a directory.
deploy_prefix_file=(apps/instance/deploy/vps/secrets-docs)
new_fixture
track_in_fixture "${deploy_prefix_file[@]}"
run_fixture
expect_refused "a file named like the re-allowed directory:" "${deploy_prefix_file[@]}"

# A copy of a directory ABOVE a deploy's secrets (#3805 review): `deploy copy/`,
# `deploy-old/`, `instance.1/`, `apps copy/`. The deploy's lines are prefixes
# at every level, `apps*/instance*/deploy*/`, so what such a copy holds is
# refused by REL003 and the hooks and ignored by `.gitignore`, as the directory
# lines `* copy`, `*-old` and `*.[0-9]` ignored it before they became files-only
# outside the deploy tree. The matcher's unwrapping did not reach these: it
# unwraps a copy of a REFUSED name, and `deploy` is not one.
copied_parents=('apps/instance/deploy copy/vps/secrets/instance-secret-key'
  apps/instance/deploy-old/home/secrets/b2/application-key
  apps/instance.1/deploy/vps/.deployed
  'apps copy/instance/deploy/vps/secrets/x'
  apps/instance-old/deploy/home/secrets/b2/application-key
  apps.1/instance/deploy/vps/.deployed
  'apps/instance/deploy - Copy/vps/known_hosts' apps-old/instance/deploy/vps/ssh/ssh_config
  apps/instance.2/deploy/vps/deploy_ed25519.pub 'apps/instance/deploy (copy)/home/secrets.tar.gz')
new_fixture
track_in_fixture "${copied_parents[@]}"
run_fixture
expect_refused "below a copy of a directory above the secret:" "${copied_parents[@]}"

# Every deploy-anchored secret path with each of `apps`, `instance` and the
# deploy directory in turn given each copy ending a file manager, a person or
# logrotate gives it: refused, and ignored. One line each, not one per path.
copy_endings=(' copy' ' copy 2' ' - Copy' ' (copy)' '-old' '_old' '.old' '.1' '.10' '.bak' '~'
  '.backup' '-backup')
copy_parent_corpus=()
for secret in vps/secrets/instance-secret-key home/secrets/b2/application-key vps/.deployed \
  vps/known_hosts vps/ssh_config vps/deploy_ed25519.pub; do
  for ending in "${copy_endings[@]}"; do
    copy_parent_corpus+=("apps${ending}/instance/deploy/${secret}"
      "apps/instance${ending}/deploy/${secret}" "apps/instance/deploy${ending}/${secret}")
  done
done
new_fixture
track_in_fixture "${copy_parent_corpus[@]}"
run_fixture
corpus_unrefused=""
for path in "${copy_parent_corpus[@]}"; do
  rel003_reported "${fixture_out}" "${path}" || corpus_unrefused="${corpus_unrefused}${path}; "
done
if [ -z "${corpus_unrefused}" ]; then
  ok "REL003 refuses all ${#copy_parent_corpus[@]} secret paths under a copy of apps, instance or deploy"
else
  not_ok "REL003 refuses all ${#copy_parent_corpus[@]} secret paths under a copy of apps, instance or deploy" \
    "not refused: ${corpus_unrefused}"
fi
corpus_unignored=""
for path in "${copy_parent_corpus[@]}"; do
  git -C "${REPO_ROOT}" check-ignore -q --no-index -- "${path}" ||
    corpus_unignored="${corpus_unignored}${path}; "
done
if [ -z "${corpus_unignored}" ]; then
  ok ".gitignore ignores all ${#copy_parent_corpus[@]} secret paths under a copy of apps, instance or deploy"
else
  not_ok ".gitignore ignores all ${#copy_parent_corpus[@]} secret paths under a copy of apps, instance or deploy" \
    "not ignored: ${corpus_unignored}"
fi

# A copy of a deploy directory MOVED out of the deploy tree under a copy's
# name (#3805, second review): `ops/vps.1/`, `deploy-old/` at the root,
# `apps/instance/vps-old/`. `.gitignore` no longer ignores a copy-named
# directory outside the deploy tree, so the files a deploy's `secrets/` holds,
# its `.deployed`, its SSH client files and its key `deploy_ed25519.pub` are
# refused and ignored by their own names at any depth, and a copy of one of
# those names is a copy like any other.
moved_copies=(apps/instance/vps-old/secrets/instance-secret-key
  deploy-old/vps/secrets/instance-secret-key ops/vps.1/.deployed
  'backup/home copy/secrets/b2/application-key' 'apps/deploy copy/vps/known_hosts'
  ops/secrets/instance-secret-key.1 'ops/secrets/setup-code copy' backup/metrics-token.bak
  ops/vps.1/deploy_ed25519.pub 'backup/deploy_ed25519.pub copy' ops/deploy_ed25519.pub.1
  apps/instance/deploy/vps/secrets-docs/instance-secret-key)
new_fixture
track_in_fixture "${moved_copies[@]}"
run_fixture
expect_refused "a deploy secret moved out of the deploy tree:" "${moved_copies[@]}"

# The same shape as one case each: every deploy secret file under a copy of
# `vps`, `home`, `deploy` or `instance`, made with each copy ending, and put
# at the root, under `ops/`, `backup/` or `apps/instance/`.
moved_corpus=()
for secret in secrets/instance-secret-key secrets/b2/application-key secrets/discord-bot-token \
  secrets/setup-code secrets/metrics-token secrets/smtp-password .deployed known_hosts ssh/ssh_config \
  deploy_ed25519.pub; do
  for place in '' ops/ backup/ apps/instance/; do
    for ending in ' copy' '-old' '.1' ' - Copy'; do
      moved_corpus+=("${place}vps${ending}/${secret}" "${place}home${ending}/${secret}"
        "${place}deploy${ending}/vps/${secret}" "${place}instance${ending}/deploy/vps/${secret}")
    done
  done
done
new_fixture
track_in_fixture "${moved_corpus[@]}"
run_fixture
corpus_unrefused=""
for path in "${moved_corpus[@]}"; do
  rel003_reported "${fixture_out}" "${path}" || corpus_unrefused="${corpus_unrefused}${path}; "
done
if [ -z "${corpus_unrefused}" ]; then
  ok "REL003 refuses all ${#moved_corpus[@]} deploy secrets in a copy moved out of the deploy tree"
else
  not_ok "REL003 refuses all ${#moved_corpus[@]} deploy secrets in a copy moved out of the deploy tree" \
    "not refused: ${corpus_unrefused}"
fi
corpus_unignored=""
for path in "${moved_corpus[@]}"; do
  git -C "${REPO_ROOT}" check-ignore -q --no-index -- "${path}" ||
    corpus_unignored="${corpus_unignored}${path}; "
done
if [ -z "${corpus_unignored}" ]; then
  ok ".gitignore ignores all ${#moved_corpus[@]} deploy secrets in a copy moved out of the deploy tree"
else
  not_ok ".gitignore ignores all ${#moved_corpus[@]} deploy secrets in a copy moved out of the deploy tree" \
    "not ignored: ${corpus_unignored}"
fi

# A path more than 32 directories deep is refused without being matched
# (#3805): matching one takes time that grows with a power of its depth, and a
# pull request of such paths would hold the range check and a contributor's
# pre-push hook for hours. Exactly 32 is matched as usual; 33 is refused,
# though it holds no secret.
deep_path() {
  local n="$1" out="$2"
  while [ "${n}" -gt 0 ]; do
    out="${out}/d"
    n=$((n - 1))
  done
  printf '%s' "${out}/readme.md"
}
depth_edge="$(deep_path 31 notes)"
depth_over="$(deep_path 32 docs)"
depth_attack="$(deep_path 37 apps/instance/deploy/v/secrets-docs)"
new_fixture
track_in_fixture "${depth_edge}" "${depth_over}" "${depth_attack}"
run_fixture
expect_allowed "a path exactly 32 directories deep:" "${depth_edge}"
for edge in "${depth_over}" "${depth_attack}"; do
  if grep -qF -- "REL003: ${edge}: tracked, and it matches the hosted-secret path \`more than 32 directories deep" \
    <<< "${fixture_out}"; then
    ok "REL003 refuses a path deeper than 32 directories by the bound: ${edge%%/*}/"
  else
    not_ok "REL003 refuses a path deeper than 32 directories by the bound: ${edge%%/*}/" "${fixture_out}"
  fi
done

# And a path longer than 4096 characters, git's own PATH_MAX (#3805): the depth
# bound alone does not bound the time, because a hand-built tree can hold names
# of any length. Exactly 4096 is matched as usual; 4097 is refused, though it
# holds no secret. In the index only (`--cacheinfo`): no file system holds a
# name this long, and REL003 reads `git ls-files`.
long_path() {
  local length="$1" out="$2" name=""
  while [ $((${#out} + 202)) -lt "${length}" ]; do
    out="${out}/$(printf 'a%.0s' $(seq 200))"
  done
  while [ $((${#out} + 1 + ${#name})) -lt "${length}" ]; do
    name="${name}b"
  done
  printf '%s' "${out}/${name}"
}
length_edge="$(long_path 4096 notes)"
length_over="$(long_path 4097 docs)"
new_fixture
git -C "${fixture_root}" init -q
length_blob="$(printf 'placeholder, not a secret\n' | git -C "${fixture_root}" hash-object -w --stdin)"
for path in "${length_edge}" "${length_over}"; do
  git -C "${fixture_root}" update-index --add --cacheinfo "100644,${length_blob},${path}"
done
run_fixture
if [ "${#length_edge}" -eq 4096 ] && [ "${#length_over}" -eq 4097 ]; then
  ok "the length bound's fixtures are 4096 and 4097 characters long"
else
  not_ok "the length bound's fixtures are 4096 and 4097 characters long" \
    "got ${#length_edge} and ${#length_over}"
fi
expect_allowed "a path exactly 4096 characters long:" "${length_edge}"
if grep -qF -- "REL003: ${length_over}: tracked, and it matches the hosted-secret path \`longer than 4096 characters" \
  <<< "${fixture_out}"; then
  ok "REL003 refuses a path longer than 4096 characters by the bound"
else
  not_ok "REL003 refuses a path longer than 4096 characters by the bound" "$(head -c 2000 <<< "${fixture_out}")"
fi

# The unwrapping has a bound and checks each form once (#3761). Every form is a
# piece of the name, but vim's swap file strips a `.` as well as `.swp`, so a
# name of many dots and many `.swp`s used to unwrap to 2^n forms and run for
# hours. Three dots and fifteen `.swp`s: 58 distinct forms, under the bound, so
# the deepest (`...server.pem`) is reached and refused by `*.pem` itself, not
# by the bound. Thirty of each: hundreds of distinct forms, so the name is
# refused by the bound, at once, though it is no copy of a secret.
many_swp() {
  local n="$1" out=""
  while [ "${n}" -gt 0 ]; do
    out="${out}.swp"
    n=$((n - 1))
  done
  printf '%s' "${out}"
}
nested_pem="deploy/...server.pem$(many_swp 15)"
nested_bound="notes/..............................readme$(many_swp 30)"
new_fixture
track_in_fixture "${nested_pem}" "${nested_bound}"
run_fixture
if grep -qF -- "REL003: ${nested_pem}: tracked, and it matches the hosted-secret path \`*.pem\`" \
  <<< "${fixture_out}"; then
  ok "REL003 unwraps a deeply nested swap file once per form, down to *.pem"
else
  not_ok "REL003 unwraps a deeply nested swap file once per form, down to *.pem" "${fixture_out}"
fi
if grep -qF -- "REL003: ${nested_bound}: tracked, and it matches the hosted-secret path \`more than 64 editor or backup copy forms" \
  <<< "${fixture_out}"; then
  ok "REL003 refuses a name with more copy forms than the bound"
else
  not_ok "REL003 refuses a name with more copy forms than the bound" "${fixture_out}"
fi

# The bound's edge (#3780): a name with exactly 64 forms is unwrapped to its
# last and decided there; one with 65 is refused by the bound. Each `~` taken
# off is one more form, so a name with n of them has n + 1. A bound read as
# "more than 64 forms" past the 65th (`-gt`) passes the plain 65-form name.
many_tilde() {
  local n="$1" out=""
  while [ "${n}" -gt 0 ]; do
    out="${out}~"
    n=$((n - 1))
  done
  printf '%s' "${out}"
}
bound_note="matches the hosted-secret path \`more than 64 editor or backup copy forms"
edge_secret="deploy/server.pem$(many_tilde 63)"
edge_secret_over="ops/server.pem$(many_tilde 64)"
edge_plain="notes/readme$(many_tilde 63)"
edge_plain_over="docs/readme$(many_tilde 64)"
new_fixture
track_in_fixture "${edge_secret}" "${edge_secret_over}" "${edge_plain}" "${edge_plain_over}"
run_fixture
if grep -qF -- "REL003: ${edge_secret}: tracked, and it matches the hosted-secret path \`*.pem\`" \
  <<< "${fixture_out}"; then
  ok "REL003 decides a name with exactly 64 copy forms by its last form, *.pem"
else
  not_ok "REL003 decides a name with exactly 64 copy forms by its last form, *.pem" "${fixture_out}"
fi
for edge in "${edge_secret_over}" "${edge_plain_over}"; do
  if grep -qF -- "REL003: ${edge}: tracked, and it ${bound_note}" <<< "${fixture_out}"; then
    ok "REL003 refuses a name with 65 copy forms by the bound: ${edge%%/*}/"
  else
    not_ok "REL003 refuses a name with 65 copy forms by the bound: ${edge%%/*}/" "${fixture_out}"
  fi
done
expect_allowed "a name with exactly 64 copy forms of an ordinary name:" "${edge_plain}"

# A directory glob matches a directory only (#3780), as in `.gitignore`: a FILE
# named `secrets` in a deploy, or `caddy_data`, is not what `secrets/` and
# `caddy_data/` refuse. At any depth (`dirtail`) here; the anchored kind
# (`dir`) is `!apps*/instance*/deploy*/*/secrets-docs/`, which re-allows the
# directory and not a file of that name (#3805, in `deploy_prefix` above).
dir_globs_as_files=(ops/caddy_data caddy_config)
new_fixture
track_in_fixture "${dir_globs_as_files[@]}"
run_fixture
expect_allowed "a file named like a directory glob:" "${dir_globs_as_files[@]}"

# `.mcp.json` at the root and deep, side by side in one repository: the pair the
# review asked for, so a rule that only reads one of them fails here by name.
new_fixture
track_in_fixture .mcp.json apps/instance/deploy/vps/.mcp.json
assert_violation_all "REL003 refuses .mcp.json at the root" REL003 ".mcp.json: tracked" "matches the hosted-secret path \`.mcp.json\`"
new_fixture
track_in_fixture .mcp.json apps/instance/deploy/vps/.mcp.json
assert_violation "REL003 refuses .mcp.json deep in the same repository" REL003 \
  "apps/instance/deploy/vps/.mcp.json: tracked"

# The same samples against the repository's real .gitignore, so an ordinary
# `git add` never gets as far as the rule. `--no-index` so a path that happens
# to be tracked here would not hide a missing ignore line. Upper case is not
# asked: git ignores by case only where core.ignorecase is on, which is the
# file system's call, and REL003 and the hooks refuse it either way.
check_ignored() {
  if git -C "${REPO_ROOT}" check-ignore -q --no-index -- "$1"; then
    ok ".gitignore ignores $1"
  else
    not_ok ".gitignore ignores $1"
  fi
}
check_committable() {
  if git -C "${REPO_ROOT}" check-ignore -q --no-index -- "$1"; then
    not_ok ".gitignore leaves $1 committable"
  else
    ok ".gitignore leaves $1 committable"
  fi
}
for sample in "${refusing_samples[@]}" "${refusing_seconds[@]}" "${backups[@]}" \
  "${editor_copies[@]}" "${named_copies[@]}" "${below_ignored_dir[@]}" "${key_templates[@]}" \
  "${name_as_dir[@]}" "${copied_dirs[@]}" "${deploy_prefix[@]}" "${deploy_prefix_file[@]}" \
  "${copied_parents[@]}" "${moved_copies[@]}"; do
  check_ignored "${sample}"
done
for sample in "${allowing_samples[@]}" "${allowing_seconds[@]}" "${dir_near_misses[@]}" \
  "${dir_globs_as_files[@]}" "${deploy_prefix_near_misses[@]}"; do
  check_committable "${sample}"
done
# The file-manager and logrotate copy names `*.[0-9]`, `*-old` and `* copy`
# are ignored as FILES anywhere, and as DIRECTORIES only under the deploy tree
# (#3805): a `docs/v1.2/` or `release-1.0/` directory must stay committable.
# Their lines open the file, so every later line still ignores a name that
# ends like one (`id_rsa.1/`, `restic-password-old/`, `.claude/scratch.1/`).
for sample in notes.1 docs/notes.md-old 'docs/notes copy' .claude/scratch.1/notes.txt \
  apps/instance/deploy/vps/conf.2/notes.txt apps/instance/deploy/vps/conf-old/notes.txt \
  'apps/instance/deploy/home/conf copy/notes.txt' id_rsa.1/notes.txt \
  backup/restic-password-old/notes.txt 'ops/.env.prod copy/notes.txt' infra/x.tfstate.2/y.txt; do
  check_ignored "${sample}"
done
for sample in docs/v1.2/readme.md release-1.0/notes.md tools/archive-old/readme.md \
  'docs/screens copy/readme.md' apps/web/public/v2.0/index.html; do
  check_committable "${sample}"
done
# A signing key name stays ignored whatever `!` line the section above it gains
# (#3738 criterion 8): the signing block is last, and the last match wins.
for sample in release-key.env.example upload-key.env.example \
  deploy/release-key.tfstate.example upload-key.mcp.json.example; do
  check_ignored "${sample}"
done

# The section of .gitignore holds every glob of the list VERBATIM and in the
# same order (#3738 criterion 7). It is the lines after its opening comment, up
# to the first blank line; comment lines are skipped, and a line that is not in
# the list (`*.bak`, `*~`) may sit among them.
gitignore_section="$(awk '
  /^# Every secret a hosted instance.s setup creates stays off GitHub/ { on = 1 }
  on && /^$/ { exit }
  on && !/^#/ { print }
' "${REPO_ROOT}/.gitignore")"
section_listed="$(while IFS= read -r line; do
  grep -qxF -- "${line}" <<< "${listed_globs}" && printf '%s\n' "${line}"
done <<< "${gitignore_section}")"
if [ -n "${gitignore_section}" ] && [ "${section_listed}" = "${listed_globs}" ]; then
  ok ".gitignore's #3724 section holds every glob of the list, verbatim, in order"
else
  not_ok ".gitignore's #3724 section holds every glob of the list, verbatim, in order" \
    "list: $(tr '\n' ' ' <<< "${listed_globs}")
     section: $(tr '\n' ' ' <<< "${section_listed}")"
fi

# A secret that is only on disk -- ignored, never added -- is not a violation:
# the owner's real .mcp.json sits in the working tree all the time. The rule
# reads the index, not the walk.
new_fixture
git -C "${fixture_root}" init -q
printf '{}\n' > "${fixture_root}/.mcp.json"
assert_clean "REL003 does not flag an untracked .mcp.json on disk"

# Where there is no `.git` there is no index, so nothing a commit could carry:
# the rule says nothing rather than failing every fixture tree and source
# tarball. This is the ONE case it is silent (#3738 criterion 1).
new_fixture
printf '{}\n' > "${fixture_root}/.mcp.json"
assert_clean "REL003 has nothing to read in a tree with no .git"

# Fail closed (#3738 criterion 1): `.git` is there and git cannot read it.
# A corrupt index: rev-parse still works, `ls-files` does not.
new_fixture
track_in_fixture .mcp.json
printf 'not an index\n' > "${fixture_root}/.git/index"
assert_violation "REL003 reports a corrupt index rather than passing" REL003 \
  "git could not list the index"

# A bad GIT_DIR, as a hook or a wrapper can leave in the environment.
new_fixture
track_in_fixture .mcp.json
out="$(GIT_DIR="${fixture_root}/no-such-git-dir" bash "${CHECKER}" "${fixture_root}" 2>&1)"
status=$?
if [ "${status}" -ne 0 ] && grep -qF 'REL003: .git: present, but git could not open the repository' <<< "${out}"; then
  ok "REL003 reports a bad GIT_DIR rather than passing"
else
  not_ok "REL003 reports a bad GIT_DIR rather than passing" "exit ${status}: ${out}"
fi
cleanup_fixture

# No git on PATH. Every other command the checker runs stays reachable: a
# directory of links to each PATH entry's programs, less git.
no_git_bin="$(mktemp -d)"
IFS=: read -r -a path_dirs <<< "${PATH}"
for dir in "${path_dirs[@]}"; do
  [ -d "${dir}" ] || continue
  for program in "${dir}"/*; do
    name="${program##*/}"
    [ -x "${program}" ] && [ ! -e "${no_git_bin}/${name}" ] && ln -s "${program}" "${no_git_bin}/${name}"
  done
done
rm -f "${no_git_bin}/git"
new_fixture
track_in_fixture .mcp.json
bash_path="$(command -v bash)"
out="$(PATH="${no_git_bin}" "${bash_path}" "${CHECKER}" "${fixture_root}" 2>&1)"
status=$?
if [ "${status}" -ne 0 ] && grep -qF 'REL003: .git: present, but git could not open the repository' <<< "${out}"; then
  ok "REL003 reports git missing from PATH rather than passing"
else
  not_ok "REL003 reports git missing from PATH rather than passing" "exit ${status}: ${out}"
fi
cleanup_fixture
rm -rf "${no_git_bin}"

# The list missing, naming nothing, or naming only `!` lines, and the matcher
# missing: each is a finding, not a pass. A copy of the checker in a directory
# of its own, beside whichever of its two files the case keeps.
copy_checker() {
  copy_dir="$(mktemp -d)"
  cp "${CHECKER}" "${copy_dir}/check-repo-rules.sh"
  [ "$1" = no-lib ] || cp "${SECRET_LIB}" "${copy_dir}/hosted-secret-paths.sh"
}
rel003_copy_case() {
  local name="$1" needle="$2" out status
  out="$(bash "${copy_dir}/check-repo-rules.sh" "${fixture_root}" 2>&1)"
  status=$?
  if [ "${status}" -ne 0 ] && grep -qF -- "REL003: ${needle}" <<< "${out}"; then
    ok "${name}"
  else
    not_ok "${name}" "exit ${status}: ${out}"
  fi
  rm -rf "${copy_dir}"
  cleanup_fixture
}
new_fixture
track_in_fixture README.md
copy_checker lib
rel003_copy_case "REL003 reports a missing list" "scripts/hosted-secret-paths.txt: not found"

new_fixture
track_in_fixture README.md
copy_checker lib
printf '# only a comment\n\n' > "${copy_dir}/hosted-secret-paths.txt"
rel003_copy_case "REL003 reports an empty list" "scripts/hosted-secret-paths.txt: names no path"

new_fixture
track_in_fixture README.md
copy_checker lib
printf '!*.env.example x.env.example y/x.env.example\n' > "${copy_dir}/hosted-secret-paths.txt"
rel003_copy_case "REL003 reports a list of only ! lines as empty" "scripts/hosted-secret-paths.txt: names no path"

new_fixture
track_in_fixture README.md
copy_checker no-lib
cp "${SECRET_LIST}" "${copy_dir}/hosted-secret-paths.txt"
rel003_copy_case "REL003 reports a missing matcher" "scripts/hosted-secret-paths.sh: could not be loaded"

# Order decides, as in .gitignore: a refusing line BELOW a `!` line wins again.
# #3726 refuses `*.pub` under the deploy; placed after `!id_*.pub`, that must
# hold. The real list is copied with one line appended.
new_fixture
track_in_fixture apps/instance/deploy/vps/id_ed25519.pub deploy/id_ed25519.pub
copy_checker lib
cp "${SECRET_LIST}" "${copy_dir}/hosted-secret-paths.txt"
printf 'apps/instance/deploy/*.pub a/b.pub c/d.pub\n' >> "${copy_dir}/hosted-secret-paths.txt"
out="$(bash "${copy_dir}/check-repo-rules.sh" "${fixture_root}" 2>&1)"
if rel003_reported "${out}" apps/instance/deploy/vps/id_ed25519.pub \
  && ! rel003_reported "${out}" deploy/id_ed25519.pub; then
  ok "REL003 lets a refusing line below a ! line win again, as .gitignore does"
else
  not_ok "REL003 lets a refusing line below a ! line win again, as .gitignore does" "${out}"
fi
rm -rf "${copy_dir}"
cleanup_fixture

# A near miss is not a hit: id_rsa.pub is a public key, a name that merely
# contains .env is not an env file, a name that merely contains `secrets` is
# not a deploy's secrets (one that STARTS with it is, since #3805), and a `.bak`
# of a name the list does not refuse is fine.
new_fixture
track_in_fixture deploy/id_rsa.pub environment.txt \
  apps/instance/deploy/vps/readme-secrets.md notes.md.bak .envrc.md my_rsa_notes.md
assert_clean "REL003 does not flag id_rsa.pub, environment.txt, readme-secrets.md or notes.md.bak"

# --- The hooks and the range check (#3738 criteria 5 and 6) -------------------
#
# scripts/check-secret-paths.sh, run by the tracked .githooks/ and by CI. The
# hooks are exercised for real: a fixture repository with core.hooksPath set to
# this repository's .githooks, a `git commit` and a `git push` to a bare remote.
HOOKS_DIR="${REPO_ROOT}/.githooks"
fixture_git() {
  git -C "${fixture_root}" -c user.name=fixture -c user.email=fixture@example.invalid \
    -c commit.gpgsign=false "$@"
}
expect_status() {
  local name="$1" want="$2" got="$3" out="$4" needle="${5:-}"
  if [ "${got}" -eq "${want}" ] && { [ -z "${needle}" ] || grep -qF -- "${needle}" <<< "${out}"; }; then
    ok "${name}"
  else
    not_ok "${name}" "expected exit ${want}${needle:+ and \"${needle}\"}, got ${got}: ${out}"
  fi
}

# pre-commit: a staged secret is refused, in any case; a clean commit goes in.
new_fixture
git -C "${fixture_root}" init -q
git -C "${fixture_root}" config core.hooksPath "${HOOKS_DIR}"
printf 'x\n' > "${fixture_root}/README.md"
git -C "${fixture_root}" add README.md
out="$(fixture_git commit -q -m clean 2>&1)"
expect_status "the pre-commit hook lets a clean commit through" 0 $? "${out}"
printf '{}\n' > "${fixture_root}/.MCP.JSON"
git -C "${fixture_root}" add -f .MCP.JSON
out="$(fixture_git commit -q -m secret 2>&1)"
expect_status "the pre-commit hook refuses a staged .MCP.JSON" 1 $? "${out}" "REL003: .MCP.JSON: staged"
if [ "$(fixture_git rev-list --count HEAD)" = 1 ]; then
  ok "the refused commit was not made"
else
  not_ok "the refused commit was not made"
fi
cleanup_fixture

# pre-push: a secret added in one commit and deleted in the next is refused,
# though the pushed tip does not hold it; a clean push goes through. The
# commits are made with the hooks off, as `--no-verify` would.
new_fixture
remote_dir="$(mktemp -d)"
git init -q --bare "${remote_dir}"
git -C "${fixture_root}" init -q -b main
git -C "${fixture_root}" remote add origin "${remote_dir}"
printf 'x\n' > "${fixture_root}/README.md"
git -C "${fixture_root}" add README.md
fixture_git commit -q -m clean
git -C "${fixture_root}" config core.hooksPath "${HOOKS_DIR}"
out="$(git -C "${fixture_root}" push -q origin main 2>&1)"
expect_status "the pre-push hook lets a clean new branch through" 0 $? "${out}"
mkdir -p "${fixture_root}/deploy"
printf 'x\n' > "${fixture_root}/deploy/id_ed25519"
git -C "${fixture_root}" add -f deploy/id_ed25519
fixture_git -c core.hooksPath=/dev/null commit -q -m add
added="$(fixture_git rev-parse --short=12 HEAD)"
git -C "${fixture_root}" rm -q deploy/id_ed25519
fixture_git -c core.hooksPath=/dev/null commit -q -m delete
out="$(git -C "${fixture_root}" push -q origin main 2>&1)"
expect_status "the pre-push hook refuses a secret added and deleted inside the push" 1 $? "${out}" \
  "REL003: deploy/id_ed25519: added in ${added}"
if [ "$(git -C "${remote_dir}" rev-list --count main)" = 1 ]; then
  ok "the refused push did not reach the remote"
else
  not_ok "the refused push did not reach the remote"
fi
# The same on a new branch, which has no remote tip to start from.
out="$(git -C "${fixture_root}" push -q origin main:feature 2>&1)"
expect_status "the pre-push hook refuses it on a new branch too" 1 $? "${out}" \
  "REL003: deploy/id_ed25519: added in ${added}"
rm -rf "${remote_dir}"
cleanup_fixture

# The hooks fail closed: with no list beside the script, a commit is refused.
# git exits 1 for any hook that refuses; the message says why.
new_fixture
tooling="$(mktemp -d)"
mkdir -p "${tooling}/.githooks" "${tooling}/scripts"
cp "${HOOKS_DIR}/pre-commit" "${HOOKS_DIR}/pre-push" "${tooling}/.githooks/"
cp "${SECRET_PATHS}" "${SECRET_LIB}" "${SCRIPT_DIR}/deploy-values.sh" "${tooling}/scripts/"
git -C "${fixture_root}" init -q
git -C "${fixture_root}" config core.hooksPath "${tooling}/.githooks"
printf 'x\n' > "${fixture_root}/README.md"
git -C "${fixture_root}" add README.md
out="$(fixture_git commit -q -m clean 2>&1)"
expect_status "the pre-commit hook refuses when the list is missing" 1 $? "${out}" \
  "hosted-secret-paths.txt was not found"
# And when REL004's patterns are missing, with the list back.
cp "${SECRET_LIST}" "${tooling}/scripts/"
rm -f "${tooling}/scripts/deploy-values.sh"
out="$(fixture_git commit -q -m clean 2>&1)"
expect_status "the pre-commit hook refuses when REL004's patterns are missing" 1 $? "${out}" \
  "deploy-values.sh could not be loaded"
rm -rf "${tooling}"
cleanup_fixture

# REL004 in the hooks (#3738 criterion 5, now that #3726 is in): a real value
# is refused before it leaves the machine, by file, line and kind, and the
# value itself is never printed. 8.8.8.8 is the suite's own synthetic public
# address (deploy-values.cases.sh).
public_address='8.8.8.8'
new_fixture
git -C "${fixture_root}" init -q -b main
git -C "${fixture_root}" config core.hooksPath "${HOOKS_DIR}"
mkdir -p "${fixture_root}/apps/instance/deploy/vps" "${fixture_root}/notes" "${fixture_root}/scripts"
printf 'echo ok\nOYL_PUBLIC_ADDRESS=%s\n' "${public_address}" \
  > "${fixture_root}/apps/instance/deploy/vps/up.sh"
git -C "${fixture_root}" add apps/instance/deploy/vps/up.sh
out="$(fixture_git commit -q -m value 2>&1)"
expect_status "the pre-commit hook refuses a public address staged in the deploy" 1 $? "${out}" \
  "REL004: apps/instance/deploy/vps/up.sh:2: staged"
if grep -qF -- "${public_address}" <<< "${out}"; then
  not_ok "the pre-commit hook does not print the value it refused" "${out}"
else
  ok "the pre-commit hook does not print the value it refused"
fi
# The staged copy is what is read: fixed in the index, the commit goes in
# though the working tree still holds the value.
printf 'echo ok\nOYL_PUBLIC_ADDRESS=<public address>\n' > "${fixture_root}/up.sh.fixed"
git -C "${fixture_root}" update-index --add --cacheinfo \
  "100644,$(git -C "${fixture_root}" hash-object -w up.sh.fixed),apps/instance/deploy/vps/up.sh"
rm -f "${fixture_root}/up.sh.fixed"
out="$(fixture_git commit -q -m placeholder 2>&1)"
expect_status "the pre-commit hook reads the staged copy, not the working tree" 0 $? "${out}"
# Outside REL004's paths an address is not its business; under scripts/ only
# the project's hostname is.
printf 'see %s\n' "${public_address}" > "${fixture_root}/notes/dns.md"
printf '# %s\n' "${public_address}" > "${fixture_root}/scripts/dns.sh"
git -C "${fixture_root}" add notes/dns.md scripts/dns.sh
out="$(fixture_git commit -q -m notes 2>&1)"
expect_status "the pre-commit hook leaves an address outside REL004's every-kind paths alone" 0 $? "${out}"
cleanup_fixture

# The hosted instance's card (#3965): the hooks admit the hostname on the card
# file's one card line, as REL004 does, and refuse it anywhere else in the file.
# The synthetic hostname is the cases table's, assembled from pieces there.
# shellcheck source=scripts/deploy-values.cases.sh
. "${SCRIPT_DIR}/deploy-values.cases.sh"
hook_card="oyl-instance:https://${_dv_project_host}#ABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRS""A"
new_fixture
git -C "${fixture_root}" init -q -b main
git -C "${fixture_root}" config core.hooksPath "${HOOKS_DIR}"
mkdir -p "${fixture_root}/apps/web"
printf '# The hosted instance card.\n%s\n' "${hook_card}" > "${fixture_root}/apps/web/hosted-instance.card"
git -C "${fixture_root}" add apps/web/hosted-instance.card
out="$(fixture_git commit -q -m card 2>&1)"
expect_status "the pre-commit hook admits a well-formed card in apps/web/hosted-instance.card" 0 $? "${out}"
printf '# Served at https://%s.\n%s\n' "${_dv_project_host}" "${hook_card}" \
  > "${fixture_root}/apps/web/hosted-instance.card"
git -C "${fixture_root}" add apps/web/hosted-instance.card
out="$(fixture_git commit -q -m comment 2>&1)"
expect_status "the pre-commit hook refuses the hostname in a comment of the card file" 1 $? "${out}" \
  "REL004: apps/web/hosted-instance.card:1: staged"
if grep -qF -- "${_dv_host_label}" <<< "${out}" || grep -qF -- "hosted-instance.card:2:" <<< "${out}"; then
  not_ok "the pre-commit hook reports the comment alone, without the value" "${out}"
else
  ok "the pre-commit hook reports the comment alone, without the value"
fi
# The exception is the one path: the same card at another path is refused.
git -C "${fixture_root}" reset -q
mkdir -p "${fixture_root}/apps/mobile"
printf '%s\n' "${hook_card}" > "${fixture_root}/apps/mobile/hosted-instance.card"
git -C "${fixture_root}" add apps/mobile/hosted-instance.card
out="$(fixture_git commit -q -m elsewhere 2>&1)"
expect_status "the pre-commit hook refuses the same card at another path" 1 $? "${out}" \
  "REL004: apps/mobile/hosted-instance.card:1: staged"
cleanup_fixture

# pre-push: a value added in one commit and taken out in the next is refused,
# by the commit that added it.
new_fixture
remote_dir="$(mktemp -d)"
git init -q --bare "${remote_dir}"
git -C "${fixture_root}" init -q -b main
git -C "${fixture_root}" remote add origin "${remote_dir}"
printf 'x\n' > "${fixture_root}/README.md"
git -C "${fixture_root}" add README.md
fixture_git commit -q -m clean
git -C "${fixture_root}" push -q origin main
mkdir -p "${fixture_root}/docs/self-hosting"
printf 'Point it at %s.\n' "${public_address}" > "${fixture_root}/docs/self-hosting/dns.md"
git -C "${fixture_root}" add docs/self-hosting/dns.md
fixture_git commit -q -m value
added="$(fixture_git rev-parse --short=12 HEAD)"
printf 'Point it at <your address>.\n' > "${fixture_root}/docs/self-hosting/dns.md"
git -C "${fixture_root}" add docs/self-hosting/dns.md
fixture_git commit -q -m placeholder
git -C "${fixture_root}" config core.hooksPath "${HOOKS_DIR}"
out="$(git -C "${fixture_root}" push -q origin main 2>&1)"
expect_status "the pre-push hook refuses a value any pushed commit carried" 1 $? "${out}" \
  "REL004: docs/self-hosting/dns.md:1: in ${added}"
if grep -qF -- "${public_address}" <<< "${out}"; then
  not_ok "the pre-push hook does not print the value it refused" "${out}"
else
  ok "the pre-push hook does not print the value it refused"
fi
rm -rf "${remote_dir}"
cleanup_fixture

# range (CI): every commit of base..head, merges included; a base that is no
# use falls back to the last 50 commits; a head that is not a commit is a
# failure, never a pass.
new_fixture
git -C "${fixture_root}" init -q -b main
printf 'x\n' > "${fixture_root}/README.md"
git -C "${fixture_root}" add README.md
fixture_git commit -q -m base
base="$(fixture_git rev-parse HEAD)"
git -C "${fixture_root}" checkout -q -b side
printf 'x\n' > "${fixture_root}/.netrc"
git -C "${fixture_root}" add -f .netrc
fixture_git commit -q -m add
added="$(fixture_git rev-parse --short=12 HEAD)"
git -C "${fixture_root}" rm -q .netrc
fixture_git commit -q -m delete
git -C "${fixture_root}" checkout -q main
printf 'y\n' > "${fixture_root}/other.md"
git -C "${fixture_root}" add other.md
fixture_git commit -q -m other
fixture_git merge -q --no-ff -m merge side
head="$(fixture_git rev-parse HEAD)"
# With the runner's GITHUB_EVENT_NAME unset, as on a push or by hand: under a
# pull request a base that is no use is a failure (cases below).
run_range() { (cd "${fixture_root}" && env -u GITHUB_EVENT_NAME bash "${SECRET_PATHS}" range "$@" 2>&1); }
out="$(run_range "${base}" "${head}")"
expect_status "the range check refuses a file added in any commit, behind a merge" 1 $? "${out}" \
  "REL003: .netrc: added in ${added}"
out="$(run_range "${head}" "${head}")"
expect_status "the range check passes an empty range" 0 $? "${out}"
out="$(run_range 0000000000000000000000000000000000000000 "${head}")"
expect_status "the range check falls back to the last 50 commits for a zero base" 1 $? "${out}" \
  "REL003: .netrc: added in ${added}"
out="$(run_range "" "${head}")"
expect_status "the range check falls back for an empty base too" 1 $? "${out}" \
  "REL003: .netrc: added in ${added}"
out="$(run_range "${base}" 1234567890abcdef1234567890abcdef12345678)"
expect_status "the range check fails closed on a head that is not a commit" 2 $? "${out}" \
  "is not a commit"
# A merge that brings a secret in by itself: added in the merge commit only.
git -C "${fixture_root}" checkout -q -b evil "${base}"
printf 'z\n' > "${fixture_root}/z.md"
git -C "${fixture_root}" add z.md
fixture_git commit -q -m z
git -C "${fixture_root}" checkout -q main
fixture_git merge -q --no-ff --no-commit evil
printf 'x\n' > "${fixture_root}/.dev.vars"
git -C "${fixture_root}" add -f .dev.vars
fixture_git commit -q -m 'evil merge'
merged="$(fixture_git rev-parse --short=12 HEAD)"
out="$(run_range "${head}" "$(fixture_git rev-parse HEAD)")"
expect_status "the range check refuses a file a merge commit adds" 1 $? "${out}" \
  "REL003: .dev.vars: added in ${merged}"
out="$(cd "${fixture_root}" && bash "${SECRET_PATHS}" sideways 2>&1)"
expect_status "the range check fails closed on an unknown mode" 2 $? "${out}" "usage"
# The commit marker's nonce is 32 HEX characters, not merely 32 (#3805): an `od`
# that prints something else is a draw that failed. A stand-in `od` first on
# PATH, printing 32 characters that are not all hex, and one printing 3 bytes.
od_dir="$(mktemp -d)"
for od_out in 'zz zz zz zz zz zz zz zz zz zz zz zz zz zz zz zz' 'ab cd ef'; do
  printf '#!/bin/sh\nprintf %%s\\\\n %q\n' "${od_out}" > "${od_dir}/od"
  chmod +x "${od_dir}/od"
  out="$(cd "${fixture_root}" && PATH="${od_dir}:${PATH}" bash "${SECRET_PATHS}" range \
    "${head}" "${head}" 2>&1)"
  expect_status "the range check fails closed on a nonce that is not 32 hex: ${od_out:0:8}" 2 $? \
    "${out}" "could not draw a random commit marker"
done
rm -rf "${od_dir}"
# A secret renamed into place reads as the add it is (`--no-renames`; the #3758
# security review): added under a harmless name, `git mv`'d to `.mcp.json` in a
# later commit, and deleted in a third. With rename detection on, which is
# `git log`'s default, the second commit is a rename and no commit adds it.
renamed_base="$(fixture_git rev-parse HEAD)"
printf '{"placeholder": "not a secret, long enough to read as a rename"}\n' \
  > "${fixture_root}/notes.txt"
git -C "${fixture_root}" add notes.txt
fixture_git commit -q -m notes
git -C "${fixture_root}" mv notes.txt .mcp.json
fixture_git commit -q -m rename
renamed="$(fixture_git rev-parse --short=12 HEAD)"
git -C "${fixture_root}" rm -q .mcp.json
fixture_git commit -q -m delete
out="$(run_range "${renamed_base}" "$(fixture_git rev-parse HEAD)")"
expect_status "the range check refuses a secret renamed into place and deleted" 1 $? "${out}" \
  "REL003: .mcp.json: added in ${renamed}"
# A base that is no use is a failure under a pull request or a merge-queue
# entry, where the base is always known (#3761); only a push falls back.
# `GITHUB_EVENT_NAME` is the runner's own variable, so the cases above run with
# it unset (`run_range`) and these set it.
range_head="$(fixture_git rev-parse HEAD)"
for event in pull_request merge_group; do
  out="$(cd "${fixture_root}" && GITHUB_EVENT_NAME="${event}" bash "${SECRET_PATHS}" range \
    0000000000000000000000000000000000000000 "${range_head}" 2>&1)"
  expect_status "the range check fails closed on a zero base under ${event}" 2 $? "${out}" \
    "a ${event} always has one"
  out="$(cd "${fixture_root}" && GITHUB_EVENT_NAME="${event}" bash "${SECRET_PATHS}" range \
    1234567890abcdef1234567890abcdef12345678 "${range_head}" 2>&1)"
  expect_status "the range check fails closed on a base not in the clone under ${event}" 2 $? \
    "${out}" "a ${event} always has one"
done
out="$(cd "${fixture_root}" && GITHUB_EVENT_NAME=push bash "${SECRET_PATHS}" range \
  0000000000000000000000000000000000000000 "${range_head}" 2>&1)"
expect_status "the range check still falls back on a push" 1 $? "${out}" \
  "REL003: .netrc: added in ${added}"

# A path whose first byte is 0x01 is checked, not read as a commit header
# (#3761): the walks marked a commit with that byte, so this one was skipped.
ctl_base="$(fixture_git rev-parse HEAD)"
ctl_path="$(printf '\001')keys/.mcp.json"
mkdir -p "${fixture_root}/$(printf '\001')keys"
printf '{}\n' > "${fixture_root}/${ctl_path}"
git -C "${fixture_root}" add -f -- "${ctl_path}"
fixture_git commit -q -m ctl
ctl_added="$(fixture_git rev-parse --short=12 HEAD)"
out="$(run_range "${ctl_base}" "$(fixture_git rev-parse HEAD)")"
expect_status "the range check reads a path that starts with 0x01 as a path" 1 $? "${out}" \
  "keys/.mcp.json: added in ${ctl_added}"
# And a secret under a directory called "\n" that is not the commit's first
# name: only the first name after a header loses a newline, so "\n/.mcp.json"
# is not read as the header "/.mcp.json". The 0x01 name sorts before it.
nl_base="$(fixture_git rev-parse HEAD)"
nl_dir="$(printf '\nx')"
nl_dir="${nl_dir%x}"
mkdir -p "${fixture_root}/${nl_dir}"
printf 'x\n' > "${fixture_root}/$(printf '\001')a"
printf '{}\n' > "${fixture_root}/${nl_dir}/.mcp.json"
git -C "${fixture_root}" add -f -- "$(printf '\001')a" "${nl_dir}/.mcp.json"
fixture_git commit -q -m newline
nl_added="$(fixture_git rev-parse --short=12 HEAD)"
out="$(run_range "${nl_base}" "$(fixture_git rev-parse HEAD)")"
expect_status "the range check reads a name under a directory called newline as a path" 1 $? \
  "${out}" "/.mcp.json: added in ${nl_added}"

# A shallow clone exits 2 (#3761): a walk stops at its boundary, so the range
# is not read in full, whatever the base.
shallow_dir="$(mktemp -d)"
git clone -q --depth 1 "file://${fixture_root}" "${shallow_dir}/clone" 2> /dev/null
shallow_head="$(git -C "${shallow_dir}/clone" rev-parse HEAD)"
out="$(cd "${shallow_dir}/clone" && env -u GITHUB_EVENT_NAME bash "${SECRET_PATHS}" range \
  "${shallow_head}" "${shallow_head}" 2>&1)"
expect_status "the range check fails closed in a shallow clone" 2 $? "${out}" "is shallow"
out="$(cd "${shallow_dir}/clone" && env -u GITHUB_EVENT_NAME bash "${SECRET_PATHS}" range \
  0000000000000000000000000000000000000000 "${shallow_head}" 2>&1)"
expect_status "the range check does not fall back in a shallow clone" 2 $? "${out}" "is shallow"
rm -rf "${shallow_dir}"
cleanup_fixture

# pre-push reads a path whose first byte is 0x01 as a path, and it no longer
# turns the commit's other files into unreadable ones (#3761): the 0x01 name
# was taken for a header, every file after it in that commit was read as
# `<name>:<file>`, which git could not find, and REL004 passed over a value.
# The same for a name under a directory called "\n": git puts a newline before
# a commit's first name only, and taking one off every name made "\n/notes"
# read as the header "/notes". The 0x01 name sorts first, so "\n/notes" is not.
new_fixture
remote_dir="$(mktemp -d)"
git init -q --bare "${remote_dir}"
git -C "${fixture_root}" init -q -b main
git -C "${fixture_root}" remote add origin "${remote_dir}"
printf 'x\n' > "${fixture_root}/README.md"
git -C "${fixture_root}" add README.md
fixture_git commit -q -m clean
git -C "${fixture_root}" push -q origin main
newline_dir="$(printf '\nx')"
newline_dir="${newline_dir%x}"
printf 'x\n' > "${fixture_root}/$(printf '\001')notes"
mkdir -p "${fixture_root}/${newline_dir}" "${fixture_root}/apps/instance/deploy/vps"
printf 'x\n' > "${fixture_root}/${newline_dir}/notes"
printf 'echo ok\nOYL_PUBLIC_ADDRESS=%s\n' "${public_address}" \
  > "${fixture_root}/apps/instance/deploy/vps/up.sh"
git -C "${fixture_root}" add -- "$(printf '\001')notes" "${newline_dir}/notes" \
  apps/instance/deploy/vps/up.sh
fixture_git commit -q -m value
added="$(fixture_git rev-parse --short=12 HEAD)"
git -C "${fixture_root}" config core.hooksPath "${HOOKS_DIR}"
out="$(git -C "${fixture_root}" push -q origin main 2>&1)"
expect_status "the pre-push hook reads a commit with a 0x01 name in it" 1 $? "${out}" \
  "REL004: apps/instance/deploy/vps/up.sh:2: in ${added}"
rm -rf "${remote_dir}"
cleanup_fixture

# A new branch is checked against the tracking refs of the remote it is pushed
# to, not every remote's (#3761): a commit another remote already has is still
# published by this push. The secret goes to `mirror` first, with the hooks
# off; pushing the same commit to `origin` as a new branch is refused.
new_fixture
origin_dir="$(mktemp -d)"
mirror_dir="$(mktemp -d)"
git init -q --bare "${origin_dir}"
git init -q --bare "${mirror_dir}"
git -C "${fixture_root}" init -q -b main
git -C "${fixture_root}" remote add origin "${origin_dir}"
git -C "${fixture_root}" remote add mirror "${mirror_dir}"
printf 'x\n' > "${fixture_root}/README.md"
git -C "${fixture_root}" add README.md
fixture_git commit -q -m clean
git -C "${fixture_root}" push -q origin main
printf 'x\n' > "${fixture_root}/.netrc"
git -C "${fixture_root}" add -f .netrc
fixture_git commit -q -m add
added="$(fixture_git rev-parse --short=12 HEAD)"
git -C "${fixture_root}" -c core.hooksPath=/dev/null push -q mirror main
git -C "${fixture_root}" config core.hooksPath "${HOOKS_DIR}"
out="$(git -C "${fixture_root}" push -q origin main:feature 2>&1)"
expect_status "the pre-push hook reads a new branch against the remote it is pushed to" 1 $? \
  "${out}" "REL003: .netrc: added in ${added}"
if git -C "${origin_dir}" rev-parse -q --verify refs/heads/feature > /dev/null; then
  not_ok "the refused new branch did not reach the remote"
else
  ok "the refused new branch did not reach the remote"
fi
# Run by hand with no remote, it says how git runs it rather than guessing.
out="$(cd "${fixture_root}" && printf '' | bash "${SECRET_PATHS}" pre-push 2>&1)"
expect_status "pre-push with no remote fails closed" 2 $? "${out}" "usage"
rm -rf "${origin_dir}" "${mirror_dir}"
cleanup_fixture

# The same for REL004's content walk (#3780), with a commit only the content
# check catches: a deployment value in a deploy script, no secret path. The
# case above holds the path walk to the remote pushed to; this one holds the
# content walk, which reads every remote's tracking refs if it is let.
new_fixture
origin_dir="$(mktemp -d)"
mirror_dir="$(mktemp -d)"
git init -q --bare "${origin_dir}"
git init -q --bare "${mirror_dir}"
git -C "${fixture_root}" init -q -b main
git -C "${fixture_root}" remote add origin "${origin_dir}"
git -C "${fixture_root}" remote add mirror "${mirror_dir}"
printf 'x\n' > "${fixture_root}/README.md"
git -C "${fixture_root}" add README.md
fixture_git commit -q -m clean
git -C "${fixture_root}" push -q origin main
mkdir -p "${fixture_root}/apps/instance/deploy/vps"
printf 'echo ok\nOYL_PUBLIC_ADDRESS=%s\n' "${public_address}" \
  > "${fixture_root}/apps/instance/deploy/vps/up.sh"
git -C "${fixture_root}" add apps/instance/deploy/vps/up.sh
fixture_git commit -q -m value
added="$(fixture_git rev-parse --short=12 HEAD)"
git -C "${fixture_root}" push -q mirror main
git -C "${fixture_root}" config core.hooksPath "${HOOKS_DIR}"
out="$(git -C "${fixture_root}" push -q origin main:feature 2>&1)"
expect_status "the pre-push hook reads a new branch's content against the remote it is pushed to" 1 $? \
  "${out}" "REL004: apps/instance/deploy/vps/up.sh:2: in ${added}"
if git -C "${origin_dir}" rev-parse -q --verify refs/heads/feature > /dev/null; then
  not_ok "the new branch refused for its content did not reach the remote"
else
  ok "the new branch refused for its content did not reach the remote"
fi
rm -rf "${origin_dir}" "${mirror_dir}"
cleanup_fixture

# Pushed to a URL or path, git hands the hook that instead of a remote's name,
# and a glob character in it is read as itself (#3780): a push to the path `m*`
# used to read `--remotes=m*`, which matched `mirror`'s tracking refs and left
# out every commit already pushed there. The secret path and the value go to
# `mirror` first, with the hooks off; the push to `m*` is refused for both.
new_fixture
mirror_dir="$(mktemp -d)"
git init -q --bare "${mirror_dir}"
git -C "${fixture_root}" init -q -b main
git -C "${fixture_root}" remote add mirror "${mirror_dir}"
printf 'x\n' > "${fixture_root}/README.md"
git -C "${fixture_root}" add README.md
fixture_git commit -q -m clean
mkdir -p "${fixture_root}/apps/instance/deploy/vps"
printf 'echo ok\nOYL_PUBLIC_ADDRESS=%s\n' "${public_address}" \
  > "${fixture_root}/apps/instance/deploy/vps/up.sh"
printf 'x\n' > "${fixture_root}/.netrc"
git -C "${fixture_root}" add apps/instance/deploy/vps/up.sh
git -C "${fixture_root}" add -f .netrc
fixture_git commit -q -m both
added="$(fixture_git rev-parse --short=12 HEAD)"
git -C "${fixture_root}" push -q mirror main
git init -q --bare "${fixture_root}/m*"
git -C "${fixture_root}" config core.hooksPath "${HOOKS_DIR}"
out="$(git -C "${fixture_root}" push -q 'm*' main 2>&1)"
status=$?
expect_status "the pre-push hook reads a push to a path with a glob character as that path" 1 \
  "${status}" "${out}" "REL003: .netrc: added in ${added}"
expect_status "the pre-push hook reads the content of a push to a path with a glob character" 1 \
  "${status}" \
  "${out}" "REL004: apps/instance/deploy/vps/up.sh:2: in ${added}"
if git -C "${fixture_root}/m*" rev-parse -q --verify refs/heads/main > /dev/null; then
  not_ok "the push refused to a path with a glob character did not reach it"
else
  ok "the push refused to a path with a glob character did not reach it"
fi
rm -rf "${mirror_dir}"
cleanup_fixture

# A name in a tree with a `/` in it is refused, and it cannot pose as a commit
# header (#3780). git never writes one (`git fsck`: fullPathname), so the tree
# is built by hand: the deploy script with a deployment value, and beside it a
# root entry named `/<the parent's sha>`. With the fixed header `/`, that name
# was read as the parent's header, and the deploy script after it was looked
# for in the parent, not found and passed over unread: in the range check, the
# name itself was never checked either. Now the header holds a nonce drawn per
# run, and the name is a finding of its own.
new_fixture
origin_dir="$(mktemp -d)"
git init -q --bare "${origin_dir}"
git -C "${fixture_root}" init -q -b main
git -C "${fixture_root}" remote add origin "${origin_dir}"
printf 'x\n' > "${fixture_root}/README.md"
git -C "${fixture_root}" add README.md
fixture_git commit -q -m clean
git -C "${fixture_root}" push -q origin main
forged_parent="$(fixture_git rev-parse HEAD)"
mkdir -p "${fixture_root}/apps/instance/deploy/vps"
printf 'echo ok\nOYL_PUBLIC_ADDRESS=%s\n' "${public_address}" \
  > "${fixture_root}/apps/instance/deploy/vps/up.sh"
git -C "${fixture_root}" add apps/instance/deploy/vps/up.sh
forged_root="$(git -C "${fixture_root}" write-tree)"
forged_blob="$(printf 'x\n' | git -C "${fixture_root}" hash-object -w --stdin)"
# A tree entry is `<mode> <name>` NUL `<the blob's id as raw bytes>`. `/` sorts
# before `README.md` and `apps`, so the entry goes first and the tree stays
# sorted. `--literally`, because hash-object refuses such a tree otherwise.
forged_tree="$({
  printf '100644 /%s\0' "${forged_parent}"
  printf '%b' "$(printf '%s' "${forged_blob}" | sed 's/../\\x&/g')"
  git -C "${fixture_root}" cat-file tree "${forged_root}"
} | git -C "${fixture_root}" hash-object -t tree -w --literally --stdin)"
forged="$(fixture_git commit-tree "${forged_tree}" -p "${forged_parent}" -m forged)"
git -C "${fixture_root}" update-ref refs/heads/main "${forged}"
forged_note="and a name in it holds a \`/\`"
out="$(run_range "${forged_parent}" "${forged}")"
expect_status "the range check refuses a name that starts with /, shaped as a commit header" 1 $? \
  "${out}" "REL003: /${forged_parent}: added in ${forged:0:12}, ${forged_note}"
git -C "${fixture_root}" config core.hooksPath "${HOOKS_DIR}"
out="$(git -C "${fixture_root}" push -q origin main 2>&1)"
status=$?
expect_status "the pre-push hook reads the files after a name shaped as a commit header" 1 \
  "${status}" "${out}" "REL004: apps/instance/deploy/vps/up.sh:2: in ${forged:0:12}"
expect_status "the pre-push hook refuses a name that starts with /" 1 "${status}" \
  "${out}" "REL003: /${forged_parent}: added in ${forged:0:12}, ${forged_note}"
rm -rf "${origin_dir}"
cleanup_fixture

# check-repo-rules.sh says when its own clone has not turned the hooks on
# (#3761), outside CI, and stays silent once it has. A copy of the checker in
# a fixture repository's own scripts/, run with no root, so the fixture is its
# own checkout. The notice is a note and not a finding; the copy's other
# findings (it has none of the repository's files) are not this case's.
new_fixture
git -C "${fixture_root}" init -q
mkdir -p "${fixture_root}/scripts" "${fixture_root}/.githooks"
cp "${CHECKER}" "${SECRET_LIB}" "${SECRET_LIST}" "${fixture_root}/scripts/"
cp "${HOOKS_DIR}/pre-commit" "${HOOKS_DIR}/pre-push" "${fixture_root}/.githooks/"
hooks_note='check-repo-rules: note: core.hooksPath is unset, not .githooks'
out="$(env -u CI bash "${fixture_root}/scripts/check-repo-rules.sh" 2>&1)"
if grep -qF -- "${hooks_note}" <<< "${out}"; then
  ok "check-repo-rules.sh notes a clone whose hooks are off"
else
  not_ok "check-repo-rules.sh notes a clone whose hooks are off" "${out}"
fi
out="$(CI=true bash "${fixture_root}/scripts/check-repo-rules.sh" 2>&1)"
if grep -qF -- 'core.hooksPath' <<< "${out}"; then
  not_ok "check-repo-rules.sh says nothing of the hooks in CI" "${out}"
else
  ok "check-repo-rules.sh says nothing of the hooks in CI"
fi
git -C "${fixture_root}" config core.hooksPath .githooks
out="$(env -u CI bash "${fixture_root}/scripts/check-repo-rules.sh" 2>&1)"
if grep -qF -- 'core.hooksPath' <<< "${out}"; then
  not_ok "check-repo-rules.sh says nothing once the hooks are on" "${out}"
else
  ok "check-repo-rules.sh says nothing once the hooks are on"
fi
cleanup_fixture

# --- REL003: the paths #3726 added ------------------------------------------
#
# The loop above already proves every entry red and ignored, from the list. This
# pins that the list still NAMES them, as the block above pins #3724's.
# Since #3738 the list is `.gitignore`'s lines, so the deploy's SSH files are
# `/**/` globs and Caddy's state one directory glob each.
for required in '.claude.json' '*.check.log' 'drill-*.txt' 'setup-log.txt' 'setup-log-*.txt' \
  'setup-log-*.md' '*.setup-log' '*.token' \
  'grafana-*.json' 'known_hosts' 'ssh_config' \
  'apps*/instance*/deploy*/**/*.pub' 'deploy_ed25519.pub' 'caddy_data/' 'caddy_config/' \
  'tailscaled.state' '*.hujson' 'tailscale-acl*.json'; do
  if grep -qxF -- "${required}" <<< "$(secret_entries | awk '{print $1}')"; then
    pass=$((pass + 1))
    printf 'ok   %s\n' "hosted-secret-paths.txt names ${required}"
  else
    fail=$((fail + 1))
    printf 'FAIL %s\n' "hosted-secret-paths.txt names ${required}"
  fi
done

# "At any depth" for the two MCP configs: the list's samples put `.mcp.json`
# at the root and `.claude.json` below it, so these are the other way round.
for sample in 'apps/instance/deploy/vps/.mcp.json' '.claude.json'; do
  new_fixture
  track_in_fixture "${sample}"
  assert_violation "REL003 refuses ${sample}" REL003 "${sample}: tracked"
  if git -C "${REPO_ROOT}" check-ignore -q --no-index -- "${sample}"; then
    pass=$((pass + 1))
    printf 'ok   %s\n' ".gitignore ignores ${sample}"
  else
    fail=$((fail + 1))
    printf 'FAIL %s\n' ".gitignore ignores ${sample}"
  fi
done

# Near misses for #3726's globs: a public key outside the deploy, a directory
# whose name merely ends in caddy_data, a Grafana file not named as an export,
# a name that contains "token" without being `*.token`, and source and docs
# whose names merely start like the setup log's.
new_fixture
track_in_fixture "docs/release-signing.pub"
track_in_fixture "notcaddy_data/readme.md"
track_in_fixture "dashboards/grafana.json"
track_in_fixture "docs/tokens.md"
track_in_fixture "apps/web/src/setup-logger.ts"
printf '// SPDX-License-Identifier: AGPL-3.0-or-later\nexport {};\n' \
  > "${fixture_root}/apps/web/src/setup-logger.ts"
track_in_fixture "docs/setup-logging.md"
assert_clean "REL003 does not flag a .pub outside the deploy, notcaddy_data/, grafana.json, tokens.md, setup-logger.ts or setup-logging.md"

# The same names are not dropped by the real .gitignore either: a source file
# an ignore line silently swallows is never added, and `git add` only hints.
for sample in 'apps/web/src/setup-logger.ts' 'docs/setup-logging.md' 'notcaddy_data/readme.md' \
  'docs/tokens.md' 'dashboards/grafana.json'; do
  if git -C "${REPO_ROOT}" check-ignore -q --no-index -- "${sample}"; then
    fail=$((fail + 1))
    printf 'FAIL %s\n' ".gitignore leaves ${sample} committable"
  else
    pass=$((pass + 1))
    printf 'ok   %s\n' ".gitignore leaves ${sample} committable"
  fi
done

# --- REL004: no real deployment value in a host-neutral template (#3726) -----
#
# The cases are scripts/deploy-values.cases.sh, the table check-pr-text.test.sh
# reads as well. Each red case is written into one of the two template trees,
# alternately, and must be reported as its kind on its line -- WITHOUT the
# value, which would otherwise be printed into a public CI log. The value
# asserted absent is the case's TOKEN, the secret part itself (the topic, the
# UUID, the label, the key), so a message that printed only the matched token
# goes red as well as one that quoted the whole line.
# shellcheck source=scripts/deploy-values.sh
. "${SCRIPT_DIR}/deploy-values.sh"
# shellcheck source=scripts/deploy-values.cases.sh
. "${SCRIPT_DIR}/deploy-values.cases.sh"

template_path() {
  if [ $(($1 % 2)) -eq 0 ]; then
    printf 'apps/instance/deploy/vps/notes.txt'
  else
    printf 'docs/self-hosting/vps.md'
  fi
}

case_index=0
for entry in "${DEPLOY_VALUE_RED[@]}"; do
  kind="${entry%%|*}"
  rest="${entry#*|}"
  token="${rest%%|*}"
  text="${rest#*|}"
  target="$(template_path "${case_index}")"
  case_index=$((case_index + 1))
  name="$(_dv_case_name "${text}")"
  name="REL004 refuses ${kind} in ${target%%/*}/: ${name:0:40}"
  new_fixture
  mkdir -p "${fixture_root}/$(dirname "${target}")"
  printf '# A template.\n\n%s\n' "${text}" > "${fixture_root}/${target}"
  out="$(bash "${CHECKER}" "${fixture_root}" 2>&1)"
  status=$?
  if _dv_name_names_host "${name}"; then
    fail=$((fail + 1))
    printf 'FAIL a REL004 case name names a host under the project'"'"'s domain (#3978); write it with _dv_case_name\n'
  elif [ "${status}" -ne 0 ] \
    && grep -qF -- "REL004: ${target}:3: $(deploy_value_describe "${kind}");" <<< "${out}" \
    && ! grep -qF -- "${token}" <<< "${out}"; then
    pass=$((pass + 1))
    printf 'ok   %s\n' "${name}"
  else
    fail=$((fail + 1))
    printf 'FAIL %s\n     expected a REL004 line for %s:3 that does not print the token; got exit %s\n%s\n' \
      "${name}" "${target}" "${status}" "${out}"
  fi
  cleanup_fixture
done

case_index=0
for entry in "${DEPLOY_VALUE_NEAR_MISS[@]}"; do
  kind="${entry%%|*}"
  text="${entry#*|}"
  target="$(template_path "${case_index}")"
  case_index=$((case_index + 1))
  new_fixture
  mkdir -p "${fixture_root}/$(dirname "${target}")"
  printf '%s\n' "${text}" > "${fixture_root}/${target}"
  assert_clean "REL004 passes a ${kind} near miss in ${target%%/*}/: ${text:0:40}"
done

# Outside the templates only the hostname is read: in source and in tests.
new_fixture
write_good_package domain
printf '// SPDX-License-Identifier: Apache-2.0\nexport const origin = "https://%s";\n' \
  "${_dv_project_host}" > "${fixture_root}/packages/domain/src/origin.ts"
assert_violation "REL004 refuses the project's hostname in source" REL004 \
  "packages/domain/src/origin.ts:2: the project's real hostname; source and tests"

new_fixture
write_good_app web
printf '// SPDX-License-Identifier: AGPL-3.0-or-later\nconst url = "https://%s/health";\n' \
  "${_dv_project_host}" > "${fixture_root}/apps/web/src/origin.test.ts"
assert_violation "REL004 refuses the project's hostname in a test" REL004 \
  "apps/web/src/origin.test.ts:2: the project's real hostname"

# An ADR may name it, the tile host is every install's, and a public address
# in source is not this rule's business: only the templates are read for it.
new_fixture
write_good_package domain
{
  printf '# 0001. The hosted instance\n\nIt answers at https://%s.\n\n' "${_dv_project_host}"
  adr_sections
} > "${fixture_root}/docs/adr/0001-the-hosted-instance.md"
printf '// SPDX-License-Identifier: Apache-2.0\nexport const tiles = "https://tiles.openzigs.com";\nexport const resolver = "8.8.8.8";\n' \
  > "${fixture_root}/packages/domain/src/tiles.ts"
assert_clean "REL004 allows the hostname in an ADR, the tile host in source, and an address outside the templates"

# A template tree that is not there is reported, not passed over.
new_fixture
rm -rf "${fixture_root}/docs/self-hosting"
assert_violation "REL004 reports a missing template tree" REL004 \
  "docs/self-hosting/: not found"

# --- REL004 fails closed, and reads every path an operator pastes into (#3737) --
#
# assert_rel004 <name> <needle> <token>: a REL004 line containing the needle,
# and the token -- the value itself -- nowhere in the output.
assert_rel004() {
  local name="$1" needle="$2" token="$3" out status
  out="$(bash "${CHECKER}" "${fixture_root}" 2>&1)"
  status=$?
  # The name is printed in the public CI log (#3978).
  if _dv_name_names_host "${name}"; then
    fail=$((fail + 1))
    printf 'FAIL a REL004 case name names a host under the project'"'"'s domain (#3978); write it with _dv_case_name\n'
  elif [ "${status}" -ne 0 ] \
    && grep -qF -- "${needle}" <<< "$(grep '^REL004: ' <<< "${out}")" \
    && ! grep -qF -- "${token}" <<< "${out}"; then
    pass=$((pass + 1))
    printf 'ok   %s\n' "${name}"
  else
    fail=$((fail + 1))
    printf 'FAIL %s\n     expected a REL004 line containing "%s" that does not print the value; got exit %s\n%s\n' \
      "${name}" "${needle}" "${status}" "${out}"
  fi
  cleanup_fixture
}

# One NUL byte, or UTF-16 (what a PowerShell `>` writes), used to make grep call
# the file binary and REL004 skip it whole. Now the file is a finding of its
# own, and a value grep can still read in it is reported as well.
new_fixture
mkdir -p "${fixture_root}/apps/instance/deploy/vps"
printf '# Notes\n\nOYL_PUBLIC_ADDRESS=203.0.114.7\000 and %s\n' "${_dv_project_host}" \
  > "${fixture_root}/apps/instance/deploy/vps/notes.txt"
assert_rel004 "REL004 reports a template holding a NUL byte as not plain text" \
  "apps/instance/deploy/vps/notes.txt: not plain text" '203.0.114.7'

new_fixture
mkdir -p "${fixture_root}/apps/instance/deploy/vps"
printf '# Notes\n\nOYL_PUBLIC_ADDRESS=203.0.114.7\000 and %s\n' "${_dv_project_host}" \
  > "${fixture_root}/apps/instance/deploy/vps/notes.txt"
assert_rel004 "REL004 still reads the value in a template holding a NUL byte" \
  "apps/instance/deploy/vps/notes.txt:3: $(deploy_value_describe ipv4);" '203.0.114.7'

new_fixture
printf '# Notes\n\nOYL_PUBLIC_ADDRESS=203.0.114.7\n' | iconv -f UTF-8 -t UTF-16 \
  > "${fixture_root}/docs/self-hosting/vps.md"
assert_rel004 "REL004 reports a UTF-16 template as not plain text" \
  "docs/self-hosting/vps.md: not plain text" '203.0.114.7'

# A Latin-1 byte is not valid UTF-8, which GNU grep in a UTF-8 locale (CI's)
# would call binary without `-a`. The value beside it is still found.
new_fixture
printf '# Caf\351 notes\n\nOYL_PUBLIC_ADDRESS=203.0.114.7\n' > "${fixture_root}/docs/self-hosting/vps.md"
assert_rel004 "REL004 reads a template holding an invalid UTF-8 byte" \
  "docs/self-hosting/vps.md:3: $(deploy_value_describe ipv4);" '203.0.114.7'

# The deploy tree's walk does not prune GENERATED: a `build/` directory there
# is an image's build context, not build output.
new_fixture
mkdir -p "${fixture_root}/apps/instance/deploy/vps/build"
printf 'OYL_PUBLIC_ADDRESS=203.0.114.7\n' > "${fixture_root}/apps/instance/deploy/vps/build/notes.txt"
assert_rel004 "REL004 reads a build/ directory inside the deploy tree" \
  "apps/instance/deploy/vps/build/notes.txt:1: $(deploy_value_describe ipv4);" '203.0.114.7'

# An empty template is clean: it holds no NUL byte. (A binary in source is not a
# finding either -- only the every-kind paths must be text. The ASSET case "a
# named binary asset with a matching digest and a permitted licence passes"
# runs REL004 over one and asserts the whole checker clean.)
new_fixture
: > "${fixture_root}/docs/self-hosting/empty.md"
assert_clean "REL004 does not report an empty template"

# The hostname pass reads a file grep would call binary (`-a`, not `-I`).
new_fixture
write_good_package domain
printf '// SPDX-License-Identifier: Apache-2.0\n// \000\nexport const origin = "https://%s";\n' \
  "${_dv_project_host}" > "${fixture_root}/packages/domain/src/origin.ts"
assert_rel004 "REL004 finds the project's hostname in a source file holding a NUL byte" \
  "packages/domain/src/origin.ts:3: the project's real hostname" "${_dv_host_label}"

# Every kind is read in the workflows, the agent docs, the operator's guide and
# the files directly inside apps/instance/.
new_fixture
mkdir -p "${fixture_root}/.github/workflows"
printf 'env:\n  TARGET: 203.0.114.7\n' > "${fixture_root}/.github/workflows/deploy.yml"
assert_rel004 "REL004 reads every kind in .github/" \
  ".github/workflows/deploy.yml:2: $(deploy_value_describe ipv4);" '203.0.114.7'

new_fixture
printf '# Hosted\n\nAlerts: https://ntfy.sh/oyl-alerts-x7q2\n' > "${fixture_root}/docs/agents/hosted.md"
assert_rel004 "REL004 reads every kind in docs/agents/" \
  "docs/agents/hosted.md:3: $(deploy_value_describe ntfy);" 'oyl-alerts-x7q2'

new_fixture
printf '# Operating an instance\n\nhttps://%s.tail0a1b2c.ts.net\n' "${_dv_host_label}" \
  > "${fixture_root}/docs/operating-an-instance.md"
assert_rel004 "REL004 reads every kind in docs/operating-an-instance.md" \
  "docs/operating-an-instance.md:3: $(deploy_value_describe tailnet);" 'tail0a1b2c'

new_fixture
printf '# Instance\n\nOYL_PUBLIC_ADDRESS=203.0.114.7\n' > "${fixture_root}/apps/instance/README.md"
assert_rel004 "REL004 reads every kind in apps/instance/'s top-level files" \
  "apps/instance/README.md:3: $(deploy_value_describe ipv4);" '203.0.114.7'

# Below apps/instance/'s top level, source is read for the hostname only.
new_fixture
mkdir -p "${fixture_root}/apps/instance/docs"
printf '# Notes\n\nA resolver: 203.0.114.7\n' > "${fixture_root}/apps/instance/docs/notes.md"
assert_clean "REL004 reads apps/instance/ below its top level for the hostname only"

# The hostname in scripts/ and .github/, and in upper case (the prefilter is
# case-insensitive as well as the pattern).
new_fixture
mkdir -p "${fixture_root}/scripts"
printf '#!/usr/bin/env bash\n# SPDX-License-Identifier: AGPL-3.0-or-later\ncurl https://%s/health\n' \
  "${_dv_project_host}" > "${fixture_root}/scripts/probe.sh"
assert_rel004 "REL004 refuses the project's hostname in scripts/" \
  "scripts/probe.sh:3: the project's real hostname" "${_dv_host_label}"

new_fixture
mkdir -p "${fixture_root}/scripts"
printf '#!/usr/bin/env bash\n# SPDX-License-Identifier: AGPL-3.0-or-later\ncurl HTTPS://%s/health\n' \
  "${_dv_project_host_upper}" > "${fixture_root}/scripts/probe.sh"
assert_rel004 "REL004 refuses the project's hostname in upper case in scripts/" \
  "scripts/probe.sh:3: the project's real hostname" 'NOT-A-HOST'

new_fixture
mkdir -p "${fixture_root}/.github/workflows"
printf 'env:\n  ORIGIN: https://%s\n' "${_dv_project_host}" > "${fixture_root}/.github/workflows/probe.yml"
assert_rel004 "REL004 refuses the project's hostname in .github/" \
  ".github/workflows/probe.yml:2: $(deploy_value_describe hostname);" "${_dv_host_label}"

# Every path read for every kind is asserted present.
new_fixture
rm -rf "${fixture_root}/.github"
assert_violation "REL004 reports a missing .github/" REL004 ".github/: not found"

new_fixture
rm -f "${fixture_root}/docs/operating-an-instance.md"
assert_violation "REL004 reports a missing operator's guide" REL004 \
  "docs/operating-an-instance.md: not found"

# --- REL004 admits the hosted instance's card, and only it (#3965) -----------
#
# The owner's ruling of 2026-12-08: apps/web/hosted-instance.card, the card the
# app compiles in (#3510), may name the project's hostname on its one card line,
# when that line is a well-formed card. The hostname anywhere else in the file,
# and in any other file, still fails; and the file is read for every kind. The
# fingerprint is synthetic: 51 base32 characters and an A, padding bits zero.
card_fp='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRS''A'
card_line="oyl-instance:https://${_dv_project_host}#${card_fp}"
card_path='apps/web/hosted-instance.card'
# write_card <line...>: a fixture whose card file is a three-line comment header
# and then the lines given, one per line, so the first given is line 4.
write_card() {
  new_fixture
  write_good_app web
  {
    printf '# SPDX-License-Identifier: AGPL-3.0-or-later\n#\n# The hosted instance card.\n'
    printf '%s\n' "$@"
  } > "${fixture_root}/${card_path}"
}

write_card "${card_line}"
assert_clean "REL004 admits a well-formed card in ${card_path}"

write_card "${card_line}-hybrid" ''
assert_clean "REL004 admits a well-formed hybrid card, with a blank line after it"

write_card 'oyl-instance:https://hosted.example#PLACEHOLDER'
assert_clean "REL004 passes the committed placeholder card"

# The hostname in a comment of the same file is refused on its line, and the
# card line beside it is still admitted.
new_fixture
write_good_app web
printf '# SPDX-License-Identifier: AGPL-3.0-or-later\n# Served at https://%s.\n\n%s\n' \
  "${_dv_project_host}" "${card_line}" > "${fixture_root}/${card_path}"
out="$(bash "${CHECKER}" "${fixture_root}" 2>&1)"
status=$?
if [ "${status}" -ne 0 ] \
  && grep -qF -- "REL004: ${card_path}:2: the project's real hostname; this file admits it only as its one card line" <<< "${out}" \
  && ! grep -qF -- "${card_path}:4:" <<< "${out}" \
  && ! grep -qF -- "${_dv_host_label}" <<< "${out}"; then
  ok "REL004 refuses the hostname in a comment of ${card_path}, and admits the card line"
else
  not_ok "REL004 refuses the hostname in a comment of ${card_path}, and admits the card line" \
    "expected a REL004 line for :2 alone, without the value; got exit ${status}: ${out}"
fi
cleanup_fixture

# Two card lines are not the file's one card line: neither is admitted.
write_card "${card_line}" "${card_line}"
assert_rel004 "REL004 refuses the hostname when ${card_path} holds two card lines" \
  "${card_path}:4: $(deploy_value_describe hostname);" "${_dv_host_label}"

# A line that is not, whole, a well-formed card is not admitted. Each is the
# real hostname inside something a card parser would refuse, or a card with
# something more on its line.
card_malformed=(
  "oyl-instance:https://${_dv_project_host}#${card_fp:1}"
  "oyl-instance:https://${_dv_project_host}#${card_fp%A}B"
  "oyl-instance:https://${_dv_project_host}#${card_fp}-hybrid-x"
  "oyl-instance:http://${_dv_project_host}#${card_fp}"
  "oyl-instance:https://${_dv_project_host}:8443#${card_fp}"
  "oyl-instance:https://${_dv_project_host}/x#${card_fp}"
  "oyl-instance:https://a.${_dv_project_host}#${card_fp}"
  "oyl-instance:https://${_dv_project_host_upper}#${card_fp}"
  "card: ${card_line}"
  "${card_line} https://${_dv_project_host}"
  " ${card_line}"
  "${card_line}"$'\r'
)
for malformed in "${card_malformed[@]}"; do
  write_card "${malformed}"
  name="$(_dv_case_name "${malformed}")"
  assert_rel004 "REL004 refuses the hostname in a malformed card: ${name:0:60}" \
    "${card_path}:4: $(deploy_value_describe hostname);" "${card_fp}"
done

# A NUL byte on the card line: the shell would drop it and see a card, so a
# file that is not plain text admits nothing.
new_fixture
write_good_app web
printf '# SPDX-License-Identifier: AGPL-3.0-or-later\n%s\000\n' "${card_line}" \
  > "${fixture_root}/${card_path}"
assert_rel004 "REL004 admits no card in a ${card_path} holding a NUL byte" \
  "${card_path}:2: $(deploy_value_describe hostname);" "${_dv_host_label}"

# The file is read for every kind, not for the hostname alone.
write_card '# Box: 203.0.114.7' "${card_line}"
assert_rel004 "REL004 reads every kind in ${card_path}" \
  "${card_path}:4: $(deploy_value_describe ipv4);" '203.0.114.7'

# #3978: the walk reads a regular file only, so a symbolic link at the card
# path -- a dangling one naming a host, or one to a file elsewhere -- and a
# directory there are findings, and the link's target is never printed.
new_fixture
write_good_app web
ln -s "https://${_dv_project_host}" "${fixture_root}/${card_path}"
assert_rel004 "REL004 reports a dangling symbolic link at ${card_path}" \
  "${card_path}: not a regular file" "${_dv_host_label}"

new_fixture
write_good_app web
mkdir -p "${fixture_root}/docs/notes"
printf '%s\n' 'oyl-instance:https://hosted.example#PLACEHOLDER' > "${fixture_root}/docs/notes/card.txt"
ln -s ../../docs/notes/card.txt "${fixture_root}/${card_path}"
assert_rel004 "REL004 reports a symbolic link at ${card_path} to a card elsewhere" \
  "${card_path}: not a regular file" 'docs/notes/card.txt'

new_fixture
write_good_app web
mkdir -p "${fixture_root}/${card_path}"
assert_rel004 "REL004 reports a directory at ${card_path}" \
  "${card_path}: not a regular file" "${_dv_host_label}"

# #3978: every grep runs under LC_ALL=C. macOS's grep in a UTF-8 locale matched
# nothing on a line holding a byte that is not valid UTF-8, so a local
# `check:repo` passed what CI refused. Each red case is written after such a
# byte, one per line, and the checker runs in a UTF-8 locale.
utf8_locale="$(locale -a 2> /dev/null | grep -m1 -iE '^(C|en_US)\.utf-?8$')"
if [ -z "${utf8_locale}" ]; then
  fail=$((fail + 1))
  printf 'FAIL REL004 under a UTF-8 locale: this machine has no C.UTF-8 or en_US.UTF-8 locale to run it in\n'
else
  new_fixture
  mkdir -p "${fixture_root}/apps/instance/deploy/vps"
  for entry in "${DEPLOY_VALUE_RED[@]}"; do
    printf '\377 %s\n' "${entry#*|*|}"
  done > "${fixture_root}/apps/instance/deploy/vps/notes.txt"
  out="$(LC_ALL="${utf8_locale}" bash "${CHECKER}" "${fixture_root}" 2>&1)"
  missed=''
  case_line=0
  for entry in "${DEPLOY_VALUE_RED[@]}"; do
    case_line=$((case_line + 1))
    grep -qF -- "REL004: apps/instance/deploy/vps/notes.txt:${case_line}: $(deploy_value_describe "${entry%%|*}");" <<< "${out}" ||
      missed="${missed} ${case_line}:${entry%%|*}"
  done
  if [ -z "${missed}" ]; then
    pass=$((pass + 1))
    printf 'ok   %s\n' "REL004 finds every kind on a line holding a byte that is not UTF-8, in ${utf8_locale}"
  else
    fail=$((fail + 1))
    printf 'FAIL %s\n     missed (line:kind):%s\n' \
      "REL004 finds every kind on a line holding a byte that is not UTF-8, in ${utf8_locale}" "${missed}"
  fi
  cleanup_fixture

  # And in source, where one grep over the walk picks the files to read.
  new_fixture
  write_good_package domain
  printf '// SPDX-License-Identifier: Apache-2.0\n// \377\nexport const origin = "\377 https://%s";\n' \
    "${_dv_project_host}" > "${fixture_root}/packages/domain/src/origin.ts"
  out="$(LC_ALL="${utf8_locale}" bash "${CHECKER}" "${fixture_root}" 2>&1)"
  if grep -qF -- "REL004: packages/domain/src/origin.ts:3: $(deploy_value_describe hostname);" <<< "${out}"; then
    pass=$((pass + 1))
    printf 'ok   %s\n' "REL004 finds the hostname in source on a line holding a byte that is not UTF-8, in ${utf8_locale}"
  else
    fail=$((fail + 1))
    printf 'FAIL %s\n' "REL004 finds the hostname in source on a line holding a byte that is not UTF-8, in ${utf8_locale}"
  fi
  cleanup_fixture
fi

# The exception is one path. The hostname in any other file still fails while
# a card is admitted, and so does the same card under another app.
write_card "${card_line}"
printf '// SPDX-License-Identifier: AGPL-3.0-or-later\nconst origin = "https://%s";\n' \
  "${_dv_project_host}" > "${fixture_root}/apps/web/src/origin.ts"
assert_rel004 "REL004 refuses the hostname elsewhere under apps/ beside an admitted card" \
  "apps/web/src/origin.ts:2: $(deploy_value_describe hostname);" "${_dv_host_label}"

write_card "${card_line}"
mkdir -p "${fixture_root}/apps/mobile"
printf '%s\n' "${card_line}" > "${fixture_root}/apps/mobile/hosted-instance.card"
assert_rel004 "REL004 refuses the same card under another path" \
  "apps/mobile/hosted-instance.card:1: $(deploy_value_describe hostname);" "${_dv_host_label}"

# A pattern library that does not load is a finding, not a rule with no
# patterns: a copy of the checker beside every script but that one.
new_fixture
lib_scratch="$(mktemp -d)"
cp -R "${SCRIPT_DIR}" "${lib_scratch}/scripts"
rm -f "${lib_scratch}/scripts/deploy-values.sh"
out="$(bash "${lib_scratch}/scripts/check-repo-rules.sh" "${fixture_root}" 2>&1)"
status=$?
if [ "${status}" -ne 0 ] && grep -qF 'REL004: scripts/deploy-values.sh did not load' <<< "${out}"; then
  pass=$((pass + 1))
  printf 'ok   %s\n' "REL004 reports a pattern library that does not load"
else
  fail=$((fail + 1))
  printf 'FAIL %s\n     got exit %s\n%s\n' "REL004 reports a pattern library that does not load" "${status}" "${out}"
fi
rm -rf "${lib_scratch}"
cleanup_fixture

# --- REL001 walks the same trees every other rule walks (#229) ---------------
#
# It used to walk its own: an inline list that excluded `fixtures` and did not
# exclude `coverage`, beside a shared prune array that did the opposite. One of
# the two had to be wrong and nobody could say which, so #229 resolved it in the
# direction the rule's own severity requires -- `fixtures` is a tree this
# repository AUTHORS and commits, and a key committed there is as permanent as a
# key committed anywhere else, while `coverage` is build output that is
# gitignored and cannot carry a committed anything.
#
# Both halves of REL001 are pinned, because the two used to disagree with each
# other as well: the content half never excluded `fixtures`, so a PEM under
# `fixtures/` was already reported while a `.jks` beside it was not.

new_fixture
mkdir -p "${fixture_root}/packages/fit/fixtures"
printf 'binary\n' > "${fixture_root}/packages/fit/fixtures/release.jks"
assert_violation "a keystore under a fixtures directory is rejected" REL001 \
  "packages/fit/fixtures/release.jks"

new_fixture
mkdir -p "${fixture_root}/packages/fit/fixtures"
printf -- '-----BEGIN EC PRIVATE KEY-----\nAAAA\n-----END EC PRIVATE KEY-----\n' \
  > "${fixture_root}/packages/fit/fixtures/sample.txt"
assert_violation "a PRIVATE KEY block under a fixtures directory is rejected" REL001 \
  "packages/fit/fixtures/sample.txt"

# And the other direction: generated output is pruned by both halves, from the
# shared list. `coverage/` is written by `test:coverage` on every contributor's
# machine, so a rule that reported it would be red locally and green in CI --
# the local-only red that `.prettierignore` already carries three entries for.
new_fixture
mkdir -p "${fixture_root}/coverage/tmp"
printf 'binary\n' > "${fixture_root}/coverage/tmp/release.jks"
printf -- '-----BEGIN RSA PRIVATE KEY-----\nAAAA\n-----END RSA PRIVATE KEY-----\n' \
  > "${fixture_root}/coverage/tmp/report.json"
assert_clean "key material inside generated coverage output is pruned"

# --- .gitignore keeps the same names out of `git add` (#1761) ----------------
#
# REL001 reports a key that is already in the tree; the ignore rule is what stops
# `git add -A` staging one in the first place. It is read back through git
# itself, against this repository's real `.gitignore`, because git is the
# consumer: a pattern that looks right and that git reads differently is the
# defect. `--no-index` so a path is judged by the ignore rules alone. The names
# are REL001's name half, one per alternative.
repo_root="$(cd "${SCRIPT_DIR}/.." && pwd)"
for ignored in \
  apps/mobile/android/app/release.jks \
  apps/mobile/android/upload.keystore \
  apps/mobile/android/service-account.p12 \
  apps/mobile/android/signing.pfx \
  apps/mobile/android/signing.key \
  apps/mobile/android/keystore.properties \
  apps/mobile/android/release-key.jks.base64 \
  apps/mobile/ios/App/OnYourLeft_AppStore.mobileprovision \
  apps/mobile/ios/distribution.cer; do
  if git -C "${repo_root}" check-ignore -q --no-index -- "${ignored}"; then
    pass=$((pass + 1))
    printf 'ok   %s\n' ".gitignore ignores ${ignored}"
  else
    fail=$((fail + 1))
    printf 'FAIL %s\n     git check-ignore does not ignore it\n' ".gitignore ignores ${ignored}"
  fi
done

# --- REL002: the Android build targets a current API level (#95) -------------
#
# Checked here rather than in Gradle because nobody in this environment can run
# a Gradle build — no Android SDK, and dl.google.com is refused by the egress
# proxy. A rule that only fires inside a build nobody can run never fires.

new_fixture
mkdir -p "${fixture_root}/apps/mobile/android"
printf 'ext {\n    minSdkVersion = 24\n    targetSdkVersion = 34\n}\n' \
  > "${fixture_root}/apps/mobile/android/variables.gradle"
assert_violation "a targetSdkVersion below 36 is rejected" REL002 "targetSdkVersion 34"

new_fixture
mkdir -p "${fixture_root}/apps/mobile/android"
printf 'ext {\n    minSdkVersion = 24\n}\n' \
  > "${fixture_root}/apps/mobile/android/variables.gradle"
assert_violation "a variables.gradle with no targetSdkVersion is rejected" REL002 \
  "declares no targetSdkVersion"

new_fixture
mkdir -p "${fixture_root}/apps/mobile/android"
printf '// SPDX-License-Identifier: AGPL-3.0-or-later\next {\n    minSdkVersion = 24\n    targetSdkVersion = 36\n}\n' \
  > "${fixture_root}/apps/mobile/android/variables.gradle"
assert_clean "targetSdkVersion 36 passes"

new_fixture
mkdir -p "${fixture_root}/apps/mobile/android"
printf '// SPDX-License-Identifier: AGPL-3.0-or-later\next {\n    targetSdkVersion = 37\n}\n' \
  > "${fixture_root}/apps/mobile/android/variables.gradle"
assert_clean "a targetSdkVersion above the floor passes, rather than being pinned"

# A repository with no Android project at all must stay clean: this rule is
# about apps/mobile and must not fail every other clone.
new_fixture
assert_clean "a tree with no android/ directory is not a REL002 violation"

# --- REL002, the three ways it used to pass over a regression (#95) ----------
#
# The rule read ONE file for ONE value and took the FIRST match in it. That
# fails closed against editing that value and open against every other way the
# number reaches the build, which is the #142 shape: a selector asserted to
# exist rather than discovered. All three cases below were GREEN before #95.

# An Android project that declares no target level ANYWHERE. The rule returned
# 0 the moment variables.gradle was missing, so deleting that one file removed
# the floor entirely and the checker said the tree was clean.
new_fixture
mkdir -p "${fixture_root}/apps/mobile/android/app"
printf '// SPDX-License-Identifier: AGPL-3.0-or-later\nandroid {\n    namespace = "dev.openzigs.onyourleft"\n}\n' \
  > "${fixture_root}/apps/mobile/android/app/build.gradle"
assert_violation "an Android project that declares no target level at all is rejected" REL002 \
  "declares no targetSdkVersion"

# The other side of that: the floor follows the VALUE, not the filename. A
# project that inlines a compliant level and has no variables.gradle is
# compliant, and a rule that insisted on the file would be a rule about layout.
new_fixture
mkdir -p "${fixture_root}/apps/mobile/android/app"
printf '// SPDX-License-Identifier: AGPL-3.0-or-later\nandroid {\n    defaultConfig {\n        targetSdkVersion 36\n    }\n}\n' \
  > "${fixture_root}/apps/mobile/android/app/build.gradle"
assert_clean "a compliant level inlined in build.gradle passes without a variables.gradle"

# The override. variables.gradle says 36 and the build does not read it: the
# value the Android Gradle Plugin actually applies is the literal beside
# `targetSdkVersion` in app/build.gradle, and the shipped app targets 33.
new_fixture
mkdir -p "${fixture_root}/apps/mobile/android/app"
printf '// SPDX-License-Identifier: AGPL-3.0-or-later\next {\n    targetSdkVersion = 36\n}\n' \
  > "${fixture_root}/apps/mobile/android/variables.gradle"
printf '// SPDX-License-Identifier: AGPL-3.0-or-later\nandroid {\n    defaultConfig {\n        targetSdkVersion 33\n    }\n}\n' \
  > "${fixture_root}/apps/mobile/android/app/build.gradle"
assert_violation "a build.gradle literal below the floor is rejected, whatever variables.gradle says" \
  REL002 "targetSdkVersion 33"

# The second line. `head -1` read the first match and Gradle applies the last
# assignment, so a lower value appended below a compliant one was invisible.
new_fixture
mkdir -p "${fixture_root}/apps/mobile/android"
printf '// SPDX-License-Identifier: AGPL-3.0-or-later\next {\n    targetSdkVersion = 36\n    targetSdkVersion = 30\n}\n' \
  > "${fixture_root}/apps/mobile/android/variables.gradle"
assert_violation "a second, lower targetSdkVersion below a compliant one is rejected" REL002 \
  "targetSdkVersion 30"

# The AGP DSL spelling. `targetSdk` without the `Version` suffix is the current
# one and sets the same thing; a rule that knows only the old spelling is a rule
# a routine Gradle modernisation switches off.
new_fixture
mkdir -p "${fixture_root}/apps/mobile/android/app"
printf '// SPDX-License-Identifier: AGPL-3.0-or-later\next {\n    targetSdkVersion = 36\n}\n' \
  > "${fixture_root}/apps/mobile/android/variables.gradle"
printf '// SPDX-License-Identifier: AGPL-3.0-or-later\nandroid {\n    defaultConfig {\n        targetSdk = 34\n    }\n}\n' \
  > "${fixture_root}/apps/mobile/android/app/build.gradle"
assert_violation "the targetSdk spelling is checked too" REL002 "targetSdk 34"

# ⚠️ The two cases that keep the sweep from being a rule nobody can live with.
#
# The shipped app/build.gradle reads the ext property rather than a literal, and
# a sweep that flagged it would be reverted within a day. And a Gradle file is
# allowed to talk about API levels in a comment.
new_fixture
mkdir -p "${fixture_root}/apps/mobile/android/app"
printf '// SPDX-License-Identifier: AGPL-3.0-or-later\next {\n    targetSdkVersion = 36\n}\n' \
  > "${fixture_root}/apps/mobile/android/variables.gradle"
printf '// SPDX-License-Identifier: AGPL-3.0-or-later\nandroid {\n    defaultConfig {\n        targetSdkVersion rootProject.ext.targetSdkVersion\n    }\n}\n' \
  > "${fixture_root}/apps/mobile/android/app/build.gradle"
assert_clean "a build.gradle that reads the ext property is not a literal and passes"

new_fixture
mkdir -p "${fixture_root}/apps/mobile/android/app"
printf '// SPDX-License-Identifier: AGPL-3.0-or-later\next {\n    targetSdkVersion = 36\n}\n' \
  > "${fixture_root}/apps/mobile/android/variables.gradle"
printf '// SPDX-License-Identifier: AGPL-3.0-or-later\n// We used to set targetSdkVersion 30 here; see #95.\nandroid {\n}\n' \
  > "${fixture_root}/apps/mobile/android/app/build.gradle"
assert_clean "a line comment naming an old target level is prose, not a declaration"

# --- XML001 / XML002: an XML comment a parser will accept (#225) -------------
#
# The defect these exist for is real and shipped: `AndroidManifest.xml` landed in
# #87 as XML no parser accepts, and the first Gradle build ever run against this
# repository — months later — failed on it. LIC002 already scanned that file, but
# only for an SPDX identifier in the first five lines, so a manifest that could
# not be parsed at all passed every gate in this repository.
#
# ⚠️ The regression fixture below is the shipped comment, near enough verbatim.
# It is the case that motivated the rule, so it is the case that pins it; a
# fixture invented afterwards would be a fixture written against the fix.

# The header every XML file under apps/ needs, so that these cases exercise
# XML001/XML002 rather than LIC002. Written as a function because the second
# line of a manifest is the one place the two rules meet, and getting it wrong
# in one fixture out of eight is how a case starts asserting the wrong rule.
xml_header() {
  printf '<?xml version="1.0" encoding="utf-8"?>\n'
  printf '<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->\n'
}

manifest_path() {
  mkdir -p "${fixture_root}/apps/mobile/android/app/src/main"
  printf '%s' "${fixture_root}/apps/mobile/android/app/src/main/AndroidManifest.xml"
}

new_fixture
target="$(manifest_path)"
{ xml_header
  printf '<manifest>\n'
  printf '  <!-- a hand-written -- note -->\n'
  printf '</manifest>\n'
} > "${target}"
assert_violation "a double hyphen inside an XML comment is rejected" XML001 \
  "apps/mobile/android/app/src/main/AndroidManifest.xml:4"

# THE REGRESSION. The comment as #87 shipped it: prose using "--" as a dash,
# inside a multi-line comment, with the offending line four lines below the one
# the comment opened on. Both numbers are asserted, because "names the file and
# the line" is the acceptance criterion and a rule that reported the opening
# line alone would send a reader to a line that is fine.
new_fixture
target="$(manifest_path)"
{ xml_header
  printf '<manifest>\n'
  printf '  <!--\n'
  printf '    The connectedDevice foreground service (#87). Mandatory since Android\n'
  printf '    14 (API 34) for a service that holds a BLE link. Neither Capacitor nor\n'
  printf '    the BLE plugin ships one -- capacitor-community/bluetooth-le has no\n'
  printf '    service -- so this is hand-written.\n'
  printf '  -->\n'
  printf '  <service android:name=".RecordingService" />\n'
  printf '</manifest>\n'
} > "${target}"
assert_violation_all "the AndroidManifest.xml comment as #87 shipped it is rejected" XML001 \
  "apps/mobile/android/app/src/main/AndroidManifest.xml:7" \
  "opened at line 4"

# The same file with the em dash the rest of this repository's prose uses, which
# is exactly the fix that made the Android shell build. Without this case the
# rule above would be satisfied by a checker that rejects every comment.
new_fixture
target="$(manifest_path)"
{ xml_header
  printf '<manifest>\n'
  printf '  <!--\n'
  printf '    The connectedDevice foreground service (#87). Neither Capacitor nor\n'
  printf '    the BLE plugin ships one — capacitor-community/bluetooth-le has no\n'
  printf '    service — so this is hand-written.\n'
  printf '  -->\n'
  printf '  <service android:name=".RecordingService" />\n'
  printf '</manifest>\n'
} > "${target}"
assert_clean "the same comment with em dashes passes"

# "--->": the content ends on a hyphen abutting the terminator, which the XML
# grammar forbids for the same reason and xmllint rejects with the same message.
new_fixture
target="$(manifest_path)"
{ xml_header
  printf '<manifest>\n'
  printf '  <!-- a note ---></manifest>\n'
} > "${target}"
assert_violation "a comment closed with \"--->\" is rejected" XML001 \
  "apps/mobile/android/app/src/main/AndroidManifest.xml:4"

# --- XML002 ------------------------------------------------------------------
#
# The DOC002 failure mode, in XML. An unclosed comment does not merely hide the
# rest of the file from a reader: it hides it from the PARSER, so every element
# after it is silently absent from the document the merger sees. The rule reports
# the line the comment OPENED on, because that is the line to go and fix.

new_fixture
target="$(manifest_path)"
{ xml_header
  printf '<manifest>\n'
  printf '  <!-- the permissions below are deliberate\n'
  printf '  <uses-permission android:name="android.permission.INTERNET" />\n'
  printf '</manifest>\n'
} > "${target}"
assert_violation "an unclosed XML comment is rejected" XML002 \
  "apps/mobile/android/app/src/main/AndroidManifest.xml:4"

# Two comments on ONE line, and a comment spanning several. Both are the cases a
# naive scanner gets wrong in opposite directions — one by never leaving the
# comment state, the other by leaving it on the wrong line — and both are legal.
new_fixture
target="$(manifest_path)"
{ xml_header
  printf '<manifest>\n'
  printf '  <!-- one --><!-- two -->\n'
  printf '  <!-- a comment\n'
  printf '       that spans\n'
  printf '       three lines -->\n'
  printf '</manifest>\n'
} > "${target}"
assert_clean "several comments, on one line and across many, pass"

# The false positives that would make the rule unusable. A double hyphen is only
# forbidden INSIDE a comment: in element text, in an attribute value, and in a
# `<!--` that is text because it sits inside CDATA, it is ordinary content. The
# CDATA case is the dangerous one — read as a comment it would open one that
# never closes, and the rule would fail a well-formed file with XML002.
new_fixture
target="$(manifest_path)"
{ xml_header
  printf '<manifest>\n'
  printf '  <string name="dash">a -- b</string>\n'
  printf '  <string name="attr" value="x--y" />\n'
  printf '  <string name="raw"><![CDATA[ <!-- not a comment -- at all ]]></string>\n'
  printf '</manifest>\n'
} > "${target}"
assert_clean "a double hyphen outside a comment, and a <!-- inside CDATA, pass"

# A hyphen ending one line and another opening the next is NOT a double hyphen:
# the line break is a character between them, and libxml2 accepts it. Found by
# running this rule against xmllint over four hundred generated documents — the
# first version of the scanner carried a cross-line rule and this was its one
# false positive.
new_fixture
target="$(manifest_path)"
{ xml_header
  printf '<manifest>\n'
  printf '  <!-- a note ending on a hyphen -\n'
  printf '%s\n' '- and continuing -->'
  printf '</manifest>\n'
} > "${target}"
assert_clean "a hyphen at a line end and another at the next line start pass"

# --- XML003: an unclosed CDATA section, and the blinding it used to cause -----
#
# #229. The hole XML001/XML002 were built to close, one construct across. An
# unclosed `<![CDATA[` set the scanner's CDATA state and nothing ever cleared
# it, so every later line took the "still inside CDATA" path and BOTH rules went
# silent for the remainder of the file -- which is `DOC002`'s sticking fence
# state exactly, in the rule written because of it.
#
# ⚠️ The order of these two cases is the point. The first proves the new rule
# fires; on its own it would be satisfied by a checker that reports the unclosed
# CDATA and then stays blind, which is a fix that looks like one. The second is
# the issue's fixture A -- an unclosed CDATA FOLLOWED BY a real XML001 -- and it
# is the case that says the blinding is gone.

new_fixture
target="$(manifest_path)"
{ xml_header
  printf '<manifest>\n'
  printf '  <string name="raw"><![CDATA[ never closed\n'
  printf '</manifest>\n'
} > "${target}"
assert_violation "an unclosed CDATA section is rejected" XML003 \
  "apps/mobile/android/app/src/main/AndroidManifest.xml:4"

# THE BLINDING. Reported by the review of #228 and reproduced before #229 was
# filed: `xmllint` says "CData section not finished" and this checker said
# "clean". The `--` on the line after the opener is a violation by XML001's own
# definition, and every XML001 and XML002 defect further down that file went
# with it.
new_fixture
target="$(manifest_path)"
{ xml_header
  printf '<manifest><![CDATA[ oops\n'
  printf '  <!-- a -- b -->\n'
  printf '</manifest>\n'
} > "${target}"
assert_violations "an unclosed CDATA reports itself AND no longer hides the violation after it" \
  XML003 "apps/mobile/android/app/src/main/AndroidManifest.xml:3" \
  XML001 "apps/mobile/android/app/src/main/AndroidManifest.xml:4"

# The false positive the recovery must not introduce, and the reason it is
# conditional on the section never closing at all. A CDATA section that spans
# lines is legal and common, and everything inside it is text: a `--`, a `<!--`
# and a `-->` in there are all ordinary characters. A scanner that simply gave
# up on CDATA at the end of each line would report three violations here, in a
# file `xmllint` accepts.
new_fixture
target="$(manifest_path)"
{ xml_header
  printf '<manifest>\n'
  printf '  <string name="raw"><![CDATA[\n'
  printf '    a -- b\n'
  printf '    <!-- not a comment -- at all\n'
  printf '    still text -->\n'
  printf '  ]]></string>\n'
  printf '</manifest>\n'
} > "${target}"
assert_clean "a CDATA section spanning lines, full of comment syntax, passes"

# Two sections, the first closed and the second not. The line reported has to be
# the opener with no terminator after it, not the first opener in the file: a
# counting scanner -- two `<![CDATA[`, one `]]>`, therefore unbalanced -- would
# report line 4 and send the reader to the section that is fine.
new_fixture
target="$(manifest_path)"
{ xml_header
  printf '<manifest>\n'
  printf '  <string name="a"><![CDATA[ fine ]]></string>\n'
  printf '  <string name="b"><![CDATA[ not fine\n'
  printf '  <!-- a -- b -->\n'
  printf '</manifest>\n'
} > "${target}"
assert_violations "the second of two CDATA sections is the unclosed one" \
  XML003 "apps/mobile/android/app/src/main/AndroidManifest.xml:5" \
  XML001 "apps/mobile/android/app/src/main/AndroidManifest.xml:6"

# --- XML004: an unclosed processing instruction ------------------------------
#
# The same construct class, and the reason the processing instruction had to be
# tracked at all: #228 reported XML001 for `<?php <!-- a -- b --> ?>`, which
# `xmllint` accepts -- `Comment` is not a production inside `PIContent`, so
# those characters are PI data and not a comment. Tracking a PI fixes that false
# positive; reporting an unclosed one is what stops the fix becoming a second
# way to switch the scanner off.

new_fixture
target="$(manifest_path)"
{ xml_header
  printf '<manifest>\n'
  printf '  <?target data and no terminator\n'
  printf '</manifest>\n'
} > "${target}"
assert_violation "an unclosed processing instruction is rejected" XML004 \
  "apps/mobile/android/app/src/main/AndroidManifest.xml:4"

new_fixture
target="$(manifest_path)"
{ xml_header
  printf '<manifest>\n'
  printf '  <?php <!-- a -- b --> ?>\n'
  printf '</manifest>\n'
} > "${target}"
assert_clean "comment syntax inside a processing instruction is not a comment"

# ...and the complement, without which the case above would be satisfied by a
# checker that stopped looking at the first `<?`: a real violation AFTER a
# well-formed processing instruction is still reported.
new_fixture
target="$(manifest_path)"
{ xml_header
  printf '<manifest>\n'
  printf '  <?php <!-- a -- b --> ?>\n'
  printf '  <!-- and this one -- is ours -->\n'
  printf '</manifest>\n'
} > "${target}"
assert_violation "a violation after a processing instruction is still reported" XML001 \
  "apps/mobile/android/app/src/main/AndroidManifest.xml:5"

# The scanner marks each delimiter with a U+0001 before splitting on it, so a
# U+0001 arriving IN the input would be read as a marker and cut the line where
# no delimiter is. XML 1.0 forbids that character in a document at all, so a
# file carrying one is already broken -- but broken input is exactly what this
# rule set is pointed at, and the two cases below are the two directions it can
# go wrong in.
#
# A hyphen, a control character and a hyphen are NOT a double hyphen, for the
# same reason a hyphen either side of a line break is not: something sits
# between them. Without the input being neutralised first, the marker splits the
# content there and the two hyphens read as adjacent -- a violation reported
# against a comment that does not contain one.
new_fixture
target="$(manifest_path)"
{ xml_header
  printf '<manifest>\n'
  printf '  <!-- a -\001- b -->\n'
  printf '</manifest>\n'
} > "${target}"
assert_clean "a hyphen, a control character and a hyphen are not a double hyphen"

# And the other direction: a stray control character must not cost the scan its
# place, leaving the real violation beside it unreported.
new_fixture
target="$(manifest_path)"
{ xml_header
  printf '<manifest>\n'
  printf '  <string>\001</string><!-- a -- b -->\n'
  printf '</manifest>\n'
} > "${target}"
assert_violation "a stray control character does not derail the scan" XML001 \
  "apps/mobile/android/app/src/main/AndroidManifest.xml:4"

# A minified document: one line, three thousand comments, one of them bad. It is
# a correctness case rather than a timing one -- a suite that fails on a slow
# machine is a suite people stop running -- but it is also what the tokenised
# scan was written for. The character-position scan it replaced re-copied the
# remainder of the line at every delimiter, which is quadratic in the number of
# them; the measurements are in `check-repo-rules.sh` beside the loop.
new_fixture
target="$(manifest_path)"
{ xml_header
  awk 'BEGIN {
    printf "<manifest>"
    for (i = 0; i < 1500; i++) printf "<!-- ok --><a/>"
    printf "<!-- bad -- here -->"
    for (i = 0; i < 1500; i++) printf "<!-- ok --><a/>"
    printf "</manifest>\n"
  }'
} > "${target}"
assert_violation "one bad comment among three thousand on a single line is found" XML001 \
  "apps/mobile/android/app/src/main/AndroidManifest.xml:3"

# --- The generated trees are pruned, from the SAME list every other rule uses --
#
# `cap sync` and Gradle both write XML this repository does not author. It is
# pruned rather than exempted because it is absent from a clean clone, so an
# entry in `.spdx-exempt` naming it would itself be a LIC006 violation — the
# reasoning `source_files` already carries, which is why XML001 shares its list
# rather than retyping it.

new_fixture
mkdir -p "${fixture_root}/apps/mobile/android/app/src/main/res/xml"
printf '<config><!-- generated -- by cap sync --></config>\n' \
  > "${fixture_root}/apps/mobile/android/app/src/main/res/xml/config.xml"
mkdir -p "${fixture_root}/apps/mobile/android/capacitor-cordova-android-plugins/src/main"
printf '<manifest><!-- generated -- and unclosed\n' \
  > "${fixture_root}/apps/mobile/android/capacitor-cordova-android-plugins/src/main/AndroidManifest.xml"
mkdir -p "${fixture_root}/apps/mobile/android/app/build/intermediates"
printf '<manifest><!-- merged -- output --></manifest>\n' \
  > "${fixture_root}/apps/mobile/android/app/build/intermediates/AndroidManifest.xml"
mkdir -p "${fixture_root}/node_modules/somedep"
printf '<x><!-- vendored -- xml --></x>\n' > "${fixture_root}/node_modules/somedep/pom.xml"
assert_clean "malformed XML in a generated or vendored tree is pruned"

# And the complement, without which the case above would also pass against a
# checker that pruned everything: the same content one directory up, where this
# repository DOES author it, still fails.
new_fixture
mkdir -p "${fixture_root}/apps/mobile/android/app/src/main/res/xml"
printf '<?xml version="1.0" encoding="utf-8"?>\n<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->\n<paths><!-- ours -- and wrong --></paths>\n' \
  > "${fixture_root}/apps/mobile/android/app/src/main/res/xml/file_paths.xml"
assert_violation "the same defect one file across from the pruned one still fails" XML001 \
  "apps/mobile/android/app/src/main/res/xml/file_paths.xml:3"

# --- ASSET001..ASSET005: provenance for every committed binary ----------------
#
# #339. The gate has to exist before the first `.glb` does, because the moment
# one lands this repository is carrying an artefact nothing it owns can check.
#
# ⚠️ Every case below that asserts a violation has a GREEN complement, and the
# reason is the failure mode the rule itself exists for: "no findings" and "the
# walk found nothing to have findings about" are indistinguishable from an exit
# code. The clean case immediately after each red one is what says the binary
# was seen at all.

# A file the NUL sniff classifies as binary: a real glTF binary header, which is
# also the format #302 is about. Deliberately NOT written with an extension the
# checker could be keying on -- that is what the "unheard-of extension" case
# below turns into an assertion.
write_binary_asset() {
  local rel="$1"
  mkdir -p "$(dirname "${fixture_root}/${rel}")"
  printf 'glTF\002\000\000\000\100\000\000\000payload' > "${fixture_root}/${rel}"
}

fixture_digest() {
  if command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "${fixture_root}/$1" | cut -d' ' -f1
  else
    sha256sum "${fixture_root}/$1" | cut -d' ' -f1
  fi
}

# append_asset_entry <path> <licence> <sha256>
append_asset_entry() {
  printf '\n[[asset]]\npath = "%s"\nsource = "Some Pack, https://example.invalid/pack"\nlicence = "%s"\nread = "2026-09-16"\nsha256 = "%s"\n' \
    "$1" "$2" "$3" >> "${fixture_root}/ASSETS.toml"
}

new_fixture
write_good_app web
write_binary_asset apps/web/public/models/rider.glb
append_asset_entry apps/web/public/models/rider.glb CC0-1.0 \
  "$(fixture_digest apps/web/public/models/rider.glb)"
assert_clean "a named binary asset with a matching digest and a permitted licence passes"

new_fixture
write_good_app web
write_binary_asset apps/web/public/models/rider.glb
assert_violation "a binary asset the manifest does not name is rejected" ASSET001 \
  "apps/web/public/models/rider.glb: a committed binary that ASSETS.toml does not name"

# ⚠️ The case the whole design turns on, and #142's lesson stated as a test.
# An extension allowlist fails closed against DELETING a format and OPEN against
# adding one: a gate that knows about `.glb` is blind to the `.gltf-binary`
# beside it, and blind to a file with no extension at all. Discovery reads the
# file instead, so a format nobody has thought of is covered on the day it
# arrives rather than on the day somebody remembers to add it to a list.
new_fixture
write_good_app web
write_binary_asset apps/web/public/models/tree.gltf-binary
assert_violation "a binary with an extension no rule has ever heard of is still found" ASSET001 \
  "apps/web/public/models/tree.gltf-binary: a committed binary"

new_fixture
write_good_app web
write_binary_asset apps/web/public/models/rider
assert_violation "a binary with no extension at all is still found" ASSET001 \
  "apps/web/public/models/rider: a committed binary"

# The complement of the three above: a TEXT file nobody named is not an asset.
# Without this, "the walk reports every unnamed binary" would also be satisfied
# by a walk that reported every unnamed file, which would make the rule
# unusable and would have been caught in review rather than by a gate.
new_fixture
write_good_app web
# ⚠️ This file was `model.gltf` until #3250, when a text-format model became
# ASSET009's. The complement is still needed, so it is a text file of no kind
# any asset rule names.
mkdir -p "${fixture_root}/apps/web/public"
printf '{ "scene": 0 }\n' > "${fixture_root}/apps/web/public/scene-notes.json"
assert_clean "a text file the manifest does not name is not an asset"

# --- ASSET002: the manifest names a file that is not there --------------------

new_fixture
write_good_app web
append_asset_entry apps/web/public/models/absent.glb CC0-1.0 \
  0000000000000000000000000000000000000000000000000000000000000000
assert_violation "an entry naming a file that is not there is rejected" ASSET002 \
  "apps/web/public/models/absent.glb: no such file"

new_fixture
write_good_app web
mkdir -p "${fixture_root}/apps/web/public/models"
append_asset_entry apps/web/public/models CC0-1.0 \
  0000000000000000000000000000000000000000000000000000000000000000
assert_violation "an entry naming a directory is rejected" ASSET002 \
  "apps/web/public/models: no such file"

# A glob is reported as ASSET002 rather than as a syntax error, deliberately and
# unlike `.spdx-exempt`'s LIC006: the lookup is string equality, so a pattern
# names no file and "no such file" is the true statement about it. The case is
# here so that the difference between the two lists is asserted rather than
# assumed.
new_fixture
write_good_app web
write_binary_asset apps/web/public/models/rider.glb
append_asset_entry 'apps/web/public/models/*.glb' CC0-1.0 \
  0000000000000000000000000000000000000000000000000000000000000000
assert_violations "a glob in an entry names no file" \
  ASSET002 "apps/web/public/models/*.glb: no such file" \
  ASSET001 "apps/web/public/models/rider.glb: a committed binary"

# --- ASSET003: the bytes are not the bytes that were recorded -----------------

new_fixture
write_good_app web
write_binary_asset apps/web/public/models/rider.glb
append_asset_entry apps/web/public/models/rider.glb CC0-1.0 \
  0000000000000000000000000000000000000000000000000000000000000000
assert_violation "a digest that does not reproduce is rejected" ASSET003 \
  "apps/web/public/models/rider.glb: SHA-256 is"

# The substitution this rule is actually for: the entry stays, the file is
# swapped. Nothing else in this repository would notice.
new_fixture
write_good_app web
write_binary_asset apps/web/public/models/rider.glb
append_asset_entry apps/web/public/models/rider.glb CC0-1.0 \
  "$(fixture_digest apps/web/public/models/rider.glb)"
printf 'glTF\002\000\000\000\100\000\000\000SOMETHING ELSE' \
  > "${fixture_root}/apps/web/public/models/rider.glb"
assert_violation "an asset replaced under an unchanged entry is rejected" ASSET003 \
  "apps/web/public/models/rider.glb: SHA-256 is"

new_fixture
write_good_app web
write_binary_asset apps/web/public/models/rider.glb
printf '\n[[asset]]\npath = "apps/web/public/models/rider.glb"\nsource = "Some Pack, https://example.invalid/pack"\nlicence = "CC0-1.0"\nread = "2026-09-16"\n' \
  >> "${fixture_root}/ASSETS.toml"
assert_violation "an entry with no sha256 at all is rejected" ASSET003 \
  "apps/web/public/models/rider.glb: no SHA-256 recorded"

# A named file need not be binary, and ASSET003 still verifies it. That is what
# lets `packages/fit/fixtures/corpus/zero-length.fit` -- zero bytes, therefore
# text by the NUL rule and therefore invisible to ASSET001 -- be covered at all.
new_fixture
write_good_app web
printf 'not a binary\n' > "${fixture_root}/apps/web/public-note.txt"
append_asset_entry apps/web/public-note.txt MIT \
  0000000000000000000000000000000000000000000000000000000000000000
assert_violation "a manifest may name a text file, and its digest is still checked" ASSET003 \
  "apps/web/public-note.txt: SHA-256 is"

# --- ASSET004: the licence, judged against where the file lands ---------------

new_fixture
write_good_app web
write_binary_asset apps/web/public/models/rider.glb
append_asset_entry apps/web/public/models/rider.glb GPL-3.0-only \
  "$(fixture_digest apps/web/public/models/rider.glb)"
assert_violation "a licence on neither list is rejected, because the gate fails closed" ASSET004 \
  "apps/web/public/models/rider.glb: licence GPL-3.0-only is not permitted"

# ⚠️ This case named `CC-BY-4.0` until #357, and a reviewer who remembers that is
# reading the old file: ADR 0023 ruled on that identifier, so it is no longer an
# example of a licence nobody has ruled on. `CC-BY-SA-4.0` is — one that is two
# letters from an admitted one and carries a share-alike obligation nobody here
# has read, which is exactly the shape the fail-closed branch exists for.
new_fixture
write_good_app web
write_binary_asset apps/web/public/models/rider.glb
append_asset_entry apps/web/public/models/rider.glb CC-BY-SA-4.0 \
  "$(fixture_digest apps/web/public/models/rider.glb)"
assert_violation "a licence nobody has ruled on is rejected rather than assumed benign" ASSET004 \
  "licence CC-BY-SA-4.0 is not permitted"

# ⚠️ The path half of the rule. ADR 0015 D-2 admits CC0-1.0 in a DISTRIBUTED
# closure under `apps/` only, because an Apache-2.0 leaf package exists to be
# droppable into someone else's project. #339 says as much: "where the asset
# lands is already constrained, and the manifest is what makes that checkable".
# The pair of cases is what makes it a rule about the path rather than a rule
# about the licence -- one of them alone passes against a checker that ignores
# the path entirely.
new_fixture
write_good_package domain
write_binary_asset packages/domain/fixtures/rider.glb
append_asset_entry packages/domain/fixtures/rider.glb CC0-1.0 \
  "$(fixture_digest packages/domain/fixtures/rider.glb)"
assert_violation "a weak-copyleft licence under packages/ is rejected" ASSET004 \
  "packages/domain/fixtures/rider.glb: licence CC0-1.0 is not permitted at this path"

new_fixture
write_good_package domain
write_binary_asset packages/domain/fixtures/rider.glb
append_asset_entry packages/domain/fixtures/rider.glb Apache-2.0 \
  "$(fixture_digest packages/domain/fixtures/rider.glb)"
assert_clean "a permissive licence under packages/ passes"

new_fixture
write_good_app web
write_binary_asset apps/web/public/models/rider.glb
printf '\n[[asset]]\npath = "apps/web/public/models/rider.glb"\nsource = "Some Pack, https://example.invalid/pack"\nread = "2026-09-16"\nsha256 = "%s"\n' \
  "$(fixture_digest apps/web/public/models/rider.glb)" >> "${fixture_root}/ASSETS.toml"
assert_violation "an entry with no licence at all is rejected" ASSET004 \
  "apps/web/public/models/rider.glb: no licence recorded"

# --- ASSET004 and OFL-1.1: a font licence for a font file, under apps/ only ----
#
# ADR 0043 D-1, #991. Four cases, and each pair is what makes it a rule about
# BOTH the extension and the path rather than about the identifier: an OFL font
# under apps/ passes; the same licence on a picture under apps/ does not; the
# same font under packages/ does not; and the Reserved-Font-Name variant, which
# ADR 0043 D-3 leaves to a ruling of its own, does not either.

new_fixture
write_good_app web
write_binary_asset apps/web/src/design/fonts/display-800.woff2
append_asset_entry apps/web/src/design/fonts/display-800.woff2 OFL-1.1 \
  "$(fixture_digest apps/web/src/design/fonts/display-800.woff2)"
assert_clean "an OFL-1.1 font file under apps/ passes"

new_fixture
write_good_app web
write_binary_asset apps/web/tools/fonts/display/Display-Bold.ttf
append_asset_entry apps/web/tools/fonts/display/Display-Bold.ttf OFL-1.1 \
  "$(fixture_digest apps/web/tools/fonts/display/Display-Bold.ttf)"
assert_clean "an OFL-1.1 TrueType input under apps/ passes"

new_fixture
write_good_app web
write_binary_asset apps/web/public/models/rider.glb
append_asset_entry apps/web/public/models/rider.glb OFL-1.1 \
  "$(fixture_digest apps/web/public/models/rider.glb)"
assert_violation "OFL-1.1 on a file that is not a font is rejected" ASSET004 \
  "apps/web/public/models/rider.glb: licence OFL-1.1 is not permitted at this path"

# A name that merely CONTAINS a font extension is not a font file: the rule
# reads the last extension, not a substring.
new_fixture
write_good_app web
write_binary_asset apps/web/public/fonts/specimen.woff2.png
append_asset_entry apps/web/public/fonts/specimen.woff2.png OFL-1.1 \
  "$(fixture_digest apps/web/public/fonts/specimen.woff2.png)"
assert_violation "OFL-1.1 on a picture whose name contains a font extension is rejected" ASSET004 \
  "licence OFL-1.1 is not permitted at this path"

new_fixture
write_good_package domain
write_binary_asset packages/domain/fixtures/display-800.woff2
append_asset_entry packages/domain/fixtures/display-800.woff2 OFL-1.1 \
  "$(fixture_digest packages/domain/fixtures/display-800.woff2)"
assert_violation "an OFL-1.1 font under packages/ is rejected" ASSET004 \
  "packages/domain/fixtures/display-800.woff2: licence OFL-1.1 is not permitted at this path"

new_fixture
write_good_app web
write_binary_asset apps/web/src/design/fonts/display-800.woff2
append_asset_entry apps/web/src/design/fonts/display-800.woff2 OFL-1.1-RFN \
  "$(fixture_digest apps/web/src/design/fonts/display-800.woff2)"
assert_violation "the Reserved-Font-Name OFL variant is not admitted by the suffix" ASSET004 \
  "licence OFL-1.1-RFN is not permitted"

# --- ASSET004 and ODbL-1.0: a circuit file, in its one directory only ---------
#
# ADR 0064 D-6.2, #2293. The built-in circuits are databases derived from
# OpenStreetMap and are offered under ODbL 1.0. The licence is admitted for a
# `.json` file DIRECTLY in `apps/web/src/game/circuits/data/` and nowhere
# else: each case below moves one thing -- the directory, the depth, the
# extension, the tree -- and each must be red.

write_text_asset() {
  local rel="$1"
  mkdir -p "$(dirname "${fixture_root}/${rel}")"
  printf '{"format":"onyourleft-circuit"}\n' > "${fixture_root}/${rel}"
}

new_fixture
write_good_app web
write_text_asset apps/web/src/game/circuits/data/fixture.json
append_asset_entry apps/web/src/game/circuits/data/fixture.json ODbL-1.0 \
  "$(fixture_digest apps/web/src/game/circuits/data/fixture.json)"
assert_clean "an ODbL-1.0 circuit file in the circuits' directory passes"

new_fixture
write_good_app web
write_text_asset apps/web/src/game/circuits/fixture.json
append_asset_entry apps/web/src/game/circuits/fixture.json ODbL-1.0 \
  "$(fixture_digest apps/web/src/game/circuits/fixture.json)"
assert_violation "ODbL-1.0 outside the circuits' directory is rejected" ASSET004 \
  "apps/web/src/game/circuits/fixture.json: licence ODbL-1.0 is not permitted at this path"

new_fixture
write_good_app web
write_text_asset apps/web/src/game/circuits/data/more/fixture.json
append_asset_entry apps/web/src/game/circuits/data/more/fixture.json ODbL-1.0 \
  "$(fixture_digest apps/web/src/game/circuits/data/more/fixture.json)"
assert_violation "ODbL-1.0 in a directory below the circuits' is rejected" ASSET004 \
  "licence ODbL-1.0 is not permitted at this path"

new_fixture
write_good_app web
write_binary_asset apps/web/src/game/circuits/data/fixture.glb
append_asset_entry apps/web/src/game/circuits/data/fixture.glb ODbL-1.0 \
  "$(fixture_digest apps/web/src/game/circuits/data/fixture.glb)"
assert_violation "ODbL-1.0 on a file there that is not JSON is rejected" ASSET004 \
  "apps/web/src/game/circuits/data/fixture.glb: licence ODbL-1.0 is not permitted at this path"

new_fixture
write_good_package domain
write_text_asset packages/domain/fixtures/circuit.json
append_asset_entry packages/domain/fixtures/circuit.json ODbL-1.0 \
  "$(fixture_digest packages/domain/fixtures/circuit.json)"
assert_violation "an ODbL-1.0 file under packages/ is rejected" ASSET004 \
  "packages/domain/fixtures/circuit.json: licence ODbL-1.0 is not permitted at this path"

new_fixture
write_good_app web
write_text_asset apps/web/src/game/circuits/data/fixture.json
append_asset_entry apps/web/src/game/circuits/data/fixture.json ODbL-1.0-or-later \
  "$(fixture_digest apps/web/src/game/circuits/data/fixture.json)"
assert_violation "a suffixed ODbL identifier is not admitted there" ASSET004 \
  "licence ODbL-1.0-or-later is not permitted"

# --- ASSET004 and ODbL-1.0: a Delivery level file, in its one directory only --
#
# ADR 0065 D-7.2, #2361. The built-in Delivery levels are the second database
# admitted, at `apps/web/src/game/delivery/levels/data/` and nowhere else
# beyond the circuits' directory: the directory itself passes, and one up, one
# down and another extension there are each red.

new_fixture
write_good_app web
write_text_asset apps/web/src/game/delivery/levels/data/fixture.json
append_asset_entry apps/web/src/game/delivery/levels/data/fixture.json ODbL-1.0 \
  "$(fixture_digest apps/web/src/game/delivery/levels/data/fixture.json)"
assert_clean "an ODbL-1.0 level file in the levels' directory passes"

new_fixture
write_good_app web
write_text_asset apps/web/src/game/delivery/levels/fixture.json
append_asset_entry apps/web/src/game/delivery/levels/fixture.json ODbL-1.0 \
  "$(fixture_digest apps/web/src/game/delivery/levels/fixture.json)"
assert_violation "ODbL-1.0 one directory above the levels' is rejected" ASSET004 \
  "apps/web/src/game/delivery/levels/fixture.json: licence ODbL-1.0 is not permitted at this path"

new_fixture
write_good_app web
write_text_asset apps/web/src/game/delivery/levels/data/more/fixture.json
append_asset_entry apps/web/src/game/delivery/levels/data/more/fixture.json ODbL-1.0 \
  "$(fixture_digest apps/web/src/game/delivery/levels/data/more/fixture.json)"
assert_violation "ODbL-1.0 in a directory below the levels' is rejected" ASSET004 \
  "licence ODbL-1.0 is not permitted at this path"

new_fixture
write_good_app web
write_binary_asset apps/web/src/game/delivery/levels/data/fixture.glb
append_asset_entry apps/web/src/game/delivery/levels/data/fixture.glb ODbL-1.0 \
  "$(fixture_digest apps/web/src/game/delivery/levels/data/fixture.glb)"
assert_violation "ODbL-1.0 on a file in the levels' directory that is not JSON is rejected" ASSET004 \
  "apps/web/src/game/delivery/levels/data/fixture.glb: licence ODbL-1.0 is not permitted at this path"

# --- ASSET004 and ODbL-1.0: a preset route file, in its one directory only ---
#
# ADR 0112 D-6.2, #4335. The built-in preset routes are the third database
# admitted, at `apps/web/src/game/presets/data/` and nowhere else beyond the
# circuits' and the levels' directories: the directory itself passes, and one
# up, one down and another extension there are each red.

new_fixture
write_good_app web
write_text_asset apps/web/src/game/presets/data/fixture.json
append_asset_entry apps/web/src/game/presets/data/fixture.json ODbL-1.0 \
  "$(fixture_digest apps/web/src/game/presets/data/fixture.json)"
assert_clean "an ODbL-1.0 preset file in the presets' directory passes"

new_fixture
write_good_app web
write_text_asset apps/web/src/game/presets/fixture.json
append_asset_entry apps/web/src/game/presets/fixture.json ODbL-1.0 \
  "$(fixture_digest apps/web/src/game/presets/fixture.json)"
assert_violation "ODbL-1.0 one directory above the presets' is rejected" ASSET004 \
  "apps/web/src/game/presets/fixture.json: licence ODbL-1.0 is not permitted at this path"

new_fixture
write_good_app web
write_text_asset apps/web/src/game/presets/data/more/fixture.json
append_asset_entry apps/web/src/game/presets/data/more/fixture.json ODbL-1.0 \
  "$(fixture_digest apps/web/src/game/presets/data/more/fixture.json)"
assert_violation "ODbL-1.0 in a directory below the presets' is rejected" ASSET004 \
  "licence ODbL-1.0 is not permitted at this path"

new_fixture
write_good_app web
write_binary_asset apps/web/src/game/presets/data/fixture.glb
append_asset_entry apps/web/src/game/presets/data/fixture.glb ODbL-1.0 \
  "$(fixture_digest apps/web/src/game/presets/data/fixture.glb)"
assert_violation "ODbL-1.0 on a file in the presets' directory that is not JSON is rejected" ASSET004 \
  "apps/web/src/game/presets/data/fixture.glb: licence ODbL-1.0 is not permitted at this path"

# --- ASSET004 and ODbL-1.0: a composition file, in its one directory only ---
#
# ADR 0118's amendment of 2026-12-25, #4645. What is planted beside a built-in
# route is the fourth database admitted, at `apps/web/src/game/composed/data/`
# and nowhere else beyond the circuits', the levels' and the presets'
# directories: the directory itself passes, and one up, one down and another
# extension there are each red.

new_fixture
write_good_app web
write_text_asset apps/web/src/game/composed/data/fixture.json
append_asset_entry apps/web/src/game/composed/data/fixture.json ODbL-1.0 \
  "$(fixture_digest apps/web/src/game/composed/data/fixture.json)"
assert_clean "an ODbL-1.0 composition file in the compositions' directory passes"

new_fixture
write_good_app web
write_text_asset apps/web/src/game/composed/fixture.json
append_asset_entry apps/web/src/game/composed/fixture.json ODbL-1.0 \
  "$(fixture_digest apps/web/src/game/composed/fixture.json)"
assert_violation "ODbL-1.0 one directory above the compositions' is rejected" ASSET004 \
  "apps/web/src/game/composed/fixture.json: licence ODbL-1.0 is not permitted at this path"

new_fixture
write_good_app web
write_text_asset apps/web/src/game/composed/data/more/fixture.json
append_asset_entry apps/web/src/game/composed/data/more/fixture.json ODbL-1.0 \
  "$(fixture_digest apps/web/src/game/composed/data/more/fixture.json)"
assert_violation "ODbL-1.0 in a directory below the compositions' is rejected" ASSET004 \
  "licence ODbL-1.0 is not permitted at this path"

new_fixture
write_good_app web
write_binary_asset apps/web/src/game/composed/data/fixture.glb
append_asset_entry apps/web/src/game/composed/data/fixture.glb ODbL-1.0 \
  "$(fixture_digest apps/web/src/game/composed/data/fixture.glb)"
assert_violation "ODbL-1.0 on a file in the compositions' directory that is not JSON is rejected" ASSET004 \
  "apps/web/src/game/composed/data/fixture.glb: licence ODbL-1.0 is not permitted at this path"

# --- ASSET004 and ODbL-1.0: a built-in route's stored light, at its two places only ---
#
# ADR 0118 D-4, #4846. A route's indexes are `.json` files directly in
# `apps/web/src/game/light-data/`; its blocks and their notice are directly in
# the route's own directory under `apps/web/public/light/`. Those pass, and one
# up, one down, another file there and a block among the indexes are each red.

for light_file in apps/web/src/game/light-data/some-loop.leaf.json \
  apps/web/public/light/some-loop/LICENCE.txt; do
  new_fixture
  write_good_app web
  write_text_asset "${light_file}"
  append_asset_entry "${light_file}" ODbL-1.0 "$(fixture_digest "${light_file}")"
  assert_clean "ODbL-1.0 on ${light_file} passes"
done

new_fixture
write_good_app web
write_binary_asset apps/web/public/light/some-loop/0_-1.0123456789ab.light
append_asset_entry apps/web/public/light/some-loop/0_-1.0123456789ab.light ODbL-1.0 \
  "$(fixture_digest apps/web/public/light/some-loop/0_-1.0123456789ab.light)"
assert_clean "ODbL-1.0 on a light block in its route's directory passes"

for light_file in apps/web/public/light/0_0.0123456789ab.light \
  apps/web/public/light/some-loop/more/0_0.0123456789ab.light \
  apps/web/public/light/some-loop/more/LICENCE.txt \
  apps/web/public/light/some-loop/picture.png \
  apps/web/public/light/some-loop/index.json \
  apps/web/public/lights/some-loop/0_0.0123456789ab.light \
  apps/web/src/game/light-data/0_0.0123456789ab.light \
  apps/web/src/game/light-data/more/some-loop.leaf.json \
  packages/domain/fixtures/some-loop/0_0.0123456789ab.light; do
  new_fixture
  write_good_app web
  write_binary_asset "${light_file}"
  append_asset_entry "${light_file}" ODbL-1.0 "$(fixture_digest "${light_file}")"
  assert_violation "ODbL-1.0 on ${light_file} is rejected" ASSET004 \
    "${light_file}: licence ODbL-1.0 is not permitted at this path"
done

# --- ASSET006: a licence that requires attribution, and the entry that owes it -
#
# #357 and [ADR 0023](../docs/adr/0023-cc-by-assets-and-attribution.md). CC-BY is
# free and is admitted under `apps/` — and unlike every other identifier on
# either list it carries a CONTINUING obligation: CC BY 4.0 §3(a)(1) wants the
# creator's name, a link to the material and, under §3(a)(1)(B), an indication
# of whether it was modified. So the manifest carries those three, and #358
# generates the credits screen from them rather than from somebody's memory.
#
# ⚠️ The pairing below is what makes this a rule rather than a widened list. A
# CC-BY entry with the attribution passes; the same entry with any one of the
# three keys removed does not. Without the red half, adding `CC-BY-4.0` to a
# variable would satisfy "a CC-BY asset now passes" and leave the obligation
# entirely unchecked — which is the trade #357 says must not be made silently.

# append_attributed_entry <path> <licence> <sha256> [omit]
#
# The five keys every entry needs, plus the three ADR 0023 D-3 requires of an
# attribution licence. <omit> names one of the three to leave out.
append_attributed_entry() {
  local path="$1" licence="$2" sha="$3" omit="${4:-}"
  {
    printf '\n[[asset]]\npath = "%s"\n' "${path}"
    printf 'source = "Some Pack, https://example.invalid/pack"\n'
    printf 'licence = "%s"\nread = "2026-09-18"\nsha256 = "%s"\n' "${licence}" "${sha}"
    [ "${omit}" = "creator" ] || printf 'creator = "A Person"\n'
    [ "${omit}" = "url" ] || printf 'url = "https://example.invalid/pack/rider"\n'
    [ "${omit}" = "modified" ] || printf 'modified = "no"\n'
  } >> "${fixture_root}/ASSETS.toml"
}

new_fixture
write_good_app web
write_binary_asset apps/web/public/models/rider.glb
append_attributed_entry apps/web/public/models/rider.glb CC-BY-4.0 \
  "$(fixture_digest apps/web/public/models/rider.glb)"
assert_clean "a CC-BY asset under apps/ passes when it records the attribution it owes"

for omitted in creator url modified; do
  new_fixture
  write_good_app web
  write_binary_asset apps/web/public/models/rider.glb
  append_attributed_entry apps/web/public/models/rider.glb CC-BY-4.0 \
    "$(fixture_digest apps/web/public/models/rider.glb)" "${omitted}"
  assert_violation "a CC-BY asset recording no ${omitted} is rejected" ASSET006 \
    "records no ${omitted}"
done

# ⚠️ Two letters, and a world of obligation. `CC-BY-NC-4.0` is non-OSI — CLAUDE.md
# §3 names it beside BUSL and SSPL as failing everywhere — and it is the one
# identifier most likely to be confused for the one this ADR admits. The
# attribution keys are present here, so this case also says that recording the
# attribution does not rescue a licence the gate does not admit at all.
new_fixture
write_good_app web
write_binary_asset apps/web/public/models/rider.glb
append_attributed_entry apps/web/public/models/rider.glb CC-BY-NC-4.0 \
  "$(fixture_digest apps/web/public/models/rider.glb)"
assert_violation "CC-BY-NC is still rejected, attribution recorded or not" ASSET004 \
  "licence CC-BY-NC-4.0 is not permitted"

# The path half, exactly as for the weak set: an Apache-2.0 leaf package exists
# to be dropped into somebody else's project, and an attribution obligation is
# the last thing that should travel inside one silently.
new_fixture
write_good_package domain
write_binary_asset packages/domain/fixtures/rider.glb
append_attributed_entry packages/domain/fixtures/rider.glb CC-BY-4.0 \
  "$(fixture_digest packages/domain/fixtures/rider.glb)"
assert_violation "a CC-BY asset under packages/ is rejected however complete its attribution" ASSET004 \
  "packages/domain/fixtures/rider.glb: licence CC-BY-4.0 is not permitted at this path"

# The three keys are ACCEPTED on any entry, not only on one that owes them.
# Without this case, "creator is a known key" would be satisfied by a parser
# that only tolerated it beside a CC-BY licence, and a contributor recording
# more than the licence demands would be met with an ASSET005 for their trouble.
new_fixture
write_good_app web
write_binary_asset apps/web/public/models/rider.glb
append_attributed_entry apps/web/public/models/rider.glb CC0-1.0 \
  "$(fixture_digest apps/web/public/models/rider.glb)"
assert_clean "the attribution keys are accepted on an entry whose licence does not require them"

# ...and the complement, which is the one that stops ASSET006 becoming a rule
# about every asset in the tree. A CC0 entry owes no attribution and records
# none, and that is a clean run rather than three findings.
new_fixture
write_good_app web
write_binary_asset apps/web/public/models/rider.glb
append_asset_entry apps/web/public/models/rider.glb CC0-1.0 \
  "$(fixture_digest apps/web/public/models/rider.glb)"
assert_clean "an asset under a licence that requires no attribution owes none"

# --- ASSET007: a derived asset records how to make it again (#430) ---------
#
# ADR 0026 D-5: a derived file is reproducible from a recorded input by a
# committed script, so its entry carries four keys ADR 0022's upstream-bytes
# entries never needed -- input, inputsha256, script and tool -- plus modified,
# because a derived file is a modified one whatever its licence. The pairing is
# the point again: a complete record passes, and removing any one key fails
# naming it. Without the red half, "the parser accepts the new keys" would be
# satisfied by a parser that accepted them and checked nothing.

# append_derived_entry <path> <sha256> <script> [omit]
append_derived_entry() {
  local path="$1" sha="$2" script="$3" omit="${4:-}"
  {
    printf '\n[[asset]]\npath = "%s"\n' "${path}"
    printf 'source = "Some Scan, processed by this repository"\n'
    printf 'licence = "CC0-1.0"\nread = "2026-09-22"\nsha256 = "%s"\n' "${sha}"
    [ "${omit}" = "modified" ] || printf 'modified = "decimated"\n'
    [ "${omit}" = "input" ] || printf 'input = "https://example.invalid/a/scan"\n'
    [ "${omit}" = "inputsha256" ] || \
      printf 'inputsha256 = "%s"\n' 0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef
    [ "${omit}" = "script" ] || printf 'script = "%s"\n' "${script}"
    [ "${omit}" = "tool" ] || printf 'tool = "Blender 4.4.3"\n'
  } >> "${fixture_root}/ASSETS.toml"
}

write_pipeline_script() {
  mkdir -p "${fixture_root}/apps/web/tools"
  printf '# SPDX-License-Identifier: AGPL-3.0-or-later\nimport bpy\n' \
    > "${fixture_root}/apps/web/tools/process.py"
}

new_fixture
write_good_app web
write_pipeline_script
write_binary_asset apps/web/public/realistic/tree.glb
append_derived_entry apps/web/public/realistic/tree.glb \
  "$(fixture_digest apps/web/public/realistic/tree.glb)" apps/web/tools/process.py
assert_clean "a derived asset passes when it records its input, digest, script, tool and change"

for omitted in input inputsha256 script tool modified; do
  new_fixture
  write_good_app web
  write_pipeline_script
  write_binary_asset apps/web/public/realistic/tree.glb
  append_derived_entry apps/web/public/realistic/tree.glb \
    "$(fixture_digest apps/web/public/realistic/tree.glb)" apps/web/tools/process.py "${omitted}"
  assert_violation "a derived asset recording no ${omitted} is rejected" ASSET007 \
    "a derived asset records no ${omitted}"
done

# A script named but not committed: the recipe exists only on somebody's machine.
new_fixture
write_good_app web
write_binary_asset apps/web/public/realistic/tree.glb
append_derived_entry apps/web/public/realistic/tree.glb \
  "$(fixture_digest apps/web/public/realistic/tree.glb)" apps/web/tools/process.py
assert_violation "a derived asset whose script is not in the repository is rejected" ASSET007 \
  "script apps/web/tools/process.py is not in the repository"

# The digest has a shape, and a typo in it is a record nobody can check.
new_fixture
write_good_app web
write_pipeline_script
write_binary_asset apps/web/public/realistic/tree.glb
append_derived_entry apps/web/public/realistic/tree.glb \
  "$(fixture_digest apps/web/public/realistic/tree.glb)" apps/web/tools/process.py
sed -i.bak 's/^inputsha256 = .*/inputsha256 = "not-a-digest"/' "${fixture_root}/ASSETS.toml"
rm -f "${fixture_root}/ASSETS.toml.bak"
assert_violation "a derived asset whose input digest is not 64 hex digits is rejected" ASSET007 \
  "inputsha256 as 64 lowercase hex digits"

# ...and the complement: an upstream-bytes entry names none of the four, and
# owes none of them. ASSET007 is a rule about derived files, not every file.
new_fixture
write_good_app web
write_binary_asset apps/web/public/realistic/sky.hdr
append_asset_entry apps/web/public/realistic/sky.hdr CC0-1.0 \
  "$(fixture_digest apps/web/public/realistic/sky.hdr)"
assert_clean "an asset committed as its upstream bytes owes no derivation record"

# --- ASSET008: a vector or animation file, text or not (#937) ----------------
#
# ASSET001 finds binaries by content and so is blind to an `.svg` or a Lottie
# `.json`, both of which are text. Every red case here has a green complement
# for the reason given above ASSET001: "no findings" and "the walk never saw
# the file" read the same from an exit code.

write_svg() {
  mkdir -p "$(dirname "${fixture_root}/$1")"
  printf '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>\n' \
    > "${fixture_root}/$1"
}

# A minimal Lottie document: the three top-level keys the rule sniffs for,
# with a nested object carrying a `"v"` of its own to keep the walk honest.
write_lottie_json() {
  mkdir -p "$(dirname "${fixture_root}/$1")"
  printf '{\n  "v": "5.7.4",\n  "fr": 30,\n  "ip": 0, "op": 60, "w": 100, "h": 100,\n  "layers": [ { "ty": 4, "ks": { "o": { "a": 0, "k": 100 } } } ]\n}\n' \
    > "${fixture_root}/$1"
}

new_fixture
write_good_app web
write_svg apps/web/public/illustrations/rider.svg
assert_violation "an unnamed .svg under apps/ is rejected" ASSET008 \
  "apps/web/public/illustrations/rider.svg: a vector or animation file that ASSETS.toml does not name"

new_fixture
write_good_app web
write_svg apps/web/public/illustrations/rider.svg
append_asset_entry apps/web/public/illustrations/rider.svg CC0-1.0 \
  "$(fixture_digest apps/web/public/illustrations/rider.svg)"
assert_clean "a named CC0 .svg under apps/ passes"

new_fixture
write_good_app web
write_svg apps/web/public/illustrations/rider.svg
append_asset_entry apps/web/public/illustrations/rider.svg CC-BY-SA-4.0 \
  "$(fixture_digest apps/web/public/illustrations/rider.svg)"
assert_violation "a named CC-BY-SA-4.0 .svg is rejected, by ASSET004" ASSET004 \
  "apps/web/public/illustrations/rider.svg: licence CC-BY-SA-4.0 is not permitted"

# The extension is matched whatever its case: `.SVG` is what some exporters
# write, and a rule keyed on the lower-case spelling alone is a rename away
# from passing over it.
new_fixture
write_good_package domain
write_svg packages/domain/fixtures/Logo.SVG
assert_violation "an unnamed .SVG under packages/ is rejected, whatever the case" ASSET008 \
  "packages/domain/fixtures/Logo.SVG: a vector or animation file"

new_fixture
write_good_app web
write_lottie_json apps/web/public/animations/spin.json
assert_violation "an unnamed Lottie .json is rejected" ASSET008 \
  "apps/web/public/animations/spin.json: a vector or animation file"

new_fixture
write_good_app web
write_lottie_json apps/web/public/animations/spin.json
append_asset_entry apps/web/public/animations/spin.json CC0-1.0 \
  "$(fixture_digest apps/web/public/animations/spin.json)"
assert_clean "a named CC0 Lottie .json passes"

# ⚠️ The complement the sniff has to get right: a `package.json` is JSON, lives
# under apps/, is named in no manifest -- and is not an animation. So is a
# document that carries the three names only NESTED, or only inside a string,
# which a grep for the keys would have read as Lottie.
new_fixture
write_good_app web
printf '{ "name": "@onyourleft/web", "license": "AGPL-3.0-or-later", "version": "0.1.0", "scripts": { "v": "x", "fr": "y", "layers": "z" },\n  "description": "\\"v\\": 1, \\"fr\\": 2, \\"layers\\": []" }\n' \
  > "${fixture_root}/apps/web/package.json"
printf '[ { "v": "5.7.4", "fr": 30, "layers": [] } ]\n' > "${fixture_root}/apps/web/list.json"
assert_clean "a package.json-shaped .json, and Lottie keys only nested, are not Lottie"

# A `.riv` is binary. It is reported as ASSET008 rather than ASSET001 -- one file,
# one finding, naming its kind -- so the binary sniff must not claim it first.
new_fixture
write_good_app web
write_binary_asset apps/web/public/animations/rider.riv
assert_violation_and_silence "an unnamed .riv is rejected as ASSET008, not ASSET001" \
  ASSET008 "apps/web/public/animations/rider.riv: a vector or animation file" ASSET001

new_fixture
write_good_app web
write_binary_asset apps/web/public/animations/rider.lottie
assert_violation "an unnamed .lottie is rejected" ASSET008 \
  "apps/web/public/animations/rider.lottie: a vector or animation file"

# Pruned trees are not walked: a dependency's own SVG is its package's concern
# (DEP001 and the notices gate), and a build's output is not committed.
new_fixture
write_good_app web
write_svg apps/web/node_modules/some-icons/icon.svg
write_svg apps/web/dist/assets/icon.svg
assert_clean "an .svg under node_modules or dist is not walked"

# Outside apps/ and packages/ nothing ships, so a documentation diagram is not
# this rule's business.
new_fixture
write_good_app web
write_svg docs/diagram.svg
assert_clean "an .svg under docs/ is not reported"

# --- ASSET009: a 3D model, text or not, under one of two licences (#3250) ----
#
# ADR 0099 D-5. A `.gltf` is text, so ASSET001 never saw one; a model under MIT
# passed ASSET004; and a `source` of bare prose passed ASSET005. Every red case
# has its green complement, for the reason given above ASSET001.

# A minimal glTF 2.0 document in its TEXT form: no NUL byte anywhere.
write_text_model() {
  mkdir -p "$(dirname "${fixture_root}/$1")"
  printf '{ "asset": { "version": "2.0" }, "scenes": [ { "nodes": [] } ] }\n' \
    > "${fixture_root}/$1"
}

# append_model_entry <path> <licence> <sha256> <source>
append_model_entry() {
  printf '\n[[asset]]\npath = "%s"\nsource = "%s"\nlicence = "%s"\nread = "2026-11-26"\nsha256 = "%s"\n' \
    "$1" "$4" "$2" "$3" >> "${fixture_root}/ASSETS.toml"
}

new_fixture
write_good_app web
write_text_model apps/web/public/models/house.gltf
assert_violation "an unnamed text-format .gltf under apps/ is rejected" ASSET009 \
  "apps/web/public/models/house.gltf: a 3D model that ASSETS.toml does not name"

new_fixture
write_good_app web
write_text_model apps/web/public/models/house.gltf
append_asset_entry apps/web/public/models/house.gltf CC0-1.0 \
  "$(fixture_digest apps/web/public/models/house.gltf)"
assert_clean "a named CC0 .gltf with a link to its source passes"

# Whatever the case, and whichever of the formats: an `.OBJ` is what some
# exporters write.
new_fixture
write_good_app web
write_text_model apps/web/public/models/Track.OBJ
assert_violation "an unnamed .OBJ is rejected, whatever the case" ASSET009 \
  "apps/web/public/models/Track.OBJ: a 3D model that ASSETS.toml does not name"

# A BINARY model nobody named stays ASSET001's: one file, one finding.
new_fixture
write_good_app web
write_binary_asset apps/web/public/models/rider.glb
assert_violation_and_silence "an unnamed binary .glb is still ASSET001's, not ASSET009's" \
  ASSET001 "apps/web/public/models/rider.glb: a committed binary" ASSET009

# The licence. MIT is on ASSET004's permissive list, so until #3250 this row
# was clean: a model under a licence no ADR admits for a model.
new_fixture
write_good_app web
write_binary_asset apps/web/public/models/rider.glb
append_asset_entry apps/web/public/models/rider.glb MIT \
  "$(fixture_digest apps/web/public/models/rider.glb)"
assert_violation_and_silence "a model under MIT is rejected by ASSET009, though ASSET004 admits MIT" \
  ASSET009 "apps/web/public/models/rider.glb: licence MIT is not one a 3D model may be committed under" ASSET004

new_fixture
write_good_app web
write_binary_asset apps/web/public/models/rider.glb
append_asset_entry apps/web/public/models/rider.glb CC0-1.0 \
  "$(fixture_digest apps/web/public/models/rider.glb)"
assert_clean "a model under CC0-1.0 passes"

new_fixture
write_good_app web
write_binary_asset apps/web/public/models/rider.glb
append_asset_entry apps/web/public/models/rider.glb CC-BY-4.0 \
  "$(fixture_digest apps/web/public/models/rider.glb)"
printf 'creator = "Someone Else"\nurl = "https://example.invalid/rider"\nmodified = "no"\n' \
  >> "${fixture_root}/ASSETS.toml"
assert_clean "a model under CC-BY-4.0 with its attribution keys passes"

# A licence ASSET004 refuses is reported once, by ASSET004.
new_fixture
write_good_app web
write_binary_asset apps/web/public/models/rider.glb
append_asset_entry apps/web/public/models/rider.glb CC-BY-NC-4.0 \
  "$(fixture_digest apps/web/public/models/rider.glb)"
assert_violation_and_silence "a non-commercial model is ASSET004's finding alone" \
  ASSET004 "apps/web/public/models/rider.glb: licence CC-BY-NC-4.0 is not permitted" ASSET009

# Under packages/ the list is not applied: ASSET004 admits a permissive licence
# alone there, and a fixture this repository makes itself is Apache-2.0.
new_fixture
write_good_package domain
write_binary_asset packages/domain/fixtures/rider.glb
append_asset_entry packages/domain/fixtures/rider.glb Apache-2.0 \
  "$(fixture_digest packages/domain/fixtures/rider.glb)"
assert_clean "a model fixture under packages/ keeps the licence boundary's Apache-2.0"

# The same MIT licence on a file that is not a model is none of this rule's
# business: the list is about models.
new_fixture
write_good_app web
write_binary_asset apps/web/public/icons/splash.png
append_asset_entry apps/web/public/icons/splash.png MIT \
  "$(fixture_digest apps/web/public/icons/splash.png)"
assert_clean "a binary that is not a model keeps ASSET004's wider list"

# The source. Prose with no address cannot be opened and read again.
new_fixture
write_good_app web
write_binary_asset apps/web/public/models/rider.glb
append_model_entry apps/web/public/models/rider.glb CC0-1.0 \
  "$(fixture_digest apps/web/public/models/rider.glb)" "a pack somebody downloaded once"
assert_violation "a model whose entry carries no link to its source is rejected" ASSET009 \
  "apps/web/public/models/rider.glb: a 3D model's entry carries no https link"

# The link may be in `url` rather than in `source`.
new_fixture
write_good_app web
write_binary_asset apps/web/public/models/rider.glb
append_model_entry apps/web/public/models/rider.glb CC0-1.0 \
  "$(fixture_digest apps/web/public/models/rider.glb)" "a pack somebody downloaded once"
printf 'url = "https://example.invalid/pack"\n' >> "${fixture_root}/ASSETS.toml"
assert_clean "a model whose link is in its url key passes"

# Not a model, no link: ASSET005 asks only that a source is recorded.
new_fixture
write_good_app web
write_binary_asset apps/web/public/icons/splash.png
append_model_entry apps/web/public/icons/splash.png CC0-1.0 \
  "$(fixture_digest apps/web/public/icons/splash.png)" "drawn in this repository"
assert_clean "a binary that is not a model owes no link"

# Outside apps/ and packages/ nothing ships, as for ASSET008.
new_fixture
write_good_app web
write_text_model docs/figures/house.gltf
assert_clean "a text-format model under docs/ is not reported"

new_fixture
write_good_app web
write_text_model apps/web/node_modules/some-models/house.gltf
assert_clean "a model under node_modules is not walked"

# --- ASSET005: the manifest itself ------------------------------------------
#
# ⚠️ This is the rule without which the four above are the vacuous pass they
# exist to prevent. `check-env-example.sh` states the precedent in as many
# words: "a missing .env.example also fails -- a template that is not there
# documents nothing".

new_fixture
write_good_app web
write_binary_asset apps/web/public/models/rider.glb
rm -f "${fixture_root}/ASSETS.toml"
assert_violation "a manifest that is not there is a failure, not a pass" ASSET005 \
  "ASSETS.toml: not found"

# And with no assets at all, so that the failure is about the record rather than
# about anything it would have recorded. Deleting the gate is the failure.
new_fixture
write_good_app web
rm -f "${fixture_root}/ASSETS.toml"
assert_violation "deleting the manifest fails even in a tree with no binaries" ASSET005 \
  "ASSETS.toml: not found"

new_fixture
write_good_app web
printf 'this line is not TOML at all\n' >> "${fixture_root}/ASSETS.toml"
assert_violation "a line that is neither a comment, a header nor a key is rejected" ASSET005 \
  "not a comment, an [[asset]] header or a key"

new_fixture
write_good_app web
printf '\n[asset]\npath = "x"\n' >> "${fixture_root}/ASSETS.toml"
assert_violation "a table header that is not [[asset]] is rejected" ASSET005 \
  "expected an [[asset]] header"

# ⚠️ An unrecognised key is REFUSED rather than ignored -- ADR 0017 D-4's choice
# for the workout file, for the same reason: a key nobody reads is a claim about
# an asset that silently has no effect, and this file exists so that a claim
# about an asset is checked.
new_fixture
write_good_app web
write_binary_asset apps/web/public/models/rider.glb
append_asset_entry apps/web/public/models/rider.glb CC0-1.0 \
  "$(fixture_digest apps/web/public/models/rider.glb)"
printf 'attribution = "not a key this file has"\n' >> "${fixture_root}/ASSETS.toml"
assert_violation "an unrecognised key is refused rather than ignored" ASSET005 \
  "unknown key \"attribution\""

new_fixture
write_good_app web
printf 'path = "apps/web/stray.glb"\n' >> "${fixture_root}/ASSETS.toml"
assert_violation "a key before any [[asset]] header is rejected" ASSET005 \
  "appears before any [[asset]] header"

new_fixture
write_good_app web
printf '\n[[asset]]\nsource = "Some Pack"\nlicence = "CC0-1.0"\nread = "2026-09-16"\nsha256 = "00"\n' \
  >> "${fixture_root}/ASSETS.toml"
assert_violation "an entry with no path is rejected" ASSET005 \
  "the [[asset]] opened here names no path"

new_fixture
write_good_app web
printf '\n[[asset]]\npath = "apps/web/x.glb"\nlicence = "CC0-1.0"\nread = "2026-09-16"\nsha256 = "00"\n' \
  >> "${fixture_root}/ASSETS.toml"
assert_violation "an entry with no source is rejected" ASSET005 \
  "records no source"

new_fixture
write_good_app web
printf '\n[[asset]]\npath = "apps/web/x.glb"\nsource = "Some Pack"\nlicence = "CC0-1.0"\nsha256 = "00"\n' \
  >> "${fixture_root}/ASSETS.toml"
assert_violation "an entry with no read date is rejected" ASSET005 \
  "records no read date"

new_fixture
write_good_app web
printf '\n[[asset]]\npath = "apps/web/x.glb"\nsource = "Some Pack"\nlicence = "CC0-1.0"\nread = "16th September"\nsha256 = "00"\n' \
  >> "${fixture_root}/ASSETS.toml"
assert_violation "a read date that is not an ISO date is rejected" ASSET005 \
  "records no read date"

new_fixture
write_good_app web
printf '\n[[asset]]\npath = "apps/web/x.glb"\npath = "apps/web/y.glb"\nsource = "Some Pack"\nlicence = "CC0-1.0"\nread = "2026-09-16"\nsha256 = "00"\n' \
  >> "${fixture_root}/ASSETS.toml"
assert_violation "a duplicated key in one entry is rejected" ASSET005 \
  "duplicate key \"path\""

new_fixture
write_good_app web
printf '\n[[asset]]\npath = ""\nsource = "Some Pack"\nlicence = "CC0-1.0"\nread = "2026-09-16"\nsha256 = "00"\n' \
  >> "${fixture_root}/ASSETS.toml"
assert_violation "a key with an empty value is rejected" ASSET005 \
  "has an empty value"

# ⚠️ A manifest that does not parse stops the walk, and the walk's SILENCE is
# the assertion. A partially read entry list would report every asset named
# after the bad line as unnamed -- false statements, each of them, burying the
# one finding that is true.
# ⚠️ The entry has to be one the parse error DESTROYS, or the case is vacuous.
# A bad line beside an otherwise well-formed entry still leaves that entry in
# the list, so the asset is named either way and ASSET001 is silent for a reason
# that has nothing to do with the rule under test -- measured: that fixture is
# green against a checker with the early return deleted. A malformed entry FOR
# THE ASSET ITSELF is the one that goes missing.
new_fixture
write_good_app web
write_binary_asset apps/web/public/models/rider.glb
printf '\n[[asset]]\npath = "apps/web/public/models/rider.glb"\nsource = "Some Pack"\nlicence = "CC0-1.0"\nread = "16th September"\nsha256 = "%s"\n' \
  "$(fixture_digest apps/web/public/models/rider.glb)" >> "${fixture_root}/ASSETS.toml"
assert_violation_and_silence "a manifest that does not parse stops the walk rather than burying the finding" \
  ASSET005 "records no read date" ASSET001

# ...and that helper must still be able to say no, or the case above proves
# nothing.
#
# ⚠️ The guard deliberately does NOT reuse the ASSET005/ASSET001 pair. Under
# this checker those two can never co-occur -- any ASSET005 stops the walk, which
# is the property the case above asserts -- so a fixture built from them could
# only ever be silent, and a helper that ignored its fourth argument entirely
# would look correct. The pair here is one that genuinely can fire together: a
# single entry with both a licence nobody has ruled on and a digest that does
# not reproduce.
new_fixture
write_good_app web
write_binary_asset apps/web/public/models/rider.glb
append_asset_entry apps/web/public/models/rider.glb GPL-3.0-only \
  0000000000000000000000000000000000000000000000000000000000000000
assert_helper_fails "assert_violation_and_silence rejects a run in which the silent rule did fire" \
  assert_violation_and_silence "(expected to fail) ASSET003 was not silent" \
  ASSET004 "licence GPL-3.0-only is not permitted" ASSET003
cleanup_fixture

new_fixture
write_good_app web
write_binary_asset apps/web/public/models/rider.glb
append_asset_entry apps/web/public/models/rider.glb GPL-3.0-only \
  "$(fixture_digest apps/web/public/models/rider.glb)"
assert_helper_passes "assert_violation_and_silence accepts a rule that fired with a genuinely silent second" \
  assert_violation_and_silence "(expected to pass) ASSET003 was silent" \
  ASSET004 "licence GPL-3.0-only is not permitted" ASSET003
cleanup_fixture

# ⚠️ The record separator, which #357 moved from an exemption list to a
# positive one. `path`, `licence` and `sha256` become fields of a "|"-separated
# record, so a "|" in one would shift every field after it left -- the exact
# defect the separator comment in the checker records having already been caused
# once by a tab. That restriction is asserted here because nothing asserted it
# before, and it is the invariant the key change had to preserve.
new_fixture
write_good_app web
printf '\n[[asset]]\npath = "apps/web/a|b.glb"\nsource = "Some Pack"\nlicence = "MIT"\nread = "2026-09-18"\nsha256 = "00"\n' \
  >> "${fixture_root}/ASSETS.toml"
assert_violation "a separator character in a field-bearing value is rejected" ASSET005 \
  'key "path" has a "|" or a tab in its value'

# ...and the complement, which is what the positive list buys: a key whose value
# never becomes a field may contain anything. Without this case, "the three
# emitted keys are restricted" would be equally satisfied by restricting all of
# them, and a creator whose name carries a pipe would be an unfixable red.
new_fixture
write_good_app web
write_binary_asset apps/web/public/models/rider.glb
{
  printf '\n[[asset]]\npath = "apps/web/public/models/rider.glb"\n'
  printf 'source = "Some Pack | second edition"\nlicence = "CC-BY-4.0"\nread = "2026-09-18"\n'
  printf 'sha256 = "%s"\n' "$(fixture_digest apps/web/public/models/rider.glb)"
  printf 'creator = "A Person | A Studio"\nurl = "https://example.invalid/a?b=1|2"\n'
  printf 'modified = "merged to one geometry | rescaled"\n'
} >> "${fixture_root}/ASSETS.toml"
assert_clean "a value that never becomes a field may contain the separator"

# The traversal case. An entry has to name one file inside this repository, and
# an absolute or `..` path names something outside it -- which would also hand
# the digest step a file the repository does not contain. LIC006 refuses both in
# `.spdx-exempt` for the first reason; this rule has the second as well.
new_fixture
write_good_app web
append_asset_entry /etc/hosts MIT \
  0000000000000000000000000000000000000000000000000000000000000000
assert_violation "an absolute path is rejected" ASSET005 \
  "/etc/hosts: entries are repository-relative paths"

new_fixture
write_good_app web
append_asset_entry ../outside/rider.glb CC0-1.0 \
  0000000000000000000000000000000000000000000000000000000000000000
assert_violation "a path escaping the repository is rejected" ASSET005 \
  "../outside/rider.glb: entries are repository-relative paths"

# --- The generated trees are pruned, from the SAME list every other rule uses --
#
# A binary under a tree this repository does not author is not its asset. The
# complement below is what stops that case also passing against a checker that
# pruned everything.
#
# ⚠️ `.claude/` is on that list since #339 and is the reason this case exists in
# this shape: it holds git worktrees of OTHER branches, so without the prune a
# machine with worktrees reports another branch's forty binaries as unnamed --
# a local-only red with no fix a contributor can apply, which is the shape
# `.prettierignore` already carries the same directory for.
new_fixture
write_good_app web
write_binary_asset node_modules/somedep/blob.bin
write_binary_asset apps/web/dist/bundle.wasm
write_binary_asset .claude/worktrees/other-branch/apps/web/public/models/rider.glb
write_binary_asset apps/mobile/android/.gradle/8.14.3/fileHashes/fileHashes.bin
# #900: the bytecode Python writes beside an imported sibling module.
write_binary_asset apps/web/tools/realistic/blender/__pycache__/rider_kit.cpython-311.pyc
assert_clean "a binary in a generated, ignored or vendored tree is pruned"

new_fixture
write_good_app web
write_binary_asset apps/web/src/models/rider.glb
assert_violation "the same binary one directory across from a pruned one is found" ASSET001 \
  "apps/web/src/models/rider.glb: a committed binary"

# #900's complement: a `.pyc` NOT under `__pycache__` is a committed binary.
new_fixture
write_good_app web
write_binary_asset apps/web/tools/realistic/blender/rider_kit.pyc
assert_violation "a bytecode file outside __pycache__ is found" ASSET001 \
  "apps/web/tools/realistic/blender/rider_kit.pyc: a committed binary"

# --- SH001: no shell pipeline into `grep -q` (#743) --------------------------
#
# Every planted line is ASSEMBLED from `${P}`, a pipe held in a variable, so
# that this file carries no line SH001 would report -- "this repository passes
# its own rules" below walks it too. The planted script lands under scripts/,
# which LIC001/LIC002 do not scan, so SH001 is the only rule it can trip.
P='|'
write_script() {
  mkdir -p "${fixture_root}/scripts"
  printf '%s\n' '#!/usr/bin/env bash' 'set -uo pipefail' "$@" \
    > "${fixture_root}/scripts/example.test.sh"
}

new_fixture
write_script "out=\"${DOLLAR}(true)\"" "if printf '%s' \"\${out}\" ${P} grep -qF -- 'x'; then :; fi"
assert_violation "a printf piped into grep -qF is refused, naming the line" SH001 \
  'scripts/example.test.sh:4: a pipeline into'

new_fixture
write_script "if ! printf '%s' \"\${out:-}\" ${P} grep -q '^FAIL '; then :; fi"
assert_violation "the NEGATED form, which a lost race turns into a silent pass, is refused" SH001 \
  'scripts/example.test.sh:3: a pipeline into'

new_fixture
write_script "entry_block() { :; }" "entry_block a 1 ${P}grep -Fq 'y' && :"
assert_violation "a function piped into grep with q bundled after another flag is refused" SH001 \
  'scripts/example.test.sh:4:'

new_fixture
write_script "printf '%s' \"\${out:-}\" ${P} grep --quiet z || :"
assert_violation "--quiet is the same flag and is refused" SH001 \
  'scripts/example.test.sh:3:'

new_fixture
write_script "printf '%s' a ${P} grep \"^R: \" ${P} grep -qF -- 'n' || :"
assert_violation "the three-stage form is refused: the middle grep can die of SIGPIPE too" SH001 \
  'scripts/example.test.sh:3:'

new_fixture
write_script "x=\"${DOLLAR}(printf a ${P}" "  grep -q a)\""
assert_violation "a pipe that ENDS a line, into grep -q on the next, is refused (#758)" SH001 \
  'scripts/example.test.sh:4: a pipeline into'

new_fixture
write_script "printf a ${P}" "" "  # a comment between" "grep --quiet a || :"
assert_violation "and with a blank line and a comment between the two (#758)" SH001 \
  'scripts/example.test.sh:6:'

new_fixture
write_script "x=\"${DOLLAR}(printf a ${P} \\" "  grep -q a)\""
assert_violation "a pipe followed by a backslash continuation, into grep -q, is refused (#864)" SH001 \
  'scripts/example.test.sh:4: a pipeline into'

new_fixture
write_script "true ${P}${P} \\" "  grep -q a <<< a" "printf a \\" "  grep -q a <<< a || :"
assert_clean "a continued \`||\`, or a continuation with no pipe, is not refused (#864)"

new_fixture
write_script "true ${P}${P}" "  grep -q a <<< a" "printf a ${P}" "  grep -c a || :"
assert_clean "a line ending in \`||\`, or piped into a grep without -q, is not refused (#758)"

new_fixture
mkdir -p "${fixture_root}/tools"
printf '%s\n' '#!/usr/bin/env bash' "printf x ${P} grep -q x" > "${fixture_root}/tools/probe.sh"
assert_violation "a shell script outside scripts/ is walked as well" SH001 'tools/probe.sh:2:'

new_fixture
write_script \
  "# printf '%s' \"\${out}\" ${P} grep -q x -- a comment may name the pipeline" \
  "  # and so may an indented one: printf a ${P} grep -q a" \
  "grep -qF -- 'x' <<< \"\${out:-}\" || :" \
  "grep -q '^R: ' <<< \"\$(printf '%s' a ${P} grep 'R')\" || :" \
  "true || grep -q never <<< ''" \
  "n=0; printf '%s' \"\${#n}\" ${P} grep -c x || :" \
  "printf '%s' a ${P} grep -v q || :"
assert_clean "a here-string, a comment, \`|| grep -q\`, and a grep without -q all pass"

# --- AGENT001 / AGENT002: the root CLAUDE.md is an index ----------------------

new_fixture
mkdir -p "${fixture_root}/docs/agents"
printf '# Topic\n' > "${fixture_root}/docs/agents/ci.md"
printf '# CLAUDE.md\n\n| [docs/agents/ci.md](docs/agents/ci.md) | CI |\n' > "${fixture_root}/CLAUDE.md"
assert_clean "a topic file the index links passes"

new_fixture
mkdir -p "${fixture_root}/docs/agents"
printf '# Topic\n' > "${fixture_root}/docs/agents/ci.md"
printf '# Topic\n' > "${fixture_root}/docs/agents/orphan.md"
printf '# CLAUDE.md\n\n[ci](docs/agents/ci.md), and docs/agents/orphan.md in prose only\n' > "${fixture_root}/CLAUDE.md"
assert_violation "a topic file the index does not LINK is AGENT001" AGENT001 \
  "docs/agents/orphan.md: not linked from CLAUDE.md"

new_fixture
mkdir -p "${fixture_root}/docs/agents"
printf '# Topic\n' > "${fixture_root}/docs/agents/ci.md"
assert_violation "a topic file with no index at all is AGENT001" AGENT001 \
  "docs/agents/ci.md: there is no CLAUDE.md"

new_fixture
head -c 15360 /dev/zero | tr '\0' 'x' > "${fixture_root}/CLAUDE.md"
assert_clean "an index of exactly 15 KiB passes"

new_fixture
head -c 15361 /dev/zero | tr '\0' 'x' > "${fixture_root}/CLAUDE.md"
assert_violation "an index one byte over 15 KiB is AGENT002" AGENT002 \
  "CLAUDE.md: 15361 bytes"

# AGENT003 (#1170): an area CLAUDE.md is loaded whenever a session works
# beneath it, so each has a budget of its own -- anywhere below the root, at
# any depth, and not inside node_modules, which is not ours to keep short.
new_fixture
mkdir -p "${fixture_root}/apps/web" "${fixture_root}/packages"
head -c 8192 /dev/zero | tr '\0' 'x' > "${fixture_root}/apps/web/CLAUDE.md"
head -c 8192 /dev/zero | tr '\0' 'x' > "${fixture_root}/packages/CLAUDE.md"
assert_clean "area CLAUDE.md files of exactly 8 KiB pass"

new_fixture
mkdir -p "${fixture_root}/apps/web"
head -c 8193 /dev/zero | tr '\0' 'x' > "${fixture_root}/apps/web/CLAUDE.md"
assert_violation "an area CLAUDE.md one byte over 8 KiB is AGENT003" AGENT003 \
  "apps/web/CLAUDE.md: 8193 bytes"

new_fixture
mkdir -p "${fixture_root}/packages/sensors/web-bluetooth"
head -c 8193 /dev/zero | tr '\0' 'x' > "${fixture_root}/packages/sensors/web-bluetooth/CLAUDE.md"
assert_violation "a NARROWER area CLAUDE.md under packages/ is held to 8 KiB too" AGENT003 \
  "packages/sensors/web-bluetooth/CLAUDE.md: 8193 bytes"

new_fixture
mkdir -p "${fixture_root}/apps/web/node_modules/somebody"
head -c 8193 /dev/zero | tr '\0' 'x' > "${fixture_root}/apps/web/node_modules/somebody/CLAUDE.md"
assert_clean "a CLAUDE.md inside node_modules is not an area file"

new_fixture
mkdir -p "${fixture_root}/scripts/fixtures"
head -c 8193 /dev/zero | tr '\0' 'x' > "${fixture_root}/scripts/fixtures/CLAUDE.md"
assert_violation "a CLAUDE.md outside apps/ and packages/ is held to 8 KiB too" AGENT003 \
  "scripts/fixtures/CLAUDE.md: 8193 bytes"

# --- PRESET001: the built-in preset routes have a size ceiling ----------------
#
# #4335, ADR 0112 D-2.3, owner ruling 2026-12-13: 512 KiB a preset file and
# 2 MiB for them all, in raw bytes as committed. Each edge is held both ways,
# and so is what is counted: only `.json` directly in the directory and not a
# dotfile, through a `data/` that is a link, a link by what it points at, and a
# link that points at nothing or at anything but a regular file is a finding.

# preset_file <name> <bytes>: a preset file of exactly that many bytes.
preset_file() {
  mkdir -p "${fixture_root}/apps/web/src/game/presets/data"
  head -c "$2" /dev/zero | tr '\0' 'x' > "${fixture_root}/apps/web/src/game/presets/data/$1"
}

new_fixture
preset_file a.json 524288
assert_clean "a preset file of exactly 512 KiB passes"

new_fixture
preset_file a.json 524289
assert_violation "a preset file one byte over 512 KiB is PRESET001" PRESET001 \
  "apps/web/src/game/presets/data/a.json: 524289 bytes, over the 524288-byte (512 KiB) ceiling"

new_fixture
preset_file a.json 524288
preset_file b.json 524288
preset_file c.json 524288
preset_file d.json 524288
assert_clean "preset files of exactly 2 MiB in all pass"

new_fixture
preset_file a.json 524288
preset_file b.json 524288
preset_file c.json 524288
preset_file d.json 524288
preset_file e.json 1
assert_violation "preset files one byte over 2 MiB in all are PRESET001" PRESET001 \
  "apps/web/src/game/presets/data: 2097153 bytes of preset files in all, over the 2097152-byte (2 MiB) ceiling"

new_fixture
preset_file a.json 524288
preset_file b.json 524288
preset_file c.json 524288
preset_file d.json 524288
preset_file LICENCE-ODbL.txt 524289
preset_file notes.json.txt 524289
mkdir -p "${fixture_root}/apps/web/src/game/presets/data/more"
head -c 524289 /dev/zero | tr '\0' 'x' > "${fixture_root}/apps/web/src/game/presets/data/more/e.json"
assert_clean "a file the loader does not read, beside the presets or below them, is not counted"

new_fixture
preset_file a.json 1
head -c 524289 /dev/zero | tr '\0' 'x' > "${fixture_root}/big.bin.txt"
ln -s ../../../../../../big.bin.txt "${fixture_root}/apps/web/src/game/presets/data/b.json"
assert_violation "a preset linked to a file over 512 KiB is counted by what it points at" PRESET001 \
  "apps/web/src/game/presets/data/b.json: 524289 bytes"

new_fixture
preset_file a.json 1
ln -s nowhere.json "${fixture_root}/apps/web/src/game/presets/data/b.json"
assert_violation "a preset link that points at nothing is PRESET001" PRESET001 \
  "apps/web/src/game/presets/data/b.json: cannot be read"

new_fixture
mkdir -p "${fixture_root}/elsewhere" "${fixture_root}/apps/web/src/game/presets"
head -c 524289 /dev/zero | tr '\0' 'x' > "${fixture_root}/elsewhere/a.json"
ln -s ../../../../../elsewhere "${fixture_root}/apps/web/src/game/presets/data"
assert_violation "a data directory that is a link is followed, as the loader's glob follows it" PRESET001 \
  "apps/web/src/game/presets/data/a.json: 524289 bytes"

new_fixture
preset_file a.json 1
preset_file .big.json 524289
assert_clean "a dotfile is not counted, as the loader's glob skips it"

new_fixture
preset_file a.json 1
ln -s /dev/null "${fixture_root}/apps/web/src/game/presets/data/b.json"
assert_violation "a preset linked to a device is PRESET001 and is not read" PRESET001 \
  "apps/web/src/game/presets/data/b.json: not a regular file or a link to one"

# --- REL005: the hosted box runs Docker Hardened Images (#3776) ---------------

# vps_compose <yaml lines...>: a VPS compose file with these lines under one service.
vps_compose() {
  mkdir -p "${fixture_root}/apps/instance/deploy/vps"
  { printf 'services:\n  one:\n'; printf '    %s\n' "$@"; } > "${fixture_root}/apps/instance/deploy/vps/compose.yaml"
}
final_from() {
  printf 'FROM %s AS install\nFROM %s\n' "${DHI_DEV}" "$1" > "${fixture_root}/apps/instance/Dockerfile"
}

new_fixture
assert_clean "a Dockerfile on the DHI mirror, by digest, passes REL005"

new_fixture
final_from 'node:26-bookworm-slim'
assert_violation "Docker Hub's node image back in the final stage fails" REL005 \
  "apps/instance/Dockerfile:2: FROM node:26-bookworm-slim is not pinned by digest"

new_fixture
final_from "node:26-bookworm-slim@${SHA}"
assert_violation "the same image pinned by digest still fails: it is not a DHI" REL005 \
  "apps/instance/Dockerfile:2: FROM node:26-bookworm-slim@${SHA} is not a Docker Hardened Image"

for lookalike in "ghcr.io/openzigs/node:26@${SHA}" "ghcr.io/openzigs/dhi-node:26@${SHA}" \
  "ghcr.io/openzigs.example/dhi/node:26@${SHA}" "dhi.io/node:26@${SHA}" \
  "docker.io/openzigs/dhi/node:26@${SHA}"; do
  new_fixture
  final_from "${lookalike}"
  assert_violation "an image outside ghcr.io/openzigs/dhi/ fails: ${lookalike%%@*}" REL005 \
    "FROM ${lookalike} is not a Docker Hardened Image"
done

new_fixture
final_from "ghcr.io/openzigs/dhi/node:26.14.0-debian13"
assert_violation "a DHI by tag alone fails" REL005 "is not pinned by digest"

# #3778: the tag and one path segment are required, the shape the mirror
# writes and scripts/verify-dhi-pins.sh lists, so every pin REL005 accepts is
# one that is verified in the required check.
for unlisted in "ghcr.io/openzigs/dhi/node@${SHA}" "ghcr.io/openzigs/dhi/library/node:26@${SHA}"; do
  new_fixture
  final_from "${unlisted}"
  assert_violation "a DHI pin verify-dhi-pins.sh would not list fails: ${unlisted%%@*}" REL005 \
    "FROM ${unlisted} is not a Docker Hardened Image from the project's mirror (ghcr.io/openzigs/dhi/<name>:<tag>@sha256:...)"
done

new_fixture
final_from scratch
assert_violation "scratch fails: it is not a DHI either" REL005 "FROM scratch is not pinned by digest"

new_fixture
# The literal ${BASE} is the Dockerfile's, not this shell's.
# shellcheck disable=SC2016
final_from '${BASE}'
assert_violation "an image from a build argument fails, as unreadable" REL005 \
  "FROM \${BASE} comes from a variable"

new_fixture
printf 'FROM --platform=linux/amd64 %s AS build\nfrom BUILD as run\nCOPY --from=build /a /a\nCOPY --from=0 /b /b\n' \
  "${DHI_DEV}" > "${fixture_root}/apps/instance/Dockerfile"
assert_clean "a stage, by name in any case or by index, is not an image"

new_fixture
printf 'FROM %s\nCOPY --chown=1000:1000 --from=busybox:1@%s /bin/sh /bin/sh\n' \
  "${DHI_RUN}" "${SHA}" > "${fixture_root}/apps/instance/Dockerfile"
assert_violation "COPY --from= an outside image fails" REL005 \
  "apps/instance/Dockerfile:2: COPY --from= busybox:1@${SHA} is not a Docker Hardened Image"

# #3778 (#3779's review, F3): the forms that pull an image and were read as clean.
new_fixture
printf 'FROM %s\nCOPY \\\n  --chown=1000:1000 \\\n  # a comment inside the instruction\n  --from=busybox:1@%s /bin/sh /bin/sh\n' \
  "${DHI_RUN}" "${SHA}" > "${fixture_root}/apps/instance/Dockerfile"
assert_violation "COPY --from= on a continuation line fails, reported at the instruction's first line" REL005 \
  "apps/instance/Dockerfile:2: COPY --from= busybox:1@${SHA} is not a Docker Hardened Image"

new_fixture
# The backticks are the Dockerfile's escape character, not this shell's.
# shellcheck disable=SC2016
printf '# escape=`\nFROM %s\nCOPY `\n  --from=busybox:1@%s /bin/sh /bin/sh\n' \
  "${DHI_RUN}" "${SHA}" > "${fixture_root}/apps/instance/Dockerfile"
assert_violation "a continuation with the escape character a directive names is joined too" REL005 \
  "apps/instance/Dockerfile:3: COPY --from= busybox:1@${SHA} is not a Docker Hardened Image"

new_fixture
printf 'FROM %s\n# a note ending in the escape character \\\nCOPY --from=busybox:1@%s /bin/sh /bin/sh\n' \
  "${DHI_RUN}" "${SHA}" > "${fixture_root}/apps/instance/Dockerfile"
assert_violation "a comment ending in the escape character does not swallow the next instruction" REL005 \
  "apps/instance/Dockerfile:3: COPY --from= busybox:1@${SHA} is not a Docker Hardened Image"

new_fixture
printf 'FROM \\\n  %s\n' "node:26@${SHA}" > "${fixture_root}/apps/instance/Dockerfile"
assert_violation "a FROM continued onto the next line is read" REL005 \
  "apps/instance/Dockerfile:1: FROM node:26@${SHA} is not a Docker Hardened Image"

new_fixture
printf 'FROM %s AS install\nRUN --network=none --mount=type=bind,FROM=busybox:1@%s,target=/b true\nFROM %s\n' \
  "${DHI_DEV}" "${SHA}" "${DHI_RUN}" > "${fixture_root}/apps/instance/Dockerfile"
assert_violation "RUN --mount from= an outside image fails" REL005 \
  "apps/instance/Dockerfile:2: RUN --mount from= busybox:1@${SHA} is not a Docker Hardened Image"

new_fixture
printf 'FROM %s AS install\nRUN \\\n  --mount=type=cache,target=/c \\\n  --mount=type=bind,from=alpine,target=/a true\nFROM %s\n' \
  "${DHI_DEV}" "${DHI_RUN}" > "${fixture_root}/apps/instance/Dockerfile"
assert_violation "RUN --mount from= on a continuation line, by tag, fails" REL005 \
  "apps/instance/Dockerfile:2: RUN --mount from= alpine is not pinned by digest"

new_fixture
printf 'FROM %s AS install\nFROM %s\nRUN --mount=type=bind,from=install,target=/i --mount=from=0,target=/z true\nRUN echo --mount=from=busybox\n' \
  "${DHI_DEV}" "${DHI_RUN}" > "${fixture_root}/apps/instance/Dockerfile"
assert_clean "RUN --mount from= a stage, by name or index, passes, and a command's own words are not options"

new_fixture
printf '# syntax=docker/dockerfile:1\nFROM %s\n' "${DHI_RUN}" > "${fixture_root}/apps/instance/Dockerfile"
assert_violation "a # syntax= frontend by tag fails" REL005 \
  "apps/instance/Dockerfile:1: # syntax= docker/dockerfile:1 is not pinned by digest"

new_fixture
printf '#SYNTAX = docker/dockerfile:1@%s\nFROM %s\n' "${SHA}" "${DHI_RUN}" > "${fixture_root}/apps/instance/Dockerfile"
assert_violation "a # syntax= frontend by digest still fails: it is not a DHI" REL005 \
  "apps/instance/Dockerfile:1: # syntax= docker/dockerfile:1@${SHA} is not a Docker Hardened Image"

new_fixture
printf 'FROM %s\nONBUILD COPY --from=busybox:1@%s /bin/sh /bin/sh\n' "${DHI_RUN}" "${SHA}" \
  > "${fixture_root}/apps/instance/Dockerfile"
assert_violation "an ONBUILD COPY --from= an outside image fails" REL005 \
  "apps/instance/Dockerfile:2: COPY --from= busybox:1@${SHA} is not a Docker Hardened Image"

# #3803's review: three forms Docker honours that REL005 read as clean. Each
# was checked against `docker buildx build --check` (Docker 29.5) before its
# case was written.
#
# 1. `// syntax=` on the first line: BuildKit runs that image as the frontend.
#    Fail closed: a line whose first word is not an instruction is a finding.
new_fixture
printf '// syntax=busybox:1@%s\nFROM %s\n' "${SHA}" "${DHI_RUN}" > "${fixture_root}/apps/instance/Dockerfile"
assert_violation "a // syntax= line fails: its first word is no instruction" REL005 \
  "apps/instance/Dockerfile:1: '//' is not a Dockerfile instruction"

new_fixture
printf '{"syntax": "busybox:1@%s"}\nFROM %s\n' "${SHA}" "${DHI_RUN}" > "${fixture_root}/apps/instance/Dockerfile"
assert_violation "a JSON syntax line fails the same way" REL005 \
  "apps/instance/Dockerfile:1: '{\"syntax\":' is not a Dockerfile instruction"

new_fixture
printf 'FROM %s\n--from=busybox:1@%s\n' "${DHI_RUN}" "${SHA}" > "${fixture_root}/apps/instance/Dockerfile"
assert_violation "an option on a line of its own, continuing nothing, fails" REL005 \
  "apps/instance/Dockerfile:2: '--from=busybox:1@${SHA}' is not a Dockerfile instruction"

new_fixture
printf '# check=skip=all\nFROM %s\n' "${DHI_RUN}" > "${fixture_root}/apps/instance/Dockerfile"
assert_violation "a leading parser directive other than syntax and escape fails" REL005 \
  "apps/instance/Dockerfile:1: parser directive # check= is not one REL005 reads"

new_fixture
printf 'FROM %s AS install\nRUN <<EOF\ntrue\nEOF\nFROM %s\n' "${DHI_DEV}" "${DHI_RUN}" > "${fixture_root}/apps/instance/Dockerfile"
assert_violation "a heredoc fails: its lines are not read" REL005 \
  "apps/instance/Dockerfile:2: a heredoc (<<EOF) is not read by REL005"

# 2. A blank line inside a continued instruction: Docker skips it and keeps
#    joining, so the `--from=` after it belongs to the COPY.
new_fixture
printf 'FROM %s\nCOPY \\\n\n   \t\n  --from=busybox:1@%s /bin/sh /bin/sh\n' "${DHI_RUN}" "${SHA}" \
  > "${fixture_root}/apps/instance/Dockerfile"
assert_violation "COPY --from= after a blank line inside the continuation fails, as the COPY's" REL005 \
  "apps/instance/Dockerfile:2: COPY --from= busybox:1@${SHA} is not a Docker Hardened Image"

new_fixture
printf 'FROM %s\nCOPY --from=busybox:1@%s /bin/sh /bin/sh %s' "${DHI_RUN}" "${SHA}" "\\" \
  > "${fixture_root}/apps/instance/Dockerfile"
assert_violation "an instruction still continued at the end of the file is read" REL005 \
  "apps/instance/Dockerfile:2: COPY --from= busybox:1@${SHA} is not a Docker Hardened Image"

# 3. `# escape=` is honoured only in the leading directives, before the first
#    instruction, comment or blank line. Docker ignores it anywhere else and
#    keeps the backslash, so the backslash continuation is still joined.
for before in 'an instruction' 'a comment' 'a blank line'; do
  new_fixture
  {
    case "${before}" in
      'an instruction') printf 'FROM %s\n' "${DHI_RUN}" ;;
      'a comment') printf '# a comment\n' ;;
      'a blank line') printf '\n' ;;
    esac
    # The backtick is the Dockerfile's escape character, not this shell's.
    # shellcheck disable=SC2016
    printf '# escape=`\nFROM %s\nCOPY \\\n  --from=busybox:1@%s /bin/sh /bin/sh\n' "${DHI_RUN}" "${SHA}"
  } > "${fixture_root}/apps/instance/Dockerfile"
  assert_violation "a # escape= after a ${before} is not honoured: the backslash still continues" REL005 \
    "apps/instance/Dockerfile:4: COPY --from= busybox:1@${SHA} is not a Docker Hardened Image"
done

new_fixture
printf '# syntax=%s\n#escape=\\\nFROM %s\n' "${DHI_RUN}" "${DHI_RUN}" > "${fixture_root}/apps/instance/Dockerfile"
assert_clean "leading # syntax= on the mirror and # escape=\\ pass"

# #3803's second review: five more forms Docker honours that REL005 read as
# clean. Each was checked with a real `docker buildx build` (Docker 29.5)
# against a name that cannot resolve: Docker went to fetch the image named.
# REL005 now reads a narrower language rather than chasing BuildKit's parser,
# and BuildKit's own provenance (IMG012, scripts/check-build-provenance.sh) is
# the authoritative check in the required job.
#
# 1-3. Docker joins a continued line with nothing between the two parts, so a
#      continuation that splits a word is refused.
new_fixture
printf 'FROM %s AS install\nFROM %s\nCOPY --from=install\\\ner.example/x:1@%s /a /b\n' \
  "${DHI_DEV}" "${DHI_RUN}" "${SHA}" > "${fixture_root}/apps/instance/Dockerfile"
assert_violation "a stage name continued mid-word in COPY --from= fails" REL005 \
  "apps/instance/Dockerfile:4: a line continuation splits a word"

new_fixture
printf 'FROM %s AS install\nFROM install\\\ner.example/x:1@%s\n' "${DHI_DEV}" "${SHA}" \
  > "${fixture_root}/apps/instance/Dockerfile"
assert_violation "a stage name continued mid-word in FROM fails" REL005 \
  "apps/instance/Dockerfile:3: a line continuation splits a word"

new_fixture
printf 'FROM %s\nCOPY --fr\\\n# a comment between\n\nom=busybox:1@%s /a /b\n' "${DHI_RUN}" "${SHA}" \
  > "${fixture_root}/apps/instance/Dockerfile"
assert_violation "a flag name continued mid-word, past a comment and a blank line, fails" REL005 \
  "apps/instance/Dockerfile:5: a line continuation splits a word"

new_fixture
printf 'FROM %s\nCOPY --link\\\n  --from=busybox:1@%s /a /b\n' "${DHI_RUN}" "${SHA}" \
  > "${fixture_root}/apps/instance/Dockerfile"
assert_violation "a continuation whose next line is indented is joined, as Docker joins it, and read" REL005 \
  "apps/instance/Dockerfile:2: COPY --from= busybox:1@${SHA} is not a Docker Hardened Image"

# 4. A quote in a flag: BuildKit reads --mount's value as CSV and drops the
#    quotes, and unquotes a flag's name too.
new_fixture
printf 'FROM %s AS install\nRUN --mount=type=bind,"from=busybox:1@%s",target=/m true\nFROM %s\n' \
  "${DHI_DEV}" "${SHA}" "${DHI_RUN}" > "${fixture_root}/apps/instance/Dockerfile"
assert_violation "a quoted field in --mount fails" REL005 \
  "apps/instance/Dockerfile:2: the flag --mount=type=bind,\"from=busybox:1@${SHA}\",target=/m is not a plain --name=value"

new_fixture
printf 'FROM %s\nCOPY --"from"=busybox:1@%s /a /b\n' "${DHI_RUN}" "${SHA}" \
  > "${fixture_root}/apps/instance/Dockerfile"
assert_violation "a quoted flag name fails" REL005 \
  "apps/instance/Dockerfile:2: the flag --\"from\"=busybox:1@${SHA} is not a plain --name=value"

# 5. Whitespace other than space and tab: Docker splits flags on any Unicode
#    space, and this reader on space and tab.
new_fixture
printf 'FROM %s\nCOPY --link\f--from=busybox:1@%s /a /b\n' "${DHI_RUN}" "${SHA}" \
  > "${fixture_root}/apps/instance/Dockerfile"
assert_violation "a form feed between two flags fails" REL005 \
  "apps/instance/Dockerfile:2: a control character"

new_fixture
printf 'FROM %s\nCOPY --link\xc2\xa0--from=busybox:1@%s /a /b\n' "${DHI_RUN}" "${SHA}" \
  > "${fixture_root}/apps/instance/Dockerfile"
assert_violation "a no-break space between two flags fails" REL005 \
  "apps/instance/Dockerfile:2: an instruction line that is not printable ASCII"

new_fixture
printf 'FROM %s AS install\nRUN 1<<EOF\ntrue\nEOF\nFROM %s\n' "${DHI_DEV}" "${DHI_RUN}" \
  > "${fixture_root}/apps/instance/Dockerfile"
assert_violation "a heredoc with a descriptor in front fails as well" REL005 \
  "apps/instance/Dockerfile:2: a heredoc (1<<EOF) is not read by REL005"

new_fixture
printf '# A note \xe2\x80\x94 with a dash\nFROM %s AS install\nRUN true \\\n  && true\nFROM %s\nCOPY --from=install \\\n/a /b\n' \
  "${DHI_DEV}" "${DHI_RUN}" > "${fixture_root}/apps/instance/Dockerfile"
assert_clean "a continuation between words, and other text in a comment, pass"

for name in Containerfile Containerfile.proxy proxy.Containerfile; do
  new_fixture
  mkdir -p "${fixture_root}/apps/instance/deploy/vps/proxy"
  printf 'FROM caddy:2@%s\n' "${SHA}" > "${fixture_root}/apps/instance/deploy/vps/proxy/${name}"
  assert_violation "a ${name} under deploy/vps/ is read as a Dockerfile" REL005 \
    "apps/instance/deploy/vps/proxy/${name}:1: FROM caddy:2@${SHA} is not a Docker Hardened Image"
done

new_fixture
rm "${fixture_root}/apps/instance/Dockerfile"
assert_violation "a missing apps/instance/Dockerfile fails rather than passing unread" REL005 \
  "apps/instance/Dockerfile: not found"

# The committed Dockerfile and exception list pass, and the mutation #3776
# names -- Docker Hub's node image back in the final stage -- is red on them.
new_fixture
cp "${SCRIPT_DIR}/../apps/instance/Dockerfile" "${fixture_root}/apps/instance/Dockerfile"
cp "${SCRIPT_DIR}/../apps/instance/deploy/image-exceptions.txt" \
  "${fixture_root}/apps/instance/deploy/image-exceptions.txt"
assert_clean "the committed Dockerfile and exception list pass REL005"

new_fixture
cp "${SCRIPT_DIR}/../apps/instance/deploy/image-exceptions.txt" \
  "${fixture_root}/apps/instance/deploy/image-exceptions.txt"
awk -v hub='node:26-bookworm-slim' '/^FROM /{n++} /^FROM / && n==2 {print "FROM " hub; next} {print}' \
  "${SCRIPT_DIR}/../apps/instance/Dockerfile" > "${fixture_root}/apps/instance/Dockerfile"
assert_violation "the committed Dockerfile with node:26-bookworm-slim in its final stage fails" REL005 \
  "FROM node:26-bookworm-slim is not pinned by digest"

# The VPS deploy (#3729): compose `image:` lines, and any Dockerfile under it.
new_fixture
vps_compose "image: ${DHI_RUN}"
assert_clean "a VPS service on a DHI by digest passes"

new_fixture
vps_compose "image: ghcr.io/openzigs/dhi/caddy:2.11.9-debian13 # the proxy"
assert_violation "a VPS image: with its @sha256: dropped fails" REL005 \
  "apps/instance/deploy/vps/compose.yaml:3: image: ghcr.io/openzigs/dhi/caddy:2.11.9-debian13 is not pinned by digest"

new_fixture
vps_compose "image: 'docker.io/library/nginx:1@${SHA}'"
assert_violation "an unlisted non-DHI image fails, quotes read past" REL005 \
  "image: docker.io/library/nginx:1@${SHA} is not a Docker Hardened Image"

new_fixture
vps_compose "image: restic/restic:0.18.1@${SHA}"
assert_clean "restic, named in the exception list, passes by digest"

new_fixture
vps_compose "image: restic/restic:0.18.1"
assert_violation "an excepted image by tag alone still fails" REL005 \
  "image: restic/restic:0.18.1 is not pinned by digest"

new_fixture
vps_compose "image: restic/restic:0.18.1@${SHA}"
printf '# nothing excepted\n' > "${fixture_root}/apps/instance/deploy/image-exceptions.txt"
assert_violation "restic removed from the exception list while still in use fails" REL005 \
  "image: restic/restic:0.18.1@${SHA} is not a Docker Hardened Image"

new_fixture
vps_compose "image: \${OYL_INSTANCE_IMAGE:?set it}" "image: \${OYL_INSTANCE_IMAGE}" \
  "image: &proxy ${DHI_RUN}"
assert_clean "the instance image by its variable, and an anchor on image:, pass"

# #3779's review, F4: the compose forms a line reader cannot read are refused,
# failing closed, and the one form it reads still passes beside them.
new_fixture
mkdir -p "${fixture_root}/apps/instance/deploy/vps"
printf 'x-image: &image\n  image: %s\nservices:\n  one:\n    <<: *image\n    environment:\n      OYL_INSTANCE_IMAGE: x\n' \
  "${DHI_RUN}" > "${fixture_root}/apps/instance/deploy/vps/compose.yaml"
assert_clean "a merge key whose anchored mapping has its own image: line passes"

new_fixture
mkdir -p "${fixture_root}/apps/instance/deploy/vps"
printf 'x-img: &img docker.io/library/nginx:1\nservices:\n  one:\n    image: *img\n' \
  > "${fixture_root}/apps/instance/deploy/vps/compose.yaml"
assert_violation "an alias on image: whose anchor is set on another key fails" REL005 \
  "apps/instance/deploy/vps/compose.yaml:4: image: *img is an alias"

for form in "one: {image: docker.io/library/nginx:1}" "'image': docker.io/library/nginx:1" \
  '"image": docker.io/library/nginx:1' 'image : docker.io/library/nginx:1' '? image' \
  'x: [a, {image: nginx}]'; do
  new_fixture
  vps_compose "${form}"
  assert_violation "image as a key in a form REL005 does not read fails: ${form}" REL005 \
    "apps/instance/deploy/vps/compose.yaml:3: names \`image\` as a key in a form REL005 does not read"
done

for key in 'build: .' 'build:' '- build:' 'dockerfile_inline: FROM nginx' 'extends:' '"include":' 'include:'; do
  new_fixture
  vps_compose "${key}"
  case "${key}" in
    dockerfile_inline*) ;;
    *)
      assert_violation "${key} under deploy/vps/ fails" REL005 \
        "apps/instance/deploy/vps/compose.yaml:3: \`"
      continue ;;
  esac
  # dockerfile_inline: alone is not a key REL005 refuses: it lives under the
  # build: that is, and a build: is refused wherever it is.
  assert_clean "dockerfile_inline: without its build: is just a key"
done

# #3806's review: build/extends/include and an escaped key, in the forms a line
# start anchor missed. `docker compose config` accepts every one of them.
for form in 'svc: {build: {context: ., dockerfile_inline: "FROM docker.io/library/nginx:1"}}' \
  'svc: {extends: {file: ../home/compose.yaml, service: x}}' 'x: [a, {"build": .}]' \
  '? build' '- ? "extends"' '? include'; do
  new_fixture
  vps_compose "${form}"
  assert_violation "build, extends or include in a form past the line start fails: ${form}" REL005 \
    "apps/instance/deploy/vps/compose.yaml:3: \`"
done

for form in '"\x69mage": docker.io/library/nginx:1' 'svc: {"\x69mage": nginx}' '? "\x69mage"' \
  '"b\u0075ild": .'; do
  new_fixture
  vps_compose "${form}"
  assert_violation "a double-quoted key with an escape fails: ${form}" REL005 \
    "apps/instance/deploy/vps/compose.yaml:3: a double-quoted key with an escape"
done

# #3806's security review: eight forms `docker compose config` resolved to an
# unpinned image that REL005 read as clean, and a build smuggled the same way.
# A carriage return, U+2028 or U+0085 ends a YAML comment; the reader skipped
# the line as a comment.
for form in $'# note\r    image: docker.io/library/nginx:1' \
  $'# note\r    build: {context: ., dockerfile_inline: "FROM docker.io/library/nginx:1"}'; do
  new_fixture
  vps_compose "${form}"
  assert_violation "a carriage return inside a comment line fails: ${form##*$'\r'}" REL005 \
    "apps/instance/deploy/vps/compose.yaml:3: a control character"
done
for break in $'\xe2\x80\xa8' $'\xe2\x80\xa9' $'\xc2\x85'; do
  new_fixture
  vps_compose "# note${break}    image: docker.io/library/nginx:1"
  assert_violation "a Unicode line break inside a comment line fails: $(printf '%s' "${break}" | od -An -tx1 | tr -d ' ')" REL005 \
    "apps/instance/deploy/vps/compose.yaml:3: a line that is not printable ASCII"
done

new_fixture
mkdir -p "${fixture_root}/apps/instance/deploy/vps"
printf 'x-k: &k image\nservices:\n  one:\n    *k : docker.io/library/nginx:1\n' \
  > "${fixture_root}/apps/instance/deploy/vps/compose.yaml"
assert_violation "an alias as a key fails" REL005 \
  "apps/instance/deploy/vps/compose.yaml:4: an alias other than a merge key's"

for form in '? |-' '? >-' '?' '- ?'; do
  new_fixture
  vps_compose "${form}" "  image" ": docker.io/library/nginx:1"
  assert_violation "a complex key with the key on the next line fails: ${form}" REL005 \
    "apps/instance/deploy/vps/compose.yaml:3: a complex key"
done
new_fixture
vps_compose '? |-' '  build' ':' '  context: .' '  dockerfile_inline: "FROM docker.io/library/nginx:1"'
assert_violation "a build: written as a block-scalar complex key fails" REL005 \
  "apps/instance/deploy/vps/compose.yaml:3: a complex key"

new_fixture
vps_compose '!!binary aW1hZ2U=: docker.io/library/nginx:1'
assert_violation "a tagged key fails: !!binary spells image" REL005 \
  "apps/instance/deploy/vps/compose.yaml:3: a tag"

for link in vps/compose.override.yaml home/compose.yaml; do
  new_fixture
  mkdir -p "${fixture_root}/apps/instance/deploy/vps" "${fixture_root}/apps/instance/deploy/home"
  printf 'services:\n  one:\n    image: docker.io/library/nginx:1\n' > "${fixture_root}/elsewhere.yaml"
  ln -s ../../../../elsewhere.yaml "${fixture_root}/apps/instance/deploy/${link}"
  assert_violation "a symbolic link under deploy/ fails: ${link}" REL005 \
    "apps/instance/deploy/${link}: a symbolic link"
done

# #3806's second security review: a complex key inside a flow collection that
# spans lines, and an image mounted as a volume. `docker compose config`
# resolved each to an unpinned image (or an inline Dockerfile).
for form in 'evil: { ?|  image|: docker.io/library/nginx:1 }' \
  'evil: { ?|  "image"|: docker.io/library/nginx:1 }' \
  '<<: { ?|  image|: docker.io/library/nginx:1 }' \
  '<<: [ ?|  image|: docker.io/library/nginx:1 ]' \
  'evil: { ?|  build|: {context: ., dockerfile_inline: "FROM docker.io/library/nginx:1"} }' \
  'evil: {|  ? image|  : docker.io/library/nginx:1 }'; do
  new_fixture
  IFS='|' read -r -a lines <<< "${form}"
  vps_compose "${lines[@]}"
  assert_violation "a flow collection over several lines fails: ${form%%|*}" REL005 \
    "apps/instance/deploy/vps/compose.yaml:3: a \`{\` or \`[\` that does not close on its line"
done
for form in 'x: { ? a }' 'x: [a, ? b]' 'x: [a,? b]'; do
  new_fixture
  vps_compose "${form}"
  assert_violation "a complex key after { [ or , fails: ${form}" REL005 \
    "apps/instance/deploy/vps/compose.yaml:3: a complex key"
done
for form in '- type: image' '- "type": "image"' "- {type: image, source: docker.io/library/nginx:1, target: /x}" \
  '- type:' '- type: &t image' '- type: !!str image'; do
  new_fixture
  vps_compose "volumes:" "  ${form}" "    source: docker.io/library/nginx:1" "    target: /x"
  assert_violation "a volume type that is not volume, bind or tmpfs on its line fails: ${form}" REL005 \
    "apps/instance/deploy/vps/compose.yaml:4: a \`type:\` that is not"
done
new_fixture
mkdir -p "${fixture_root}/apps/instance/deploy/home"
printf 'services:\n  x:\n    volumes:\n      - type: image\n        source: nginx\n        target: /x\n' \
  > "${fixture_root}/apps/instance/deploy/home/compose.yaml"
assert_violation "type: image anywhere else under deploy/ fails" REL005 \
  "apps/instance/deploy/home/compose.yaml:4: \`type: image\` mounts an image"
new_fixture
vps_compose "image: ${DHI_RUN}" "command: ['node', 'a', '\${X:-[}']" 'entrypoint: ["a", "{"]' \
  "x: {a: [b, c]} # [ in a comment" "volumes:" "  - type: bind" "    source: ." "    target: /x" \
  "  - {type: tmpfs, target: /y}" "  - type: volume # data" "environment:" "  A: \${X:-[}"
assert_clean "a flow collection closed on its line, brackets in quotes, a variable and a comment, and bind, tmpfs and volume types pass"

new_fixture
vps_compose "build:" "  dockerfile_inline: FROM docker.io/library/nginx:1"
assert_violation "a build: with dockerfile_inline: fails at the build:" REL005 \
  "apps/instance/deploy/vps/compose.yaml:3: \`build:\` can bring in an image"

new_fixture
vps_compose "image: ${DHI_RUN}" "# image: docker.io/library/nginx:1" "environment:" \
  "  OYL_INSTANCE_IMAGE: \${OYL_INSTANCE_IMAGE:?set the instance image built from a tag}" \
  "  x-instance-image: y" "<<: *instance-image"
assert_clean "a comment, an upper-case IMAGE and a key ending in -image are not image keys"

for name in compose.json proxy.toml job.nomad; do
  new_fixture
  mkdir -p "${fixture_root}/apps/instance/deploy/vps"
  printf '{"services": {"one": {"image": "nginx"}}}\n' > "${fixture_root}/apps/instance/deploy/vps/${name}"
  assert_violation "a ${name} under deploy/vps/ fails: REL005 does not read its type" REL005 \
    "apps/instance/deploy/vps/${name}: a file type REL005 does not read"
done

new_fixture
mkdir -p "${fixture_root}/apps/instance/deploy/vps/caddy"
printf '#!/usr/bin/env bash\n# SPDX-License-Identifier: AGPL-3.0-or-later\n' \
  > "${fixture_root}/apps/instance/deploy/vps/smoke.sh"
printf '# SPDX-License-Identifier: AGPL-3.0-or-later\n' > "${fixture_root}/apps/instance/deploy/vps/caddy/Caddyfile"
printf '# SPDX-License-Identifier: AGPL-3.0-or-later\nA=\n' \
  > "${fixture_root}/apps/instance/deploy/vps/instance.env.example"
printf '<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->\n# x\n' > "${fixture_root}/apps/instance/deploy/vps/README.md"
printf 'notes\n' > "${fixture_root}/apps/instance/deploy/vps/notes.txt"
mkdir -p "${fixture_root}/apps/instance/deploy/vps/alloy"
printf '// SPDX-License-Identifier: AGPL-3.0-or-later\nlogging {\n  level = "error"\n}\n' \
  > "${fixture_root}/apps/instance/deploy/vps/alloy/config.alloy"
assert_clean "a script, the Caddyfile, the .env template, prose and Alloy's config under deploy/vps/ pass"

# #3803's third review: no workflow passes a named build context.
for form in 'docker build --build-context base=docker-image://nginx:1 -f apps/instance/Dockerfile .' \
  'build-contexts: |'; do
  new_fixture
  mkdir -p "${fixture_root}/.github/workflows"
  printf 'name: x\njobs:\n  b:\n    steps:\n      - run: %s\n' "${form}" > "${fixture_root}/.github/workflows/build.yml"
  assert_violation "a workflow with a named build context fails: ${form%% *}" REL005 \
    ".github/workflows/build.yml:5: a named build context can replace a stage"
done

new_fixture
mkdir -p "${fixture_root}/.github/workflows"
printf 'name: x\n# never --build-context here\njobs: {}\n' > "${fixture_root}/.github/workflows/build.yml"
assert_clean "a workflow comment that names --build-context passes"

# The committed VPS deploy passes, beside the committed Dockerfile.
new_fixture
while IFS= read -r tracked; do
  mkdir -p "$(dirname "${fixture_root}/${tracked}")"
  cp "${SCRIPT_DIR}/../${tracked}" "${fixture_root}/${tracked}"
done < <(git -C "${SCRIPT_DIR}/.." ls-files apps/instance/deploy/vps)
cp "${SCRIPT_DIR}/../apps/instance/deploy/image-exceptions.txt" \
  "${fixture_root}/apps/instance/deploy/image-exceptions.txt"
assert_clean "the committed deploy/vps/ passes REL005"

new_fixture
vps_compose "image: \${OYL_INSTANCE_IMAGE:-docker.io/library/node:latest}"
assert_violation "a default that names another image for the instance variable fails" REL005 \
  "comes from a variable"

# #3731: the restic image built on the box from deploy/vps/restic/Dockerfile.
new_fixture
vps_compose "image: \${OYL_RESTIC_IMAGE:?set it}" "image: \${OYL_RESTIC_IMAGE}"
assert_clean "the restic image by its variable passes"

new_fixture
vps_compose "image: \${OYL_RESTIC_IMAGE:-restic/restic:0.18.1}"
assert_violation "a default that names the upstream restic image for the restic variable fails" REL005 \
  "comes from a variable"

new_fixture
vps_compose "image: \${PROXY_IMAGE:-caddy:2}"
assert_violation "any other variable fails, as unreadable" REL005 \
  "image: \${PROXY_IMAGE:-caddy:2} comes from a variable"

new_fixture
mkdir -p "${fixture_root}/apps/instance/deploy/vps/restic"
printf 'FROM golang:1.25@%s AS build\nFROM %s\n' "${SHA}" "${DHI_RUN}" \
  > "${fixture_root}/apps/instance/deploy/vps/restic/Dockerfile"
assert_violation "a Dockerfile the VPS deploy builds is held to it too" REL005 \
  "apps/instance/deploy/vps/restic/Dockerfile:1: FROM golang:1.25@${SHA} is not a Docker Hardened Image"

# The exception list itself.
new_fixture
rm "${fixture_root}/apps/instance/deploy/image-exceptions.txt"
assert_violation "a missing exception list fails" REL005 \
  "apps/instance/deploy/image-exceptions.txt: not found"

for entry in 'docker.io/restic/restic DHI has no restic image' 'docker.io/restic/restic #3776' \
  'docker.io/restic/restic:0.18 #3776 a tag' "docker.io/restic/restic@${SHA} #3776 a digest" \
  'Docker.io/Restic #3776 capitals'; do
  new_fixture
  printf '%s\n' "${entry}" > "${fixture_root}/apps/instance/deploy/image-exceptions.txt"
  assert_violation "a malformed exception fails: ${entry:0:40}" REL005 \
    "apps/instance/deploy/image-exceptions.txt:1: not '<repository> #<issue> <reason>'"
done

new_fixture
vps_compose "image: docker.io/restic/restic@${SHA}"
printf 'restic/restic #3776 short form\n' > "${fixture_root}/apps/instance/deploy/image-exceptions.txt"
assert_clean "an exception in Docker Hub's short form matches the long form"

# --- The real repository is NOT checked here (#1076) ---------------------------
#
# This suite used to end by running the checker over this repository and
# requiring it clean. CI runs exactly that command -- `bash
# scripts/check-repo-rules.sh` -- beside this suite in the same step, so the
# case ran the whole checker a second time for no finding the first run could
# miss; the owner dropped it on 2026-10-03 for CI time. Run the checker itself
# (`pnpm run check:repo` runs both) to know whether the tree is clean.

# --- The roadmap sync's own suite (#1348) --------------------------------------
#
# scripts/sync-roadmap.py is the nightly roadmap board sync, and its workflow
# (roadmap.yml) runs on a schedule only, so nothing on a pull request would run
# its tests. It runs here because this suite is already a step of the required
# check, and adding a step would mean touching rules.yml (docs/agents/ci.md
# section 4c). Standard library only: the runner's python3 is all it needs, and
# a missing python3 is a failure, not a skip.
if out="$(python3 -I "${SCRIPT_DIR}/sync-roadmap.test.py" 2>&1)"; then
  pass=$((pass + 1))
  printf 'ok   %s\n' "scripts/sync-roadmap.test.py passes"
else
  fail=$((fail + 1))
  printf 'FAIL %s\n%s\n' "scripts/sync-roadmap.test.py passes" "${out}"
fi

# The same, for scripts/pr-moves-issue-to-now.py (#4175): its workflow is not a
# required check, so its tests, and the guarantees of the workflow file itself,
# run here.
if out="$(python3 -I "${SCRIPT_DIR}/pr-moves-issue-to-now.test.py" 2>&1)"; then
  pass=$((pass + 1))
  printf 'ok   %s\n' "scripts/pr-moves-issue-to-now.test.py passes"
else
  fail=$((fail + 1))
  printf 'FAIL %s\n%s\n' "scripts/pr-moves-issue-to-now.test.py passes" "${out}"
fi

printf '\n%s passed, %s failed\n' "${pass}" "${fail}"
[ "${fail}" -eq 0 ]
