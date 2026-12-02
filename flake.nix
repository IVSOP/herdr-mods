{
  description = "Herdr desktop mods for NixOS";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    crit = {
      url = "github:tomasz-tomczyk/crit/v0.24.0";
      inputs.nixpkgs.follows = "nixpkgs";
    };
  };

  outputs = { nixpkgs, crit, ... }:
    let
      inherit (nixpkgs) lib;
      source = ./mods;
      catalog = import ./nix/mod-catalog.nix;
      modNames = lib.attrNames (lib.filterAttrs (_: type: type == "directory") (builtins.readDir source));
    in
    {
      nixosModules.herdr-mods = import ./nix/herdr-mods.nix;

      packages = lib.genAttrs [ "x86_64-linux" "aarch64-linux" ] (system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
          mods = lib.genAttrs modNames (name:
            let
              options = catalog.${name} or { };
            in
            import ./nix/package-mod.nix {
              inherit pkgs source name options;
              critExecutable = lib.getExe crit.packages.${system}.crit;
              companions = lib.genAttrs (options.companions or [ ]) (dependency: mods.${dependency});
            });
        in
        mods
      );
    };
}
