#!/bin/sh
set -eu
umask 077
root=$(realpath "${1:?Managed PostgreSQL runtime directory required}")
# The lock covers the supervisor, including its promotion and rejoin commands.
exec flock --no-fork -n "$root/controller.lock" node "$(dirname "$0")/control.mjs" "$root"
