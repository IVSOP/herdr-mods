# Iana for Crit

A dark theme for [Crit](https://crit.md/) based on [Iana for Herdr](../iana-herdr/) and [Iana for VS Code](https://github.com/ivsop/iana). It brings Iana’s charcoal surfaces, amber accents, red and green diff decorations, and syntax colors to the browser review.

## Nix

The `crit-iana` package bundles the stylesheet and Shiki theme. The packaged Herdr Crit mod uses the same binary for local reviews. Iana is the default dark theme. If Crit has a saved theme preference, choose **Settings → Display → Dark theme (UI + code) → Iana**. Choose **Dark** mode to use it regardless of your system appearance.

The stylesheet uses Herdr's default fonts, Geist for the interface and JetBrains Mono for code. Install both on the machine running the browser. Crit's **Code font** setting can override the default.

For SSH reviews, install the `crit-iana` package on the machine that runs the Crit server and make its `crit` available on the remote `PATH`.

## Stock Crit

Crit 0.24.0 can use the Iana UI stylesheet from `~/.crit/custom.css` on the machine running the server. From this directory, link it so edits take effect on browser reload.

```sh
mkdir -p "$HOME/.crit"
ln -s "$PWD/themes/iana.css" "$HOME/.crit/custom.css"
```

If `~/.crit/custom.css` already exists, merge the rules into that file. Open or reload a review in **Dark** mode. **Settings → Display → Use custom CSS** controls the stylesheet and defaults to on. Stock Crit still uses one of its bundled syntax themes. [Crit’s custom style documentation](https://github.com/tomasz-tomczyk/crit/blob/v0.24.0/README.md#custom-styles)

## Syntax highlighting

Crit renders code diffs and Markdown fences with Shiki. The bundled [Iana Shiki theme](themes/iana-shiki.json) uses the TextMate `tokenColors` from Iana for VS Code. Language-server-based semantic highlighting remains specific to editors that provide those tokens. [Iana for VS Code](https://github.com/ivsop/iana/blob/master/themes/iana.json) · [Crit’s renderer documentation](https://github.com/tomasz-tomczyk/crit/blob/v0.24.0/docs/frontend-js.md#styling-contracts)

## License

[MIT](LICENSE.md)
