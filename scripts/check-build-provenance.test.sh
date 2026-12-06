#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Tests for scripts/check-build-provenance.sh -- #3778 (#3803's second review).
#
# Each case copies the checker into a throwaway repository beside a stand-in
# scripts/mirror-dhi-image.sh, which prints the pin list a case writes to
# ${tmp}/pins (or fails, when ${tmp}/pins-fail exists), and gives it a buildx
# metadata file the case writes. The materials are shaped as BuildKit writes
# them: read from a real `BUILDX_METADATA_PROVENANCE=max docker buildx build
# --metadata-file` of the instance's two bases, and of a build that mounted
# another image with a quoted `--mount` field (Docker 29.5, buildx 0.34).
#
# Needs bash and jq. No Docker, no registry.
#
# Run: bash scripts/check-build-provenance.test.sh

set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CHECK="${SCRIPT_DIR}/check-build-provenance.sh"

pass=0
fail=0
tmp=""
out=""
code=0

cleanup() { [ -n "${tmp}" ] && rm -rf "${tmp}"; }
trap cleanup EXIT

ok() { pass=$((pass + 1)); printf 'ok   %s\n' "$1"; }
bad() {
  fail=$((fail + 1))
  printf 'FAIL %s\n' "$1"
  printf '%s\n' "${out}" | sed 's/^/     | /'
}

DEV='822eaea8d315dfbf3c19deb79c6fd129fb569fd617b04649b1f958955eb27b6d'
RUN='c20350296f22c621dfe9dea5fc50d149721b6261c20a1862e069caf076ab2b47'
OTHER='29172d09b5bc18e830ee72cb587f969766f6305b479daacab52575e1bbc27469'

new_fixture() {
  cleanup
  tmp="$(mktemp -d)"
  mkdir -p "${tmp}/repo/scripts"
  cp "${CHECK}" "${tmp}/repo/scripts/check-build-provenance.sh"
  cat > "${tmp}/repo/scripts/mirror-dhi-image.sh" <<'FAKE'
#!/usr/bin/env bash
[ "${1:-}" = --list ] || exit 99
[ -f "${OYL_FAKE_DIR}/pins-fail" ] && { printf 'mirror-dhi-image: DHM001 a listing failure\n' >&2; exit 1; }
cat "${OYL_FAKE_DIR}/pins"
FAKE
  printf 'node:26.14.0-debian13-dev@sha256:%s\nnode:26.14.0-debian13@sha256:%s\n' "${DEV}" "${RUN}" > "${tmp}/pins"
}

# material <uri> <sha256 hex>: one SLSA material, as BuildKit writes it.
material() { printf '{"uri":"%s","digest":{"sha256":"%s"}}' "$1" "$2"; }
dhi() { printf 'pkg:docker/ghcr.io/openzigs/dhi/node@%s?digest=sha256:%s&platform=linux%%2Famd64' "$1" "$2"; }

# provenance <material JSON>...: a v0.2 metadata file with these materials.
provenance() {
  local IFS=,
  printf '{"buildx.build.ref":"x/y/z","buildx.build.provenance":{"buildType":"https://mobyproject.org/buildkit@v1","materials":[%s],"invocation":{"parameters":{"frontend":"dockerfile.v0"}}}}' \
    "$*" > "${tmp}/metadata.json"
}
both() {
  provenance "$(material "$(dhi 26.14.0-debian13-dev "${DEV}")" "${DEV}")" \
    "$(material "$(dhi 26.14.0-debian13 "${RUN}")" "${RUN}")" "$@"
}

run_check() {
  out="$(OYL_FAKE_DIR="${tmp}" bash "${tmp}/repo/scripts/check-build-provenance.sh" "${1-${tmp}/metadata.json}" 2>&1)"
  code=$?
}
assert_exit() {
  if [ "${code}" -eq "$2" ]; then ok "$1"; else bad "$1 (exit ${code}, wanted $2)"; fi
}
assert_says() {
  if grep -qF -- "$2" <<< "${out}"; then ok "$1"; else bad "$1 (no '$2')"; fi
}

