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

# diff_ids -- each layer's diff_id, as a JSON list: the sha256 of its bytes,
# decompressed by the tool for its format as the checker decompresses them.
diff_ids() {
  python3 - "${tmp}/image" ${layers[@]+"${layers[@]}"} << 'PY'
import hashlib
import json
import subprocess
import sys

ids = []
for layer in sys.argv[2:]:
    with open(sys.argv[1] + "/" + layer, "rb") as handle:
        data = handle.read()
    if data[:3] == b"\x1f\x8b\x08":
        data = subprocess.run(["gzip", "-dc"], input=data, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL).stdout
    elif data[:4] == b"\x28\xb5\x2f\xfd" or (data[:1] in b"PQRSTUVWXYZ[\\]^_" and data[1:4] == b"\x2a\x4d\x18"):
        data = subprocess.run(["zstd", "-dcq"], input=data, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL).stdout
    ids.append("sha256:" + hashlib.sha256(data).hexdigest())
print(json.dumps(ids))
PY
}

# with_rootfs JSON -- a configuration object, with the rootfs diff_ids pack writes.
with_rootfs() { printf '%s,"rootfs":{"type":"layers","diff_ids":%s}}' "${1%\}}" "$(diff_ids)"; }

# pack -- write the config and the manifest, and the archive both forms read.
pack() {
  printf '{"architecture":"amd64","config":{"Env":[%s],"User":"node"},"rootfs":{"type":"layers","diff_ids":%s}}' \
    "${config_env}" "$(diff_ids)" > "${tmp}/image/blobs/sha256/config"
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
  write_config "$(with_rootfs "${absent}")"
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
case "\$3" in *LAYER004*) cat > /dev/null; exit 1 ;; esac
exec "${real_python3}" "\$@"
FAKE
chmod +x "${tmp}/bin/python3"
out="$(PATH="${tmp}/bin:${PATH}" bash "${CHECK}" --archive "${tmp}/image.tar" 2>&1)"
code=$?
assert_exit 'a layer python3 cannot read fails' 1
assert_says 'as LAYER003, naming it' 'could not be read: blobs/sha256/base'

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

