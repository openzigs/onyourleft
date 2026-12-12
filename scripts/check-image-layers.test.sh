#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Tests for scripts/check-image-layers.sh -- #2786.
#
# Each case writes a small image archive in the shape `docker save` writes
# (a manifest.json naming a config and its layers, each layer a tar) and runs
# the checker on it, either with --archive or through a fake `docker` first
# on PATH whose `save` prints it. No Docker is needed.
#
# Run: bash scripts/check-image-layers.test.sh

set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CHECK="${SCRIPT_DIR}/check-image-layers.sh"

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
assert_exit() {
  if [ "${code}" -eq "$2" ]; then ok "$1"; else bad "$1 (exit ${code}, wanted $2)"; fi
}
assert_says() {
  if grep -qF -- "$2" <<< "${out}"; then ok "$1"; else bad "$1 (no '$2')"; fi
}
assert_not_says() {
  if grep -qF -- "$2" <<< "${out}"; then bad "$1 (said '$2')"; else ok "$1"; fi
}
# assert_no_workflow_command -- #4158: the Actions runner reads a line as a
# workflow command when it starts with `::` after leading space, or holds
# `##[` anywhere. Every line the checker prints starts with its own name.
assert_no_workflow_command() {
  if grep -qE '^[[:space:]]*::' <<< "${out}"; then
    bad "$1 (a line starts with ::)"
  elif grep -qF '##[' <<< "${out}"; then
    bad "$1 (a line holds ##[)"
  elif grep -qv '^check-image-layers: ' <<< "${out}"; then
    bad "$1 (a line does not start with check-image-layers:)"
  else
    ok "$1"
  fi
}

# new_fixture -- an empty image: a config with a harmless environment and no layers yet.
new_fixture() {
  cleanup
  tmp="$(mktemp -d)"
  mkdir -p "${tmp}/image/blobs/sha256" "${tmp}/bin"
  layers=()
  config_env='"PATH=/usr/bin","NODE_ENV=production","OYL_INSTANCE_PORT=8787"'
  cat > "${tmp}/bin/docker" <<'FAKE'
#!/usr/bin/env bash
printf 'docker %s\n' "$*" >> "${OYL_FAKE_CALLS}"
case "$1" in
  save) [ -f "${OYL_FAKE_ARCHIVE}" ] && cat "${OYL_FAKE_ARCHIVE}" ;;
  *) exit 99 ;;
esac
FAKE
  chmod +x "${tmp}/bin/docker"
  : > "${tmp}/calls"
}

# add_layer NAME PATH... -- a layer holding these paths (a trailing / is a folder).
add_layer() {
  local name="$1" root
  shift
  root="${tmp}/layer-${name}"
  mkdir -p "${root}"
  for path in "$@"; do
    case "${path}" in
      */) mkdir -p "${root}/${path}" ;;
      *) mkdir -p "$(dirname "${root}/${path}")" && printf 'x\n' > "${root}/${path}" ;;
    esac
  done
  tar -cf "${tmp}/image/blobs/sha256/${name}" -C "${root}" .
  layers+=("blobs/sha256/${name}")
}

# add_mode_layer NAME PATH MODE [cap] -- a layer holding one entry whose mode is
# MODE (octal; a trailing / makes it a folder), with a `security.capability`
# extended attribute when the fourth argument is `cap`, recorded as Docker
# records one: a PAX `SCHILY.xattr.` header. Written with Python's tarfile,
# because neither GNU nor BSD tar sets a mode it is given on every system.
add_mode_layer() {
  python3 - "${tmp}/image/blobs/sha256/$1" "$2" "$3" "${4:-}" << 'PY'
import io
import sys
import tarfile

out, path, mode, cap = sys.argv[1:5]
with tarfile.open(out, "w", format=tarfile.PAX_FORMAT) as archive:
    info = tarfile.TarInfo(path.rstrip("/"))
    info.mode = int(mode, 8)
    if path.endswith("/"):
        info.type = tarfile.DIRTYPE
        archive.addfile(info)
    else:
        data = b"x\n"
        info.size = len(data)
        if cap == "cap":
            info.pax_headers = {"SCHILY.xattr.security.capability": "\x01\x00\x00\x02\x00\x20\x00\x00"}
        archive.addfile(info, io.BytesIO(data))
PY
  layers+=("blobs/sha256/$1")
}

