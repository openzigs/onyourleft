# SPDX-License-Identifier: AGPL-3.0-or-later
#
# The instance server as a container image (#767, #780, #807) — the first
# deploy target (ADR 0036 D-7, ADR 0037 D-8): the owner's machine, behind a
# Cloudflare Tunnel. `deploy/home/compose.yaml` runs it.
#
# Build from the REPOSITORY ROOT, with the commit it is built from:
#
#   docker build --build-arg OYL_INSTANCE_COMMIT="$(git rev-parse HEAD)" \
#     -f apps/instance/Dockerfile -t onyourleft-instance .
#
# ⚠️ The context is the root, not this directory, since #780: the room core
# imports three of this repository's packages (`packages/domain`, `physics`,
# `protocol`), the analysis agent a fourth (`packages/analysis`, #1098), sync
# a fifth since #1195 (`packages/fit`, to decode the file it is sent), the
# admin pages a sixth since #2645 (`packages/operate-text`, Operate's words),
# and the instance has runtime dependencies (`kysely`, `ws`, and since #1096 the
# AI SDK) to install from the lockfile. `Dockerfile.dockerignore` beside this file is
# the context's allowlist — BuildKit reads it for this Dockerfile alone — so
# nothing else in the repository reaches the build.
#
# No build step: Node 26 runs the TypeScript as committed, and `src/main.ts`
# registers the resolve hook that lets it load the packages'
# extensionless imports (`src/node-imports.ts`).
#
# ⚠️ The base images are pinned by DIGEST as well as by version, for the
# reason CLAUDE.md §8 pins every action to a commit: a tag is mutable.
#
# ⚠️ They are Docker Hardened Images (DHI, #3776, #3778), Debian 13, copied
# with their signatures and attestations from dhi.io to the project's GHCR
# mirror, ghcr.io/openzigs/dhi/, by .github/workflows/mirror-base-image.yml's
# `dhi` job (scripts/mirror-dhi-image.sh), which verified each on both sides.
# The pins are the ones that job printed on 2026-12-05 (runs 47560826995 and
# 47562782956). The digest is dhi.io's own, unchanged, so what this builds
# from is byte for byte the image Docker signed, wherever it is served from.
#   - The build stage is the `-dev` variant: a shell, apt, npm and corepack
#     0.36.0, run as root.
#   - The final stage is the runtime variant: no shell, no package manager,
#     uid 1000 (`node`). So it can hold no `RUN` at all (IMG010).
# The required check holds them there: REL005 (scripts/check-repo-rules.sh)
# refuses any other image, IMG008 (scripts/check-instance-image.sh) any base
# outside ghcr.io/openzigs/dhi/, and scripts/verify-dhi-pins.sh verifies each
# pin's signature, attestations and signed name and tag before it is trusted,
# because a name under ghcr.io/openzigs/dhi/ alone proves nothing.

FROM ghcr.io/openzigs/dhi/node:26.14.0-debian13-dev@sha256:822eaea8d315dfbf3c19deb79c6fd129fb569fd617b04649b1f958955eb27b6d AS install

# A production install of the instance and the workspace packages it names,
# from the lockfile and nothing else: `--frozen-lockfile` fails rather than
# resolve anything the lockfile does not describe, and `--prod` installs no
# test runner, no typechecker and no `workerd`. `--ignore-scripts`: nothing
# the instance depends on has an install script to run (pnpm-workspace.yaml).
WORKDIR /srv
ENV CI=true COREPACK_ENABLE_DOWNLOAD_PROMPT=0
# Node 26 ships no corepack (#1597), but the DHI `-dev` image carries
# corepack 0.36.0, the version .github/workflows/rules.yml pins, so nothing is
# installed from npm for it (#3778). pnpm's own version is package.json's
# `packageManager`.
RUN corepack enable pnpm
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/instance/package.json apps/instance/
COPY packages/domain/package.json packages/domain/
COPY packages/physics/package.json packages/physics/
COPY packages/protocol/package.json packages/protocol/
COPY packages/analysis/package.json packages/analysis/
COPY packages/fit/package.json packages/fit/
COPY packages/operate-text/package.json packages/operate-text/
RUN pnpm install --frozen-lockfile --prod --ignore-scripts --filter @onyourleft/instance...
COPY packages/domain packages/domain
COPY packages/physics packages/physics
COPY packages/protocol packages/protocol
COPY packages/analysis packages/analysis
COPY packages/fit packages/fit
COPY packages/operate-text packages/operate-text
COPY apps/instance apps/instance

