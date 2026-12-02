{ pkgs, source, name, options, companions, critExecutable }:

let
  inherit (pkgs) lib;
  manifest = lib.importJSON (source + "/${name}/mod.json");
  title = manifest.title or name;
  instructions = options.setup or null;
  critLauncher = { crit = "main.js"; better-files = "crit.js"; }.${name} or null;
  overlay = { kind = "dialog"; width = 540; height = 520; }
    // (manifest.overlay or { })
    // (options.overlay or { });
  openTitle = if instructions == null then "Open ${title}" else "Set up ${title}";
  modJson = pkgs.writeText "herdr-${name}-manifest.json" (builtins.toJSON (manifest // {
    overlay = overlay // lib.optionalAttrs (instructions != null) {
      height = 260;
      props = (overlay.props or { }) // { showModSetup = true; };
    };
    palette = manifest.palette or [{
      title = openTitle;
      command = "mod.open";
      args = { inherit name; };
      words = name;
    }];
  }));
  setup = pkgs.writeText "herdr-${name}-setup.js" ''
    export const title = ${builtins.toJSON openTitle};
    export const instructions = ${builtins.toJSON instructions};
  '';
in
pkgs.runCommand "herdr-${name}-mod" { passthru.herdrModDependencies = companions; } ''
  cp -R --no-preserve=mode "${source}/${name}" "$out"
  cp ${modJson} "$out/mod.json"

  copyIcons() {
    local original="$1" directory="$2" destination="$3"
    if grep -Fq -- "$original" "$out"/*.js; then
      mkdir -p "$out/$destination"
      cp "$directory"/*.svg "$out/$destination/"
      for file in "$out"/*.js; do
        substituteInPlace "$file" --replace-quiet "$original" "mods/${name}/$destination/"
      done
    fi
  }

  ${lib.optionalString (name != "personal-workspace-chrome") ''
    copyIcons mods/personal-workspace-chrome/ "${source}/personal-workspace-chrome" shared-icons/chrome
  ''}
  ${lib.optionalString (name != "better-files") ''
    copyIcons mods/better-files/file-icons/ "${source}/better-files/file-icons" shared-icons/files
  ''}
  ${lib.optionalString (name != "tabbed-changes") ''
    copyIcons mods/tabbed-changes/icons/ "${source}/tabbed-changes/icons" shared-icons/changes
  ''}
  ${lib.optionalString (instructions != null) ''
    mv "$out/main.js" "$out/herdr-component.js"
    cp ${./setup-view.js} "$out/main.js"
    cp ${setup} "$out/herdr-setup.js"
  ''}

  ${lib.optionalString (name == "crit") ''
    substituteInPlace "$out/launch.py" \
      --replace-fail 'CRIT_EXECUTABLE = "crit"' 'CRIT_EXECUTABLE = "${critExecutable}"'
  ''}
  ${lib.optionalString (critLauncher != null) ''
    substituteInPlace "$out/${critLauncher}" \
      --replace-fail 'const PYTHON = "python3";' 'const PYTHON = "${lib.getExe pkgs.python3}";'
    substituteInPlace "$out/${critLauncher}" \
      --replace-fail 'const GIO = "gio";' 'const GIO = "${lib.getExe' pkgs.glib.bin "gio"}";'
  ''}
''
