#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Tests for scripts/tag-image-digest.sh -- #5058.
#
# A fake `skopeo` goes first on PATH. Its registry is a folder, one file per
# tag or digest, and it does what the real one did to v0.10.0: asked to copy
# every image of an index with zstd layers, it refuses to keep the digest. The
# real skopeo, on the real image, is instance-image.yml's own step. No network.
#
# Run: bash scripts/tag-image-digest.test.sh

set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

pass=0
fail=0
out=""
code=0
tmp="$(mktemp -d)"
trap 'rm -rf "${tmp}"' EXIT

ok() { pass=$((pass + 1)); printf 'ok   %s\n' "$1"; }
bad() {
  fail=$((fail + 1))
  printf 'FAIL %s\n' "$1"
  printf '%s\n' "${out}" | sed 's/^/     | /'
}
assert_exit() {
  if [ "${code}" -eq "$2" ]; then ok "$1"; else bad "$1 (exit ${code}, wanted $2)"; fi
}
assert_says() {
  if grep -qF -- "$2" <<< "${out}"; then ok "$1"; else bad "$1 (no '$2')"; fi
}

mkdir "${tmp}/bin" "${tmp}/registry"
cat > "${tmp}/bin/skopeo" <<'FAKE'
#!/usr/bin/env bash
set -euo pipefail
file() { printf '%s/%s' "${FAKE_REGISTRY}" "$(printf '%s' "${1#docker://}" | tr '/:@' '___')"; }
printf '%s\n' "$*" >> "${FAKE_REGISTRY}/calls"
case "$1" in
  copy)
    case " $* " in
      *' --all '* | *' --multi-arch all '*)
        echo 'Manifest list must be converted, but we cannot modify it: "Instructed to preserve digests"' >&2
        exit 1
        ;;
      *' --multi-arch index-only '*) ;;
      *) echo 'fake skopeo: this would copy one platform, not the index' >&2; exit 1 ;;
    esac
    source="${*: -2:1}"
    destination="${*: -1}"
    [ -f "$(file "${source}")" ] || { echo 'manifest unknown' >&2; exit 1; }
    case "${FAKE_WRITE:-}" in
      nothing) ;;
      edited) { cat "$(file "${source}")"; printf ' '; } > "$(file "${destination}")" ;;
      *) cp "$(file "${source}")" "$(file "${destination}")" ;;
    esac
    ;;
  inspect)
    [ "$2" = --raw ] || exit 1
    [ -f "$(file "$3")" ] || { echo 'manifest unknown' >&2; exit 1; }
    cat "$(file "$3")"
    ;;
  *) exit 1 ;;
esac
FAKE
chmod +x "${tmp}/bin/skopeo"

IMAGE='registry.example.invalid:5000/openzigs/instance'
STORED="${tmp}/registry/registry.example.invalid_5000_openzigs_instance"
printf '{"mediaType":"application/vnd.oci.image.index.v1+json"}' > "${tmp}/index"
DIGEST="sha256:$(sha256sum "${tmp}/index" | cut -d' ' -f1)"

new_registry() {
  rm -rf "${tmp}/registry"
  mkdir "${tmp}/registry"
  cp "${tmp}/index" "${STORED}_${DIGEST/:/_}"
}
run_tag() {
  out="$(PATH="${tmp}/bin:${PATH}" FAKE_REGISTRY="${tmp}/registry" FAKE_WRITE="${write:-}" \
    bash "${SCRIPT_DIR}/tag-image-digest.sh" "$@" 2>&1)"
  code=$?
}

# --- Green ------------------------------------------------------------------

new_registry
run_tag "${IMAGE}" "${DIGEST}" 1.2.3
assert_exit 'an index with zstd layers is tagged' 0
if cmp -s "${tmp}/index" "${STORED}_1.2.3"; then ok 'the tag holds the same bytes'; else bad 'the tag holds the same bytes'; fi
assert_says 'and it says what the tag is' "${IMAGE}:1.2.3 is ${DIGEST}."

# --- Red: the registry ------------------------------------------------------

new_registry
write=edited run_tag "${IMAGE}" "${DIGEST}" 1.2.3
assert_exit 'a tag that reads back as another digest fails' 1
assert_says 'naming TAG002' 'TAG002'

# The tag was there before, at another image, and the copy moved nothing.
new_registry
printf 'an older image' > "${STORED}_1.2.3"
write=nothing run_tag "${IMAGE}" "${DIGEST}" 1.2.3
assert_exit 'a tag still on an older image fails' 1
assert_says 'naming TAG002 too' 'TAG002'

new_registry
run_tag "${IMAGE}" "sha256:$(printf 'c%.0s' $(seq 1 64))" 1.2.3
assert_exit 'a digest the registry does not have fails' 1

# --- Red: the arguments, before anything is asked of a registry -------------

refuses() {
  new_registry
  run_tag "${@:2}"
  if [ "${code}" -eq 1 ] && grep -qF TAG001 <<< "${out}" && [ ! -e "${tmp}/registry/calls" ]; then
    ok "$1"
  else
    bad "$1 (exit ${code}, wanted 1 with TAG001 and no call to skopeo)"
  fi
}
refuses 'no tag given' "${IMAGE}" "${DIGEST}"
refuses 'an image that carries a tag' "${IMAGE}:latest" "${DIGEST}" 1.2.3
refuses 'an image that carries a digest' "${IMAGE}@${DIGEST}" "${DIGEST}" 1.2.3
refuses 'an empty digest' "${IMAGE}" '' 1.2.3
refuses 'a short digest' "${IMAGE}" 'sha256:88cb8a07' 1.2.3
refuses 'an empty tag' "${IMAGE}" "${DIGEST}" ''
refuses 'a tag that is a path' "${IMAGE}" "${DIGEST}" 'v1/2'

printf '\n%d passed, %d failed\n' "${pass}" "${fail}"
[ "${fail}" -eq 0 ]
