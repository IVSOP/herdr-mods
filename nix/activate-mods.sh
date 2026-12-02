#!/usr/bin/env bash
set -euo pipefail

sync_mods=$1
state_dir=$2
user=$3
home=$4
current="$state_dir/$5.home"
shift 5

# Retry cleanup after an unavailable home or user returns.
shopt -s nullglob
for recorded in "$state_dir"/*.home; do
  [[ "$recorded" != "$current" ]] || continue
  {
    IFS= read -r -d '' previous_user
    IFS= read -r -d '' previous_home
  } < "$recorded"
  if [[ -d "$previous_home" ]] && id -u -- "$previous_user" >/dev/null 2>&1; then
    runuser -u "$previous_user" -- "$sync_mods" "$previous_home/.config/herdr-app"
    rm -- "$recorded"
  fi
done

if [[ -n "$user" && -d "$home" ]]; then
  if (( $# > 0 )); then
    install -d -m 0700 -- "$state_dir"
    record=$(mktemp "$state_dir/.home.XXXXXXXX")
    trap 'rm -f -- "$record"' EXIT
    printf '%s\0%s\0' "$user" "$home" > "$record"
    mv -fT -- "$record" "$current"
  fi
  runuser -u "$user" -- "$sync_mods" "$home/.config/herdr-app" "$@"
  if (( $# == 0 )); then
    rm -f -- "$current"
  fi
fi
