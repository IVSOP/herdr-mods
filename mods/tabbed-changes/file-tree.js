// Flatten expanded directories into the rows required by the virtual list.
export function fileTreeRows(section, collapsed) {
  const tree = { folders: new Map(), files: [] };
  for (const file of section.files) {
    const parts = file.path.split("/");
    const name = parts.pop();
    let node = tree;
    let path = "";
    for (const part of parts) {
      path = path ? `${path}/${part}` : part;
      if (!node.folders.has(part)) {
        node.folders.set(part, { name: part, path, folders: new Map(), files: [] });
      }
      node = node.folders.get(part);
    }
    node.files.push({ file, name });
  }

  const rows = [];
  const byName = (a, b) => a.name.localeCompare(b.name);
  function appendRows(node, depth) {
    for (const folder of [...node.folders.values()].sort(byName)) {
      const key = `folder:${section.id}:${folder.path}`;
      rows.push({ folder: folder.path, name: folder.name, key, depth });
      if (!collapsed[key]) appendRows(folder, depth + 1);
    }
    for (const { file, name } of node.files.sort(byName)) {
      rows.push({ file, name, key: `file:${file.group}:${file.path}`, depth });
    }
  }
  appendRows(tree, 0);
  return rows;
}
