// Import the previous mod's folder definitions and explicit space assignments once.
export function migrate(old, spaces) {
  const tree = { version: 1, folders: {}, machines: {}, children: { root: [] } };
  for (const [machine, data] of Object.entries(old ?? {})) {
    const parent = machine ? `machine:${machine}` : "root";
    if (machine) {
      tree.children.root.push(parent);
      tree.children[parent] = [];
    }
    const ids = new Map();
    for (const folder of data.list ?? []) {
      const id = machine ? `${machine}/${folder.id}` : folder.id;
      ids.set(folder.id, id);
      tree.folders[id] = { ...folder, icon: "mods/personal-workspace-chrome/folder.svg" };
      tree.children[parent].push(`folder:${id}`);
      tree.children[`folder:${id}`] = [];
    }
    const assignments = data.of ?? {};
    const ordered = (spaces ?? [])
      .filter((s) => (s.machine ?? "") === machine)
      .map((s) => (machine ? s.id.slice(machine.length + 1) : s.id));
    for (const id of Object.keys(assignments)) if (!ordered.includes(id)) ordered.push(id);
    for (const id of ordered) {
      const folder = ids.get(assignments[id]);
      if (folder) tree.children[`folder:${folder}`].push(`space:${machine ? `${machine}/` : ""}${id}`);
    }
  }
  return tree;
}
