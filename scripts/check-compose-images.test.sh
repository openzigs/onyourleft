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

# The fixtures write Compose's own ${...} interpolation, which the shell must
# leave alone: single quotes are the point (#3818).
# shellcheck disable=SC2016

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
# compose_edit <a line of compose.yaml, exactly> <its replacement>: the
# committed compose.yaml itself changed, for the cases whose point is a form
# no second file is needed for (#3818). The replacement may hold \n (awk -v
# reads it as a newline). Fails when the line is not there.
compose_edit() {
  local f="${root}/apps/instance/deploy/vps/compose.yaml"
  awk -v old="$1" -v new="$2" '!done && $0 == old { print new; done = 1; next } { print } END { exit !done }' \
    "${f}" > "${f}.new" && mv "${f}.new" "${f}"
}
CADDY_IMAGE="    image: ${PIN}"
INSTANCE_IMAGE='  image: ${OYL_INSTANCE_IMAGE:?set OYL_INSTANCE_IMAGE to the instance image built from an owner-signed tag}'
CADDY_BIND='      - ./caddy:/etc/caddy:ro'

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
compose_edit 'services:' "services:\n  extra:\n    image: ${PIN}"
expect "another service on a pinned mirror image is clean" clean env

# #3818: a YAML file beside compose.yaml is one Compose may load as an
# override (compose.override.yaml is loaded on its own), so the deploy
# folder holds compose.yaml and restic.compose.yaml and no other. An override
# holding only ports for the instance passed every other rule.
new_tree
override "services:\n  instance:\n    ports: ['0.0.0.0:8787:8787']\n"
expect "an override holding only ports for the instance fails" \
  "apps/instance/deploy/vps/compose.override.yaml: a YAML file the deploy does not load"
new_tree
override "services: {}\n" notes.yml
expect "any other YAML file in the deploy folder fails" "apps/instance/deploy/vps/notes.yml: a YAML file the deploy does not load"

# #3818: each image as WRITTEN, read with --no-interpolate, so an image that
# resolves to the placeholder or a pin only in the check's cleared
# environment, and to something else in the box's login environment, fails.
new_tree
compose_edit "${INSTANCE_IMAGE}" '  image: ${LOGNAME:+registry.example.org/}${OYL_INSTANCE_IMAGE:?set it}'
expect "an instance image that depends on the environment (condimg) fails" \
  'as written, image ${LOGNAME:+registry.example.org/}${OYL_INSTANCE_IMAGE:?set it} is not' env
new_tree
compose_edit "${CADDY_IMAGE}" "    image: \${USER:-${PIN}}"
expect "a mirror pin that depends on the environment (conduser) fails" "service caddy: as written, image \${USER:-${PIN}} is not" env
new_tree
compose_edit "${INSTANCE_IMAGE}" '  image: ${OYL_INSTANCE_IMAGE:?set it ${HOME}}'
expect "the instance image's error message may not interpolate either" 'as written, image ${OYL_INSTANCE_IMAGE:?set it ${HOME}} is not' env

# #3818: bind sources are an allow-list: a folder inside the deploy folder
# (and not through a symlink there), the snapshot folder (OYL_BACKUP_DIR) and
# host-metrics.sh's folder. Top-level volumes take no driver options.
new_tree
compose_edit "${CADDY_BIND}" "${CADDY_BIND}\n      - /var/run/docker.sock:/var/run/docker.sock"
expect "a bind of the Docker socket fails" "service caddy: bind source /var/run/docker.sock is not" env
new_tree
compose_edit "${CADDY_BIND}" "${CADDY_BIND}\n      - ../../../../../etc:/host-etc:ro"
expect "a bind that climbs out of the deploy folder fails" "service caddy: bind source " env
# #4120: Compose cleans a relative source but leaves an absolute one as
# written, so an absolute source that starts with the deploy folder and then
# climbs out of it passed the "starts with the deploy folder" test. Any `.` or
# `..` segment is refused.
new_tree
compose_edit "${CADDY_BIND}" "${CADDY_BIND}\n      - ${root}/apps/instance/deploy/vps/../../../../../etc:/host-etc:ro"
expect "an absolute bind that climbs out of the deploy folder with .. fails" \
  "service caddy: bind source ${root}/apps/instance/deploy/vps/../../../../../etc has a . or .. segment" env
new_tree
compose_edit "${CADDY_BIND}" "${CADDY_BIND}\n      - ${root}/apps/instance/deploy/vps/./caddy:/c2:ro"
expect "an absolute bind with a . segment fails" \
  "service caddy: bind source ${root}/apps/instance/deploy/vps/./caddy has a . or .. segment" env
