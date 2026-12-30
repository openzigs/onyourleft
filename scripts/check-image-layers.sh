#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# check-image-layers.sh -- the instance's image carries no `.env`, no secrets
# folder and no secret in its configuration (#2786), and no setuid or setgid
# file and no file capability (#4112).
#
# A deploy's `.env` holds the tunnel token and the secret key, and `secrets/`
# beside it the Discord bot token (#2146). Neither may ever be in an image the
# project publishes: a pushed image is public and permanent, like a pushed
# commit. `Dockerfile.dockerignore` is an allowlist that should keep both out,
# and this reads what was actually built rather than trusting it.
#
# It reads EVERY LAYER, not the finished filesystem: a file one layer adds and
# a later layer deletes is gone from the container and still in the image,
# where anybody who pulls it can read it. So it lists each layer the archive's
# `manifest.json` names, and a layer it cannot list fails rather than passing
# unread. LAYER001 and LAYER004 list a layer with the same reader, below, so
# both see the entries Docker unpacks.
#
# Rules:
#   LAYER001  a layer holds an env file (`.env`, `.env.*`, `*.env`,
#             `*.env.*`), a `secrets` folder, the Discord bot token's file or
#             a deploy's `.deployed`
#   LAYER002  the image's configuration sets a variable whose name says it is a
#             secret (TOKEN, SECRET, PASSWORD, KEY, in any case)
#   LAYER003  the image could not be read: no archive, no layers, or a layer
#             that does not read, or whose bytes do not match its diff_id
#             in the configuration, or a manifest or configuration that does
#             not read as JSON, or a manifest that names a file outside the
#             archive, or a link or anything but a file
#   LAYER004  a layer holds an entry with a setuid or setgid bit, or a file
#             capability (a `security.capability` extended attribute)
#
# LAYER004 is what the project's VEX statement for CVE-2026-136270 (libc6,
# apps/instance/deploy/instance.vex.json, #4109) rests on: the image has no
# setuid or setgid program and no file capability. The `-dev` base the install
# stage uses has the same libc6 and a setgid program, so a final stage moved
# onto it, or a `COPY --chmod` or `chmod u+s` under /srv, would make the
# statement false while the CVE scan stayed green (#4112). Modes and extended
# attributes are read by a reader of the script's own, which follows Go's
# archive/tar, the reader Docker and containerd unpack a layer with (#4125);
# neither GNU nor BSD tar lists a PAX header's `SCHILY.xattr.*` records on both.
#
# Usage:
#   bash scripts/check-image-layers.sh IMAGE             # `docker save IMAGE`
#   bash scripts/check-image-layers.sh --archive FILE    # a docker-archive tar
#
# The second form is how the release workflow reads each platform of a pushed
# image (`skopeo copy ... docker-archive:FILE`); the first is how
# scripts/check-instance-image.sh reads the image it built (IMG009), and
# deploy/vps/restic.sh the off-box backup's restic image (#5099).
#
# Its own suite: bash scripts/check-image-layers.test.sh

set -uo pipefail

fail() {
  printf 'check-image-layers: %s\n' "$1" >&2
  exit 1
}

# A name read from the image (a path in a layer, a variable in its
# configuration) is untrusted, and the Actions runner reads a log line as a
# workflow command when it starts with `::` after any leading space, or holds
# `##[` anywhere (#4158). So every character outside the allowlist
# scan-image-cves.sh uses is replaced with `?`, byte by byte, and each finding
# is printed after a fixed prefix: `check-image-layers: RULE NAME`.
NAME_CHARS='A-Za-z0-9._:+~@/, -'
findings() {
  LC_ALL=C sed "s|[^${NAME_CHARS}]|?|g" | LC_ALL=C sort -u | sed "s|^|check-image-layers: $1 |" >&2
}

# clean NAME -- a name from the manifest as a LAYER003 message prints it,
# filtered to NAME_CHARS as findings() filters one (#4276): the manifest is as
# untrusted as the layers it names.
clean() { printf '%s\n' "$1" | LC_ALL=C sed "s|[^${NAME_CHARS}]|?|g"; }