# --- LAYER004 reads a layer as Go's archive/tar does (#4125) -----------------------
#
# Docker and containerd unpack a layer with Go's archive/tar. Each layer below
# is written byte by byte where Go and Python's tarfile, which the checker used
# to read layers with, read it differently, so that Docker puts a setuid file or
# a file capability on disk that tarfile never saw.
#
# add_raw_layer NAME CASE -- a layer of hand-written tar blocks, one per CASE.
add_raw_layer() {
  python3 - "${tmp}/image/blobs/sha256/$1" "$2" << 'PY'
import gzip
import io
import struct
import subprocess
import sys
import tarfile
import zlib

out, case = sys.argv[1:3]
ZERO = bytes(512)
END = ZERO * 2


def header(name, mode=b"0000644\0", size=2, size_field=None, kind=b"0", checksum_off=0, magic=b"ustar\x0000", at=()):
    block = bytearray(512)
    block[0:len(name)] = name
    block[100:108] = mode
    block[108:116] = b"0000000\0"
    block[116:124] = b"0000000\0"
    block[124:136] = size_field if size_field is not None else b"%011o\0" % size
    block[136:148] = b"00000000000\0"
    block[148:156] = b" " * 8
    block[156:157] = kind
    block[257:265] = magic
    for offset, value in at:
        block[offset:offset + len(value)] = value
    block[148:156] = b"%06o\0 " % (sum(block) + checksum_off)
    return bytes(block)


def data(content=b"x\n"):
    return content + bytes(-len(content) % 512)


# record KEY VALUE -- one PAX record, its length counting itself; `+NN` when plus.
def record(key, value, plus=False):
    body = b" " + key + b"=" + value + b"\n"
    sign = b"+" if plus else b""
    size = len(body) + len(sign) + 1
    while len(sign + b"%d" % size) + len(body) != size:
        size += 1
    return sign + b"%d" % size + body


def extended(records, kind=b"x"):
    return header(b"PaxHeaders/entry", size=len(records), kind=kind) + data(records)


# A tarfile archive: FORMAT, and whether its long-named file is setuid.
def written(form, mode):
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w", format=form) as archive:
        folder = tarfile.TarInfo("srv/data")
        folder.type = tarfile.DIRTYPE
        folder.mode = 0o755
        archive.addfile(folder)
        long = tarfile.TarInfo("srv/" + "d" * 120 + "/tool")
        long.mode = mode
        long.size = 2
        archive.addfile(long, io.BytesIO(b"x\n"))
        for kind, name in ((tarfile.SYMTYPE, "srv/link"), (tarfile.LNKTYPE, "srv/hard")):
            link = tarfile.TarInfo(name)
            link.type = kind
            link.linkname = "srv/data"
            archive.addfile(link)
    return buffer.getvalue()


# The same header with its checksum summed over signed bytes, as old tars did.
def signed(block):
    block = bytearray(block)
    block[148:156] = b" " * 8
    total = sum(b if b < 128 else b - 256 for b in block)
    block[148:156] = b"%06o\0 " % total
    return bytes(block)


BENIGN = header(b"srv/a") + data()
TOOL = header(b"srv/bin/tool", mode=b"0004755\0") + data()
CAP = (b"SCHILY.xattr.security.capability", b"\x01\x00\x00\x02\x00\x20\x00\x00")
PING = header(b"srv/bin/ping", mode=b"0000755\0") + data()
GNU = b"ustar  \0"
LAYERS = {
    # S1a: a leading NUL in the mode field. Go reads 04755; tarfile read 0.
    "s1a": BENIGN + header(b"srv/bin/tool", mode=b"\x00" + b"004755" + b"\x00") + data() + END,
    # S1b: a leading NUL in a size field. tarfile read 0, read the data as the
    # next header, and stopped there without an error.
    "s1b": header(b"srv/a", size_field=b"\x00" + b"0000000002" + b"\x00") + data() + TOOL + END,
    # +NN: a PAX record whose length has a sign, which Go accepts and tarfile skipped.
    "pax-plus": BENIGN + extended(record(*CAP, plus=True)) + PING + END,
    # A base-256 mode whose first byte is not 0x80 or 0xff: Go reads it, and
    # tarfile stopped at it without an error.
    "base256": BENIGN + header(b"srv/bin/tool", mode=b"\x81\0\0\0\0\0\x09\xed") + data() + END,
    # An untyped entry whose PAX path ends in / is a folder to Go and carries no
    # data, so the block after it is the next header.
    "untyped-folder": BENIGN + extended(record(b"path", b"srv/d/")) + header(b"srv/d", size=512, kind=b"\0") + TOOL + END,
    # A PAX size replaces the header's: the setuid header here is a file's content.
    "pax-size": BENIGN + extended(record(b"size", b"512")) + header(b"srv/big", size=0) + TOOL[:512] + END,
    # An empty PAX path is skipped by Go, which keeps the header's name: a
    # folder here, so the block after it is the next header.
    # gnu-old-prefix: a GNU header whose time fields do not parse as numbers,
    # which Go reads as a USTAR prefix (tars Go wrote before 1.8): an untyped
    # entry named srv/d/ here, a folder, so the block after it is the next header.
    "gnu-old-prefix": BENIGN + header(b"", size=512, kind=b"\0", magic=GNU, at=((345, b"srv/d"),)) + TOOL[:512] + END,
    # The same with times that parse, a change time only, a GNU magic with
    # another version, or a prefix that is not ASCII: Go keeps the empty name,
    # and the block after it is data.
    "gnu-times": BENIGN + header(b"", size=512, kind=b"\0", magic=GNU, at=((345, b"00000000000\0"), (357, b"\0zz"))) + TOOL[:512] + END,
    "gnu-version": BENIGN + header(b"", size=512, kind=b"\0", magic=b"ustar x\0", at=((345, b"srv/d"),)) + TOOL[:512] + END,
    "gnu-non-ascii": BENIGN + header(b"", size=512, kind=b"\0", magic=GNU, at=((345, b"srv/d\xe9"),)) + TOOL[:512] + END,
    # A header with the star trailer: its prefix is 131 bytes, and its times must parse.
    "star-prefix": BENIGN + header(b"tool", mode=b"0004755\0", magic=b"ustar\x0000", at=((345, b"srv/" + b"p" * 127), (476, b"00000000000\0" * 2), (508, b"tar\0"))) + data() + END,
    "star-times": BENIGN + header(b"srv/a", at=((476, b"zz"), (508, b"tar\0"))) + data() + END,
    # A GNU sparse file an extended header describes: refused, as type S is.
    "pax-sparse": BENIGN + extended(
        record(b"GNU.sparse.numblocks", b"1") + record(b"GNU.sparse.map", b"0,2")
        + record(b"GNU.sparse.name", b"srv/c") + record(b"GNU.sparse.realsize", b"2")
    ) + header(b"srv/a") + data() + END,
    # Names that Go's path.Clean makes an env file.
    "clean-dot": BENIGN + extended(record(b"path", b"app/.env/.")) + header(b"srv/a") + data() + END,
    "clean-slashes": BENIGN + extended(record(b"path", b"app/.env//")) + header(b"srv/a") + data() + END,
    "clean-dotdot": BENIGN + extended(record(b"path", b"srv/.env/x/..")) + header(b"srv/a") + data() + END,
    # A plain tar whose first bytes are the gzip magic with another method.
    "gzip-magic-other": header(b"\x1f\x8b\x00") + data() + END,
    "pax-empty-path": BENIGN + extended(record(b"path", b"")) + header(b"srv/d/", size=512, kind=b"\0") + header(b"srv/bin/tool", mode=b"0004755\0", size=0) + END,
    # A base-256 mode of all 0xff bytes is -1 to Go, which carries setuid.
    "negative-mode": BENIGN + header(b"srv/bin/tool", mode=b"\xff" * 8) + data() + END,
    # A header whose checksum was summed over signed bytes: Go accepts it.
    "signed-checksum": signed(header(b"srv/caf\xe9")) + data() + END,
    # An extended header with a negative size: Go refuses it.
    "negative-size": BENIGN + header(b"PaxHeaders/entry", size_field=b"\xff" * 12, kind=b"x") + PING + END,
    "capability": BENIGN + extended(record(*CAP)) + PING + END,
    "global-capability": BENIGN + extended(record(*CAP), kind=b"g") + PING + END,
    "empty": END,
    "gnu": written(tarfile.GNU_FORMAT, 0o644),
    "pax": written(tarfile.PAX_FORMAT, 0o644),
    "gnu-setuid": written(tarfile.GNU_FORMAT, 0o4755),
    "pax-setuid": written(tarfile.PAX_FORMAT, 0o4755),
    "ustar-setuid": written(tarfile.USTAR_FORMAT, 0o4755),
    # Each of these Go refuses, or the checker refuses as stricter than Go.
    # One zero block and then an entry: Go refuses it, where tarfile stopped
    # at the zero block. The entry is a folder, so no data after it is left to
    # fail the check that what follows the end is NUL.
    "zero-then-entry": BENIGN + ZERO + header(b"srv/bin/", mode=b"0004755\0", size=0, kind=b"5") + END,
    "after-end": BENIGN + END + data(b"x"),
    "truncated": header(b"srv/a", size=2048) + data(),
    "checksum": BENIGN + header(b"srv/b", checksum_off=1) + data() + END,
    "dangling": BENIGN + extended(record(b"path", b"srv/c")) + END,
    "sparse": BENIGN + header(b"srv/s", kind=b"S") + data() + END,
    "pax-unterminated": BENIGN + extended(record(b"path", b"srv/c")[:-1] + b"?") + PING + END,
    "pax-huge": BENIGN + extended(record(b"comment", b"x" * (1 << 20))) + PING + END,
    # A line break in a name: LAYER001 reads the name as one line.
    "newline-name": BENIGN + extended(record(b"path", b"srv/x\n.env")) + header(b"srv/a") + data() + END,
    # A name that is not UTF-8: LAYER001 matches it as bytes.
    "latin1-name": BENIGN + header(b"srv/caf\xe9.env") + data() + END,
    # Plain tars whose first bytes are the bzip2 and xz magic numbers.
    "bzip2-magic": header(b"BZh91AY&SY") + data() + END,
    "xz-magic": header(b"\xfd7zXZ") + data() + END,
}


def zstd(inner):
    return subprocess.run(["zstd", "-qc"], input=inner, stdout=subprocess.PIPE, check=True).stdout


# zstd-skippable: a zstd layer that starts with a skippable frame.
def skippable(magic, inner):
    return struct.pack("<II", magic, 600) + bytes(600) + zstd(inner)


# A compressed layer whose first block is also a valid tar header. LEAD(n)
# gives its first bytes, after which the stream ignores n - len(LEAD) bytes
# before TAIL.
def tar_header_first(lead, tail, sign=False):
    size = len(tail) + -len(tail) % 512
    start = 3 * 512 + size - len(tail)
    first = header(lead(start), size=0)
    return ((signed(first) if sign else first) + header(b"srv/bin/tool", mode=b"0004755\0", size=0)
            + header(b"srv/b", size=size) + bytes(size - len(tail)) + tail)


def gzip_tail(inner):
    packer = zlib.compressobj(9, zlib.DEFLATED, -15)
    return packer.compress(inner) + packer.flush() + struct.pack("<II", zlib.crc32(inner), len(inner))


RAW_ZSTD = {
    "zstd-skippable": lambda: skippable(0x184D2A50, header(b"bin/su", mode=b"0004755\0", size=0) + END),
    "zstd-skippable-env": lambda: skippable(0x184D2A5F, header(b"app/.env") + data() + END),
    "zstd-tar-header": lambda: tar_header_first(
        lambda start: struct.pack("<II", 0x184D2A50, start - 8), zstd(BENIGN + END)),
    "gzip-tar-header": lambda: tar_header_first(
        lambda start: b"\x1f\x8b\x08\x04\0\0\0\0\0\x03" + struct.pack("<H", start - 12), gzip_tail(BENIGN + END)),
    # The same, its checksum summed over signed bytes.
    "gzip-tar-header-signed": lambda: tar_header_first(
        lambda start: b"\x1f\x8b\x08\x04\0\0\0\0\0\x03" + struct.pack("<H", start - 12), gzip_tail(BENIGN + END), True),
}
if case == "s2":
    # S2: two gzip streams joined end to end. tarfile read only the first.
    payload = gzip.compress(BENIGN) + gzip.compress(TOOL + END)
elif case in RAW_ZSTD:
    payload = RAW_ZSTD[case]()
else:
    payload = LAYERS[case]
with open(out, "wb") as handle:
    handle.write(payload)
PY
  layers+=("blobs/sha256/$1")
}

