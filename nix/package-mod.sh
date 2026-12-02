# Run by the Nix stdenv builder.
cp -R --no-preserve=mode "$source/$modName" "$out"
cp "$modJson" "$out/mod.json"

copy_icons() {
  local asset_path=$1 destination=$2 file
  local original="mods/$asset_path/"
  if [[ "$modName" != "${asset_path%%/*}" ]] && grep -Fq -- "$original" "$out"/*.js; then
    mkdir -p "$out/$destination"
    cp "$source/$asset_path"/*.svg "$out/$destination/"
    for file in "$out"/*.js; do
      substituteInPlace "$file" --replace-quiet "$original" "mods/$modName/$destination/"
    done
  fi
}

copy_icons personal-workspace-chrome shared-icons/chrome
copy_icons better-files/file-icons shared-icons/files
copy_icons tabbed-changes/icons shared-icons/changes

if [[ -n "$setupFile" ]]; then
  mv "$out/main.js" "$out/herdr-component.js"
  cp "$setupView" "$out/main.js"
  cp "$setupFile" "$out/herdr-setup.js"
fi

if [[ -n "$critExecutable" ]]; then
  substituteInPlace "$out/launch.py" \
    --replace-fail 'CRIT_EXECUTABLE = "crit"' "CRIT_EXECUTABLE = \"$critExecutable\""
fi
if [[ -n "$critLauncher" ]]; then
  substituteInPlace "$out/$critLauncher" \
    --replace-fail 'const PYTHON = "python3";' "const PYTHON = \"$pythonExecutable\";" \
    --replace-fail 'const GIO = "gio";' "const GIO = \"$gioExecutable\";"
fi
