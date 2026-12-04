#!/bin/bash
# Creates only private PostgreSQL processes under a fresh temporary directory.
set -Eeuo pipefail
trap 'printf "Failed near rehearsal line %s\n" "$LINENO" >&2' ERR
umask 077
haproxy=$(realpath "${1:?Path to HAProxy required}")
backup=$(realpath "${2:?Path to a verified physical backup required}")
repo=$(realpath "$(dirname "$0")/../../../..")
root=$(mktemp -d /tmp/pedagoclick-ha.XXXXXXXX)
postgresBin=$(pg_config --bindir)
export PGUSER=postgres PGDATABASE=pedagoclick_test PGCONNECT_TIMEOUT=2 PGSSLMODE=disable
a=55491 b=55492 gateway=55493
for id in a b restored; do mkdir -p "$root/$id/socket"; done
cleanup() {
  if [[ -n "${paused:-}" ]]; then kill -CONT "$paused" 2>/dev/null || true; fi
  if [[ -n "${api:-}" ]]; then kill "$api" 2>/dev/null || true; wait "$api" || true; fi
  if [[ -n "${receiver:-}" ]]; then kill "$receiver" 2>/dev/null || true; wait "$receiver" || true; fi
  if [[ -n "${controller:-}" ]]; then kill "$controller" 2>/dev/null || true; wait "$controller" || true; fi
  for id in a b restored; do
    if [[ -f "$root/$id/data/PG_VERSION" ]]; then "$postgresBin/pg_ctl" -D "$root/$id/data" -m fast stop >/dev/null 2>&1 || true; fi
  done
  printf 'Rehearsal evidence directory %s\n' "$root"
}
trap cleanup EXIT
configure() {
  local id=$1 port=$2
  cat > "$root/$id/postgresql.conf" <<CONF
listen_addresses='127.0.0.1'
port=$port
unix_socket_directories='$root/$id/socket'
hba_file='$root/$id/pg_hba.conf'
max_connections=100
max_wal_senders=10
wal_keep_size='256MB'
wal_log_hints=on
archive_mode=off
CONF
  cat > "$root/$id/pg_hba.conf" <<'CONF'
local all postgres trust
local replication postgres trust
host all postgres 127.0.0.1/32 scram-sha-256
host replication postgres 127.0.0.1/32 scram-sha-256
CONF
}
pg_direct() { local id=$1 port=$2; shift 2; psql -XAt -v ON_ERROR_STOP=1 -h "$root/$id/socket" -p "$port" "$@"; }
start() { "$postgresBin/pg_ctl" -D "$root/$1/data" -l "$root/$1/postgres.log" -o "-c config_file=$root/$1/postgresql.conf" -w start >/dev/null; }

"$postgresBin/pg_verifybackup" "$backup"
cp -a "$backup" "$root/a/data"
# The copied production configuration belongs to the backup. Use only lab endpoints.
: > "$root/a/data/postgresql.auto.conf"
configure a "$a"
configure b "$b"
start a
pw="$(openssl rand -hex 24)"
pg_direct a "$a" -c "ALTER ROLE postgres PASSWORD '$pw'; CREATE TABLE public.failover_drill(marker integer PRIMARY KEY); INSERT INTO public.failover_drill VALUES (1);" >/dev/null
printf '127.0.0.1:%s:*:postgres:%s\n' "$gateway" "$pw" > "$root/pgpass"
printf '%s/gateway:%s:*:postgres:%s\n' "$root" "$gateway" "$pw" >> "$root/pgpass"
unset pw
export PGPASSFILE="$root/pgpass"
gateway_sql() { psql -XAtw -h "$root/gateway" -p "$gateway" -v ON_ERROR_STOP=1 "$@"; }