# run_reader -- run the checker with a `tar` whose listing always succeeds and
# lists nothing, so that the host's tar can decide nothing about a layer and
# the checker's reader alone decides, for LAYER001 as for LAYER004.
real_tar="$(command -v tar)"
run_reader() {
  cat > "${tmp}/bin/tar" << SHIM
#!/usr/bin/env bash
[ "\$1" = -tf ] && exit 0
exec "${real_tar}" "\$@"
SHIM
  chmod +x "${tmp}/bin/tar"
  out="$(PATH="${tmp}/bin:${PATH}" bash "${CHECK}" --archive "${tmp}/image.tar" 2>&1)"
  code=$?
}

# The four of #4125: each fails as LAYER004 from the reader alone, and fails
# end to end, where the host's tar may refuse it first as LAYER003 (GNU tar
# refuses `+NN`).
long_tool="srv/$(printf 'd%.0s' $(seq 1 120))/tool"
for case in 's1a:srv/bin/tool (setuid)' 's1b:srv/bin/tool (setuid)' 's2:srv/bin/tool (setuid)' \
  'pax-plus:srv/bin/ping (a file capability)'; do
  IFS=: read -r name finding <<< "${case}"
  new_fixture
  add_raw_layer app "${name}"
  pack
  run_reader
  assert_exit "the reader fails a ${name} layer" 1
  assert_says 'as LAYER004, naming the path and what it carries' "check-image-layers: LAYER004 ${finding}"
  run_archive
  assert_exit 'and the checker fails it end to end' 1
  if grep -qE '^check-image-layers: LAYER00[34] ' <<< "${out}"; then
    ok 'as LAYER004, or as LAYER003 where the host tar refuses it'
  else
    bad 'as LAYER004, or as LAYER003 where the host tar refuses it'
  fi