work="$(mktemp -d)"
lists="$(mktemp -d)"
trap 'rm -rf "${work}" "${lists}"' EXIT

if [ "${1:-}" = '--archive' ]; then
  [ -n "${2:-}" ] && [ -f "$2" ] || fail "LAYER003 there is no archive at ${2:-(none given)}."
  label="$2"
  tar -xf "$2" -C "${work}" 2>/dev/null || fail "LAYER003 ${label} is not an image archive."
elif [ -n "${1:-}" ]; then
  label="$1"
  docker save "$1" > "${work}/image.tar" || fail "LAYER003 docker could not save ${label}."
  tar -xf "${work}/image.tar" -C "${work}" 2>/dev/null || fail "LAYER003 ${label} did not save as an image archive."
  rm -f "${work}/image.tar"
else
  fail 'LAYER003 name an image, or --archive FILE.'
fi

command -v python3 > /dev/null 2>&1 ||
  fail 'LAYER003 python3 is needed to read the image'"'"'s manifest and configuration, and its layers'"'"' file modes.'

# The manifest and the configuration are read as JSON (#4227, #4276), the way
# Docker and containerd read them: with Go's encoding/json, which matches a
# key without regard to case. So `ENV` is read as `Env`, and an object holding
# two keys that match one name (`Env` and `ENV`, or `Env` twice) is refused,
# because which of them a runtime keeps depends on their order. A key is
# compared with casefold(), which folds every letter Go folds in the names
# read here (the Kelvin sign as k, the long s as s). Both readers print in
# UTF-8 whatever the locale's encoding, so a name it cannot hold still reaches
# the filters below and fails under its own rule, not as LAYER003 (#4276).
JSON_KEYS='
import json
import os
import stat
import sys

sys.stdout.reconfigure(encoding="utf-8")


class Pairs(list):
    pass


def field(obj, key):
    if not isinstance(obj, Pairs):
        raise ValueError(key)
    values = [value for name, value in obj if name.casefold() == key.casefold()]
    if len(values) > 1:
        raise ValueError(key)
    return values[0] if values else None


def load(path):
    with open(path, encoding="utf-8") as handle:
        return json.load(handle, object_pairs_hook=Pairs)


# plain(ROOT, NAME) -- None when NAME, under ROOT, is a file with one link
# reached through folders only; else why not: link, absent, file or links.
def plain(root, name):
    path = root
    for part in name.split("/"):
        path = os.path.join(path, part)
        if os.path.islink(path):
            return "link"
    if not os.path.lexists(path):
        return "absent"
    info = os.lstat(path)
    if not stat.S_ISREG(info.st_mode):
        return "file"
    if info.st_nlink != 1:
        return "links"
    return None
'

# Each KIND NAME pair after the root: the first that is not plain(), as
# REASON<TAB>KIND<TAB>NAME, or nothing. An absent file is left to the step
# that reads it, which says so in its own words.
PLAIN='
pairs = sys.argv[2:]
for kind, name in zip(pairs[0::2], pairs[1::2]):
    reason = plain(sys.argv[1], name)
    if reason not in (None, "absent"):
        print("%s\t%s\t%s" % (reason, kind, name))
        break
'

# plain_files WHAT KIND NAME... -- fail as LAYER003 unless each NAME is a file
# with one link, reached through folders only, so that nothing is read from
# outside the archive or twice under two names. WHAT says who names it.
plain_files() {
  local what="$1" found reason kind name
  shift
  found="$(python3 -I -c "${JSON_KEYS}${PLAIN}" "${work}" "$@")" || fail "LAYER003 ${label} could not be read."
  [ -n "${found}" ] || return 0
  IFS=$'\t' read -r reason kind name <<< "${found}"
  case "${reason}" in
    link) fail "LAYER003 ${label}'s ${what} a ${kind} through a link: $(clean "${name}")" ;;
    links) fail "LAYER003 ${label}'s ${what} a ${kind} with more than one link: $(clean "${name}")" ;;
    *) fail "LAYER003 ${label}'s ${what} a ${kind} that is not a file: $(clean "${name}")" ;;
  esac
}

