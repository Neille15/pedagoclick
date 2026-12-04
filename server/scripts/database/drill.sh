#!/bin/sh
# This drill may stop only the private cluster created from both verified dumps.
set -eu
umask 077
d=$(realpath "$(cat .database-local/current)")
bin=$(pg_config --bindir)
export PGHOST="$d/sock" PGPORT=55481 PGUSER=postgres PGDATABASE=pedagoclick_test
test "$(psql -XAtc 'show data_directory')" = "$d/lab"
mkdir -p "$d/standby-sock" "$d/pitr-sock" "$d/rejoin-sock"
[ -f "$d/base/backup_manifest" ] || pg_basebackup -D "$d/base" -X stream -c fast
"$bin/pg_verifybackup" "$d/base"
cp -a "$d/base" "$d/standby"
touch "$d/standby/standby.signal"
cat >> "$d/standby/postgresql.conf" <<EOF
port=55482
unix_socket_directories='$d/standby-sock'
archive_mode=off
primary_conninfo='host=$d/sock port=55481 user=postgres application_name=drill'
EOF
"$bin/pg_ctl" -D "$d/standby" -l "$d/standby.log" start
psql -X -v ON_ERROR_STOP=1 -c 'CREATE TABLE academic.dr_marker(n integer PRIMARY KEY)' -c 'INSERT INTO academic.dr_marker VALUES(1)'
psql -X -v ON_ERROR_STOP=1 -c "SELECT pg_create_restore_point('pc_before_error')" -c 'INSERT INTO academic.dr_marker VALUES(2)' -c 'SELECT pg_switch_wal()'
for i in $(seq 1 60); do
 count=$(PGHOST="$d/standby-sock" PGPORT=55482 psql -XAtc 'select count(*) from academic.dr_marker' 2>/dev/null || true)
 [ "$count" = 2 ] && break
 sleep 1
done
test "$count" = 2
psql -X -c 'select application_name,replay_lsn,pg_wal_lsn_diff(pg_current_wal_lsn(),replay_lsn) lag_bytes from pg_stat_replication'
start=$(date +%s)
"$bin/pg_ctl" -D "$d/lab" -m fast stop
"$bin/pg_ctl" -D "$d/standby" promote
PGHOST="$d/standby-sock" PGPORT=55482 psql -X -v ON_ERROR_STOP=1 -c 'INSERT INTO academic.dr_marker VALUES(3)' -c 'TABLE academic.dr_marker'
echo "Failover seconds: $(($(date +%s)-start)); acknowledged markers lost: 0"
PGHOST="$d/standby-sock" PGPORT=55482 pg_basebackup -D "$d/rejoined" -R -X stream -c fast
cat >> "$d/rejoined/postgresql.conf" <<EOF
port=55483
unix_socket_directories='$d/rejoin-sock'
EOF
"$bin/pg_ctl" -D "$d/rejoined" -l "$d/rejoined.log" start
test "$(PGHOST="$d/rejoin-sock" PGPORT=55483 psql -XAtc 'select pg_is_in_recovery() and (select count(*)=3 from academic.dr_marker)')" = t
start=$(date +%s)
cp -a "$d/base" "$d/pitr"
touch "$d/pitr/recovery.signal"
cat >> "$d/pitr/postgresql.conf" <<EOF
port=55484
unix_socket_directories='$d/pitr-sock'
archive_mode=off
restore_command='cp $d/archive/%f %p'
recovery_target_name='pc_before_error'
recovery_target_action='promote'
EOF
"$bin/pg_ctl" -D "$d/pitr" -l "$d/pitr.log" start
test "$(PGHOST="$d/pitr-sock" PGPORT=55484 psql -XAtc 'select array_agg(n order by n) from academic.dr_marker')" = '{1}'
echo "PITR seconds: $(($(date +%s)-start)); correct marker recovered"
for cluster in rejoined standby pitr; do "$bin/pg_ctl" -D "$d/$cluster" -m fast stop; done
