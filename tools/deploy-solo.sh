#!/bin/sh
# Builds the single-player site and publishes it to the gh-pages branch (GitHub Pages).
#   npm run deploy:solo
set -e
cd "$(dirname "$0")/.."
node tools/build-solo.mjs
REMOTE=$(git remote get-url origin)
cd build/solo
rm -rf .git
git init -q -b gh-pages
git add -A
git -c user.name="$(git -C ../.. config user.name)" -c user.email="$(git -C ../.. config user.email)" commit -q -m "Single-player build of Mini Gods ($(git -C ../.. rev-parse --short HEAD))"
git push -q -f "$REMOTE" gh-pages
rm -rf .git
echo "Published to the gh-pages branch."