# --- Green ------------------------------------------------------------------------

new_fixture
both
run_check
assert_exit "the instance's two bases, each a listed pin, pass" 0
assert_says 'and it says how many it read' 'every one of the 2 image(s)'
assert_says 'naming each' "resolved ghcr.io/openzigs/dhi/node:26.14.0-debian13-dev@sha256:${DEV}, a verified pin"

new_fixture
printf '{"buildx.build.provenance":{"buildDefinition":{"resolvedDependencies":[%s]}}}' \
  "$(material "$(dhi 26.14.0-debian13 "${RUN}")" "${RUN}")" > "${tmp}/metadata.json"
run_check
assert_exit 'SLSA v1 resolvedDependencies are read too' 0

new_fixture
provenance "$(material "pkg:docker/ghcr.io/openzigs/dhi/node@26.14.0-debian13?digest=sha256:${RUN}" "${RUN}")"
run_check
assert_exit 'a reference with no platform (an index resolved as such) passes' 0

# --- BPV003: an image that is not a listed pin -----------------------------------

new_fixture
both "$(material "pkg:docker/registry@3?digest=sha256:${OTHER}&platform=linux%2Farm64" "${OTHER}")"
run_check
assert_exit 'an image mounted with a quoted --mount field (Docker Hub) fails' 1
assert_says 'as BPV003, naming it' "BPV003 the build resolved pkg:docker/registry@3?digest=sha256:${OTHER}"

for uri in \
  "pkg:docker/installer.example/x@1?digest=sha256:${DEV}" \
  "pkg:docker/ghcr.io/openzigs/dhi-node@26.14.0-debian13?digest=sha256:${RUN}" \
  "pkg:docker/ghcr.io/openzigs/node@26.14.0-debian13?digest=sha256:${RUN}" \
  "pkg:docker/ghcr.io/openzigs/dhi/library/node@26.14.0-debian13?digest=sha256:${RUN}" \
  "pkg:docker/ghcr.io/openzigs/dhi/node?digest=sha256:${RUN}" \
  "pkg:docker/docker/dockerfile@1?digest=sha256:${OTHER}" \
  "pkg:docker/ghcr.io/openzigs/dhi/node@26.14.0-debian13?digest=sha256:${RUN}&platform=linux%2Famd64&x=y" \
  "pkg:docker/ghcr.io/openzigs/dhi/node@26.14.0-debian13?digest=sha256:${RUN}\\tx" \
  "pkg:docker/ghcr.io/openzigs/dhi/node@26.14.0-debian13?digest=sha256:${RUN}\\n${RUN}"; do
  new_fixture
  both "$(material "${uri}" "${RUN}")"
  run_check
  assert_exit "an image that is not a tagged pin on the mirror fails: ${uri:11:52}" 1
  assert_says 'as BPV003' 'BPV003'
done

for registry in docker.io/library ghcr.io/openzigs ghcr.io/openzigs/dhi/x dhi.io; do
  new_fixture
  provenance "$(material "pkg:docker/${registry}/node@26.14.0-debian13?digest=sha256:${RUN}" "${RUN}")"
  run_check
  assert_exit "a listed name, tag and digest from ${registry}/ instead of the mirror fails" 1
  assert_says 'as BPV003, off the mirror' "BPV003 the build resolved pkg:docker/${registry}/node@"
done

new_fixture
both "$(material "$(dhi 26.14.0-debian13 "${OTHER}")" "${OTHER}")"
run_check
assert_exit 'a mirror image whose digest is not a listed pin fails' 1
assert_says 'as BPV003, unlisted' "BPV003 the build resolved ghcr.io/openzigs/dhi/node:26.14.0-debian13@sha256:${OTHER}, which is not a pin"