# pack -- write the config and the manifest, and the archive both forms read.
pack() {
  printf '{"architecture":"amd64","config":{"Env":[%s],"User":"node"}}' "${config_env}" \
    > "${tmp}/image/blobs/sha256/config"
  local joined=''
  for layer in ${layers[@]+"${layers[@]}"}; do
    joined+="${joined:+,}\"${layer}\""
  done
  printf '[{"Config":"blobs/sha256/config","RepoTags":["oyl:test"],"Layers":[%s]}]\n' "${joined}" \
    > "${tmp}/image/manifest.json"
  tar -cf "${tmp}/image.tar" -C "${tmp}/image" .
}

run_archive() {
  out="$(bash "${CHECK}" --archive "${tmp}/image.tar" 2>&1)"
  code=$?
}
run_image() {
  out="$(OYL_FAKE_ARCHIVE="${tmp}/image.tar" OYL_FAKE_CALLS="${tmp}/calls" PATH="${tmp}/bin:${PATH}" \
    bash "${CHECK}" "$1" 2>&1)"
  code=$?
}

# --- Green -------------------------------------------------------------------------

new_fixture
add_layer base etc/environment usr/bin/env usr/bin/printenv etc/security/pam_env.conf
add_layer app srv/apps/instance/src/main.ts srv/apps/instance/src/secret-key.ts srv/node_modules/dotenv-like/index.js
pack
run_archive
assert_exit 'an image of ordinary files passes' 0
assert_says 'and says how many layers it read' '2 layers read'

run_image oyl:test
assert_exit 'the same image named rather than given passes' 0
if grep -qxF 'docker save oyl:test' "${tmp}/calls"; then ok 'and is read with docker save'; else bad 'and is read with docker save'; fi

# --- LAYER001 ----------------------------------------------------------------------

for secret in srv/.env srv/apps/instance/deploy/home/.env srv/.env.local \
  srv/apps/instance/deploy/home/instance.env.example srv/instance.env srv/production.env \
  run/secrets/onyourleft/discord-bot-token srv/secrets/ srv/apps/instance/deploy/home/.deployed \
  srv/discord-bot-token; do
  new_fixture
  add_layer base usr/bin/env
  add_layer app srv/apps/instance/src/main.ts "${secret}"
  pack
  run_archive
  assert_exit "a layer holding ${secret} fails" 1
  assert_says 'as LAYER001, naming the path' "check-image-layers: LAYER001 ./${secret%/}"
done

# A file one layer adds and a later one deletes is gone from the container and
# still in the image.
new_fixture
add_layer base usr/bin/env
add_layer leak srv/.env
add_layer cover srv/.wh..env srv/main.ts
pack
run_archive
assert_exit 'an env file a later layer deletes still fails' 1
assert_says 'as LAYER001' 'LAYER001'
assert_says 'naming the layer copy' 'srv/.env'

run_image oyl:test
assert_exit 'and fails the same when read through docker save' 1
assert_says 'as LAYER001' 'LAYER001 oyl:test'

# --- LAYER002 ----------------------------------------------------------------------

# The value holds a `-`, which no `mktemp` name does, so the archive's path in
# the message cannot contain it by chance (#4225: `/tmp/tmp.abcXEnoh2o` once did).
secret_value='oyl-secret-value-7f3c9e'
for variable in CLOUDFLARE_TUNNEL_TOKEN OYL_INSTANCE_SECRET_KEY OYL_INSTANCE_OWNER_KEY DB_PASSWORD; do
  new_fixture
  add_layer base usr/bin/env
  config_env="\"PATH=/usr/bin\",\"${variable}=${secret_value}\""
  pack
  run_archive
  assert_exit "an image that sets ${variable} fails" 1
  assert_says 'as LAYER002, naming the variable' "check-image-layers: LAYER002 ${variable}"
  assert_not_says 'and never its value' "${secret_value}"
done

# #4227: the Env list is read as JSON. A `]` or a `,` inside an earlier value
# once ended or split the list, and the secret variable after it passed.
for earlier in '"OPTS=[a]"' '"OPTS=a,b"'; do
  new_fixture
  add_layer base usr/bin/env
  config_env="${earlier},\"OYL_INSTANCE_SECRET_KEY=x\""
  pack
  run_archive
  assert_exit "a secret variable after ${earlier} fails" 1
  assert_says 'as LAYER002, naming the variable' 'check-image-layers: LAYER002 OYL_INSTANCE_SECRET_KEY'
done

# A name is everything before the first `=`: a value is never read as one.
new_fixture
add_layer base usr/bin/env
config_env='"OPTS=a,SECRET_KEY=b","PATH=/usr/bin"'
pack
run_archive
assert_exit 'a secret-looking word inside a value passes' 0

