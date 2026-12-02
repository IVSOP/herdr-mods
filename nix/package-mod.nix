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
pkgs.runCommand "herdr-${name}-mod" {
  passthru.herdrModDependencies = companions;
  inherit source modJson;
  modName = name;
  setupFile = if instructions == null then "" else setup;
  setupView = if instructions == null then "" else ./setup-view.js;
  critExecutable = lib.optionalString (name == "crit") critExecutable;
  critLauncher = if critLauncher == null then "" else critLauncher;
  pythonExecutable = lib.optionalString (critLauncher != null) (lib.getExe pkgs.python3);
  gioExecutable = lib.optionalString (critLauncher != null) (lib.getExe' pkgs.glib.bin "gio");
} (builtins.readFile ./package-mod.sh)