new_tree
compose_edit "${CADDY_BIND}" "${CADDY_BIND}\n      - ${root}/apps/instance/deploy/vps/caddy:/c2:ro"
expect "an absolute bind inside the deploy folder with no . or .. is clean" clean env
# #4120: host-metrics.sh's folder is Alloy's, read-only, and no other
# service's.
new_tree
compose_edit "${CADDY_BIND}" "${CADDY_BIND}\n      - /var/lib/onyourleft/host-metrics:/hm:ro"
expect "the host metrics folder on a service other than alloy fails" \
  "service caddy: bind source /var/lib/onyourleft/host-metrics is alloy's alone, read-only" env
new_tree
compose_edit '      - /var/lib/onyourleft/host-metrics:/host-metrics:ro' '      - /var/lib/onyourleft/host-metrics:/host-metrics'
expect "the host metrics folder mounted read-write on alloy fails" \
  "service alloy: bind source /var/lib/onyourleft/host-metrics is alloy's alone, read-only" env
new_tree
ln -s /var/run/docker.sock "${root}/apps/instance/deploy/vps/caddy-sock"
compose_edit "${CADDY_BIND}" "${CADDY_BIND}\n      - ./caddy-sock:/run/sock"
expect "a bind through a symlink in the deploy folder fails" "service caddy: bind source ./caddy-sock goes through a symlink" env
new_tree
compose_edit "${CADDY_BIND}" '      - ./caddy:/etc/caddy:ro\n      - ${LOGNAME:+/var/run/docker.sock}${OYL_BACKUP_DIR:?set it}:/b'
expect "a bind source that depends on the environment fails" 'service caddy: as written, volume source ${LOGNAME:+/var/run/docker.sock}${OYL_BACKUP_DIR:?set it} is not' env
new_tree
compose_edit '  data:' '  data:\n    driver_opts: {type: nfs, o: "addr=192.0.2.10", device: ":/share"}'
expect "a top-level volume with driver options (a network share) fails" "volume data: driver options" env
new_tree
compose_edit '  data:' '  data:\n    driver: some-plugin'
expect "a top-level volume with a driver other than local fails" "volume data: driver some-plugin" env

# #4120: every other value as written, too. An interpolation anywhere in a
# service is `${OYL_NAME}`, `${OYL_NAME:-literal}` or `${OYL_NAME:?literal}`
# (and the forms without the colon): a variable the box's login environment
# does not set, whose default or message interpolates nothing.
new_tree
compose_edit '      - no-new-privileges:true' "      - no-new-privileges:true\n      - '\${LOGNAME:+seccomp=unconfined}'"
expect "a security_opt item that depends on the login environment fails" \
  'service migrate: as written, security_opt.1 is ${LOGNAME:+seccomp=unconfined}' env
new_tree
compose_edit '      - backup-loop' '      - ${HOME}'
expect "a command item that reads a variable outside OYL_ fails" 'service backup: as written, command.2 is ${HOME}' env
new_tree
compose_edit "      OYL_INSTANCE_REGISTRATION: invite" '      OYL_INSTANCE_REGISTRATION: ${OYL_X:-${USER}}'
expect "an environment value whose default interpolates fails" \
  'service instance: as written, environment.OYL_INSTANCE_REGISTRATION is ${OYL_X:-${USER}}' env
new_tree
compose_edit "      OYL_INSTANCE_REGISTRATION: invite" '      OYL_INSTANCE_REGISTRATION: ${OYL_X:+open}'
expect "an OYL_ variable read with :+ fails" \
  'service instance: as written, environment.OYL_INSTANCE_REGISTRATION is ${OYL_X:+open}' env
new_tree
compose_edit "      OYL_INSTANCE_REGISTRATION: invite" '      OYL_INSTANCE_REGISTRATION: $OYL_X'
expect "a bare \$NAME interpolation fails" 'service instance: as written, environment.OYL_INSTANCE_REGISTRATION is $OYL_X' env
new_tree
compose_edit "      OYL_INSTANCE_REGISTRATION: invite" '      OYL_INSTANCE_REGISTRATION: ${OYL_X:-invite}'
expect "an OYL_ variable with a literal default is clean" clean env

# #3818: env_file is refused as written (read with --no-env-resolution):
# Compose folds it into environment, where the key allow-list never sees it.
new_tree
compose_edit "${CADDY_IMAGE}" "${CADDY_IMAGE}\n    env_file: instance.env.example"
expect "env_file is refused as written" "service caddy: as written, key env_file is not in the allow-list" env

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
