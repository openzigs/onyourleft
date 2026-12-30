# SPDX-License-Identifier: AGPL-3.0-or-later
#
# restic, built from its signed source release, for the hosted box's off-box
# backups (#3731, epic #3507). Docker Hardened Images have no restic image, so
# by the owner's rulings of 2026-12-05 and 2026-12-06 it is BUILT, not pulled:
# compiled in the DHI Go `-dev` image with CGO off, and the static binary
# copied onto the DHI `static` image, which has no shell and no package
# manager. restic.compose.yaml beside the folder runs it; restic.sh builds it.
#
# Build it with restic.sh, which is the only builder:
#
#   bash apps/instance/deploy/vps/restic.sh build
#
# The context is a work directory restic.sh makes that holds ONE file, the
# source tarball, so nothing on the box (no secret, no `.env`) can reach the
# build. restic.sh fetches the tarball and checks its SHA-256 against
# RESTIC_SHA256 there before building, and this file checks it again below.
#
# ⚠️ The source is pinned by its SHA-256. It is restic's release tarball for
# v0.20.0, whose detached signature (restic-0.20.0.tar.gz.asc) and signed
# SHA256SUMS were both verified on 2026-12-06 as a good signature by restic's
# release key, fingerprint CF8F 18F2 8445 7597 3F79 D4E1 91A6 868B D3F7 A907.
# A new version is a new pin, verified the same way and said so here.
#
# ⚠️ The images are pinned by digest from the project's mirror (REL005), as
# apps/instance/Dockerfile's are: both verified on dhi.io, mirrored, and
# verified again on GHCR by mirror-base-image.yml's run 52745138120 of
# 2026-12-30, which printed the two references below (#5099): Go 1.27.5 for its
# standard library's fixes, and a `static` rebuilt with libc6
# 2.41-12+deb13u6+dhi3. restic v0.20.0 needs Go 1.26.10 or later. The `glibc`
# variant of `static` because the plain one carries no VEX document (DHI003); a binary
# built with CGO_ENABLED=0 links nothing, so either runs it.
#
# Its build is held as the instance image's is: restic.sh verifies the final
# base and keeps its VEX document, builds with BuildKit's provenance and runs
# scripts/check-build-provenance.sh over it (IMG012's check), and refuses an
# image with a setuid, setgid or capability file (LAYER004), or whose CVE scan
# fails.

FROM ghcr.io/openzigs/dhi/golang:1.27.5-debian13-dev@sha256:6d6c36cd73b3d39f751174fc4bb75884085d6c69ab8d2f07be4ec571baa4c3eb AS build

# The image has no gzip, so ADD unpacks the local tarball (a local archive,
# never a URL: a URL would be a source outside the build context). The
# tarball itself is copied too, only to check its SHA-256 before anything
# unpacked is built: a mismatch fails the build here.
COPY restic-0.20.0.tar.gz /tmp/
ADD restic-0.20.0.tar.gz /unpacked/
RUN printf '%s  %s\n' 7def5bbe05e62640f7b030b865b6f304701fd876f7836f5a6a603b56e1f4e30a /tmp/restic-0.20.0.tar.gz \
      | sha256sum -c - \
 && mv /unpacked/restic-0.20.0 /src \
 && rm -r /tmp/restic-0.20.0.tar.gz /unpacked
WORKDIR /src
# ⚠️ Five modules are newer than restic's signed release asks for (#5099):
# v0.20.0's go.mod names golang.org/x/net v0.62.0, whose hostname
# conversion (`idna`) has CVE-2026-97044, fixed in v0.64.0, and v0.64.0 itself
# asks for the other four.
# Nothing else changes. Each is an exact version with its two go.sum hashes,
# written here and never looked up at build time. Each hash is the one Go's
# checksum database (sum.golang.org) records for that version: read on
# 2026-12-29 by `go get golang.org/x/net@v0.64.0` in this tarball's tree, which
# checks the database's signature, and compared with its lookup page. The build
# cannot stray from them: `go build` does not change go.mod or go.sum
# (-mod=readonly, its default), so a version these lines leave out, or bytes a
# hash does not match, fails it.
# Delete this step when a restic release asks for these versions or later:
# `-require` would then take them BACK to these.
RUN go mod edit \
      -require=golang.org/x/crypto@v0.60.0 \
      -require=golang.org/x/net@v0.64.0 \
      -require=golang.org/x/sys@v0.50.0 \
      -require=golang.org/x/term@v0.48.0 \
      -require=golang.org/x/text@v0.44.0 \
 && printf '%s\n' \
      'golang.org/x/crypto v0.60.0 h1:ZZMKc4TJTB73XU6H3cfAlI5bOWTnn47DUwAop52Vv/I=' \
      'golang.org/x/crypto v0.60.0/go.mod h1:NhOHI5RBk/SM9yMD4GtHS6kNo+dnvAWYDXffMinM6+U=' \
      'golang.org/x/net v0.64.0 h1:53ifrhEzp+ONK30skBCpjs0ucZyn/eIpWUhqQQjrFNM=' \
      'golang.org/x/net v0.64.0/go.mod h1:gOcQcV4PHo2QhD63hJ2d6hB5KrznRWNqYXmFsfIVSWc=' \
      'golang.org/x/sys v0.50.0 h1:dkKZEFTEKaLr1sjhs0WiKqoi8Jj5nHbS3Njmx1UoMJs=' \
      'golang.org/x/sys v0.50.0/go.mod h1:hNLxWAXmnKAxqDtdwIYC4bM9oQPEecfsnNMuSxOs3og=' \
      'golang.org/x/term v0.48.0 h1:G6UU1eiSB8nl3DzeUGt7Mg+2SctI8tPS6Z5/mBt6cOk=' \
      'golang.org/x/term v0.48.0/go.mod h1:BRDLHCZr2SUjIeBHHpRyQeC9xzSAVbzY2rvKgafnHf4=' \
      'golang.org/x/text v0.44.0 h1:YItdp/mQNGnsmrgpcdA5yQ3bnRxCfo/Tj/iByGW9GGo=' \
      'golang.org/x/text v0.44.0/go.mod h1:S4FR1waQ9LbjQTls97SyRjDaUUVkaM+cXwwuG/G+MwY=' \
      >> go.sum
# CGO off: a static binary for an image with no libc to speak of. GOTOOLCHAIN
# local: this image's Go and no other is downloaded. The modules come from the
# Go module proxy, each checked against go.sum: the tarball's, and the lines
# above.
ENV CGO_ENABLED=0 GOTOOLCHAIN=local GOFLAGS=-trimpath
RUN go build -ldflags '-s -w' -o /out/restic ./cmd/restic \
 && /out/restic version \
 && mkdir /out/cache

FROM ghcr.io/openzigs/dhi/static:20250419-glibc-debian13@sha256:d0c4f2aa83bcc606bbad05545c3733ae4f78ce3fada63222df6ccecf08c4fb55

COPY --from=build /out/restic /usr/local/bin/restic
# restic's cache: a named volume in restic.compose.yaml, which Docker fills
# from this empty folder, owned as below, on its first use.
COPY --from=build --chown=1000:1000 /out/cache /cache
# uid 1000, as the instance image's user: the local snapshots and the
# credential files are uid 1000's, the files owner-only.
USER 1000:1000
ENTRYPOINT ["/usr/local/bin/restic"]
