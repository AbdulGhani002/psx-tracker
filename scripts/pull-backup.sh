#!/usr/bin/env bash
# Take the server's newest nightly copy of the database to this machine, and
# tell the app which one it is. scripts/dps-push.sh runs it every evening.
#
#   bash scripts/pull-backup.sh [folder]
#
# Kept: the last 7, and the first of each of the last 6 months. Each is the
# whole database, checked against the server's before it counts. To load one:
#   gunzip -c FILE | ssh apex-vps 'docker exec -i mongodb mongorestore --archive ...'
set -euo pipefail
DIR="${1:-C:/CC/Backups/psx-portfolio}"
mkdir -p "$DIR"
PART="$DIR/incoming.part"
HAVE=$(ls "$DIR" | grep -E '^[A-Za-z0-9_.-]+\.archive\.gz$' | tail -1 || true)

# One connection: a line with the name, size and checksum, then the file
# itself unless it is the one already here.
ssh -o BatchMode=yes -o ConnectTimeout=20 -o ServerAliveInterval=30 apex-vps "HAVE='$HAVE' bash -s" > "$PART" <<'REMOTE'
f=$(ls -t /root/backups/psx-tracker-v2/*.archive.gz | head -1)
n=$(basename "$f")
echo "$n $(stat -c %s "$f") $(sha256sum "$f" | cut -d' ' -f1)"
[ "$n" = "$HAVE" ] || cat "$f"
REMOTE

read -r NAME SIZE SUM < "$PART"
case "$NAME" in *[!A-Za-z0-9_.-]* | '') echo "no backup named by the server"; rm -f "$PART"; exit 1 ;; esac
if [ "$NAME" = "$HAVE" ]; then
  rm -f "$PART"
  echo "already here: $NAME"
else
  tail -n +2 "$PART" > "$PART.gz"
  rm -f "$PART"
  GOT=$(sha256sum "$PART.gz" | cut -d' ' -f1)
  if [ "$GOT" != "$SUM" ] || ! gzip -t "$PART.gz"; then
    rm -f "$PART.gz"
    echo "the copy did not arrive whole"
    exit 1
  fi
  mv "$PART.gz" "$DIR/$NAME"
  echo "copied $NAME, $SIZE bytes"
fi

# What stays: the last seven, and the first of each of the last six months.
cd "$DIR"
KEEP=$(ls *.archive.gz | tail -7; ls *.archive.gz | grep -oE '[0-9]{4}-[0-9]{2}' | sort -u | tail -6 | while read -r m; do ls *"$m"-*.archive.gz | head -1; done)
for f in *.archive.gz; do
  echo "$KEEP" | grep -qxF "$f" || rm -f "$f"
done

ssh -o BatchMode=yes -o ConnectTimeout=20 apex-vps "set -a; . /root/psx-tracker-v2/.env.local; set +a; curl -s -m 60 -u \"\$AUTH_USERNAME:\$AUTH_PASSWORD\" -X POST -H 'content-type: application/json' -d '{\"pc\":{\"file\":\"$NAME\",\"bytes\":$SIZE}}' http://127.0.0.1:8012/api/cron/backup-copies"
echo
