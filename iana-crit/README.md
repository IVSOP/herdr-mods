# Iana for Crit

A dark UI theme for [Crit](https://crit.md/) based on [Iana for Herdr](../iana-herdr/) and [Iana for VS Code](https://github.com/ivsop/iana). It brings Iana’s charcoal surfaces, amber accents, and red and green diff decorations to the browser review. Code tokens still use the Shiki theme selected in Crit.

## Install

Crit 0.24.0 reads `~/.crit/custom.css` from the account running the Crit server. From this directory, link the stylesheet so edits take effect on browser reload.

```sh
mkdir -p "$HOME/.crit"
ln -s "$PWD/themes/iana.css" "$HOME/.crit/custom.css"
```

If `~/.crit/custom.css` already exists, merge the rules into that file instead. Open or reload a review and choose **Dark** in Crit, or use **System** with a dark system preference. **Settings → Display → Use custom CSS** controls the stylesheet and defaults to on. Crit’s light mode keeps its selected palette. Iana appears as a stylesheet override of the current dark theme. The theme picker still lists Crit’s bundled Shiki themes.

This applies to both terminal and Herdr launches. For an SSH review, put the stylesheet in `~/.crit/custom.css` on the remote host. The server serves the stylesheet to your browser through Herdr’s existing tunnel. The Herdr mod and layout need no settings changes. [Crit’s custom style documentation](https://github.com/tomasz-tomczyk/crit/blob/v0.24.0/README.md#custom-styles)

## Syntax highlighting

Crit renders code diffs and Markdown fences with Shiki. To add Iana as a selectable syntax theme, register the VS Code theme JSON under an Iana theme ID in Crit’s Pierre/Shiki build, include it in the generated palette list, and rebuild Crit. Shiki can use Iana’s TextMate `tokenColors`. Rules in `semanticTokenColors` depend on language tooling such as an LSP, which Crit’s highlighter does not use. The stylesheet can still supply the UI colors alongside a bundled Iana syntax theme. [Iana for VS Code](https://github.com/ivsop/iana/blob/master/themes/iana.json) · [Crit’s renderer documentation](https://github.com/tomasz-tomczyk/crit/blob/v0.24.0/docs/frontend-js.md#styling-contracts) · [Shiki custom themes](https://shiki.style/guide/load-theme)

## License

[MIT](LICENSE.md)
