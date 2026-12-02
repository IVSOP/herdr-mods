#!/usr/bin/env bash
set -euo pipefail

mods_dir="$1/mods"
bundle=$2

shopt -s nullglob
sources=("$bundle"/*)

for source in "${sources[@]}"; do
  destination="$mods_dir/${source##*/}"
  if [[ -e "$destination" && ! -L "$destination" ]]; then
    printf 'Cannot link Herdr mod because %s already exists.\n' "$destination" >&2
    exit 1
  fi
done

umask 077
mkdir -p -- "$mods_dir"
for source in "${sources[@]}"; do
  destination="$mods_dir/${source##*/}"
  if [[ -L "$destination" ]]; then
    ln -sfT -- "$source" "$destination"
  else
    ln -sT -- "$source" "$destination"
  fi
done
