{ pkgs, crit }:

crit.overrideAttrs (old: {
  nativeBuildInputs = (old.nativeBuildInputs or [ ]) ++ [ pkgs.nodejs ];
  preBuild = (old.preBuild or "") + ''
    cp ${../iana-crit/bundle-theme.mjs} scripts/bundle-iana.mjs
    node scripts/bundle-iana.mjs ${../iana-crit/themes/iana-shiki.json} ${../iana-crit/themes/iana.css}
    substituteInPlace web/crit-theme-palette.js \
      --replace-fail "dark: 'tokyo-night'" "dark: 'iana'"
  '';
})