# The files an archive is read from are plain files of its own, too.
plain_files 'archive holds' file manifest.json file index.json file oci-layout
[ -f "${work}/manifest.json" ] || fail "LAYER003 ${label} has no manifest.json."

# Every entry of the manifest, not only the one a pattern happened to match
# (#4276): `docker save` of several tags, or a hand-built archive, writes more
# than one. It prints `config<TAB>NAME` and `layer<TAB>NAME`, each name once.
# A name is a path inside the archive (`blobs/sha256/<hex>`, `<hex>/layer.tar`);
# one holding a non-printing character, a tab or a line break among them, is
# refused rather than split.
MANIFEST_NAMES='
try:
    manifest = load(sys.argv[1])
    if not isinstance(manifest, list) or not manifest:
        sys.exit(1)
    names = []
    for entry in manifest:
        layers = field(entry, "Layers")
        if not isinstance(layers, list) or not layers:
            sys.exit(1)
        for kind, name in [("config", field(entry, "Config"))] + [("layer", layer) for layer in layers]:
            if not isinstance(name, str) or not name or not name.isprintable():
                sys.exit(1)
            if (kind, name) not in names:
                names.append((kind, name))
    for kind, name in names:
        print("%s\t%s" % (kind, name))
except (OSError, ValueError, RecursionError, MemoryError):
    sys.exit(1)
'
names="$(python3 -I -c "${JSON_KEYS}${MANIFEST_NAMES}" "${work}/manifest.json")" ||
  fail "LAYER003 ${label}'s manifest.json does not read as JSON: a list of entries, each with a Config and its Layers."

