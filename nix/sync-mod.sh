app_home=$1
name=$2
source=$3
marker=.herdr-mod-nixos
legacy_link="/etc/herdr-mods/$name"
destination="$app_home/mods/$name"
migrate=false
if [[ -L "$destination" ]]; then
  if [[ "$(readlink -- "$destination")" == "$legacy_link" ]]; then
    migrate=true
  else
    printf 'Herdr already has a mod at %s. Leaving it in place.\n' "$destination" >&2
    exit 0
  fi
elif [[ -e "$destination" && ! -f "$destination/$marker" ]]; then
  printf 'Herdr already has a mod at %s. Leaving it in place.\n' "$destination" >&2
  exit 0
fi

copy_mod() {
  rsync --recursive --checksum --delay-updates --delete --chmod=Du+rwx,Fu+rw \
    --exclude="/$marker" --exclude=/gpui-kit.d.ts --exclude=/jsconfig.json \
    -- "$source/" "$1/"
  printf '%s\n' "$source" > "$1/$marker"
}

umask 077
mkdir -p -- "$app_home/mods"
if [[ -d "$destination" && "$migrate" == false ]]; then
  copy_mod "$destination"
else
  staged_mod=$(mktemp -d "$app_home/mods/.$name.XXXXXXXX")
  trap 'rm -rf -- "$staged_mod"' EXIT
  copy_mod "$staged_mod"
  if [[ "$migrate" == true && "$(readlink -- "$destination")" == "$legacy_link" ]]; then
    unlink -- "$destination"
  fi
  mv --no-clobber --no-target-directory -- "$staged_mod" "$destination"
fi