done

# Go's reading, where it differs from tarfile's or is easy to get wrong.
for case in 'base256:srv/bin/tool (setuid)' 'untyped-folder:srv/bin/tool (setuid)' \
  'gnu-old-prefix:srv/bin/tool (setuid)' "star-prefix:srv/$(printf 'p%.0s' $(seq 1 127))/tool (setuid)" \
  'pax-empty-path:srv/bin/tool (setuid)' 'negative-mode:srv/bin/tool (setuid, setgid)' \
  'capability:srv/bin/ping (a file capability)' 'global-capability:srv/bin/ping (a file capability)' \
  "gnu-setuid:${long_tool} (setuid)" "pax-setuid:${long_tool} (setuid)" "ustar-setuid:${long_tool} (setuid)"; do
  IFS=: read -r name finding <<< "${case}"
  new_fixture
  add_raw_layer app "${name}"
  pack
  run_reader
  assert_exit "the reader fails a ${name} layer" 1
  assert_says 'as LAYER004, naming the path and what it carries' "check-image-layers: LAYER004 ${finding}"
done

for name in pax-size signed-checksum empty gnu pax gnu-times gnu-version gnu-non-ascii; do
  new_fixture
  add_layer base usr/bin/env
  add_raw_layer app "${name}"
  pack
  run_reader
  assert_exit "the reader passes a ${name} layer" 0
  run_archive
  assert_exit 'and so does the checker end to end' 0
done

# A layer Go refuses, or that the checker refuses as stricter than Go, fails
# as LAYER003: never as a pass.
for name in negative-size zero-then-entry after-end truncated checksum dangling sparse pax-unterminated pax-huge \
  star-times pax-sparse; do
  new_fixture
  add_raw_layer app "${name}"
  pack
  run_reader
  assert_exit "the reader fails a ${name} layer" 1
  assert_says 'as LAYER003, naming it' 'could not be read: blobs/sha256/app'
done

# A gzip layer with bytes after its last stream: gzip exits non-zero, and
# that fails the layer even though the tar in it read whole.
new_fixture
add_layer base usr/bin/env
gzip -c "${tmp}/image/blobs/sha256/base" > "${tmp}/base.gz" && printf 'junk' >> "${tmp}/base.gz" &&
  mv "${tmp}/base.gz" "${tmp}/image/blobs/sha256/base"
pack
run_reader
assert_exit 'a gzip layer with bytes after its last stream fails' 1
assert_says 'as LAYER003, naming it' 'could not be read: blobs/sha256/base'

