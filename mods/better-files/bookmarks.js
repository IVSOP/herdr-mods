import { shared, setShared, window } from "herdr";

const key = (space) => `better-files.bookmarks.${space}`;
const pathOn = (path, on) => (!on && window()?.platform === "windows" ? path.replaceAll("\\", "/") : path);

export function bookmarks(space) {
  if (!space) return [];
  const saved = shared(key(space));
  return Array.isArray(saved)
    ? saved.filter(
        (item) =>
          item &&
          typeof item.path === "string" &&
          typeof item.dir === "boolean" &&
          (item.on === null || typeof item.on === "string"),
      )
    : [];
}

export function isPinned(space, path, on) {
  return bookmarks(space).some((item) => item.path === pathOn(path, on) && item.on === (on ?? null));
}

export function setPinned(space, path, on, dir, pinned) {
  if (!space) return;
  path = pathOn(path, on);
  on = on ?? null;
  const next = bookmarks(space).filter((item) => item.path !== path || item.on !== on);
  if (pinned) next.push({ path, on, dir });
  setShared(key(space), next);
}
