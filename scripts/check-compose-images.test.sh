#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# check-compose-images.test.sh -- the suite of check-compose-images.sh (#3729,
# #3806's second security review). Each case copies the committed
# apps/instance/deploy/vps/ into a throwaway tree, adds one file, and runs the
# checker over it with the real `docker compose` (no daemon is needed:
# `config` only parses). The red cases are the forms two security reviews
# found REL005's line reader passing, and each must be red HERE whatever
# REL005 makes of it. Synthetic fixtures only.

set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CHECKER="${SCRIPT_DIR}/check-compose-images.sh"
NGINX='docker.io/library/nginx:1'
PIN='ghcr.io/openzigs/dhi/caddy:2.11.9-debian13@sha256:d67b7562a326376821719201de02f46bcc900f890be22c179c3cef8cbb1d2699'

pass=0
fail=0
root=""

new_tree() {
  root="$(mktemp -d)"
  mkdir -p "${root}/apps/instance/deploy"
  cp -R "${SCRIPT_DIR}/../apps/instance/deploy/vps" "${root}/apps/instance/deploy/vps"
  rm -f "${root}/apps/instance/deploy/vps/.env"
}
# The fixture text is the format: its \r and \x escapes are the point.
# shellcheck disable=SC2059
override() { printf "$1" > "${root}/apps/instance/deploy/vps/${2:-compose.override.yaml}"; }

# expect <name> clean|<substring of a FAIL line> [env-prefix...]
expect() {
  local name="$1" want="$2" out status
  shift 2
  out="$("$@" bash "${CHECKER}" "${root}" 2>&1)"
  status=$?
  if { [ "${want}" = clean ] && [ "${status}" -eq 0 ]; } \
    || { [ "${want}" != clean ] && [ "${status}" -ne 0 ] \
      && grep -F -- "${want}" <<< "$(grep '^check-compose-images: FAIL ' <<< "${out}")" > /dev/null; }; then
    pass=$((pass + 1))
    printf 'ok   %s\n' "${name}"
  else
    fail=$((fail + 1))
    printf 'FAIL %s\n     expected %s; got exit %s\n%s\n' "${name}" "${want}" "${status}" "${out}"
  fi
  rm -rf "${root}"
  root=""
}

new_tree
expect "the committed deploy/vps/ is clean" clean env

new_tree
override "services:\n  extra:\n    image: ${PIN}\n"
expect "another service on a pinned mirror image is clean" clean env

# #3731: restic's own build is allowed in the service named restic, and only there.
new_tree
override "services:\n  evil:\n    image: \${OYL_RESTIC_IMAGE}\n"
expect "the restic image's placeholder on another service fails" "service evil: image oyl-compose-check.invalid/restic:placeholder is not" env

new_tree
override "services:\n  restic:\n    image: ${NGINX}\n"
expect "the restic service on an image that is not its own build fails" "service restic: image ${NGINX} is not" env

new_tree
override "services:\n  evil:\n    image: ${NGINX}\n"
expect "an unpinned Docker Hub image fails" "service evil: image ${NGINX} is not a Docker Hardened Image"

new_tree
override "services:\n  evil:\n    image: ghcr.io/openzigs/dhi/caddy:2.11.9-debian13\n"
expect "a mirror image by tag alone fails" "is not a Docker Hardened Image from the project mirror pinned by digest"

new_tree
override "services:\n  caddy:\n    image: ${NGINX}@sha256:d67b7562a326376821719201de02f46bcc900f890be22c179c3cef8cbb1d2699\n"
expect "an image outside the mirror, pinned by digest, still fails" "service caddy: image ${NGINX}@sha256"

# The forms REL005's line reader passed (#3806's first and second reviews).
for form in \
  "cr=>services:\n  evil:\n    # note\r    image: ${NGINX}\n" \
  "U+2028=>services:\n  evil:\n    # note\xe2\x80\xa8    image: ${NGINX}\n" \
  "U+0085=>services:\n  evil:\n    # note\xc2\x85    image: ${NGINX}\n" \
  "alias key=>x-k: &k image\nservices:\n  evil:\n    *k : ${NGINX}\n" \
  "? |-=>services:\n  evil:\n    ? |-\n      image\n    : ${NGINX}\n" \
  "? >-=>services:\n  evil:\n    ? >-\n      image\n    : ${NGINX}\n" \
  "bare ?=>services:\n  evil:\n    ?\n      image\n    : ${NGINX}\n" \
  "!!binary key=>services:\n  evil:\n    !!binary aW1hZ2U=: ${NGINX}\n" \
  "flowq=>services:\n  evil: { ?\n      image\n    : ${NGINX} }\n" \
  "flowqquote=>services:\n  evil: { ?\n      \"image\"\n    : ${NGINX} }\n" \
  "mergeflow=>services:\n  evil:\n    <<: { ?\n      image\n    : ${NGINX} }\n" \
  "flowseqmerge=>x-a: &a\n  image: ${PIN}\nservices:\n  evil:\n    <<: [ ?\n      image\n    : ${NGINX} ]\n" \
  "multidoc=>services: {}\n---\nservices:\n  evil:\n    image: ${NGINX}\n" \
  "bom=>\xef\xbb\xbfservices:\n  evil:\n    image: ${NGINX}\n"; do
  new_tree
  override "${form#*=>}"
  expect "an unpinned image written as ${form%%=>*} fails" "service evil: image ${NGINX} is not"