# A configuration that does not read as JSON fails rather than passing unread.
new_fixture
add_layer base usr/bin/env
config_env='"PATH=/usr/bin"'
pack
printf '{"config":{"Env":["PATH=/usr/bin"' > "${tmp}/image/blobs/sha256/config"
tar -cf "${tmp}/image.tar" -C "${tmp}/image" .
run_archive
assert_exit 'a configuration that is not JSON fails' 1
assert_says 'as LAYER003' 'configuration (blobs/sha256/config) does not read'

# write_config -- replace the configuration pack wrote, and the archive.
write_config() {
  printf '%s' "$1" > "${tmp}/image/blobs/sha256/config"
  tar -cf "${tmp}/image.tar" -C "${tmp}/image" .
}

# The older container_config section is read as well as config.
new_fixture
add_layer base usr/bin/env
pack
write_config '{"config":{"Env":["PATH=/usr/bin"]},"container_config":{"Env":["OYL_INSTANCE_SECRET_KEY=x"]}}'
run_archive
assert_exit 'a secret variable only in container_config fails' 1
assert_says 'as LAYER002, naming the variable' 'check-image-layers: LAYER002 OYL_INSTANCE_SECRET_KEY'

# An Env, or a section, of the wrong type fails as LAYER003 rather than being
# read as empty or walked character by character. A falsy wrong type is no
# exception: only a missing or null value means nothing is set.
for wrong in '"Env":"OYL_INSTANCE_SECRET_KEY=x"' '"Env":["PATH=/usr/bin",1]' \
  '"Env":""' '"Env":0' '"Env":false' '"Env":{}'; do
  new_fixture
  add_layer base usr/bin/env
  pack
  write_config "{\"config\":{${wrong}}}"
  run_archive
  assert_exit "a configuration with ${wrong} fails" 1
  assert_says 'as LAYER003' 'configuration (blobs/sha256/config) does not read as JSON with an Env list of strings'
done
for wrong in '"config":[]' '"config":""' '"container_config":0'; do
  new_fixture
  add_layer base usr/bin/env
  pack
  write_config "{${wrong}}"
  run_archive
  assert_exit "a configuration with ${wrong} fails" 1
  assert_says 'as LAYER003' 'configuration (blobs/sha256/config) does not read as JSON with an Env list of strings'
done
for absent in '{"config":{"Env":null}}' '{"config":null,"container_config":{}}' '{"architecture":"amd64"}'; do
  new_fixture
  add_layer base usr/bin/env
  pack
  write_config "${absent}"
  run_archive
  assert_exit "a configuration ${absent} sets nothing and passes" 0
done

# Nesting too deep for the JSON reader fails as one prefixed LAYER003 line,
# not a traceback.
new_fixture
add_layer base usr/bin/env
pack
deep="$(printf '%*s' 200000 '' | tr ' ' '[')"
write_config "{\"config\":{\"Env\":${deep}}}"
run_archive
assert_exit 'a configuration nested too deep fails' 1
assert_says 'as LAYER003' 'configuration (blobs/sha256/config) does not read as JSON with an Env list of strings'
assert_no_workflow_command 'and every line it prints carries the prefix'

# The readers run isolated (python3 -I, #4276), so a json.py in the directory
# the checker runs from is not imported in place of the standard library's. The
# planted module reports itself and then hands over to the real one, so the
# archive still reads and a reader that is not isolated is caught by its report.
new_fixture
add_layer base usr/bin/env
pack
mkdir "${tmp}/cwd"
cat > "${tmp}/cwd/json.py" << 'PLANTED'
import sys
sys.stderr.write("HIJACKED\n")
del sys.modules["json"]
sys.path.pop(0)
import json
PLANTED
out="$(cd "${tmp}/cwd" && bash "${CHECK}" --archive "${tmp}/image.tar" 2>&1)"
code=$?
assert_exit 'run from a directory holding a json.py it still passes' 0
assert_not_says 'and the json.py is never imported' 'HIJACKED'

# A name holding a line break is printed on one line, the break shown as ?.
new_fixture
add_layer base usr/bin/env
config_env='"PATH=/usr/bin","A\nB_SECRET_KEY=x"'
pack
run_archive
assert_exit 'a secret variable whose name holds a line break fails' 1
assert_says 'with the break shown as ?' 'check-image-layers: LAYER002 A?B_SECRET_KEY'
assert_not_says 'and never split onto a line of its own' 'LAYER002 B_SECRET_KEY'

# --- LAYER004 (#4112) --------------------------------------------------------------
#
# The VEX statement for CVE-2026-136270 rests on the image holding no setuid
# or setgid file and no file capability: each of the three fails, and so does
# a setgid folder, because the rule is "no such bit", not "no such program".

