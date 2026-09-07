#!/usr/bin/env bash
#
# Move BizScan data off the old private Atlas cluster onto the TekGeminus
# "BizScan" project cluster, renaming the databases to the per-environment
# convention on the way.
#
#   visiting_card_extractor          -> bizscan_prod
#   visiting_card_extractor_deleted  -> bizscan_prod_deleted
#   visiting_card_extractor_staging  -> bizscan_test
#
# Credentials are read from a file OUTSIDE this repo (default
# ~/Developer/bizscan-atlas-users.env, chmod 600). Nothing secret is printed and
# nothing secret belongs in this script.
#
#   ./scripts/migrate_atlas.sh prod --dry-run    # counts on both sides, no writes
#   ./scripts/migrate_atlas.sh prod              # dump, restore, verify
#   ./scripts/migrate_atlas.sh test
#
set -euo pipefail

CREDS="${BIZSCAN_CREDS:-$HOME/Developer/bizscan-atlas-users.env}"
TARGET_ENV="${1:-}"
shift || true
DRY_RUN=false
FORCE=false
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=true ;;
    --force)   FORCE=true ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done

# Each environment migrates its main database AND its deleted-data archive.
#
# Note what the archive row says about the world we are leaving: neither .env on
# the box sets MONGODB_DELETED_DB_NAME, so BOTH production and staging fall back
# to the same default, `visiting_card_extractor_deleted`. Staging deletions have
# been landing in production's archive. The new layout gives each environment its
# own, and EXPECTED_DELETED_DB_NAME stops that regressing.
case "$TARGET_ENV" in
  prod) PAIRS=(
          "visiting_card_extractor:bizscan_prod"
          "visiting_card_extractor_deleted:bizscan_prod_deleted"
        ) ;;
  test) PAIRS=(
          "visiting_card_extractor_staging:bizscan_test"
        ) ;;
  *) echo "usage: $0 <prod|test> [--dry-run] [--force]" >&2; exit 2 ;;
esac

[ -f "$CREDS" ] || { echo "FATAL: credentials file not found: $CREDS" >&2; exit 1; }
# shellcheck disable=SC1090
set -a; source "$CREDS"; set +a

require() {
  [ -n "${!1:-}" ] || { echo "FATAL: $1 is empty in $CREDS" >&2; exit 1; }
}
require BIZSCAN_OLD_SOURCE_URI
require BIZSCAN_ATLAS_HOST

if [ "$TARGET_ENV" = "prod" ]; then
  require BIZSCAN_PROD_APP_USER; require BIZSCAN_PROD_APP_PASSWORD
  TARGET_USER="$BIZSCAN_PROD_APP_USER"; TARGET_PASS="$BIZSCAN_PROD_APP_PASSWORD"
else
  require BIZSCAN_TEST_APP_USER; require BIZSCAN_TEST_APP_PASSWORD
  TARGET_USER="$BIZSCAN_TEST_APP_USER"; TARGET_PASS="$BIZSCAN_TEST_APP_PASSWORD"
fi

# Atlas-generated passwords can contain characters that are not URI-safe. Encode
# rather than hoping — an unencoded "@" silently reparses as the host separator
# and the failure then reads as a DNS error, pointing away from the real cause.
build_uri() {  # <db>  — carries the database, for mongosh
  python3 -c '
import sys, urllib.parse
user, pw, host, db = sys.argv[1:5]
print("mongodb+srv://%s:%s@%s/%s?retryWrites=true&w=majority" % (
    urllib.parse.quote_plus(user), urllib.parse.quote_plus(pw), host, db))
' "$TARGET_USER" "$TARGET_PASS" "$BIZSCAN_ATLAS_HOST" "$1"
}

# mongorestore needs a URI with NO database path. When the URI names one,
# mongorestore treats it as --db, then expects --dir to point at a single
# database's dump folder and silently skips the parent:
#   "don't know what to do with subdirectory `dump/<db>`, skipping..."
# It still exits 0, having restored nothing, so only the count check catches it.
build_uri_nodb() {
  python3 -c '
import sys, urllib.parse
user, pw, host = sys.argv[1:4]
print("mongodb+srv://%s:%s@%s/?retryWrites=true&w=majority" % (
    urllib.parse.quote_plus(user), urllib.parse.quote_plus(pw), host))
' "$TARGET_USER" "$TARGET_PASS" "$BIZSCAN_ATLAS_HOST"
}