"$postgresBin/pg_basebackup" -w -h "$root/a/socket" -p "$a" -D "$root/b/data" -R -X stream -c fast
start b
identifier=$(pg_direct a "$a" -c 'SELECT system_identifier FROM pg_control_system()')
mkdir "$root/bin"
for tool in psql pg_basebackup pg_verifybackup pg_rewind; do
  ln -s "$postgresBin/$tool" "$root/bin/$tool"
done
cat > "$root/bin/pg_ctl" <<WRAPPER
#!/bin/sh
if [ -f '$root/block-fence-b' ] && [ "\$1" = stop ] && [ "\$3" = '$root/b/data' ]; then
  echo 'Injected fencing failure' >&2
  exit 1
fi
exec '$postgresBin/pg_ctl' "\$@"
WRAPPER
chmod +x "$root/bin/pg_ctl"
node --input-type=module - "$root" "$root/bin" "$haproxy" "$identifier" "$a" "$b" "$gateway" <<'JS'
import fs from 'node:fs';
import path from 'node:path';
const [root,postgresBin,haproxy,systemIdentifier,a,b,gateway]=process.argv.slice(2);
fs.writeFileSync(path.join(root,'settings.json'),JSON.stringify({
  postgresBin,haproxy,systemIdentifier,pgUser:'postgres',database:'pedagoclick_test',
  ports:{a:Number(a),b:Number(b)},gatewayPort:Number(gateway),
}));
fs.writeFileSync(path.join(root,'state.json'),JSON.stringify({active:'a',phase:'serving',needsRejoin:false,needsBackup:false}));
JS
"$repo/server/scripts/database/failover/run.sh" "$root" > "$root/controller.log" 2>&1 &
controller=$!
wait_for() {
  local deadline=$((SECONDS+$1))
  shift
  until "$@"; do
    if (( SECONDS >= deadline )); then tail -30 "$root/controller.log"; return 1; fi
    sleep .4
  done
}
active_port() { [[ $(gateway_sql -c 'show port' 2>/dev/null) == "$1" ]]; }
streamed_marker() { [[ $(pg_direct "$1" "$2" -c "SELECT pg_is_in_recovery() AND EXISTS(SELECT FROM public.failover_drill WHERE marker=$3)" 2>/dev/null) == t ]]; }
wait_for 15 active_port "$a"
wait_for 15 streamed_marker b "$b" 1
(
  cd "$repo/server"
  export PORT=55495 JWT_SECRET
  JWT_SECRET=$(openssl rand -hex 24)
  exec node --input-type=module <<'JS'
import { readFileSync } from 'node:fs';
const [host,port,,,password]=readFileSync(process.env.PGPASSFILE,'utf8').split('\n')[0].split(':');
process.env.DATABASE_URL=`postgresql://postgres:${password}@${host}:${port}/pedagoclick_test`;
await import('./src/index.js');
JS
) > "$root/api.log" 2>&1 &
api=$!
api_status() { [[ $(curl -s -o /dev/null -w '%{http_code}' --max-time 4 http://127.0.0.1:55495/api/health) == "$1" ]]; }
wait_for 15 api_status 200
# An absent standby must never interrupt writes.
"$postgresBin/pg_ctl" -D "$root/b/data" -m fast -w stop >/dev/null
wait_for 15 active_port "$a"
gateway_sql -c 'INSERT INTO public.failover_drill VALUES(2)'
wait_for 20 streamed_marker b "$b" 2
# Interrupt a write before COMMIT. A new session must never replay it.
PGAPPNAME=pc_interrupted_drill gateway_sql -c 'BEGIN; INSERT INTO public.failover_drill VALUES(99); SELECT pg_sleep(60); COMMIT' > "$root/interrupted.log" 2>&1 &
interrupted=$!
insert_pending() {
  [[ $(pg_direct a "$a" -c "SELECT count(*) FROM pg_stat_activity WHERE application_name='pc_interrupted_drill' AND wait_event='PgSleep'") == 1 ]]
}
wait_for 15 insert_pending
start_time=$(date +%s)
"$postgresBin/pg_ctl" -D "$root/a/data" -m immediate -w stop >/dev/null
wait_for 30 active_port "$b"
wait_for 12 api_status 200
wait_for 10 active_port "$b"
printf 'Gateway failover took %s seconds\n' "$(($(date +%s)-start_time))"
if wait "$interrupted"; then
  echo 'Interrupted transaction unexpectedly returned success' >&2
  exit 1
fi
[[ $(gateway_sql -c 'SELECT array_agg(marker ORDER BY marker) FROM public.failover_drill') == '{1,2}' ]]
echo 'The interrupted write returned an error and its uncommitted marker was absent.' 
gateway_sql -c 'INSERT INTO public.failover_drill VALUES(3)'
wait_for 90 streamed_marker a "$a" 3
[[ $(gateway_sql -c 'SELECT pg_is_in_recovery()') == f ]]

# Run the same warehouse procedure and reconciler through the stable endpoint.
gateway_sql -f "$repo/server/scripts/database/refresh.sql" > "$root/warehouse.log"
gateway_sql -f "$repo/server/scripts/database/reconcile.sql" >> "$root/warehouse.log"
echo 'Warehouse refresh and grouped reconciliation passed through the promoted gateway.'
mkdir "$root/wal"
"$postgresBin/pg_receivewal" -w -h "$root/gateway" -p "$gateway" -D "$root/wal" --synchronous > "$root/wal.log" 2>&1 &
receiver=$!
wait_for 15 bash -c 'compgen -G "$1/*.history" >/dev/null' _ "$root/wal"
gateway_sql -c 'SELECT pg_switch_wal()' >/dev/null
wait_for 15 bash -c 'compgen -G "$1/*.partial" >/dev/null' _ "$root/wal"
kill "$receiver"; wait "$receiver" || true
receiver=''
echo 'WAL receiver streamed from the promoted timeline through the gateway.'
# Keep a grade-like marker present in the independent post-failover backup.
backup_ready() { compgen -G "$root/backups/*-failover/backup_manifest" >/dev/null; }
wait_for 100 backup_ready
snapshot=$(find "$root/backups" -mindepth 1 -maxdepth 1 -type d -name '*-failover' | sort | tail -1)
"$postgresBin/pg_verifybackup" "$snapshot"
# The automatic snapshot can finish before a later application write. Capture
# this explicit recovery point after marker 3, using the same routed endpoint.
"$postgresBin/pg_basebackup" -w -h "$root/gateway" -p "$gateway" -D "$root/restored/data" -X stream -c fast
"$postgresBin/pg_verifybackup" "$root/restored/data"
: > "$root/restored/data/postgresql.auto.conf"
configure restored 55494
start restored
[[ $(pg_direct restored 55494 -c 'SELECT array_agg(marker ORDER BY marker) FROM public.failover_drill') == '{1,2,3}' ]]
echo 'All acknowledged markers survived. The original node rejoined read-only and the new backup restored the failover marker.'
# The same controller can reverse direction. Simulate a hung B process and deny fencing.
touch "$root/block-fence-b"
read -r paused < "$root/b/data/postmaster.pid"
kill -STOP "$paused"
fencing() { grep -Fq '"phase":"fencing"' "$root/state.json"; }
wait_for 25 fencing
wait_for 10 api_status 503
[[ $(pg_direct a "$a" -c 'SELECT pg_is_in_recovery()') == t ]]
echo 'An injected fencing failure kept the standby read-only and the application returned HTTP 503.'
kill -CONT "$paused"
paused=''
mv "$root/block-fence-b" "$root/fence-failure-tested"
wait_for 25 active_port "$a"
wait_for 10 api_status 200
gateway_sql -c 'INSERT INTO public.failover_drill VALUES(4)'
wait_for 90 streamed_marker b "$b" 4
echo 'Reverse failover restored the same API endpoint. The former active node rejoined read-only.' 
cat "$root/controller.log"
