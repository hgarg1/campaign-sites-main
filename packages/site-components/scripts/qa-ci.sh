#!/usr/bin/env bash
# PW-117: run the design QA harness the way CI does, inside the QA image
# (QA_IMAGE below). Used by the design-qa CI job and by qa-docker.sh, so pixel
# baselines are made and checked with the same Chrome, fonts and libraries.
#
#   bash packages/site-components/scripts/qa-ci.sh [--update] [qa flags]
#
# Run from the repository root, as root, inside the QA image.
set -euo pipefail

# Keep in step: puppeteer-core's pinned Chrome, and the image in ci.yml / qa-docker.sh.
CHROME_VERSION=131.0.6778.204
BROWSERS_VERSION=2.6.1
PNPM_VERSION=8.15.0

export ELECTRON_SKIP_BINARY_DOWNLOAD=1
export PUPPETEER_SKIP_DOWNLOAD=1

command -v pnpm >/dev/null || npm install -g "pnpm@${PNPM_VERSION}" >/dev/null
pnpm install --frozen-lockfile --filter "@campaignsites/site-components..."

# Chrome for Testing at a fixed version, with the system libraries it needs
# (--install-deps uses apt, which has no package lists in a fresh image).
apt-get update -qq
npx --yes "@puppeteer/browsers@${BROWSERS_VERSION}" install "chrome@${CHROME_VERSION}" --install-deps --path /opt/cft >/dev/null
export CHROME_PATH
CHROME_PATH="$(find /opt/cft/chrome -path "*/chrome-linux64/chrome" -type f | head -1)"
"$CHROME_PATH" --version

# CI also runs the spec and component unit tests here (the web job does not install them).
if [[ "${QA_WITH_UNIT_TESTS:-}" == 1 ]]; then
  pnpm --filter @campaignsites/site-spec --filter @campaignsites/site-components test
fi

pnpm --filter @campaignsites/site-components qa "$@"