new_fixture
add_layer base usr/bin/env
add_mode_layer plain srv/apps/instance/src/main.ts 0755
add_mode_layer sticky tmp/ 1777
add_mode_layer private srv/data/ 0700
pack
run_archive
assert_exit 'ordinary modes, a sticky /tmp among them, pass' 0
assert_says 'and say so' 'no setuid, setgid or capability'

for case in 'setuid:srv/bin/tool:4755:' 'setgid:usr/sbin/unix_chkpwd:2755:' \
  'setuid, setgid:srv/both:6755:' 'setgid:var/mail/:2775:' 'a file capability:srv/bin/ping:0755:cap'; do
  IFS=: read -r carries entry mode cap <<< "${case}"
  new_fixture
  add_layer base usr/bin/env
  add_mode_layer app "${entry}" "${mode}" "${cap}"
  pack
  run_archive
  assert_exit "a layer holding ${entry} (${mode}${cap:+, capability}) fails" 1
  assert_says 'as LAYER004, naming the path and what it carries' "check-image-layers: LAYER004 ${entry%/} (${carries})"
  run_image oyl:test
  assert_exit 'and fails the same when read through docker save' 1
  assert_says 'as LAYER004' 'LAYER004 oyl:test'
done

# A setuid file a later layer deletes is still in the image.
new_fixture
add_layer base usr/bin/env
add_mode_layer leak srv/bin/tool 4755
add_layer cover srv/bin/.wh.tool srv/main.ts
pack
run_archive
assert_exit 'a setuid file a later layer deletes still fails' 1
assert_says 'as LAYER004' 'LAYER004'

# A name with a line break in it is printed on one line.
new_fixture
add_layer base usr/bin/env
add_mode_layer app "srv/odd
::error::x" 4755
pack
run_archive
assert_exit 'a setuid file with a line break in its name fails' 1
assert_no_workflow_command 'and its name cannot start a line'
assert_says 'with the break shown as ?' 'LAYER004 srv/odd?::error::x (setuid)'

# #4158: a name is filtered to the allowlist scan-image-cves.sh uses, and each
# finding is printed after a fixed prefix, so no name in an image becomes a
# workflow command: not a top-level `::error::x` (the runner trims leading
# space before it looks for `::`), and not a `##[` anywhere in a line.
new_fixture
add_layer base usr/bin/env
add_mode_layer top '::error::x' 4755
add_mode_layer deep 'srv/##[error]y' 2755
add_mode_layer wide $'srv/caf\xc3\xa9 [1]' 4755
pack
run_archive
assert_exit 'setuid files named like workflow commands fail' 1
assert_no_workflow_command 'and no name is printed as a workflow command'
assert_says 'a top-level :: name follows the prefix' 'check-image-layers: LAYER004 ::error::x (setuid)'
assert_says 'a ##[ in a name is replaced' 'check-image-layers: LAYER004 srv/???error?y (setgid)'
assert_says 'and so is anything outside the allowlist' 'check-image-layers: LAYER004 srv/caf? ?1? (setuid)'

new_fixture
add_layer base usr/bin/env
add_layer app '::error::x.env' 'srv/##[error]y.env'
pack
run_archive
assert_exit 'env files named like workflow commands fail' 1
assert_no_workflow_command 'and no name is printed as a workflow command'
assert_says 'a top-level :: name follows the prefix' 'check-image-layers: LAYER001 ./::error::x.env'
assert_says 'a ##[ in a name is replaced' 'check-image-layers: LAYER001 ./srv/???error?y.env'

new_fixture
add_layer base usr/bin/env
config_env='"PATH=/usr/bin","::error::KEY=abc","##[TOKEN=abc"'
pack
run_archive
assert_exit 'secret variables named like workflow commands fail' 1
assert_no_workflow_command 'and no name is printed as a workflow command'
assert_says 'a :: name follows the prefix' 'check-image-layers: LAYER002 ::error::KEY'
assert_says 'a ##[ in a name is replaced' 'check-image-layers: LAYER002 ???TOKEN'

# Fail closed: no python3, or a layer it cannot read, is LAYER003, never a pass.
new_fixture
add_layer base usr/bin/env
pack
mkdir -p "${tmp}/nopy"
for tool in bash tar sed tr grep sort mktemp rm cat dirname; do
  ln -s "$(command -v "${tool}")" "${tmp}/nopy/${tool}"
done
out="$(PATH="${tmp}/nopy" bash "${CHECK}" --archive "${tmp}/image.tar" 2>&1)"
code=$?
assert_exit 'with no python3 it fails' 1
assert_says 'as LAYER003' 'LAYER003 python3 is needed'

