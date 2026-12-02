# Herdr mods

My Herdr Desktop mods for NixOS. The [Changes panel](mods/tabbed-changes/) shows collapsible directory trees for unstaged, staged, and conflicting files.

## NixOS

Add the flake input to your system configuration.

```nix
inputs.herdr-mods = {
  url = "git+https://github.com/IVSOP/herdr-mods.git?ref=master";
  inputs.nixpkgs.follows = "nixpkgs";
};
```

Import its NixOS module and select the mods you want. The example installs Changes and Better Files.

```nix
{ inputs, pkgs, ... }:
let
  source = inputs.herdr-mods;
  mods = source.packages.${pkgs.stdenv.hostPlatform.system};
in
{
  imports = [ source.nixosModules.herdr-mods ];
  programs.herdr-desktop = {
    modUser = "your-user";
    mods = { inherit (mods) tabbed-changes better-files; };
  };
}
```

`nixos-rebuild switch` and `nixos-rebuild test` link the selected mods and their declared companion mods from the Nix store into the user’s Herdr config directory. Reference the mod names in your Herdr layout.

## Develop locally

From this repository, build a packaged mod with `nix build .#tabbed-changes` or check the source with `herdr-app check mods/tabbed-changes`.
