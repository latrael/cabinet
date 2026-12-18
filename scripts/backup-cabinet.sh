#!/usr/bin/env bash
# Nightly Cabinet backup for the home server (docs/SETUP.md → Home server).
#
# 1. A `git bundle` of the whole library history (notes, sources, attachments, profile.md)
#    into $CABINET_BACKUP_DIR, keeping the newest $CABINET_BACKUP_KEEP bundles.
# 2. A copy of the private files git does not hold (.cabinet/secrets.json and state.sqlite:
#    tokens, sessions, pending suggestions, the job queue).
# 3. Optionally, an rsync of both to $CABINET_BACKUP_REMOTE (e.g. laptop:Backups/Cabinet or
#    /mnt/usb/Cabinet). A failed remote copy is reported but does not fail the local backup.
#
# Restore a bundle with:  git clone cabinet-YYYY-MM-DD.bundle ~/Cabinet-restored
set -euo pipefail

LIB="${CABINET_LIBRARY_DIR:-$HOME/data/Cabinet}"
DEST="${CABINET_BACKUP_DIR:-$HOME/backups/cabinet}"
KEEP="${CABINET_BACKUP_KEEP:-14}"
REMOTE="${CABINET_BACKUP_REMOTE:-}"
STAMP="$(date +%Y-%m-%d)"

if [ ! -d "$LIB/.git" ]; then
  echo "cabinet-backup: $LIB is not a Cabinet library with git history" >&2
  exit 1
fi
mkdir -p "$DEST/private"

# A library with no commits yet has nothing to bundle; that is not a failure.
if ! git -C "$LIB" rev-parse -q --verify HEAD >/dev/null; then
  echo "cabinet-backup: $LIB has no commits yet; nothing to back up"
  exit 0
fi

# Bundle every ref. `git bundle` reads the repository without locking out Cabinet's auto-commits.
git -C "$LIB" bundle create "$DEST/cabinet-$STAMP.bundle" --all 2>/dev/null
git -C "$LIB" bundle verify -q "$DEST/cabinet-$STAMP.bundle" >/dev/null 2>&1 || { echo "cabinet-backup: bundle failed to verify" >&2; exit 1; }

# Private state. sqlite's online backup gives a consistent copy while Cabinet is running.
cp -p "$LIB/.cabinet/secrets.json" "$DEST/private/secrets-$STAMP.json" 2>/dev/null || true
chmod 600 "$DEST/private/"secrets-*.json 2>/dev/null || true
if command -v sqlite3 >/dev/null 2>&1 && [ -f "$LIB/.cabinet/state.sqlite" ]; then
  sqlite3 "$LIB/.cabinet/state.sqlite" ".backup '$DEST/private/state-$STAMP.sqlite'"
elif [ -f "$LIB/.cabinet/state.sqlite" ]; then
  cp -p "$LIB/.cabinet/state.sqlite" "$DEST/private/state-$STAMP.sqlite"
fi

# Keep the newest $KEEP of each kind.
prune() {
  local f n=0
  # Newest first; ignore a pattern that matched nothing.
  while IFS= read -r f; do
    n=$((n + 1))
    [ "$n" -gt "$KEEP" ] && rm -f -- "$f"
  done < <(ls -1t "$@" 2>/dev/null || true)
  return 0
}
prune "$DEST"/cabinet-*.bundle
prune "$DEST"/private/secrets-*.json
prune "$DEST"/private/state-*.sqlite

echo "cabinet-backup: wrote $DEST/cabinet-$STAMP.bundle ($(du -h "$DEST/cabinet-$STAMP.bundle" | cut -f1))"

if [ -n "$REMOTE" ]; then
  if rsync -a --delete "$DEST/" "$REMOTE/"; then
    echo "cabinet-backup: copied to $REMOTE"
  else
    echo "cabinet-backup: remote copy to $REMOTE failed (local backup is fine)" >&2
  fi
fi