new_fixture
add_layer base usr/bin/env
pack
# A python3 that reads the configuration but fails on every layer.
real_python3="$(command -v python3)"
cat > "${tmp}/bin/python3" << FAKE
#!/usr/bin/env bash
case "\$3" in *tarfile*) cat > /dev/null; exit 1 ;; esac
exec "${real_python3}" "\$@"
FAKE
chmod +x "${tmp}/bin/python3"
out="$(PATH="${tmp}/bin:${PATH}" bash "${CHECK}" --archive "${tmp}/image.tar" 2>&1)"
code=$?
assert_exit 'a layer python3 cannot read fails' 1
assert_says 'as LAYER003, naming it' 'could not be read for its file modes: blobs/sha256/base'

# Compressed layers: the Docker Hardened Image bases ship zstd ones, which
# tarfile reads only from Python 3.14, and a registry's are gzip.
new_fixture
add_layer base usr/bin/env
add_mode_layer app srv/bin/tool 4755
gzip -c "${tmp}/image/blobs/sha256/app" > "${tmp}/app.gz" && mv "${tmp}/app.gz" "${tmp}/image/blobs/sha256/app"
pack
run_archive
assert_exit 'a setuid file in a gzip layer fails' 1
assert_says 'as LAYER004, naming it' 'check-image-layers: LAYER004 srv/bin/tool (setuid)'

if command -v zstd > /dev/null 2>&1; then
  new_fixture
  add_layer base usr/bin/env
  add_mode_layer app srv/bin/tool 4755
  zstd -qc "${tmp}/image/blobs/sha256/app" > "${tmp}/app.zst" && mv "${tmp}/app.zst" "${tmp}/image/blobs/sha256/app"
  zstd -qc "${tmp}/image/blobs/sha256/base" > "${tmp}/base.zst" && mv "${tmp}/base.zst" "${tmp}/image/blobs/sha256/base"
  pack
  run_archive
  assert_exit 'a setuid file in a zstd layer fails' 1
  assert_says 'as LAYER004, naming it' 'check-image-layers: LAYER004 srv/bin/tool (setuid)'

  new_fixture
  add_layer base usr/bin/env
  zstd -qc "${tmp}/image/blobs/sha256/base" > "${tmp}/base.zst" && mv "${tmp}/base.zst" "${tmp}/image/blobs/sha256/base"
  pack
  run_archive
  assert_exit 'an ordinary zstd layer passes' 0
  mkdir -p "${tmp}/nozstd"
  for tool in bash tar sed tr grep sort mktemp rm cat dirname head od python3; do
    ln -s "$(command -v "${tool}")" "${tmp}/nozstd/${tool}"
  done
  out="$(PATH="${tmp}/nozstd" bash "${CHECK}" --archive "${tmp}/image.tar" 2>&1)"
  code=$?
  # tar's listing above needs zstd too, so it is that step that says so.
  assert_exit 'and with no zstd to read it, fails' 1
  assert_says 'as LAYER003, naming it' 'LAYER003 a layer of'
  assert_says 'naming the layer' 'blobs/sha256/base'
elif [ -n "${CI:-}" ]; then
  bad 'zstd is not installed, so no zstd layer case ran'
else
  printf 'skip the zstd layer cases: zstd is not installed\n'
fi

# --- LAYER003 ----------------------------------------------------------------------

new_fixture
pack
run_archive
assert_exit 'an image with no layers fails rather than passing unread' 1
assert_says 'as LAYER003' 'LAYER003'

new_fixture
add_layer base usr/bin/env
pack
printf 'not a tar' > "${tmp}/image/blobs/sha256/base"
tar -cf "${tmp}/image.tar" -C "${tmp}/image" .
run_archive
assert_exit 'a layer that does not list fails' 1
assert_says 'as LAYER003, naming it' 'could not be listed: blobs/sha256/base'

new_fixture
add_layer base usr/bin/env
pack
rm "${tmp}/image/manifest.json"
tar -cf "${tmp}/image.tar" -C "${tmp}/image" .
run_archive
assert_exit 'an archive with no manifest fails' 1
assert_says 'as LAYER003' 'has no manifest.json'

new_fixture
add_layer base usr/bin/env
pack
rm "${tmp}/image/blobs/sha256/config"
tar -cf "${tmp}/image.tar" -C "${tmp}/image" .
run_archive
assert_exit 'an archive without the configuration it names fails' 1
assert_says 'as LAYER003' 'configuration (blobs/sha256/config) is not in the archive'

new_fixture
out="$(bash "${CHECK}" --archive "${tmp}/nothing.tar" 2>&1)"
code=$?
assert_exit 'a missing archive fails' 1
assert_says 'as LAYER003' 'there is no archive at'

new_fixture
run_image oyl:gone
assert_exit 'an image docker cannot save fails' 1
assert_says 'as LAYER003' 'LAYER003'

