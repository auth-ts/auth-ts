#!/usr/bin/env bash
# Installs a packed package in an empty app and uses it, on whichever Node is in PATH.
set -euo pipefail

tarball=$(realpath "$1")
app=$(mktemp -d)
trap 'rm -rf "$app"' EXIT

cd "$(dirname "$0")"
cp auth.ts flow.mjs "$app"
cd "$app"
echo '{ "type": "module" }' > package.json

node --version
npm install --engine-strict --ignore-scripts --no-audit --no-fund \
  "$tarball" @electric-sql/pglite@0.6.3 drizzle-kit@0.31.11 drizzle-orm@0.45.4
npx --no @auth-ts/auth generate
npx --no drizzle-kit generate --dialect postgresql --schema auth-schema.ts
node flow.mjs