# LAYER001 lists a layer with the same reader as LAYER004, not the host's tar.
new_fixture
add_layer base usr/bin/env
add_layer app srv/apps/instance/src/main.ts srv/.env
pack
run_reader
assert_exit 'an env file the host tar does not list still fails' 1
assert_says 'as LAYER001, naming the path' 'check-image-layers: LAYER001 ./srv/.env'

new_fixture
add_raw_layer app newline-name
pack
run_reader
assert_exit 'an env file whose name holds a line break fails' 1
assert_says 'as LAYER001, naming it as one line' 'check-image-layers: LAYER001 srv/x?.env'

# Under a UTF-8 locale where there is one, where grep would take the name as binary.
new_fixture
add_raw_layer app latin1-name
pack
locale_utf8="$(locale -a 2> /dev/null | grep -iE '^(C|en_US)\.utf-?8$' | head -n 1)"
out="$(LC_ALL="${locale_utf8:-C}" bash "${CHECK}" --archive "${tmp}/image.tar" 2>&1)"
code=$?
assert_exit 'an env file whose name is not UTF-8 fails' 1
assert_says 'as LAYER001, naming it filtered' 'check-image-layers: LAYER001 srv/caf?.env'

# A name is matched as Go's path.Clean leaves it, and printed as it is in the layer.
for case in 'clean-dot:app/.env/.' 'clean-slashes:app/.env//' 'clean-dotdot:srv/.env/x/..'; do
  IFS=: read -r name finding <<< "${case}"
  new_fixture
  add_raw_layer app "${name}"
  pack
  run_reader
  assert_exit "a ${name} layer fails" 1
  assert_says 'as LAYER001, naming the path as it is in the layer' "check-image-layers: LAYER001 ${finding}"
done

# A compressed layer whose first block is also a valid tar header fails.
for name in gzip-tar-header gzip-tar-header-signed; do
  new_fixture
  add_layer base usr/bin/env
  add_raw_layer app "${name}"
  pack
  run_archive
  assert_exit "a ${name} layer fails" 1
  assert_says 'as LAYER003, naming it' 'could not be read: blobs/sha256/app'
done

# Docker's own reader takes a layer starting with the bzip2 or xz magic as
# compressed; the checker refuses one rather than reading it as a plain tar.
for name in bzip2-magic xz-magic; do
  new_fixture
  add_raw_layer app "${name}"
  pack
  run_reader
  assert_exit "a ${name} layer fails" 1
  assert_says 'as LAYER003, naming it' 'could not be read: blobs/sha256/app'
done

# zstd-skippable: a zstd layer that starts with a skippable frame is read as zstd.
if command -v zstd > /dev/null 2>&1; then
  for case in 'zstd-skippable:LAYER004 bin/su (setuid)' 'zstd-skippable-env:LAYER001 app/.env'; do
    IFS=: read -r name finding <<< "${case}"
    new_fixture
    add_layer base usr/bin/env
    add_raw_layer app "${name}"
    pack
    run_archive
    assert_exit "a ${name} layer fails" 1
    assert_says 'naming the entry in its zstd frame' "check-image-layers: ${finding}"
  done
  new_fixture
  add_layer base usr/bin/env
  add_raw_layer app zstd-tar-header
  pack
  run_archive
  assert_exit 'a zstd-tar-header layer fails' 1
  assert_says 'as LAYER003, naming it' 'could not be read: blobs/sha256/app'
elif [ -n "${CI:-}" ]; then
  bad 'zstd is not installed, so no zstd-skippable case ran'
else
  printf 'skip the zstd-skippable cases: zstd is not installed\n'
fi

# --- LAYER003 ----------------------------------------------------------------------

# A layer starting with 1f 8b and another method than deflate is not gzip.
new_fixture
add_raw_layer app gzip-magic-other
pack
run_archive
assert_exit 'a plain tar starting 1f 8b 00 passes' 0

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
assert_says 'as LAYER003, naming it' 'could not be read: blobs/sha256/base'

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
write_json blobs/sha256/config2 "$(with_rootfs "${CLEAN_CONFIG}")"
write_json manifest.json '[{"Config":"blobs/sha256/config","Layers":["blobs/sha256/leak"]},
  {"Config":"blobs/sha256/config2","Layers":["blobs/sha256/base"]}]'
run_archive
assert_exit 'an env file in the first of two manifest entries fails' 1
assert_says 'as LAYER001' 'check-image-layers: LAYER001 ./srv/.env'

new_fixture
add_layer base usr/bin/env
config_env='"OYL_INSTANCE_SECRET_KEY=x"'
pack
write_json blobs/sha256/config2 "$(with_rootfs "${CLEAN_CONFIG}")"
write_json manifest.json '[{"Config":"blobs/sha256/config","Layers":["blobs/sha256/base"]},
  {"Config":"blobs/sha256/config2","Layers":["blobs/sha256/base"]}]'
