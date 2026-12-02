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
  usersWithHomes = lib.filterAttrs (_: account: account.home != "/var/empty" && account.home != "/")
    config.users.users;
  installer = pkgs.writeShellApplication {
    name = "sync-herdr-mod";
    runtimeInputs = [ pkgs.coreutils pkgs.rsync ];
    text = builtins.readFile ./sync-mod.sh;
  };
  removeObsoleteMods = pkgs.writeShellScript "remove-obsolete-herdr-mods" ''
    set -eu
    app_home=$1
    previous_packages=$2
    shift 2

    shopt -s nullglob
    for path in "$app_home"/mods/*; do
      name="''${path##*/}"
      for keep in "$@"; do
        [[ "$name" != "$keep" ]] || continue 2
      done
      if [[ -n "$previous_packages" && ! -f "$previous_packages/$name/mod.json" ]]; then
        continue
      fi
      if [[ -L "$path" ]]; then
        if [[ "$(${pkgs.coreutils}/bin/readlink -- "$path")" == "/etc/herdr-mods/$name" ]]; then
          ${pkgs.coreutils}/bin/unlink -- "$path"
        fi
      elif [[ -f "$path/.herdr-mod-nixos" ]]; then
        if [[ -n "$previous_packages" ]]; then
          IFS= read -r installed < "$path/.herdr-mod-nixos" || continue
          [[ "$installed" == "$(${pkgs.coreutils}/bin/readlink -f -- "$previous_packages/$name")" ]] || continue
        fi
        ${pkgs.coreutils}/bin/rm -rf -- "$path"
      fi
    done
  '';
  synchronizeMods = pkgs.writeShellScript "synchronize-herdr-mods" ''
    set -eu
    app_home=$1

    ${lib.concatStringsSep "\n" (lib.mapAttrsToList (name: package: ''
      ${lib.getExe installer} "$app_home" ${lib.escapeShellArg name} ${lib.escapeShellArg (toString package)}
    '') selectedMods)}

    ${removeObsoleteMods} "$app_home" "" ${lib.escapeShellArgs (lib.attrNames selectedMods)}
  '';
  activateMods = pkgs.writeShellApplication {
    name = "activate-herdr-mods";
    runtimeInputs = [ pkgs.coreutils pkgs.util-linux.bin ];
    text = ''
      user=${lib.escapeShellArg user}
      home=${lib.escapeShellArg home}
      state_dir=/var/lib/herdr-mods
      current="$state_dir/${target}.home"
      previous_packages=/run/current-system/etc/herdr-mods

      shopt -s nullglob
      recorded_homes=("$state_dir"/*.home)
      if (( ''${#recorded_homes[@]} == 0 )) && [[ -d "$previous_packages" ]]; then
        # Older generations did not record the target home. Match their package paths
        # against the installation markers before touching copies in a user's home.
        cleanup_legacy_home() {
          local old_user=$1 old_home=$2
          local -a keep=()
          [[ -d "$old_home/.config/herdr-app/mods" ]] || return 0
          id -u -- "$old_user" >/dev/null 2>&1 || return 0
          if [[ "$old_home" == "$home" ]]; then
            keep=(${lib.escapeShellArgs (lib.attrNames selectedMods)})
          fi
          runuser -u "$old_user" -- ${removeObsoleteMods} "$old_home/.config/herdr-app" "$previous_packages" "''${keep[@]}"
        }
        ${lib.concatLines (lib.mapAttrsToList (name: account: ''
          cleanup_legacy_home ${lib.escapeShellArg name} ${lib.escapeShellArg account.home}
        '') usersWithHomes)}
      fi

      # Retain earlier targets so cleanup can run after a home becomes available.
      for recorded in "''${recorded_homes[@]}"; do
        [[ "$recorded" != "$current" ]] || continue
        {
          IFS= read -r -d "" previous_user
          IFS= read -r -d "" previous_home
        } < "$recorded"
        if [[ -d "$previous_home" ]] && id -u -- "$previous_user" >/dev/null 2>&1; then
          runuser -u "$previous_user" -- ${removeObsoleteMods} "$previous_home/.config/herdr-app" ""
          rm -- "$recorded"
        fi
      done

      if [[ -n "$user" && -d "$home" ]]; then
        ${lib.optionalString (selectedMods != { }) ''
          install -d -m 0700 -- "$state_dir"
          record=$(mktemp "$state_dir/.home.XXXXXXXX")
          trap 'rm -f -- "$record"' EXIT
          printf '%s\0%s\0' "$user" "$home" > "$record"
          mv -fT -- "$record" "$current"
        ''}
        runuser -u "$user" -- ${synchronizeMods} "$home/.config/herdr-app"
        ${lib.optionalString (selectedMods == { }) ''
          rm -f -- "$current"
        ''}
      fi
    '';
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

  config = lib.mkMerge [
    {
      assertions = [{
        assertion = cfg.mods == { } || cfg.modUser != null;
        message = "Set programs.herdr-desktop.modUser when selecting Herdr desktop mods.";
      }];
    }
    (lib.mkIf (cfg.modUser != null) {
      environment.etc = lib.mapAttrs' (name: package:
        lib.nameValuePair "herdr-mods/${name}" { source = package; }
      ) selectedMods;
    })
    {
      system.activationScripts.herdrMods = {
        deps = [ "etc" "users" ];
        text = lib.getExe activateMods;
      };
    }
  ];
}
