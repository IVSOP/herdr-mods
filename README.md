# Herdr mods

My Herdr Desktop mods for NixOS. The [Changes panel](mods/tabbed-changes/) shows collapsible directory trees for unstaged, staged, and conflicting files.

[Iana for Herdr](iana-herdr/) and [Iana for Crit](iana-crit/) provide matching dark themes for the desktop app and the Crit review UI.

## NixOS

Add the flake input to your system configuration.

```nix
inputs.herdr-mods = {
  url = "git+https://github.com/IVSOP/herdr-mods.git?ref=master";
  inputs.nixpkgs.follows = "nixpkgs";
};
```

Select the mods in your NixOS configuration.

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

## Develop locally

From this repository, build a packaged mod with `nix build .#tabbed-changes` or check the source with `herdr-app check mods/tabbed-changes`.
