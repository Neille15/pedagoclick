#!/bin/sh
set -eu
umask 077
cd "$(dirname "$0")/../../.."
root=$(realpath .database-local/live)
bin=$(pg_config --bindir)
export PGHOST="${PEDAGOCLICK_DATABASE_HOST:-127.0.0.1}"
export PGPORT="${PEDAGOCLICK_DATABASE_PORT:-5432}"
suffix=''
if [ "$PGPORT" != 5432 ]; then suffix='.gateway'; fi
replication_env() {
  export PGUSER=pc_local_replica PGPASSFILE="$root/replication$suffix.pass" PGSSLMODE=require
}
case "${1:-}" in
warehouse)
  if [ -f .database-local/cloud/primary-active ]; then
    exec node server/scripts/database/cloud-transfer.mjs refresh-cloud-warehouse
  fi
  export PGUSER=pc_etl_worker PGPASSFILE="$root/etl$suffix.pass" PGSSLMODE=require
  psql -Xwq -d pedagoclick_test -f server/scripts/database/refresh.sql ;;
backup)
  replication_env
  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  "$bin/pg_basebackup" -w -D "$root/backups/$stamp.incoming" -X stream -c spread
  "$bin/pg_verifybackup" "$root/backups/$stamp.incoming"
  mv "$root/backups/$stamp.incoming" "$root/backups/$stamp"
  # Expire only our timestamp-named backups after today's verified copy exists.
  find "$root/backups" -mindepth 1 -maxdepth 1 -type d -name '????????T??????Z' -mtime +7 -exec rm -r -- {} +
  find "$root/wal" -type f -name '????????????????????????' -mtime +8 -delete ;;
wal)
  replication_env
  exec "$bin/pg_receivewal" -w --directory="$root/wal" --synchronous ;;
standby)
  exec node server/scripts/database/local-standby.mjs ;;
*) exit 2 ;;
esac
