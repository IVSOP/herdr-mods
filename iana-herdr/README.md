# Iana for Herdr App

A dark theme for the Herdr desktop app with Iana’s charcoal surfaces, amber focus outlines, and terminal palette. Based on [Iana for VS Code](https://github.com/ivsop/iana).

## Install

From this directory, copy the theme into your Herdr App config folder.

```sh
theme_dir="${HERDR_APP_HOME:-$HOME/.config/herdr-app}/themes"
mkdir -p "$theme_dir"
cp themes/iana.json "$theme_dir/iana.json"
```

Open **Settings → Look** in Herdr and select `iana`, or run `herdr-app do app.theme '{"name":"iana"}'` while the app is open. See the [Herdr App theme documentation](https://github.com/herdrdev/herdr-app/blob/master/defaults/AGENTS.md#the-look-on-the-layout-cascading).

For layouts that inherit the app’s theme, set `"theme": { "light": "paper", "dark": "iana" }` in `settings.json`.

## Palette

The terminal uses Iana’s ANSI colors, including its light black slots and blue cyan slots. Translucent colors are blended against Iana’s charcoal background. Bright white, which the original theme leaves to VS Code, is set to `#ffffff`.

Iana sets both `accent` and `ring` to amber. Herdr’s main layout uses `accent` for the focused pane outline. Layouts with a hex color in `pane.focus.color` use that color directly.

## License

[MIT](LICENSE.md)
