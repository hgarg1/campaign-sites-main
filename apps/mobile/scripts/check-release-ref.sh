#!/usr/bin/env bash
# The release guard (docs/MOBILE_APP_PLAN.md §6.2), run by .eas/workflows/release.yml
# and hotfix.yml before anything is built or published for the stores:
#   - the commit being shipped must be on main, and
#   - a release tag (mobile-vX.Y.Z) must match the app version in app.config.ts.
# Anything it cannot check, it refuses: it never passes by default.
#
# Environment:
#   RELEASE_SHA  the commit being shipped (required)
#   RELEASE_TAG  the tag that started the run; empty for a manual run
set -euo pipefail

fail() {
  echo "Release guard: $*" >&2
  exit 1
}

[ -n "${RELEASE_SHA:-}" ] || fail "RELEASE_SHA is not set, so there is nothing to check."
cd "$(git rev-parse --show-toplevel)"

if [ "$(git rev-parse --is-shallow-repository)" = "true" ]; then
  git fetch --quiet --no-tags --unshallow origin main || fail "could not fetch main's history, so ${RELEASE_SHA} can't be checked against it."
else
  git fetch --quiet --no-tags origin main || fail "could not fetch main, so ${RELEASE_SHA} can't be checked against it."
fi

if ! git merge-base --is-ancestor "${RELEASE_SHA}" FETCH_HEAD 2>/dev/null; then
  fail "${RELEASE_TAG:-this run} (${RELEASE_SHA}) is not on main. Only commits on main are released."
fi

if [ -n "${RELEASE_TAG:-}" ]; then
  version="${RELEASE_TAG#mobile-v}"
  [[ "${version}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "${RELEASE_TAG} is not a release tag (mobile-vX.Y.Z)."
  grep -Fq "version: '${version}'," apps/mobile/app.config.ts ||
    fail "${RELEASE_TAG} does not match the app version in apps/mobile/app.config.ts. Bump the version there first."
fi

echo "Release guard: ${RELEASE_SHA} is on main${RELEASE_TAG:+, and ${RELEASE_TAG} matches the app version}."