new_fixture
out="$(bash "${CHECK}" 2>&1)"
code=$?
assert_exit 'no image at all fails' 1
assert_says 'as LAYER003' 'name an image'

# --- The manifest and the configuration, read as JSON (#4276) ----------------------
#
# write_json FILE JSON -- replace one file in the fixture and pack the archive again.
write_json() {
  printf '%s\n' "$2" > "${tmp}/image/$1"
  tar -cf "${tmp}/image.tar" -C "${tmp}/image" .
}
CLEAN_CONFIG='{"config":{"Env":["PATH=/usr/bin"]}}'

# Every entry of a manifest is read, not only the last one a pattern matched.
new_fixture
add_layer leak srv/.env
add_layer base usr/bin/env
pack
write_json blobs/sha256/config2 "${CLEAN_CONFIG}"
write_json manifest.json '[{"Config":"blobs/sha256/config","Layers":["blobs/sha256/leak"]},
  {"Config":"blobs/sha256/config2","Layers":["blobs/sha256/base"]}]'
run_archive
assert_exit 'an env file in the first of two manifest entries fails' 1
assert_says 'as LAYER001' 'check-image-layers: LAYER001 ./srv/.env'

new_fixture
add_layer base usr/bin/env
config_env='"OYL_INSTANCE_SECRET_KEY=x"'
pack
write_json blobs/sha256/config2 "${CLEAN_CONFIG}"
write_json manifest.json '[{"Config":"blobs/sha256/config","Layers":["blobs/sha256/base"]},
  {"Config":"blobs/sha256/config2","Layers":["blobs/sha256/base"]}]'
run_archive
assert_exit 'a secret in the first of two configurations fails' 1
assert_says 'as LAYER002' 'check-image-layers: LAYER002 OYL_INSTANCE_SECRET_KEY'

new_fixture
add_layer base usr/bin/env
pack
write_json blobs/sha256/config2 "${CLEAN_CONFIG}"
write_json manifest.json '[{"Config":"blobs/sha256/config","Layers":["blobs/sha256/base"]},
  {"Config":"blobs/sha256/config2","Layers":["blobs/sha256/base"]}]'
run_archive
assert_exit 'two clean entries sharing a layer pass' 0
assert_says 'reading the shared layer once' '1 layers read'

# The Config path is guarded like a layer's: never outside the archive.
for config in '../config' '/etc/config' 'blobs/../../config'; do
  new_fixture
  add_layer base usr/bin/env
  pack
  write_json manifest.json "[{\"Config\":\"${config}\",\"Layers\":[\"blobs/sha256/base\"]}]"
  run_archive
  assert_exit "a Config of ${config} fails" 1
  assert_says 'as LAYER003' "LAYER003 ${tmp}/image.tar's manifest names a config outside the archive: ${config}"
done

# Keys match the way Go's encoding/json matches them, which Docker and
# containerd read an image with: without regard to case.
for config in '{"config":{"ENV":["OYL_INSTANCE_SECRET_KEY=x"]}}' \
  '{"CONFIG":{"Env":["OYL_INSTANCE_SECRET_KEY=x"]}}' \
  '{"Container_Config":{"env":["OYL_INSTANCE_SECRET_KEY=x"]}}'; do
  new_fixture
  add_layer base usr/bin/env
  pack
  write_json blobs/sha256/config "${config}"
  run_archive
  assert_exit "a secret in ${config} fails" 1
  assert_says 'as LAYER002' 'check-image-layers: LAYER002 OYL_INSTANCE_SECRET_KEY'
done

new_fixture
add_layer base usr/bin/env srv/.env
pack
write_json manifest.json '[{"config":"blobs/sha256/config","LAYERS":["blobs/sha256/base"]}]'
run_archive
assert_exit 'a manifest whose keys are in another case is still read' 1
assert_says 'as LAYER001' 'check-image-layers: LAYER001 ./srv/.env'

# Two keys that match the same name are refused: which one a runtime keeps
# depends on their order, so neither can be trusted to be the one it reads.
for config in '{"config":{"Env":["PATH=/usr/bin"],"ENV":["OYL_INSTANCE_SECRET_KEY=x"]}}' \
  '{"config":{"Env":["PATH=/usr/bin"]},"Config":{"Env":["PATH=/usr/bin"]}}' \
  '{"config":{"Env":["PATH=/usr/bin"],"Env":["PATH=/usr/bin"]}}'; do
  new_fixture
  add_layer base usr/bin/env
  pack
  write_json blobs/sha256/config "${config}"
  run_archive
  assert_exit "a configuration of ${config} fails" 1
  assert_says 'as LAYER003' 'configuration (blobs/sha256/config) does not read'
