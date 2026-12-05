#!/usr/bin/env bash
# PW-117: run the design QA harness locally in a throwaway container, as CI
# runs it. The working tree (tracked and untracked files, nothing ignored, so
# no .env files or node_modules) is copied into the container; the host
# checkout is never mounted.
#
#   packages/site-components/scripts/qa-docker.sh            check
#   packages/site-components/scripts/qa-docker.sh --update   rewrite qa-baselines/ (review the diff)
#
# Results land in packages/site-components/.gallery/qa-docker/.
set -euo pipefail

# Keep in step with the design-qa job in .github/workflows/ci.yml.
QA_IMAGE="node:24-bookworm@sha256:9a870218441ce75f25e49dff2ab2a8eefd47004b77da810b4b51986adf4cffcc"

ROOT="$(git rev-parse --show-toplevel)"
PKG="$ROOT/packages/site-components"
OUT="$PKG/.gallery/qa-docker"
rm -rf "$OUT"
mkdir -p "$OUT"
cd "$ROOT"

UPDATE=0
for a in "$@"; do [[ "$a" == "--update" ]] && UPDATE=1; done

set +e
git ls-files -co --exclude-standard -z \
  | tar --null -T - -cf - \
  | MSYS_NO_PATHCONV=1 docker run --rm -i -v "$OUT:/out" "$QA_IMAGE" bash -c '
      set -e
      mkdir -p /work && cd /work && tar -xf -
      set +e
      bash packages/site-components/scripts/qa-ci.sh "$@"
      status=$?
      cp -R packages/site-components/.gallery/qa /out/qa 2>/dev/null
      cp -R packages/site-components/qa-baselines /out/qa-baselines 2>/dev/null
      exit $status' qa "$@"
status=$?
set -e

if [[ $UPDATE == 1 && -d "$OUT/qa-baselines" ]]; then
  rm -rf "$PKG/qa-baselines"
  cp -R "$OUT/qa-baselines" "$PKG/qa-baselines"
  echo "Baselines copied to packages/site-components/qa-baselines. Review the diff before committing."
fi
exit $status
