#!/bin/sh
# Invoke from the repository root. The rehearsal cluster uses a private socket.
set -eu
d=$(realpath "$(cat .database-local/current)")
export PGHOST="$d/sock" PGPORT=55481 PGUSER=postgres
exec "$@"
