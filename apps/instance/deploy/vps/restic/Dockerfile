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
# apps/instance/Dockerfile's are: both mirrored and verified on GHCR, the Go
# image by run 47691934714 and the static image by run 47682006865 (#3731's
# comments). restic v0.20.0 needs Go 1.26.10 or later. The `glibc` variant of
# `static` because the plain one carries no VEX document (DHI003); a binary
# built with CGO_ENABLED=0 links nothing, so either runs it.
#
# Its build is held as the instance image's is: restic.sh verifies the final
# base and keeps its VEX document, builds with BuildKit's provenance and runs
# scripts/check-build-provenance.sh over it (IMG012's check), and refuses an
# image whose CVE scan fails.

FROM ghcr.io/openzigs/dhi/golang:1.27.4-debian13-dev@sha256:9a8a57d2e4e8b8539d502f819a8fd9d2827b2fe9da344b0d9a10ecff708165cf AS build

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
# CGO off: a static binary for an image with no libc to speak of. GOTOOLCHAIN
# local: this image's Go and no other is downloaded. The modules come from the
# Go module proxy, each checked against the tarball's go.sum.
ENV CGO_ENABLED=0 GOTOOLCHAIN=local GOFLAGS=-trimpath
RUN go build -ldflags '-s -w' -o /out/restic ./cmd/restic \
 && /out/restic version \
 && mkdir /out/cache

FROM ghcr.io/openzigs/dhi/static:20250419-glibc-debian13@sha256:6bb8c68c03c10c1685f2aa349a01fec1d50c566b6feb1431f2dbefdde971f172

COPY --from=build /out/restic /usr/local/bin/restic
# restic's cache: a named volume in restic.compose.yaml, which Docker fills
# from this empty folder, owned as below, on its first use.
COPY --from=build --chown=1000:1000 /out/cache /cache
# uid 1000, as the instance image's user: the local snapshots and the
# credential files are uid 1000's, the files owner-only.
USER 1000:1000
ENTRYPOINT ["/usr/local/bin/restic"]
