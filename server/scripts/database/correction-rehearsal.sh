#!/bin/sh
# Baselines and tests for the isolated, restored database.
set -eu
umask 077
d=$(cat .database-local/correction-current)
export PGHOST="$d/socket" PGPORT=55487 PGUSER=postgres
scripts=server/scripts/database
test "$(psql -XAt -d postgres -c 'show data_directory')" = "$d/postgres"
last_score=$(psql -XAt -d pc_restore -c 'select max(score_id) from student_scores')
last_enrollment=$(psql -XAt -d pc_restore -c 'select max(enrollment_id) from enrollments')
psql -XqAt -d pc_restore -v corrected=false -f "$scripts/correction-fingerprints.sql" > "$d/academic.before"
psql -XqAt -d pedagoclick_test -v corrected=true -v last_original_score="$last_score" \
 -v last_original_enrollment="$last_enrollment" -f "$scripts/correction-fingerprints.sql" > "$d/academic.after"
diff "$d/academic.before" "$d/academic.after"
psql -Xq -d pedagoclick_test -f "$scripts/benchmark-relocation.sql"
psql -Xq -d pedagoclick_test -c 'ANALYZE'
psql -Xq -d pedagoclick_test -f "$scripts/correction-verify.sql" > "$d/verify.txt"
psql -Xq -d pedagoclick_test -f "$scripts/refresh.sql"
psql -Xq -d pedagoclick_test -f "$scripts/reconcile.sql"
psql -XAt -d pedagoclick_test -c 'select count(*) from students; select count(*) from warehouse.learners; select source_count,loaded_count,points from warehouse.loads order by run_id desc limit 1;'