run_archive
assert_exit 'a secret in the first of two configurations fails' 1
assert_says 'as LAYER002' 'check-image-layers: LAYER002 OYL_INSTANCE_SECRET_KEY'

new_fixture
add_layer base usr/bin/env
pack
write_json blobs/sha256/config2 "$(with_rootfs "${CLEAN_CONFIG}")"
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
  write_json blobs/sha256/config "$(with_rootfs "${config}")"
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
assert_says 'with ##[ shown as ???' 'could not be read: blobs/sha256/???x?'

new_fixture
add_layer base usr/bin/env
pack
write_json manifest.json '[{"Config":"blobs/sha256/config","Layers":["../##[error]x"]}]'
run_archive
assert_exit 'a layer outside the archive under an odd name fails' 1
assert_no_workflow_command 'and its name is printed filtered'
assert_says 'with ##[ shown as ???' 'names a layer outside the archive: ../???error?x'

# --- The layers are the ones the configuration names (diff_ids), read from files --

# Each layer's bytes, decompressed, must be the configuration's diff_id for it.
# write_diff_ids JSON -- replace the configuration's rootfs.diff_ids.
write_diff_ids() {
  printf '{"config":{"Env":["PATH=/usr/bin"]},"rootfs":{"type":"layers","diff_ids":%s}}' "$1" \
    > "${tmp}/image/blobs/sha256/config"
  tar -cf "${tmp}/image.tar" -C "${tmp}/image" .
}
new_fixture
add_layer base usr/bin/env
add_layer app srv/main.ts
pack
ids="$(diff_ids)"
base_id="${ids:2:71}"
write_diff_ids "[\"${base_id}\",\"${base_id}\"]"
run_archive
assert_exit 'a layer whose bytes are not its diff_id fails' 1
assert_says 'as LAYER003, naming it' 'does not match its diff_id in the configuration: blobs/sha256/app'
for wrong in "[\"${base_id}\"]" "${ids%]},\"${base_id}\"]" '[]' "[\"${base_id}\",\"sha256:$(printf 'A%.0s' $(seq 1 64))\"]" \
  "[\"${base_id}\",\"sha512:${base_id#sha256:}\"]" "[\"${base_id}\",1]" '"x"'; do
  new_fixture
  add_layer base usr/bin/env
  add_layer app srv/main.ts
  pack
  write_diff_ids "${wrong}"
  run_archive
  assert_exit "diff_ids of ${wrong:0:20}... fail" 1
  assert_says 'as LAYER003' 'configuration does not give one rootfs.diff_ids entry'
done
new_fixture
add_layer base usr/bin/env
pack
write_config '{"config":{"Env":["PATH=/usr/bin"]}}'
run_archive
assert_exit 'a configuration with no rootfs fails' 1
assert_says 'as LAYER003' 'configuration does not give one rootfs.diff_ids entry'

# The diff_id covers every byte the layer holds once decompressed, the zero
# blocks after the end of the tar included, as containerd hashes it.
new_fixture
add_layer base usr/bin/env
pack
ids="$(diff_ids)"
head -c 1024 /dev/zero >> "${tmp}/image/blobs/sha256/base"
write_diff_ids "${ids}"
run_archive
assert_exit 'a layer with more zero blocks than its diff_id covers fails' 1
assert_says 'as LAYER003, naming it' 'does not match its diff_id in the configuration: blobs/sha256/base'
write_diff_ids "$(diff_ids)"
run_archive
assert_exit 'and passes with the diff_id of all its bytes' 0

# Two manifest entries that give one layer two diff_ids fail.
new_fixture
add_layer base usr/bin/env
pack
printf '{"config":{"Env":[]},"rootfs":{"type":"layers","diff_ids":["sha256:%s"]}}' "$(printf '0%.0s' $(seq 1 64))" \
  > "${tmp}/image/blobs/sha256/config2"
write_json manifest.json '[{"Config":"blobs/sha256/config","Layers":["blobs/sha256/base"]},
  {"Config":"blobs/sha256/config2","Layers":["blobs/sha256/base"]}]'
run_archive
assert_exit 'a layer given two diff_ids fails' 1
assert_says 'as LAYER003' 'configuration does not give one rootfs.diff_ids entry'

# A name the manifest gives is never read through a link, or as anything but a file.
new_fixture
add_layer base usr/bin/env
pack
ln -s /etc/hosts "${tmp}/image/blobs/sha256/linked"
ln -s sha256 "${tmp}/image/blobs/alias"
mkdir "${tmp}/image/blobs/sha256/folder"
for target in blobs/sha256/linked blobs/alias/base blobs/sha256/folder; do
  write_json manifest.json "[{\"Config\":\"blobs/sha256/config\",\"Layers\":[\"${target}\"]}]"
  run_archive
  assert_exit "a layer named ${target} fails" 1
  assert_says 'as LAYER003' 'LAYER003'
  assert_not_says 'and is not read' 'could not be read'
