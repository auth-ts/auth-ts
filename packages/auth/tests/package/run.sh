#!/usr/bin/env bash
# Installs a packed package in an empty app and uses it, on whichever Node is in PATH.
set -euo pipefail

tarball=$(realpath "$1")
app=$(mktemp -d)
trap 'rm -rf "$app"' EXIT

cd "$(dirname "$0")"
cp auth.ts flow.mjs mongodb.mjs adapters.mjs ../helpers/typed_adapter.ts "$app"
cd "$app"
echo '{ "type": "module" }' > package.json

node --version
npm install --engine-strict --ignore-scripts --no-audit --no-fund \
  "$tarball" @electric-sql/pglite@0.6.3 drizzle-kit@0.31.11 drizzle-orm@0.45.4
npx --no @auth-ts/auth generate
npx --no drizzle-kit generate --dialect postgresql --schema auth-schema.ts
node flow.mjs
node adapters.mjs

# Everything else works without the driver.
if [ -e node_modules/mongodb ]; then
  echo "npm installed mongodb, but it's optional" >&2
  exit 1
fi

# The oldest version of each range. npm refuses one that the package doesn't allow.
for version in 7.9.0 8.0.0; do
  npm install --ignore-scripts --no-audit --no-fund "mongodb@$version"
  node mongodb.mjs
done
