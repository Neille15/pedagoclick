#!/bin/sh
set -eu
umask 077
repo=$(realpath "$(dirname "$0")/../../..")
units="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
node_bin=$(command -v node)
mkdir -p "$units"
cat > "$units/pedagoclick-cloud-snapshot.service" <<EOF
[Unit]
Description=Refresh the verified local copy of Pedagoclick Supabase

[Service]
Type=oneshot
UMask=0077
WorkingDirectory=$repo
ExecStart="$node_bin" "$repo/server/scripts/database/cloud-transfer.mjs" refresh-local
EOF
cat > "$units/pedagoclick-cloud-snapshot.timer" <<'EOF'
[Unit]
Description=Nightly Pedagoclick Supabase snapshot

[Timer]
OnCalendar=*-*-* 03:00:00 Asia/Manila
Persistent=true

[Install]
WantedBy=timers.target
EOF
systemctl --user daemon-reload
systemctl --user enable --now pedagoclick-cloud-snapshot.timer
systemctl --user list-timers pedagoclick-cloud-snapshot.timer --no-pager