source_uri() {  # <db>
  python3 -c '
import sys, urllib.parse
p = urllib.parse.urlsplit(sys.argv[1])
print(urllib.parse.urlunsplit((p.scheme, p.netloc, "/" + sys.argv[2], p.query, "")))
' "$BIZSCAN_OLD_SOURCE_URI" "$1"
}

counts() {  # <uri> -> "collection<TAB>count" lines
  mongosh "$1" --quiet --eval '
    db.getCollectionNames().sort().forEach(function (c) {
      print(c + "\t" + db.getCollection(c).countDocuments({}));
    });
  ' 2>/dev/null || true
}

echo "── BizScan Atlas migration ─────────────────────────────────────────"
echo "  environment : $TARGET_ENV"
echo "  source      : ${BIZSCAN_OLD_SOURCE_URI##*@}"
echo "  target      : $BIZSCAN_ATLAS_HOST  (user $TARGET_USER)"
echo

WORKDIR=""
cleanup() { [ -n "$WORKDIR" ] && rm -rf "$WORKDIR"; }
trap cleanup EXIT

OVERALL_FAIL=0

for pair in "${PAIRS[@]}"; do
  SOURCE_DB="${pair%%:*}"
  TARGET_DB="${pair##*:}"
  TARGET_URI="$(build_uri "$TARGET_DB")"
  SOURCE_URI="$(source_uri "$SOURCE_DB")"

  echo "── $SOURCE_DB  ->  $TARGET_DB ──────────────────────────────"
  SRC_COUNTS="$(counts "$SOURCE_URI")"
  if [ -z "$SRC_COUNTS" ]; then
    echo "  source is empty or unreachable — skipping."
    echo
    continue
  fi
  echo "  source:"; echo "$SRC_COUNTS" | sed 's/^/    /'

  TGT_BEFORE="$(counts "$TARGET_URI")"
  if [ -n "$TGT_BEFORE" ]; then
    echo "  target already contains:"; echo "$TGT_BEFORE" | sed 's/^/    /'
  else
    echo "  target: empty"
  fi

  if [ "$DRY_RUN" = true ]; then echo; continue; fi

  if [ -n "$TGT_BEFORE" ] && [ "$FORCE" != true ]; then
    echo "  REFUSING: $TARGET_DB is not empty. Re-run with --force only if you" >&2
    echo "  intend mongorestore to merge into the existing data." >&2
    exit 1
  fi

  WORKDIR="$(mktemp -d)"
  echo "  dumping..."
  mongodump --uri="$SOURCE_URI" --db="$SOURCE_DB" --out="$WORKDIR" --quiet
  echo "  restoring..."
  # The scoped user has readWrite on this one database, so the restore must
  # target it by name; --nsFrom/--nsTo does the rename in flight.
  mongorestore --uri="$(build_uri_nodb)" \
    --nsInclude="$SOURCE_DB.*" \
    --nsFrom="$SOURCE_DB.*" --nsTo="$TARGET_DB.*" \
    --dir="$WORKDIR" --quiet
  rm -rf "$WORKDIR"; WORKDIR=""

  echo "  verify:"
  TGT_AFTER="$(counts "$TARGET_URI")"
  printf "    %-24s %10s %10s\n" COLLECTION SOURCE TARGET
  while IFS=$'\t' read -r coll src; do
    [ -z "$coll" ] && continue
    tgt="$(printf '%s\n' "$TGT_AFTER" | awk -F'\t' -v c="$coll" '$1==c{print $2}')"
    tgt="${tgt:-0}"
    flag=""
    if [ "$src" != "$tgt" ]; then flag="  <-- MISMATCH"; OVERALL_FAIL=1; fi
    printf "    %-24s %10s %10s%s\n" "$coll" "$src" "$tgt" "$flag"
  done <<< "$SRC_COUNTS"
  echo
done

if [ "$DRY_RUN" = true ]; then
  echo "--dry-run: nothing was written."
  exit 0
fi

if [ "$OVERALL_FAIL" -ne 0 ]; then
  echo "FAILED: counts differ. Do NOT cut over." >&2
  exit 1
fi

echo "OK: every collection matches."
echo
echo "Next: update that environment's .env (MONGODB_URI, MONGODB_DB_NAME,"
echo "MONGODB_DELETED_DB_NAME, EXPECTED_DB_NAME, EXPECTED_DELETED_DB_NAME,"
echo "EXPECTED_DB_HOST) and restart the service. See deploy/ENVIRONMENTS.md."