new_fixture
both "$(material "$(dhi 26.14.0-debian13-dev "${RUN}")" "${RUN}")"
run_check
assert_exit "a listed digest under another listed pin's tag fails" 1
assert_says 'as BPV003, the pair unlisted' "node:26.14.0-debian13-dev@sha256:${RUN}, which is not a pin"

new_fixture
provenance "$(material "$(dhi 26.14.0-debian13 "${RUN}")" "${OTHER}")"
run_check
assert_exit 'a material whose recorded digest is not the one in its reference fails' 1
assert_says 'as BPV003, the digests disagree' 'is not the one in its reference'

new_fixture
provenance "$(material "$(dhi 26.14.0-debian13 "${RUN}")" '')"
run_check
assert_exit 'a material with no recorded digest fails' 1
assert_says 'as BPV003, no digest' 'recorded digest (sha256:none)'

# --- BPV004: a source that is not an image ----------------------------------------

for uri in 'https://example.invalid/x.tar.gz' 'https://github.com/x/y.git#main' ''; do
  new_fixture
  both "$(material "${uri}" "${OTHER}")"
  run_check
  assert_exit "a source that is not an image fails: '${uri}'" 1
  assert_says 'as BPV004' 'BPV004'
done

new_fixture
both '{}'
run_check
assert_exit 'a material with nothing in it fails' 1
assert_says 'as BPV004, no URI' 'BPV004 a source the build resolved has no URI'

# --- BPV001: provenance that cannot be read ---------------------------------------

new_fixture
printf '{"containerimage.digest":"sha256:%s"}' "${RUN}" > "${tmp}/metadata.json"
run_check
assert_exit 'metadata with no provenance in it fails' 1
assert_says 'as BPV001' 'BPV001'

new_fixture
printf '{"buildx.build.provenance":{"buildType":"x"}}' > "${tmp}/metadata.json"
run_check
assert_exit 'provenance with neither materials nor resolvedDependencies fails' 1
assert_says 'as BPV001, no materials' 'BPV001'

new_fixture
printf '{"buildx.build.provenance":"max"}' > "${tmp}/metadata.json"
run_check
assert_exit 'provenance that is not an object fails' 1

new_fixture
printf 'not json' > "${tmp}/metadata.json"
run_check
assert_exit 'a metadata file that is not JSON fails' 1
assert_says 'as BPV001, unreadable' 'BPV001'

new_fixture
run_check "${tmp}/absent.json"
assert_exit 'a metadata file that is not there fails' 1
assert_says 'as BPV001, absent' 'BPV001 no buildx metadata file'

new_fixture
run_check ''
assert_exit 'no argument fails' 1

# --- BPV005: provenance that names no image ---------------------------------------

new_fixture
provenance
run_check
assert_exit 'provenance that names no image fails' 1
assert_says 'as BPV005' 'BPV005'

# --- BPV002: the pins cannot be listed --------------------------------------------

new_fixture
both
: > "${tmp}/pins-fail"
run_check
assert_exit 'a pin listing that fails fails' 1
assert_says 'as BPV002' 'BPV002 the pinned Docker Hardened Images could not be listed'

new_fixture
both
: > "${tmp}/pins"
run_check
assert_exit 'an empty pin listing fails' 1
assert_says 'as BPV002, none' 'BPV002 no Docker Hardened Image pin was listed'

new_fixture
both
printf 'node:26.14.0-debian13-dev@sha256:%s\n' "${DEV}" > "${tmp}/pins"
run_check
assert_exit 'a base whose pin is not in the listing fails, though the other is' 1
assert_says 'and only that one is named' "node:26.14.0-debian13@sha256:${RUN}, which is not a pin"

new_fixture
both
printf 'xnode:26.14.0-debian13-dev@sha256:%s\nnode:26.14.0-debian13@sha256:%sx\n' "${DEV}" "${RUN}" > "${tmp}/pins"
run_check
assert_exit 'a pin matches a listed line whole, not a part of one' 1

printf '\n%d passed, %d failed\n' "${pass}" "${fail}"
[ "${fail}" -eq 0 ]