# The commit is REQUIRED: `GET /source` answers with the source of this exact
# build (AGPL-3.0 §13, ADR 0036 D-6), and an image that does not know which
# build it is could only point at `main`. So a build without it fails here,
# rather than an instance that starts and then refuses.
#
# ⚠️ In THIS stage, not the final one (#3776): the final stage runs on a
# Docker Hardened Image, which has no shell, so it can hold no `RUN` at all
# (IMG010, scripts/check-instance-image.sh). The final stage copies from this
# one, so a build without the commit still fails. Declared after the install
# so a new commit does not undo the install's cache. The data directory is
# made here for the same reason, and copied below with its owner.
ARG OYL_INSTANCE_COMMIT
RUN test -n "${OYL_INSTANCE_COMMIT}" || { \
      echo 'Build with --build-arg OYL_INSTANCE_COMMIT="$(git rev-parse HEAD)".' >&2; exit 1; } \
    && mkdir /data

FROM ghcr.io/openzigs/dhi/node:26.14.0-debian13@sha256:c20350296f22c621dfe9dea5fc50d149721b6261c20a1862e069caf076ab2b47

ARG OYL_INSTANCE_COMMIT

COPY --from=install /srv /srv
WORKDIR /srv/apps/instance

# One volume holds everything the instance keeps: the database and the blobs.
# It belongs to the unprivileged user the server runs as, uid 1000 (`node`),
# set by the copy rather than by a `RUN chown`, for the reason above.
COPY --from=install --chown=1000:1000 /data /data
VOLUME /data

# The project's instance (#775, rulings Q5 and Q13 of 2026-09-28): registration
# needs a moderator's approval, and the rider's address comes from the
# Cloudflare Tunnel's header, which is believed only from loopback or a proxy
# named in OYL_INSTANCE_TRUSTED_PROXIES (`src/client-address.ts`). Under
# `deploy/home/compose.yaml` that is cloudflared's fixed address on the compose
# network, which compose sets. ⚠️ Run by hand, publish the port on 127.0.0.1
# only (`-p 127.0.0.1:8787:8787`): Docker's published connections arrive from
# the bridge gateway whoever sent them, so trusting that gateway is safe only
# when nothing but the host can reach the port. The
# owner's and the deputy's device keys, and the trusted proxies, are NOT baked
# in: pass them when the container is run — `docs/moderation.md` says how.
ENV NODE_ENV=production \
    OYL_INSTANCE_HOST=0.0.0.0 \
    OYL_INSTANCE_PORT=8787 \
    OYL_INSTANCE_DATABASE=/data/instance.sqlite \
    OYL_INSTANCE_BLOBS=/data/blobs \
    OYL_INSTANCE_COMMIT=${OYL_INSTANCE_COMMIT} \
    OYL_INSTANCE_REGISTRATION=approval \
    OYL_INSTANCE_CLIENT_ADDRESS_HEADER=cf-connecting-ip

# Non-root, uid 1000: IMG011 (scripts/check-instance-image.sh) reads it back
# from the built image.
USER node
EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8787/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

# The server. The deploy runs `node src/operator/cli.ts migrate` in this
# image FIRST, as its own step (#791): the server never migrates.
#
# No entrypoint (#3776): whatever the base image sets, the command is run as
# given, so `docker run <image> node src/operator/cli.ts …` and compose's
# exec-form commands run exactly that, whatever a later base sets.
ENTRYPOINT []
CMD ["node", "src/main.ts"]
