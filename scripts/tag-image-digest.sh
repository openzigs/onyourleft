#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# tag-image-digest.sh -- put a tag on an image already in its registry (#5058).
#
#   bash scripts/tag-image-digest.sh IMAGE sha256:DIGEST TAG
#
# The same bytes under a second name: nothing is built, no layer is read or
# sent, and the signature, which is stored against the digest, covers the tag.
# instance-image.yml runs it to put the version on the digest it signed, and,
# before any tag, on every other run against a registry of its own. It reads
# the registry login skopeo or docker already has.
#
# ⚠️ `--multi-arch index-only`, never `--all`. `--all` copies every image the
# index names and then rebuilds the index from what it copied, and for an image
# with a zstd layer it adds the annotation `io.github.containers.compression.zstd`.
# That is a different index, so `--preserve-digests` refuses to write it
# ("Manifest list must be converted to type ... but we cannot modify it"),
# after all the images were copied. The instance image's base has zstd layers
# since it became a Docker Hardened Image, and v0.10.0 got no version tag for
# it. The images are in the repository already, so the index alone is enough.
#
# Rules:
#   TAG001  the arguments are not an image with no tag, a full sha256 digest
#           and a tag
#   TAG002  read back from the registry, the tag is not the digest
#
# Its own suite: bash scripts/tag-image-digest.test.sh

set -euo pipefail

die() {
  printf 'tag-image-digest: %s\n' "$1" >&2
  exit 1
}

[ "$#" -eq 3 ] || die 'TAG001 usage: tag-image-digest.sh IMAGE sha256:DIGEST TAG'
image="$1"
digest="$2"
tag="$3"

# A registry host (and port) and a path: a tag or digest here would name two.
[[ "${image}" =~ ^[a-z0-9.-]+(:[0-9]+)?/[a-z0-9._/-]+$ ]] ||
  die "TAG001 the image must be a registry and a name, with no tag and no digest: ${image}"
[[ "${digest}" =~ ^sha256:[0-9a-f]{64}$ ]] ||
  die "TAG001 the digest must be sha256:<64 hex>: ${digest:-(empty)}"
[[ "${tag}" =~ ^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$ ]] ||
  die "TAG001 not a tag a registry can carry: ${tag:-(empty)}"

skopeo copy --multi-arch index-only --preserve-digests \
  "docker://${image}@${digest}" "docker://${image}:${tag}"

# Read back as a pull would find it, not taken from what the copy said.
tagged="sha256:$(skopeo inspect --raw "docker://${image}:${tag}" | sha256sum | cut -d' ' -f1)"
[ "${tagged}" = "${digest}" ] || die "TAG002 ${image}:${tag} is ${tagged}, not ${digest}."
printf '%s:%s is %s.\n' "${image}" "${tag}" "${digest}"
