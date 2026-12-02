function references(node, found = new Set()) {
  if (!node || typeof node !== "object") return found;
  if (typeof node.content?.mod === "string") found.add(node.content.mod);
  for (const [key, value] of Object.entries(node)) if (key !== "props") references(value, found);
  return found;
}

export function filterMods(rows, query) {
  const term = query.trim().toLowerCase();
  return term
    ? rows.filter((row) =>
        [row.id, row.title, row.clone?.name, row.saved, ...row.layouts].some(
          (value) => typeof value === "string" && value.toLowerCase().includes(term),
        ),
      )
    : rows;
}

export async function loadMods(home, fs, readTextFile) {
  const registry = JSON.parse(await readTextFile(`${home}/installed.json`));
  if (!registry || typeof registry !== "object" || Array.isArray(registry))
    throw new Error("Cannot identify official mods: invalid installed.json");
  const official = new Set(Object.keys(registry).filter((name) => !name.startsWith("layout:")));
  const dirs = (await fs.readdir(`${home}/mods`, { withFileTypes: true })).filter((entry) => entry.isDirectory());
  const warnings = [];
  const manifests = await Promise.all(
    dirs
      .filter((entry) => !entry.name.startsWith(".") && !official.has(entry.name))
      .map(async (entry) => {
        try {
          const files = await fs.readdir(`${home}/mods/${entry.name}`, { withFileTypes: true });
          if (!files.some((file) => file.name === "main.js" && !file.isDirectory())) return null;
          const text = await readTextFile(`${home}/mods/${entry.name}/mod.json`);
          let manifest = {};
          if (text !== null) {
            try {
              manifest = JSON.parse(text);
              if (!manifest || typeof manifest !== "object" || Array.isArray(manifest))
                throw new Error("invalid manifest");
            } catch (e) {
              warnings.push(`Cannot read manifest for ${entry.name}: ${e.message ?? e}`);
              manifest = {};
            }
          }
          const saved = entry.name.match(/^(.*)-edited(?:-[0-9]+)?$/)?.[1];
          const title =
            typeof manifest.title === "string" && manifest.title.trim()
              ? manifest.title
              : entry.name.replace(/[-_]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
          return {
            id: entry.name,
            title,
            clone: manifest.cloned_from,
            saved: official.has(saved) ? saved : null,
            layouts: [],
          };
        } catch (e) {
          warnings.push(`Cannot read mod ${entry.name}: ${e.message ?? e}`);
          return null;
        }
      }),
  );
  const rows = manifests.filter(Boolean);
  const layouts = await fs.readdir(`${home}/layouts`);
  await Promise.all(
    layouts
      .filter((name) => name.endsWith(".json"))
      .map(async (name) => {
        try {
          const text = await readTextFile(`${home}/layouts/${name}`);
          if (text === null) throw new Error("file is missing");
          const used = references(JSON.parse(text));
          for (const row of rows) if (used.has(row.id)) row.layouts.push(name.slice(0, -5));
        } catch (e) {
          warnings.push(`Cannot read layout ${name}: ${e.message ?? e}`);
        }
      }),
  );
  for (const row of rows) row.layouts.sort();
  rows.sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
  return { rows, warnings };
}
