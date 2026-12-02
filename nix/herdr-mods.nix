{ config, lib, pkgs, ... }:

let
  cfg = config.programs.herdr-desktop;
  asItems = lib.mapAttrsToList (key: value: { inherit key value; });
  selectedMods = lib.listToAttrs (map ({ key, value }: lib.nameValuePair key value) (builtins.genericClosure {
    startSet = asItems cfg.mods;
    operator = item: asItems (item.value.herdrModDependencies or { });
  }));
  home = config.users.users.${cfg.modUser}.home;
  modLinks = pkgs.linkFarm "herdr-mod-links" selectedMods;
  linkMods = pkgs.writeShellApplication {
    name = "link-herdr-mods";
    runtimeInputs = [ pkgs.coreutils ];
    text = builtins.readFile ./link-mods.sh;
  };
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

    system.activationScripts.herdrMods = lib.mkIf (cfg.modUser != null && selectedMods != { }) {
      deps = [ "etc" "users" ];
      text = ''
        case "''${NIXOS_ACTION:-}" in
          switch|test)
            if [ -d ${lib.escapeShellArg home} ]; then
              ${lib.getExe' pkgs.util-linux.bin "runuser"} -u ${lib.escapeShellArg cfg.modUser} -- \
                ${lib.getExe linkMods} ${lib.escapeShellArgs [ "${home}/.config/herdr-app" (toString modLinks) ]}
            fi
            ;;
        esac
      '';
    };
  };
}
