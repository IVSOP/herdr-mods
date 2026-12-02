{ config, lib, pkgs, ... }:

let
  cfg = config.programs.herdr-desktop;
  asItems = lib.mapAttrsToList (key: value: { inherit key value; });
  selectedMods = lib.listToAttrs (map ({ key, value }: lib.nameValuePair key value) (builtins.genericClosure {
    startSet = asItems cfg.mods;
    operator = item: asItems (item.value.herdrModDependencies or { });
  }));
  user = if cfg.modUser == null then "" else cfg.modUser;
  home = if cfg.modUser == null then "" else config.users.users.${cfg.modUser}.home;
  target = builtins.hashString "sha256" (builtins.toJSON { inherit user home; });
  modLinks = pkgs.linkFarm "herdr-mod-links" selectedMods;
  syncMods = pkgs.writeShellApplication {
    name = "sync-herdr-mods";
    runtimeInputs = [ pkgs.coreutils ];
    runtimeEnv.HERDR_MOD_STORE_DIR = builtins.storeDir;
    text = builtins.readFile ./sync-mods.sh;
  };
  activateMods = pkgs.writeShellApplication {
    name = "activate-herdr-mods";
    runtimeInputs = [ pkgs.coreutils pkgs.util-linux.bin ];
    text = builtins.readFile ./activate-mods.sh;
  };
  activationArgs = [ (lib.getExe syncMods) "/var/lib/herdr-mods" user home target ]
    ++ lib.optional (selectedMods != { }) (toString modLinks);
in
{
  options.programs.herdr-desktop = {
    modUser = lib.mkOption {
      type = lib.types.nullOr lib.types.str;
      default = null;
      description = "NixOS user who receives the selected Herdr desktop mods.";
    };

    mods = lib.mkOption {
      type = lib.types.attrsOf lib.types.package;
      default = { };
      description = "Herdr desktop mod packages keyed by their installed directory names.";
    };
  };

  config = {
    assertions = [{
      assertion = cfg.mods == { } || cfg.modUser != null;
      message = "Set programs.herdr-desktop.modUser when selecting Herdr desktop mods.";
    }];

    system.activationScripts.herdrMods = {
      deps = [ "etc" "users" ];
      text = ''
        case "''${NIXOS_ACTION:-}" in
          switch|test) ${lib.getExe activateMods} ${lib.escapeShellArgs activationArgs} ;;
        esac
      '';
    };
  };
}
