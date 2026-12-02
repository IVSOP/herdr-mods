// Adapted from amster93/herdr-file-icons (Apache-2.0), commit 48095c8.
// Changed asset paths for Better Files and excluded inherited lookup properties.
import ICONS from "./icons.js";

const bare = (name) => name.replace(/^__(.+)__$/, "$1").replace(/^[._-]/, "");
const opened = (id) => (id.endsWith("_light") ? `${id.slice(0, -6)}-open_light` : `${id}-open`);
function lookup(table, key, dark) {
  if (!dark && Object.hasOwn(ICONS.light[table], key)) return ICONS.light[table][key];
  return Object.hasOwn(ICONS[table], key) ? ICONS[table][key] : undefined;
}

export function fileIcon(path, dir, open, dark) {
  const parts = path.toLowerCase().split("/"),
    name = parts[parts.length - 1];
  const table = dir ? "folderNames" : "fileNames",
    find = (key) => lookup(table, key, dark) ?? (dir ? lookup(table, bare(key), dark) : undefined);
  let id;
  // Path rules beat names, and names beat the longest matching extension.
  for (let i = 0; !id && i < parts.length - 1; i++) id = find(parts.slice(i).join("/"));
  if (dir) {
    id ??= find(name) ?? ICONS.folder;
    id = open ? opened(id) : id;
  } else {
    id ??= lookup(table, name, dark);
    for (let dot = name.indexOf("."); !id && dot !== -1; dot = name.indexOf(".", dot + 1))
      id = lookup("fileExtensions", name.slice(dot + 1), dark);
    id ??= ICONS.file;
  }
  return `mods/better-files/file-icons/${id}.svg`;
}
