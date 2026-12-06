#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# check-build-provenance.sh -- every image a build of apps/instance/Dockerfile
# resolved is a verified Docker Hardened Image pin, by BuildKit's own account
# (#3778; #3803's second review).
#
# REL005 (scripts/check-repo-rules.sh) reads the Dockerfile with a bash reader,
# and a bash reader can drift from BuildKit's parser: two reviews found eight
# forms it read as clean and Docker honoured (a continuation joined with a
# space, a quoted --mount field, a form feed between flags, ...). This asks the
# builder instead. scripts/check-instance-image.sh builds the image in the
# required check with BUILDX_METADATA_PROVENANCE=max and --metadata-file, so
# buildx writes the build's SLSA provenance -- the record BuildKit keeps of
# every source the solve resolved: each FROM, each COPY --from= and
# RUN --mount from= image, and a # syntax= frontend -- into the metadata file
# under `buildx.build.provenance`. However the Dockerfile spells an image, it
# is there under the reference BuildKit pulled.
#
# Each must be a `pkg:docker/ghcr.io/openzigs/dhi/<name>@<tag>?digest=sha256:`
# reference whose `<name>:<tag>@sha256:<digest>` scripts/mirror-dhi-image.sh
# --list lists: the list scripts/verify-dhi-pins.sh verifies, signature, name
# and tag, in the same required job. An earlier stage of the same Dockerfile
# is not a source and does not appear. Anything else -- an image from anywhere
# else, a pin that is not listed, a tag missing, a digest that disagrees with
# itself, a URL or a git source -- is a finding. So is provenance that cannot
# be read, or that names no image at all: the instance always builds from two,
# so an empty list means the read broke, not that nothing was pulled.
#
# Needs jq. Asks no registry and runs no Docker: the build is done by then.
#
# Rules:
#   BPV001  the metadata file holds no provenance this can read (missing, not
#           JSON, no `buildx.build.provenance`, or neither SLSA v0.2
#           `materials` nor v1 `buildDefinition.resolvedDependencies`)
#   BPV002  the pinned Docker Hardened Images could not be listed, or none was
#   BPV003  an image the build resolved is not a listed pin on the mirror
#   BPV004  a source the build resolved is not an image (a URL, a git
#           repository, or no URI at all)
#   BPV005  the provenance names no image, although the Dockerfile has a base
#
# Its own suite, with a stand-in for the pin listing and no Docker:
#   bash scripts/check-build-provenance.test.sh
#
# Run: bash scripts/check-build-provenance.sh <buildx metadata file>

set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# BuildKit's package URL for an image: the repository, `@` and the tag (none
# when the reference had no tag), then the digest it resolved, and for a
# platform-specific resolve the platform, percent-encoded.
IMAGE_URI='^pkg:docker/ghcr\.io/openzigs/dhi/([a-z0-9]+([._-][a-z0-9]+)*)@([A-Za-z0-9_][A-Za-z0-9._-]*)\?digest=(sha256:[0-9a-f]{64})(&platform=[A-Za-z0-9%_.-]+)?$'

failed=0
finding() {
  printf 'check-build-provenance: %s\n' "$1" >&2
  failed=1
}
fail() {
  printf 'check-build-provenance: %s\n' "$1" >&2
  exit 1
}

metadata="${1:-}"
[ -n "${metadata}" ] && [ -f "${metadata}" ] ||
  fail "BPV001 no buildx metadata file at '${metadata}'; build with --metadata-file and BUILDX_METADATA_PROVENANCE=max."

# One source per line, its URI and its sha256, tab-separated; @tsv escapes a
# tab or a newline inside either, so a hostile URI is still one line.
sources="$(jq -r '
  ."buildx.build.provenance"
  | if type != "object" then error("no provenance")
    elif (.materials | type) == "array" then .materials
    elif (.buildDefinition.resolvedDependencies | type) == "array" then .buildDefinition.resolvedDependencies
    else error("no materials") end
  | .[]
  | [(.uri // "" | tostring), (.digest.sha256 // "" | tostring)]
  | @tsv' "${metadata}" 2>/dev/null)" ||
  fail "BPV001 ${metadata} holds no build provenance this can read (buildx.build.provenance with SLSA materials or resolvedDependencies); build with BUILDX_METADATA_PROVENANCE=max."

pins="$(bash "${ROOT}/scripts/mirror-dhi-image.sh" --list)" ||
  fail 'BPV002 the pinned Docker Hardened Images could not be listed (scripts/mirror-dhi-image.sh --list).'
[ -n "${pins}" ] ||
  fail 'BPV002 no Docker Hardened Image pin was listed, so no image the build resolved can be one.'

images=0
while [ -n "${sources}" ] && IFS=$'\t' read -r uri digest; do
  case "${uri}" in
    pkg:docker/*) ;;
    '') finding "BPV004 a source the build resolved has no URI, so what it is cannot be checked." ; continue ;;
    *) finding "BPV004 the build resolved ${uri}, which is not an image; apps/instance/Dockerfile may take nothing from outside the build context but its pinned bases." ; continue ;;
  esac
  images=$((images + 1))
  if ! [[ "${uri}" =~ ${IMAGE_URI} ]]; then
    finding "BPV003 the build resolved ${uri}, which is not a tagged, digest-pinned image on ghcr.io/openzigs/dhi/."
    continue
  fi
  pin="${BASH_REMATCH[1]}:${BASH_REMATCH[3]}@${BASH_REMATCH[4]}"
  if [ "sha256:${digest}" != "${BASH_REMATCH[4]}" ]; then
    finding "BPV003 the build resolved ${uri}, whose recorded digest (sha256:${digest:-none}) is not the one in its reference."
    continue
  fi
  if ! grep -qxF -- "${pin}" <<< "${pins}"; then
    finding "BPV003 the build resolved ghcr.io/openzigs/dhi/${pin}, which is not a pin scripts/verify-dhi-pins.sh verifies."
    continue
  fi
  printf 'check-build-provenance: resolved ghcr.io/openzigs/dhi/%s, a verified pin\n' "${pin}"
done <<< "${sources}"

[ "${images}" -gt 0 ] ||
  finding 'BPV005 the provenance names no image, but apps/instance/Dockerfile builds from its pinned bases; the record is incomplete.'
[ "${failed}" -eq 0 ] || exit 1
printf 'check-build-provenance: every one of the %s image(s) the build resolved is a verified Docker Hardened Image pin.\n' "${images}"