done
assert_says 'a folder, as not a file' 'manifest names a layer that is not a file: blobs/sha256/folder'
write_json manifest.json '[{"Config":"blobs/sha256/linked","Layers":["blobs/sha256/base"]}]'
run_archive
assert_exit 'a configuration named through a link fails' 1
assert_says 'as LAYER003' 'manifest names a config through a link: blobs/sha256/linked'

# --- Files of the archive's own, and an OCI layout's index (#4125) -----------------

# Every file the checker reads is a file with one link, reached through folders only.
for name in manifest.json index.json oci-layout; do
  new_fixture
  add_layer base usr/bin/env
  pack
  cp "${tmp}/image/manifest.json" "${tmp}/image/real.json"
  rm -f "${tmp}/image/${name}"
  ln -s real.json "${tmp}/image/${name}"
  tar -cf "${tmp}/image.tar" -C "${tmp}/image" .
  run_archive
  assert_exit "an archive whose ${name} is a link fails" 1
  assert_says 'as LAYER003, naming it' "archive holds a file through a link: ${name}"
done

new_fixture
add_layer base usr/bin/env
pack
ln "${tmp}/image/blobs/sha256/base" "${tmp}/image/blobs/sha256/copy"
tar -cf "${tmp}/image.tar" -C "${tmp}/image" .
run_archive
assert_exit 'a layer with a second hard link fails' 1
assert_says 'as LAYER003, naming it' 'manifest names a layer with more than one link: blobs/sha256/base'

