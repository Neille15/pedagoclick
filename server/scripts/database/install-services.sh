#!/bin/sh
# Install only the named Pedagoclick user units, without changing system PostgreSQL.
set -eu
umask 077
repo=$(realpath "$(dirname "$0")/../../..")
units="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
mkdir -p "$units"
node_dir=$(dirname "$(command -v node)")
for job in standby wal warehouse backup; do
 kind=oneshot
 extra=''
 case "$job" in
 wal) kind=simple; extra='Restart=on-failure';;
 standby) extra='RemainAfterExit=yes';;
 esac
 cat > "$units/pedagoclick-$job.service" <<EOF
[Unit]
Description=Pedagoclick local $job

[Service]
Type=$kind
UMask=0077
Environment="PATH=$node_dir:/usr/local/bin:/usr/bin:/bin"
WorkingDirectory=$repo
ExecStart="$repo/server/scripts/database/maintenance.sh" $job
$extra

[Install]
WantedBy=default.target
EOF
done
for item in 'warehouse 02:00:00' 'backup 01:00:00'; do
 set -- $item
 cat > "$units/pedagoclick-$1.timer" <<EOF
[Unit]
Description=Daily Pedagoclick $1

[Timer]
OnCalendar=*-*-* $2 Asia/Manila
Persistent=true

[Install]
WantedBy=timers.target
EOF
done
node "$repo/server/scripts/database/etl-login.mjs"
systemctl --user daemon-reload
systemctl --user enable --now pedagoclick-standby.service pedagoclick-wal.service pedagoclick-warehouse.timer pedagoclick-backup.timer
systemctl --user is-active pedagoclick-standby.service pedagoclick-wal.service pedagoclick-warehouse.timer pedagoclick-backup.timer
