#!/usr/bin/env bash
# Puts a new build live on the server. The tarball at
# /root/psx-tracker-v2.tar.gz (the standalone build with its static files,
# public, jobs and lib/psx-symbols.json) is unpacked beside the live app and
# checked, given the live .env.local, then swapped in; the live app is kept as
# /root/psx-tracker-v2.prev and the service restarted. To go back: stop the
# service, move .prev into place, start it.
set -euo pipefail
TAR=/root/psx-tracker-v2.tar.gz
LIVE=/root/psx-tracker-v2
NEW=/root/psx-tracker-v2.next
PREV=/root/psx-tracker-v2.prev
gzip -t "$TAR"
rm -rf "$NEW"
mkdir -p "$NEW"
tar xzf "$TAR" -C "$NEW"
for f in server.js .next/BUILD_ID .next/static public jobs/quant-train.js lib/psx-symbols.json; do
  if [ ! -e "$NEW/$f" ]; then
    echo "the new build has no $f; nothing changed"
    rm -rf "$NEW"
    exit 1
  fi
done
cp "$LIVE/.env.local" "$NEW/.env.local"
was=$(cat "$LIVE/.next/BUILD_ID" 2>/dev/null || echo none)
rm -rf "$PREV"
mv "$LIVE" "$PREV"
mv "$NEW" "$LIVE"
systemctl restart psx-tracker-v2
echo "swapped: new BUILD_ID $(cat "$LIVE/.next/BUILD_ID"), prev BUILD_ID $was"