# oci CASE -- add an OCI layout to the fixture pack wrote: an oci-layout, an
# index.json and the blobs it names, as `docker save` with the containerd
# image store writes them, shaped by CASE.
oci() {
  python3 - "${tmp}/image" "$1" << 'PY'
import hashlib
import io
import json
import os
import sys
import tarfile

root, case = sys.argv[1:3]
OCI = "application/vnd.oci.image."


def put(data):
    digest = hashlib.sha256(data).hexdigest()
    with open(os.path.join(root, "blobs/sha256", digest), "wb") as handle:
        handle.write(data)
    return "sha256:" + digest


def descriptor(kind, data, **extra):
    return dict(mediaType=kind, digest=put(data), size=len(data), **extra)


def image(config, layers, layer_kind=OCI + "layer.v1.tar"):
    def read(name):
        with open(os.path.join(root, name), "rb") as handle:
            return handle.read()
    body = json.dumps({"schemaVersion": 2, "mediaType": OCI + "manifest.v1+json",
                       "config": descriptor(OCI + "config.v1+json", read(config)),
                       "layers": [descriptor(layer_kind, read(layer)) for layer in layers]}).encode()
    return body


# The saved image under the names `docker save` gives its blobs: their digests.
with open(os.path.join(root, "manifest.json")) as handle:
    entry = json.load(handle)[0]
for key in ("Config", "Layers"):
    names = entry[key] if key == "Layers" else [entry[key]]
    for index, name in enumerate(names):
        with open(os.path.join(root, name), "rb") as handle:
            names[index] = "blobs/sha256/" + put(handle.read())[7:]
        os.remove(os.path.join(root, name))
    if key == "Config":
        entry[key] = names[0]
with open(os.path.join(root, "manifest.json"), "w") as handle:
    json.dump([entry], handle)
saved = image(entry["Config"], entry["Layers"])
platform = {"architecture": "amd64", "os": "linux"}

# A setuid layer and a configuration that names it, beside the saved image.
buffer = io.BytesIO()
with tarfile.open(fileobj=buffer, mode="w", format=tarfile.USTAR_FORMAT) as archive:
    info = tarfile.TarInfo("srv/bin/tool")
    info.mode, info.size = 0o4755, 2
    archive.addfile(info, io.BytesIO(b"x\n"))
other = buffer.getvalue()
other_config = json.dumps({"config": {}, "rootfs": {"type": "layers",
                           "diff_ids": ["sha256:" + hashlib.sha256(other).hexdigest()]}}).encode()
with open(os.path.join(root, "blobs/sha256/other"), "wb") as handle:
    handle.write(other)
with open(os.path.join(root, "blobs/sha256/other-config"), "wb") as handle:
    handle.write(other_config)
unsaved = image("blobs/sha256/other-config", ["blobs/sha256/other"])

intoto = json.dumps({"schemaVersion": 2, "mediaType": OCI + "manifest.v1+json",
                     "config": descriptor(OCI + "config.v1+json", b"{}"),
                     "layers": [descriptor("application/vnd.in-toto+json", b"{}")]}).encode()
mixed = json.dumps({"schemaVersion": 2, "mediaType": OCI + "manifest.v1+json",
                    "config": descriptor(OCI + "config.v1+json", other_config),
                    "layers": [descriptor("application/vnd.in-toto+json", b"{}"),
                               descriptor(OCI + "layer.v1.tar", other)]}).encode()
empty = json.dumps({"schemaVersion": 2, "mediaType": OCI + "manifest.v1+json",
                    "config": descriptor(OCI + "config.v1+json", other_config), "layers": []}).encode()
secret_config = json.dumps({"config": {"Env": ["OYL_SECRET_KEY=x"]}, "rootfs": {"type": "layers", "diff_ids": []}}).encode()
secret_intoto = json.dumps({"schemaVersion": 2, "mediaType": OCI + "manifest.v1+json",
                            "config": descriptor(OCI + "config.v1+json", secret_config),
                            "layers": [descriptor("application/vnd.in-toto+json", b"{}")]}).encode()
attestation = {"vnd.docker.reference.type": "attestation-manifest"}
absent = {"mediaType": OCI + "manifest.v1+json", "digest": "sha256:" + "0" * 64, "size": 2}


def nested(*manifests):
    body = json.dumps({"schemaVersion": 2, "mediaType": OCI + "index.v1+json", "manifests": list(manifests)}).encode()
    return descriptor(OCI + "index.v1+json", body)


top = {
    "same": [descriptor(OCI + "manifest.v1+json", saved, platform=platform)],
    "nested": [nested(descriptor(OCI + "manifest.v1+json", saved, platform=platform),
                      dict(absent, platform={"architecture": "arm64", "os": "linux"}),
                      descriptor(OCI + "manifest.v1+json", intoto, annotations=attestation))],
    "dual": [descriptor(OCI + "manifest.v1+json", unsaved, platform=platform)],
    "dual-nested": [nested(descriptor(OCI + "manifest.v1+json", saved), nested(descriptor(OCI + "manifest.v1+json", unsaved)))],
    "mixed-attestation": [descriptor(OCI + "manifest.v1+json", saved),
                          descriptor(OCI + "manifest.v1+json", mixed, annotations=attestation)],
    "empty-attestation": [descriptor(OCI + "manifest.v1+json", saved),
                          descriptor(OCI + "manifest.v1+json", empty, annotations=attestation)],
    "attestation-secret": [descriptor(OCI + "manifest.v1+json", saved),
                           descriptor(OCI + "manifest.v1+json", secret_intoto, annotations=attestation)],
    "absent-index": [dict(absent, mediaType=OCI + "index.v1+json")],
    "wrong-digest": [dict(descriptor(OCI + "manifest.v1+json", saved), size=1, digest="sha256:" + "1" * 64)],
    "other-type": [descriptor("application/vnd.example+json", saved)],
}
if case == "wrong-digest":
    with open(os.path.join(root, "blobs/sha256", "1" * 64), "wb") as handle:
        handle.write(saved)
if case != "no-index":
    with open(os.path.join(root, "index.json"), "w") as handle:
        json.dump({"schemaVersion": 2, "manifests": top[case]}, handle)
with open(os.path.join(root, "oci-layout"), "w") as handle:
    handle.write('{"imageLayoutVersion":"1.0.0"}')
PY
  tar -cf "${tmp}/image.tar" -C "${tmp}/image" .
}

for case in same nested; do
  new_fixture
  add_layer base usr/bin/env
  pack
  oci "${case}"
  run_archive
  assert_exit "an OCI layout whose index names the saved image (${case}) passes" 0
done
for case in dual absent-index wrong-digest other-type no-index; do
  new_fixture
  add_layer base usr/bin/env
  pack
  oci "${case}"
  run_archive
  assert_exit "an OCI layout (${case}) fails" 1
  assert_says 'as LAYER003' "index.json names an image that manifest.json does not, or does not read"
done
# Beside a manifest that is an entry, as a tag holding more than one platform saves.
for case in dual-nested mixed-attestation empty-attestation; do
  new_fixture
  add_layer base usr/bin/env
  pack
  oci "${case}"
  run_archive
  assert_exit "an OCI layout (${case}) fails" 1
  assert_says 'as LAYER003, saying to save one platform' \
    "index.json names more images than manifest.json does, as a tag that holds more than one platform saves. Save one platform with docker save --platform to check it."
done

# The configuration of an attestation manifest is read by LAYER002 too.
new_fixture
add_layer base usr/bin/env
pack
oci attestation-secret
run_archive
assert_exit 'an attestation whose configuration sets a secret fails' 1
assert_says 'as LAYER002, naming it' 'LAYER002 OYL_SECRET_KEY'

printf '\n%d passed, %d failed\n' "${pass}" "${fail}"
[ "${fail}" -eq 0 ]
