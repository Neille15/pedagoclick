#!/bin/sh
set -eu
d=$(realpath "$(cat .database-local/current)")
export PGDATABASE=pedagoclick_test
psql -qX -v ON_ERROR_STOP=1 -c 'ANALYZE'
node server/scripts/database/benchmark.mjs "$d/before.json"
psql -qX -v ON_ERROR_STOP=1 -f server/sql/006-indexes.sql
node server/scripts/database/benchmark.mjs "$d/after.json"
node --input-type=module - "$d" <<'JS'
import fs from 'node:fs';import assert from 'node:assert/strict';
const read=(s)=>JSON.parse(fs.readFileSync(process.argv[2]+'/'+s+'.json'));
assert.deepEqual(read('before').map(x=>x.digest),read('after').map(x=>x.digest));
JS
psql -qX -f server/scripts/database/refresh.sql
psql -qX -f server/scripts/database/refresh.sql
psql -qX -f server/scripts/database/verify.sql