done

new_fixture
add_layer base usr/bin/env
pack
write_json manifest.json '[{"Config":"blobs/sha256/config","Layers":["blobs/sha256/base"],"layers":[]}]'
run_archive
assert_exit 'a manifest entry with two Layers keys fails' 1
assert_says 'as LAYER003' "manifest.json does not read"

# A configuration of the wrong shape fails; one that sets no environment passes.
for config in '[]' '{"config":"PATH=/usr/bin"}' '{"config":{"Env":"OYL_INSTANCE_SECRET_KEY=x"}}' \
  '{"config":{"Env":[1]}}' '{"config":{"Env":["PATH=/usr/bin"]},"container_config":[]}'; do
  new_fixture
  add_layer base usr/bin/env
  pack
  write_json blobs/sha256/config "${config}"
  run_archive
  assert_exit "a configuration of ${config} fails" 1
  assert_says 'as LAYER003' 'configuration (blobs/sha256/config) does not read'
  assert_no_workflow_command 'and prints only its own lines'
done

for config in '{"config":{"Env":null}}' '{"config":null}' '{"architecture":"amd64"}'; do
  new_fixture
  add_layer base usr/bin/env
  pack
  write_json blobs/sha256/config "${config}"
  run_archive
  assert_exit "a configuration of ${config} passes" 0
done

# A manifest of the wrong shape fails rather than passing unread.
for manifest in '{}' '[]' '[{"Layers":["blobs/sha256/base"]}]' '[{"Config":"blobs/sha256/config"}]' \
  '[{"Config":"blobs/sha256/config","Layers":"blobs/sha256/base"}]' \
  '[{"Config":"blobs/sha256/config","Layers":[]}]' \
  '[{"Config":"blobs/sha256/config","Layers":[7]}]' \
  '[{"Config":"","Layers":["blobs/sha256/base"]}]' \
  '[{"Config":"blobs/sha256/config","Layers":["blobs/sha256/base\nblobs/sha256/other"]}]' \
  '[{"Config":"blobs/sha256/config","Layers":["blobs/sha256/base"]}' \
  '[{"Config":"blobs/sha256/config","Layers":["blobs/sha256/base"]},"x"]'; do
  new_fixture
  add_layer base usr/bin/env
  pack
  write_json manifest.json "${manifest}"
  run_archive
  assert_exit "a manifest of ${manifest} fails" 1
  assert_says 'as LAYER003' "manifest.json does not read"
  assert_no_workflow_command 'and prints only its own lines'
done

# Nesting deeper than Python's parser goes fails as LAYER003, with no
# traceback printed after it.
deep="$(printf '[%.0s' $(seq 1 20000))"
for file in manifest.json blobs/sha256/config; do
  new_fixture
  add_layer base usr/bin/env
  pack
  write_json "${file}" "{\"config\":${deep}"
  run_archive
  assert_exit "a ${file} nested 20000 deep fails" 1
  assert_no_workflow_command 'and prints only its own lines'
  assert_says 'as LAYER003' 'does not read as JSON'
done

# A secret variable is found whatever the case of its name. The value holds a
# `-`, which no `mktemp` name does, so the archive's path cannot hold it (#4225).
for variable in oyl_secret_key Db_Password cloudflare_tunnel_token; do
  new_fixture
  add_layer base usr/bin/env
  config_env="\"PATH=/usr/bin\",\"${variable}=lower-case-secret-value\""
  pack
  run_archive
  assert_exit "an image that sets ${variable} fails" 1
  assert_says 'as LAYER002, naming the variable' "check-image-layers: LAYER002 ${variable}"
  assert_not_says 'and never its value' 'lower-case-secret-value'
done

# A secret variable whose name the locale's encoding cannot hold (an Omega, which
# ISO-8859-1 lacks) is still found as LAYER002, not refused as LAYER003: the
# readers print in UTF-8 whatever the locale (#4276). PYTHONIOENCODING is one way
# a stdout gets another encoding, but `python3 -I` ignores it, so a python3 first
# on PATH sets it and drops -I for -s. The case after it uses a real ISO-8859-1
# locale where the system has one (macOS does; the Ubuntu runners do not).
real_python3="$(command -v python3)"
new_fixture
add_layer base usr/bin/env
config_env=$'"PATH=/usr/bin","OYL_\xce\xa9_SECRET_KEY=latin-secret-value"'
pack
cat > "${tmp}/bin/python3" << WRAP
#!/usr/bin/env bash
args=()
for arg in "\$@"; do
  if [ "\${arg}" = -I ]; then args+=(-s); else args+=("\${arg}"); fi
