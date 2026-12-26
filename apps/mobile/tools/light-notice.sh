#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# light-notice.sh -- may this tree be released with the stored light's notice in
# it? #4846, ADR 0118.
#
# The credits screen opens apps/web/public/licences/light-ODbL.txt, which offers
# the light files whole at apps/web/public/light in the public repository (ODbL
# 1.0 section 4.6). The notice reached `main` before the files, so a release cut
# in between would send a rider to a folder that is not there. release.yml runs
# this on a tag and ios-release.yml on a tag or for the App Store, each before
# anything is built. The other way round, files with no notice beside them, is
# apps/web/tools/light/shipped.test.ts's, on every test run.
#
# Usage, from the repository's root: bash apps/mobile/tools/light-notice.sh [--warn]
# With --warn it says so and passes: a TestFlight build off a tag is a trial, but
# one that can be submitted to the App Store from App Store Connect afterwards.
set -euo pipefail

warn="${1:-}"

notice=apps/web/public/licences/light-ODbL.txt
files=apps/web/public/light

if [ ! -f "${notice}" ]; then
  echo "No stored light's notice: nothing is offered."
  exit 0
fi
if [ -z "$(find "${files}" -name '*.light' -type f 2>/dev/null | head -n 1)" ]; then
  if [ "${warn}" = "--warn" ]; then
    echo "::warning::${notice} offers the stored light's files in ${files}, and there is none there: do not submit this build to the App Store (#4846)."
    exit 0
  fi
  echo "::error::${notice} offers the stored light's files in ${files}, and there is none there."
  echo "::error::Commit a route's light first (#4846): the notice and the files go out in one release."
  exit 1
fi
echo "The stored light's notice goes out with the files it offers."
