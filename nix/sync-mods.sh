#!/usr/bin/env bash
set -euo pipefail

mods_dir="$1/mods"
bundle=${2:-}
store_dir=${HERDR_MOD_STORE_DIR:-/nix/store}
copy_marker=.herdr-mod-nixos

is_managed_target() {
  [[ "$1" == "$store_dir/"*-herdr-mod-links/"$2" ]]
}

umask 077
shopt -s nullglob

if [[ -n "$bundle" ]]; then
  mkdir -p -- "$mods_dir"
  for source in "$bundle"/*; do
    name=${source##*/}
    destination="$mods_dir/$name"
    if [[ -L "$destination" ]]; then
      target=$(readlink -- "$destination")
      [[ "$target" != "$source" ]] || continue
      if is_managed_target "$target" "$name"; then
        ln -sfnT -- "$source" "$destination"
        continue
      fi
    elif [[ -f "$destination/$copy_marker" ]]; then
      rm -rf -- "$destination"
    fi

    if [[ -e "$destination" || -L "$destination" ]]; then
      printf 'Herdr already has a mod at %s. Leaving it in place.\n' "$destination" >&2
    else
      ln -sT -- "$source" "$destination"
    fi
  done
fi

for path in "$mods_dir"/*; do
  name=${path##*/}
  [[ -z "$bundle" || ! -e "$bundle/$name" ]] || continue
  if [[ -L "$path" ]]; then
    if is_managed_target "$(readlink -- "$path")" "$name"; then
      rm -- "$path"
    fi
  elif [[ -f "$path/$copy_marker" ]]; then
    rm -rf -- "$path"
  fi
done