done
PYTHONIOENCODING=latin-1 exec "${real_python3}" "\${args[@]}"
WRAP
chmod +x "${tmp}/bin/python3"
out="$(PATH="${tmp}/bin:${PATH}" bash "${CHECK}" --archive "${tmp}/image.tar" 2>&1)"
code=$?
assert_exit 'a secret whose name a latin-1 stdout cannot hold fails' 1
assert_says 'as LAYER002, naming the variable filtered' 'check-image-layers: LAYER002 OYL_??_SECRET_KEY'
assert_not_says 'and not as LAYER003' 'LAYER003'
assert_not_says 'and never its value' 'latin-secret-value'

latin1="$(locale -a 2> /dev/null | grep -iE '^en_US\.iso-?8859-?1$' | head -n 1)"
if [ -n "${latin1}" ]; then
  rm -f "${tmp}/bin/python3"
  out="$(LC_ALL="${latin1}" bash "${CHECK}" --archive "${tmp}/image.tar" 2>&1)"
  code=$?
  assert_exit "under ${latin1} it fails too" 1
  assert_says 'as LAYER002, naming the variable filtered' 'check-image-layers: LAYER002 OYL_??_SECRET_KEY'
  assert_not_says 'and not as LAYER003' 'LAYER003'
else
  printf 'skip no ISO-8859-1 locale here, so only the PYTHONIOENCODING case ran\n'
fi

# The secret-name match runs under LC_ALL=C, so it is the same on every runner.
# GNU grep -i in a UTF-8 locale folds the long s (U+017F) to s, where C does not,
# so a name spelt with it is the case that differs: it must give the same answer
# under a UTF-8 locale as under C. (macOS grep folds neither way; there the two
# agree with or without LC_ALL=C, and the Ubuntu runners are the ones that pin it.)
utf8="$(locale -a 2> /dev/null | grep -iE '^(C|en_US)\.utf-?8$' | head -n 1)"
if [ -n "${utf8}" ]; then
  new_fixture
  add_layer base usr/bin/env
  config_env=$'"PATH=/usr/bin","DB_PA\xc5\xbf\xc5\xbfWORD=long-s-value"'
  pack
  out="$(LC_ALL=C bash "${CHECK}" --archive "${tmp}/image.tar" 2>&1)"
  under_c=$?
  out="$(LC_ALL="${utf8}" bash "${CHECK}" --archive "${tmp}/image.tar" 2>&1)"
  code=$?
  assert_exit "a name spelt with a long s gets the same answer under ${utf8} as under C" "${under_c}"
  assert_not_says 'and never its value' 'long-s-value'
else
  printf 'skip no UTF-8 locale here, so the locale of the secret match is not pinned\n'
fi

# A name from the manifest in a LAYER003 message goes through the same filter
# as a finding (#4158), so it cannot become a workflow command.
new_fixture
add_layer base usr/bin/env
pack
write_json manifest.json '[{"Config":"blobs/##[error]x","Layers":["blobs/sha256/base"]}]'
run_archive
assert_exit 'a configuration missing under an odd name fails' 1
assert_no_workflow_command 'and its name is printed filtered'
assert_says 'with ##[ shown as ???' 'configuration (blobs/???error?x) is not in the archive'

new_fixture
add_layer base usr/bin/env
pack
printf '{' > "${tmp}/image/blobs/sha256/##[x]"
write_json manifest.json '[{"Config":"blobs/sha256/##[x]","Layers":["blobs/sha256/base"]}]'
run_archive
assert_exit 'a configuration that does not read under an odd name fails' 1
assert_no_workflow_command 'and its name is printed filtered'
assert_says 'with ##[ shown as ???' 'configuration (blobs/sha256/???x?) does not read'

new_fixture
add_layer base usr/bin/env
pack
printf 'not a tar' > "${tmp}/image/blobs/sha256/##[x]"
write_json manifest.json '[{"Config":"blobs/sha256/config","Layers":["blobs/sha256/##[x]"]}]'
run_archive
assert_exit 'a layer that does not list under an odd name fails' 1
assert_no_workflow_command 'and its name is printed filtered'
assert_says 'with ##[ shown as ???' 'could not be listed: blobs/sha256/???x?'

new_fixture
add_layer base usr/bin/env
pack
write_json manifest.json '[{"Config":"blobs/sha256/config","Layers":["../##[error]x"]}]'
run_archive
assert_exit 'a layer outside the archive under an odd name fails' 1
assert_no_workflow_command 'and its name is printed filtered'
assert_says 'with ##[ shown as ???' 'names a layer outside the archive: ../???error?x'

printf '\n%d passed, %d failed\n' "${pass}" "${fail}"
[ "${fail}" -eq 0 ]