done

for form in \
  "blockbuild=>services:\n  evil:\n    ? |-\n      build\n    :\n      context: .\n      dockerfile_inline: \"FROM ${NGINX}\"\n" \
  "flowqbuild=>services:\n  evil: { ?\n      build\n    : {context: ., dockerfile_inline: \"FROM ${NGINX}\"} }\n" \
  "crbuild=>services:\n  evil:\n    # note\r    build: {context: ., dockerfile_inline: \"FROM ${NGINX}\"}\n"; do
  new_tree
  override "${form#*=>}"
  expect "a build written as ${form%%=>*} fails" "service evil: key build is not in the allow-list"
done

new_tree
override "services:\n  evil:\n    image: ${PIN}\n    entrypoint: ['/ext/bin/sh']\n    volumes:\n      - type: image\n        source: ${NGINX}\n        target: /ext\n"
expect "an image mounted as a volume fails" "service evil: a volume of type image (${NGINX})"

# The same volume, as the model-wide walk sees it: a second lock, so one
# Compose adds another image-bearing key under is not read by the first alone.
new_tree
override "services:\n  evil:\n    image: ${PIN}\n    volumes:\n      - type: image\n        source: ${NGINX}\n        target: /ext\n"
expect "an image volume is also found by the walk over the whole model" "type: image at services.evil.volumes.0"

new_tree
override "services:\n  evil:\n    profiles: [x]\n    image: ${NGINX}\n"
expect "a service behind a profile is read: every profile is on" "service evil: image ${NGINX} is not"

new_tree
override "services:\n  caddy:\n    privileged: true\n"
expect "a key outside the allow-list fails" "service caddy: key privileged is not in the allow-list"

new_tree
printf 'services:\n  base:\n    image: %s\n' "${NGINX}" > "${root}/apps/instance/deploy/base.yaml"
override "services:\n  evil:\n    extends:\n      file: ../base.yaml\n      service: base\n"
expect "extends: from a file outside deploy/vps/ is read as it resolves" "service evil: image ${NGINX} is not"

new_tree
override "services:\n  evil:\n    image: ${PIN}\n    models: [m]\nmodels:\n  m:\n    model: ai/smollm2\n"
expect "a service that uses a model fails" "service evil: key models is not in the allow-list"

new_tree
override "services:\n  evil:\n    provider:\n      type: model\n      options:\n        model: ai/smollm2\n"
expect "a provider service fails" "service evil: key provider is not in the allow-list"

for name in compose.override.yml docker-compose.override.yml docker-compose.override.yaml notes.yaml; do
  new_tree
  override "services:\n  evil:\n    image: ${NGINX}\n" "${name}"
  expect "an unpinned image in ${name} fails" "compose.yaml with ${name}: service evil: image ${NGINX}"
done

new_tree
printf 'services:\n  evil:\n    image: %s\n' "${NGINX}" > "${root}/elsewhere.yaml"
ln -s ../../../../elsewhere.yaml "${root}/apps/instance/deploy/vps/compose.override.yaml"
expect "an override that is a symbolic link is read where it points" "the directory's own file set: service evil: image ${NGINX}"

# Fails closed.
new_tree
override "services:\n  evil: [\n"
expect "a file compose will not parse fails" "docker compose config refused it"

new_tree
rm "${root}/apps/instance/deploy/vps/compose.yaml"
expect "no compose.yaml fails" "compose.yaml not found"

fake="$(mktemp -d)"
printf '#!/bin/sh\nexit 1\n' > "${fake}/docker"
chmod +x "${fake}/docker"
new_tree
expect "no working docker compose fails" "docker compose not found" env "PATH=${fake}:${PATH}"
rm -rf "${fake}"

# The environment cannot change what is read.
new_tree
override "services:\n  evil:\n    image: ${NGINX}\n" other.yml
mv "${root}/apps/instance/deploy/vps/other.yml" "${root}/other.yml"
expect "COMPOSE_FILE in the caller's environment is not honoured" clean env "COMPOSE_FILE=${root}/other.yml"

printf '\n%s passed, %s failed\n' "${pass}" "${fail}"
[ "${fail}" -eq 0 ]
