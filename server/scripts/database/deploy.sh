#!/bin/sh
# Run only after reviewing a successful rehearsal against the original dump.
set -eu
umask 077
db=${1:?Specify target database}
case "$db" in pedagoclick_test) ;; *) exit 2;; esac
d=$(realpath "$(cat .database-local/current)")
client=server/scripts/database/pg.mjs
scripts=server/scripts/database
psql_run() { node "$client" "$db" psql -q "$@"; }
psql_run -At -f "$scripts/legacy-fingerprint.sql" > "$d/$db.pre"
diff "$d/$db.legacy" "$d/$db.pre"
node "$client" "$db" pg_dump -Fc -f "$d/$db.predeploy.$(date -u +%Y%m%dT%H%M%SZ).dump"
psql_run -f "$scripts/migrate.sql"
if [ "$db" = pedagoclick_test ]; then psql_run -f "$scripts/cohort.sql"; fi
psql_run -f server/sql/006-indexes.sql
psql_run -f server/sql/007-roster.sql
psql_run -f server/sql/008-integrity.sql
if [ "$db" = pedagoclick_test ]; then psql_run -f "$scripts/cohort-operations.sql"; fi
psql_run -f "$scripts/refresh.sql"
psql_run -f "$scripts/verify.sql"
psql_run -At -f "$scripts/legacy-fingerprint.sql" > "$d/$db.post"
diff "$d/$db.pre" "$d/$db.post"