layers=()
configs=()
while IFS=$'\t' read -r kind name; do
  case "${name}" in
    /* | *..*) fail "LAYER003 ${label}'s manifest names a ${kind} outside the archive: $(clean "${name}")" ;;
  esac
  case "${kind}" in
    config) configs+=("${name}") ;;
    layer) layers+=("${name}") ;;
  esac
done <<< "${names}"
# A name the manifest gives is read from the archive as it was unpacked.
pairs=()
for config in "${configs[@]}"; do pairs+=(config "${config}"); done
for layer in "${layers[@]}"; do pairs+=(layer "${layer}"); done
plain_files 'manifest names' "${pairs[@]}"

# An OCI layout (#4125): `docker save` with the containerd image store writes
# an `index.json` and an `oci-layout` beside `manifest.json`, and Docker with
# that store loads the image the index names, not the one manifest.json names.
# So when either is there, the index is walked, nested indexes included, and
# every image manifest it names that the archive holds must be one manifest.json
# entry: the same configuration and the same layers in the same order, which
# the checks below read and bind to the diff_ids of the configuration. A
# manifest the archive does not hold under the file name of its digest is skipped,
# as a platform that was not saved. --archive trusts the tool that wrote the
# archive (skopeo or docker save) to name each blob by its digest, as both do;
# containerd imports blobs by their content, whatever their file name. A
# manifest the archive holds whose entry is not in manifest.json fails. When
# the archive also holds a manifest that is an entry, as the save of a tag
# holding more than one platform does, the message says to save one platform. An
# attestation manifest is let through only when it names at least one layer
# and every layer it names is `application/vnd.in-toto+json`: containerd has
# no differ for that media type, so nothing of it can be unpacked. Its
# configuration is still read by LAYER002 below. Its
# `vnd.docker.reference.type` annotation is not what decides, because
# `docker save --platform` writes the descriptor without it. Any other
# manifest is an image like any other. Every blob read is checked against its
# digest, and an index the archive does not hold, a media type not named
# here, or more than eight levels of index fail as LAYER003.
OCI_INDEX='
import hashlib
import re

INDEXES = ("application/vnd.oci.image.index.v1+json", "application/vnd.docker.distribution.manifest.list.v2+json")
IMAGES = ("application/vnd.oci.image.manifest.v1+json", "application/vnd.docker.distribution.manifest.v2+json")
root = sys.argv[1]


def path_of(descriptor):
    digest = field(descriptor, "digest")
    if not isinstance(digest, str) or not re.fullmatch("sha256:[0-9a-f]{64}", digest):
        raise ValueError(digest)
    return "blobs/sha256/" + digest[7:]


def blob(descriptor):
    name = path_of(descriptor)
    reason = plain(root, name)
    if reason == "absent":
        return None
    if reason:
        raise ValueError(name)
    with open(os.path.join(root, name), "rb") as handle:
        data = handle.read()
    if "sha256:" + hashlib.sha256(data).hexdigest() != field(descriptor, "digest"):
        raise ValueError(name)
    value = json.loads(data.decode("utf-8"), object_pairs_hook=Pairs)
    kind = field(value, "mediaType")
    if kind is not None and kind != field(descriptor, "mediaType"):
        raise ValueError(name)
    return value


def walk(descriptors, depth):
    if depth > 8 or not isinstance(descriptors, list):
        raise ValueError(depth)
    for descriptor in descriptors:
        kind = field(descriptor, "mediaType")
        if kind in INDEXES:
            index = blob(descriptor)
            if index is None:
                raise ValueError(kind)
            walk(field(index, "manifests"), depth + 1)
        elif kind in IMAGES:
            image = blob(descriptor)
            if image is None:
                continue
            layers = field(image, "layers")
            if not isinstance(layers, list):
                raise ValueError(kind)
            if layers and all(field(layer, "mediaType") == "application/vnd.in-toto+json" for layer in layers):
                if blob(field(image, "config")) is not None:
                    print(path_of(field(image, "config")))
                continue
            named = (path_of(field(image, "config")), [path_of(layer) for layer in layers])
            found[named in entries] += 1
        else:
            raise ValueError(kind)


found = {True: 0, False: 0}
try:
    entries = [(field(entry, "Config"), field(entry, "Layers")) for entry in load(root + "/manifest.json")]
    walk(field(load(root + "/index.json"), "manifests"), 0)
except (OSError, ValueError, RecursionError, MemoryError, TypeError, UnicodeDecodeError):
    sys.exit(1)
if found[False]:
    sys.exit(2 if found[True] else 1)
'
if [ -e "${work}/index.json" ] || [ -e "${work}/oci-layout" ]; then
  status=0
  attested="$(python3 -I -c "${JSON_KEYS}${OCI_INDEX}" "${work}")" || status=$?
  [ "${status}" != 2 ] ||
    fail "LAYER003 ${label}'s index.json names more images than manifest.json does, as a tag that holds more than one platform saves. Save one platform with docker save --platform to check it."
  [ "${status}" = 0 ] ||
    fail "LAYER003 ${label}'s index.json names an image that manifest.json does not, or does not read."
  # The configuration of each attestation manifest is read by LAYER002 too.
  while IFS= read -r config; do
    [ -n "${config}" ] && configs+=("${config}")
  done <<< "${attested}"
fi

# Every layer is read once, here, by the reader below: it writes the name of
# every entry it reads to one list, which LAYER001 matches, and prints what
# LAYER004 reports. So both rules read the entries Docker unpacks, and no
# difference between the host's tar and Go's reader can hide one from either.
#
# #4112: no setuid or setgid bit and no file capability, in any layer: a file
# a later layer deletes or re-modes is still in the image, as above. Each
# finding is a path and what it carries, the path filtered to NAME_CHARS as
# findings() does above (by character here, not by byte) and printed after the
# same prefix. A layer that does not read fails as LAYER003, never as a pass.
#
# #4125: a layer is read the way Docker and containerd read it, with Go's
# archive/tar, not with Python's tarfile. The two disagree on input Go accepts:
# tarfile read a mode field with a leading NUL as 0 where Go reads 04755, lost
# its place on a size field with one and then stopped without an error, so
# every entry after it went unread, and skipped a PAX record whose length is
# written `+NN`, and with it a file capability. So the reader below walks the
# headers itself, following Go's reader: parseNumeric, parseOctal and
# parseString for the fields, the checksum, parsePAX and parsePAXRecord, a GNU
# long name, the name prefix of each header format readHeader knows, which
# types carry data (an untyped entry whose name ends in `/` is a folder and
# carries none), and two zero blocks as the end. Where Go refuses a header
# for its framing, its checksum or a field it reads here, it refuses it too,
# as LAYER003. It does not parse the uid, gid, mtime and device fields, so it
# accepts a header whose fields there Go refuses; that fails safe, because
# the runtime then refuses the layer. Beyond that it is stricter than Go in
# five places: anything after the end must be NUL, an extended header
# must have an entry after it, a layer must hold at least one block, and a GNU
# sparse file, which no image builder writes, is refused, both an old one (type
# S) and one an extended header describes (a `GNU.sparse.` record). Each
# capability record of an extended header counts, not only the one Go keeps.
#
# A compressed layer is decompressed first, by the tool for its format, which
# reads every stream of a file made of several joined end to end, as Docker
# does: gzip, and zstd, which the Docker Hardened Image bases ship. A layer is
# taken as zstd on every frame type containerd's DecompressStream takes as
# zstd: a Zstandard frame, or a skippable frame (magic 0x184D2A50 to
# 0x184D2A5F). A bzip2 or xz layer, which Docker's own reader also accepts and
# no image builder here writes, is refused, and a layer in any other
# compression does not read as a tar: each fails as LAYER003. So does a layer
# taken as compressed whose first block is also a valid tar header: a layer
# that `docker save` or skopeo's docker-archive wrote already decompressed is
# a tar, and decompressing it again would read something else.
#
# LAYER001: the reader matches each name, cleaned as Go's path.Clean cleans
# it (no `//`, no `.` or trailing `/`, `..` resolved), so that `app/.env/.`
# is `app/.env`, and writes each name that matches to a list, as it is in the
# layer with each line break as `?`. Its pattern: an env file (`.env`,
# `.env.*`, `*.env`, `*.env.*`), a `.deployed`, the Discord bot token's
# file, or anything in or named `secrets`.
PRIVILEGE_SCAN='
import hashlib
import re
import sys

outside = re.compile("[^%s]" % sys.argv[1])


# Every byte read is hashed: the diff_id of a layer is the sha256 of all of it.
class Hashed:
    def __init__(self, raw):
        self.raw, self.sum = raw, hashlib.sha256()

    def read(self, size):
        data = self.raw.read(size)
        self.sum.update(data)
        return data


stream = Hashed(sys.stdin.buffer)
BLOCK = 512
ZERO = bytes(BLOCK)
ASCII = bytes(range(128))
OCTAL = re.compile(rb"[0-7]+")
DECIMAL = re.compile(rb"[+-]?[0-9]+")
HEADER_ONLY = (b"1", b"2", b"3", b"4", b"5", b"6")
SECRET = re.compile(
    rb"(?:\A|/)(?:\.env|[^/]*\.env|[^/]*\.env\.[^/]*|\.deployed|discord-bot-token)/?\Z|(?:\A|/)secrets(?:/|\Z)"
)
SPECIAL_MAX = 1 << 20


class Unreadable(Exception):
    pass


def read(size):
    data = b""
    while len(data) < size:
        chunk = stream.read(size - len(data))
        if not chunk:
            break
        data += chunk
    return data


def block():
    data = read(BLOCK)
    if data and len(data) < BLOCK:
        raise Unreadable
    return data


def padded(size):
    return size + -size % BLOCK


def skip(size):
    left = padded(size)
    while left:
        chunk = stream.read(min(left, 1 << 20))
        if not chunk:
            raise Unreadable
        left -= len(chunk)


def special(size):
    if size > SPECIAL_MAX:
        raise Unreadable
    data = read(padded(size))
    if len(data) < padded(size):
        raise Unreadable
    return data[:size]


def string(field):
    return field.split(b"\0", 1)[0]


def octal(field):
    digits = string(field.strip(b" \0"))
    if not digits:
        return 0
    if not OCTAL.fullmatch(digits):
        raise Unreadable
    return int(digits, 8)


def numeric(field):
    if field[0] & 0x80:
        invert = 0xFF if field[0] & 0x40 else 0
        value = 0
        for index, byte in enumerate(field):
            byte ^= invert
            if index == 0:
                byte &= 0x7F
            value = value << 8 | byte
        if value >> 63:
            raise Unreadable
        return ~value if invert else value
    return octal(field)


def parses(field):
    try:
        numeric(field)
    except Unreadable:
        return False
    return True


# The prefix Go puts before the name in a header, as readHeader finds it: a
# USTAR prefix; the shorter one of a header with the star trailer, whose times
# must then parse or Go refuses it; or, in a GNU header whose access or change
# time does not parse, those bytes read as a USTAR prefix when they are ASCII,
# as Go reads tars that Go before 1.8 wrote.
def prefix_of(header):
    if header[257:263] == b"ustar\0":
        if header[508:512] == b"tar\0":
            if not (parses(header[476:488]) and parses(header[488:500])):
                raise Unreadable
            return string(header[345:476])
        return string(header[345:500])
    if header[257:265] == b"ustar  \0":
        if not all(parses(field) for field in (header[345:357], header[357:369]) if field[0]):
            old = string(header[345:500])
            if old.isascii():
                return old
    return b""


def records(data):
    found = []
    start = 0
    while start < len(data):
        space = data.find(b" ", start)
        if space < 0 or not DECIMAL.fullmatch(data, start, space):
            raise Unreadable
        end = start + int(data[start:space])
        if end - start < 5 or end > len(data) or end <= space + 1:
            raise Unreadable
        record, newline, start = data[space + 1:end - 1], data[end - 1:end], end
        if newline != b"\n":
            raise Unreadable
        key, equals, value = record.partition(b"=")
        if not equals or not key:
            raise Unreadable
        if b"\0" in (value if key in (b"path", b"linkpath", b"uname", b"gname") else key):
            raise Unreadable
        if key.startswith(b"GNU.sparse."):
            raise Unreadable
        found.append((key, value))
    return found


def clean(name):
    rooted = name.startswith(b"/")
    parts = []
    for part in name.split(b"/"):
        if part in (b"", b"."):
            continue
        if part == b"..":
            if parts and parts[-1] != b"..":
                parts.pop()
            elif not rooted:
                parts.append(part)
            continue
        parts.append(part)
    path = b"/".join(parts)
    return b"/" + path if rooted else path or b"."


def shown(name):
    return outside.sub("?", name.decode("utf-8", "surrogateescape"))


try:
    listed = open(sys.argv[2], "ab")
    pax, long_name, capability, pending, started = None, b"", False, False, False
    while True:
        header = block()
        if not header:
            if not started or pending:
                raise Unreadable
            break
        started = True
        if header == ZERO:
            after = block()
            if (after and after != ZERO) or pending:
                raise Unreadable
            while True:
                rest = stream.read(1 << 20)
                if not rest:
                    break
                if rest.strip(b"\0"):
                    raise Unreadable
            break
        summed = header[:148] + b" " * 8 + header[156:]
        unsigned = sum(summed)
        if octal(header[148:156]) not in (unsigned, unsigned - 256 * len(summed.translate(None, ASCII))):
            raise Unreadable
        kind = header[156:157]
        size = numeric(header[124:136])
        if size < 0:
            raise Unreadable
        if kind in (b"x", b"g"):
            found = records(special(size))
            capability = capability or any(key.endswith(b"xattr.security.capability") for key, _ in found)
            pax = dict(found) if kind == b"x" else None
            if kind == b"g":
                long_name = b""
            pending = True
            continue
        if kind in (b"L", b"K"):
            data = special(size)
            if kind == b"L":
                long_name = string(data)
            pending = True
            continue
        if kind == b"S":
            raise Unreadable
        name = string(header[:100])
        prefix = prefix_of(header)
        if prefix:
            name = prefix + b"/" + name
        if pax is not None:
            name = pax.get(b"path") or name
            if b"size" in pax:
                if not DECIMAL.fullmatch(pax[b"size"]):
                    raise Unreadable
                size = int(pax[b"size"])
        if long_name:
            name = long_name
        if kind == b"\0":
            kind = b"5" if name.endswith(b"/") else b"0"
        if size < 0 or size >> 63:
            raise Unreadable
        line = name.replace(b"\n", b"?")
        if SECRET.search(clean(line)):
            listed.write(line + b"\n")
        mode = numeric(header[100:108])
        carries = []
        if mode & 0o4000:
            carries.append("setuid")
        if mode & 0o2000:
            carries.append("setgid")
        if capability:
            carries.append("a file capability")
        if carries:
            path = name.rstrip(b"/") if kind == b"5" else name
            print("check-image-layers: LAYER004 %s (%s)" % (shown(path), ", ".join(carries)))
        skip(0 if kind in HEADER_ONLY else size)
        pax, long_name, capability, pending = None, b"", False, False
    while stream.read(1 << 20):
        pass
    print("sha256:" + stream.sum.hexdigest())
except (Unreadable, OSError, ValueError, MemoryError):
    sys.exit(1)
'
privileged=''
digests=()
# 0 when the first block on stdin is a tar header: Go's checksum, unsigned or
# signed, over a block of 512 bytes.
TAR_HEADER='
import re
import sys

header = sys.stdin.buffer.read(512)
digits = header[148:156].strip(b" \0").split(b"\0", 1)[0]
if len(header) < 512 or (digits and not re.fullmatch(rb"[0-7]+", digits)):
    print("no")
    sys.exit()
value = int(digits, 8) if digits else 0
summed = header[:148] + b" " * 8 + header[156:]
signed = sum(byte - 256 if byte > 127 else byte for byte in summed)
print("tar" if value in (sum(summed), signed) else "no")
'
: > "${lists}/secret-names"
for layer in "${layers[@]}"; do
  case "$(head -c 6 "${work}/${layer}" | od -An -tx1 | tr -d ' \n')" in
    28b52ffd* | 5[0-9a-f]2a4d18*) decompress=(zstd -dcq) ;;
    1f8b08*) decompress=(gzip -dc) ;;
    425a68* | fd377a585a00*) decompress=(false) ;;
    *) decompress=(cat) ;;
  esac
  if [ "${decompress[0]}" != cat ] && [ "$(head -c 512 "${work}/${layer}" | python3 -I -c "${TAR_HEADER}")" != no ]; then
    fail "LAYER003 a layer of ${label} could not be read: $(clean "${layer}")"
  fi
  carried="$("${decompress[@]}" < "${work}/${layer}" 2> /dev/null |
    python3 -I -c "${PRIVILEGE_SCAN}" "${NAME_CHARS}" "${lists}/secret-names")" ||
    fail "LAYER003 a layer of ${label} could not be read: $(clean "${layer}")"
  digests+=("${carried##*$'\n'}")
  carried="$(printf '%s\n' "${carried}" | sed '$d')"
  [ -n "${carried}" ] && privileged+="${carried}"$'\n'
done

# LAYER001, from the names the reader matched above.
found=()
while IFS= read -r path; do
  [ -n "${path}" ] && found+=("${path}")
done < "${lists}/secret-names"

if [ "${#found[@]}" -gt 0 ]; then
  printf 'check-image-layers: LAYER001 %s carries files a deploy keeps secret:\n' "${label}" >&2
  printf '%s\n' "${found[@]}" | findings LAYER001
  exit 1
fi

# The configuration's environment, from the archive rather than `docker
# inspect`, so the two forms above ask the same question. It is read as JSON
# (#4227): a `]`, `,` or `"` inside a value once ended or split a list read by a
# pattern, and hid the secret variable after it. A name is everything before
# an entry's first `=`, with every non-printing character as `?`. Both
# `config` and the older `container_config` are read: either is in the image.
# A section or an Env that is null is read as absent, as Go reads it; any other
# value that is not an object, or not a list of strings, is refused (#4276).
ENV_NAMES='
try:
    image = load(sys.argv[1])
    for section in ("config", "container_config"):
        settings = field(image, section)
        env = None if settings is None else field(settings, "Env")
        if env is None:
            continue
        if not isinstance(env, list) or isinstance(env, Pairs) or not all(isinstance(entry, str) for entry in env):
            sys.exit(1)
        for entry in env:
            name = entry.split("=", 1)[0]
            print("".join(c if c.isprintable() else "?" for c in name))
except (OSError, ValueError, RecursionError, MemoryError):
    sys.exit(1)
'
env_names=''
for config in "${configs[@]}"; do
  [ -f "${work}/${config}" ] ||
    fail "LAYER003 ${label}'s configuration ($(clean "${config}")) is not in the archive."
  names="$(python3 -I -c "${JSON_KEYS}${ENV_NAMES}" "${work}/${config}")" ||
    fail "LAYER003 ${label}'s configuration ($(clean "${config}")) does not read as JSON with an Env list of strings."
  env_names+="${names}"$'\n'
done
# Without regard to case (#4276): `oyl_secret_key` holds a secret as surely as
# `OYL_SECRET_KEY` does. LC_ALL=C, so the match is the same on every runner.
secrets="$(printf '%s' "${env_names}" | LC_ALL=C grep -iE 'TOKEN|SECRET|PASSWORD|PASSWD|KEY' || true)"
if [ -n "${secrets}" ]; then
  printf 'check-image-layers: LAYER002 %s sets a secret in its configuration:\n' "${label}" >&2
  printf '%s\n' "${secrets}" | findings LAYER002
  exit 1
fi

# Each layer's bytes, as decompressed and read above, must be what the
# configuration says they are: the i-th of its rootfs.diff_ids, each
# `sha256:` and 64 hex digits, one for each layer its manifest entry names.
# containerd checks the same when it unpacks a layer, so a layer whose bytes
# differ is not the layer a runtime unpacks. It prints the diff_id of each
# layer in the order the manifest names them, as the list above has them.
DIFF_IDS='
import re
try:
    manifest = load(sys.argv[1])
    expected = {}
    for entry in manifest:
        image = load(sys.argv[2] + "/" + field(entry, "Config"))
        rootfs = field(image, "rootfs")
        diff_ids = None if rootfs is None else field(rootfs, "diff_ids")
        layers = field(entry, "Layers")
        if not isinstance(diff_ids, list) or isinstance(diff_ids, Pairs) or len(diff_ids) != len(layers):
            sys.exit(1)
        for layer, diff_id in zip(layers, diff_ids):
            if not isinstance(diff_id, str) or not re.fullmatch("sha256:[0-9a-f]{64}", diff_id):
                sys.exit(1)
            if expected.setdefault(layer, diff_id) != diff_id:
                sys.exit(1)
    for layer in expected:
        print(expected[layer])
except (OSError, ValueError, RecursionError, MemoryError, TypeError):
    sys.exit(1)
'
expected="$(python3 -I -c "${JSON_KEYS}${DIFF_IDS}" "${work}/manifest.json" "${work}")" ||
  fail "LAYER003 ${label}'s configuration does not give one rootfs.diff_ids entry, sha256: and 64 hex digits, for each layer its manifest names."
diff_ids=()
while IFS= read -r diff_id; do
  diff_ids+=("${diff_id}")
done <<< "${expected}"
for index in "${!layers[@]}"; do
  [ "${digests[${index}]}" = "${diff_ids[${index}]:-}" ] ||
    fail "LAYER003 a layer of ${label} does not match its diff_id in the configuration: $(clean "${layers[${index}]}")"
done

if [ -n "${privileged}" ]; then
  printf 'check-image-layers: LAYER004 %s carries a setuid or setgid file, or a file capability:\n' "${label}" >&2
  printf '%s' "${privileged}" | LC_ALL=C sort -u >&2
  exit 1
fi

printf 'check-image-layers: %s -- %d layers read; no env file, no secrets folder, no secret in its configuration, no setuid, setgid or capability.\n' \
  "${label}" "${#layers[@]}"
