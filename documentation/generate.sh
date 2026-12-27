#!/bin/bash
# Builds the documentation site into documentation/site (see the gg-engine-docs skill):
#   1. scripts/build-data.mjs - TypeDoc over packages/*/src, examples, changelog, coverage -> .generated/
#   2. astro build            - the site, from .generated/ and the guides in src/content/docs
#   3. llms.txt / llms-full.txt for coding agents, at the site root (etc/generate_agent_docs.mjs)
#
#   bash generate.sh                     build
#   bash generate.sh --release X.Y.Z     also record release X.Y.Z in data/ (API snapshot, API
#                                        changes, history) and point source links at its tag
# Needs `npm install` at the repo root (TypeDoc resolves the packages' libraries there) and here.
set -euo pipefail
cd "$(dirname "$0")"

data_args=()
if [ "${1:-}" == "--release" ]; then
  export DOCS_SOURCE_REF="$2"
  data_args=(--release "$2")
fi

node scripts/build-data.mjs ${data_args[@]+"${data_args[@]}"}
npx astro build
node ../etc/generate_agent_docs.mjs --llms site
