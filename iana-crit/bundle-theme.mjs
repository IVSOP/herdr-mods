import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { themePalette } from './crit-theme-palette.mjs';

const [syntaxPath, stylesheetPath] = process.argv.slice(2);
const syntax = JSON.parse(readFileSync(syntaxPath, 'utf8'));
const palette = themePalette(syntax);

function appendToBundle(name, script) {
  const path = `web/pierre/${name}.js.gz`;
  const source = gunzipSync(readFileSync(path)).toString('utf8');
  const bundled = gzipSync(`${source}\n${script}\n`, { level: 9 });
  bundled[9] = 0xff; // Match Crit's platform-independent gzip header.
  writeFileSync(path, bundled);
}

// Pierre sends registered theme definitions to its syntax-highlighting workers.
appendToBundle('pierre-diffs', `window.PierreDiffs.registerCustomTheme(${JSON.stringify(syntax.name)}, async () => (${JSON.stringify(syntax)}));`);
appendToBundle('palettes', `window.crit.palettes.push(${JSON.stringify(palette)});`);

const stylesheet = readFileSync(stylesheetPath, 'utf8');
appendFileSync('web/crit-palette.css', '\n' + stylesheet.replace(
  ':root[data-crit-mode="dark"]',
  `:root[data-crit-palette="${syntax.name}"]`,
));
