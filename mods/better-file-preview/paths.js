// Adapted from linziyanleo/herdr-mods Preview Plus, revision 089d87d (see LICENSE.txt).
const EXTERNAL = new Set(["pdf", "png", "jpg", "jpeg", "webp", "svg", "gif", "bmp"]);

export function normalize(path) {
  const windows = /^[a-z]:[\\/]|^\\\\/i.test(path);
  const source = windows ? path.replaceAll("\\", "/") : path;
  const prefix = source.startsWith("//")
    ? "//"
    : source.startsWith("/")
      ? "/"
      : /^[a-z]:\//i.test(source)
        ? source.slice(0, 3)
        : "";
  const parts = [];
  for (const part of source.slice(prefix.length).split("/")) {
    if (!part || part === ".") continue;
    if (part === ".." && parts.length && parts.at(-1) !== "..") parts.pop();
    else if (part !== ".." || !prefix) parts.push(part);
  }
  return prefix + parts.join("/") || ".";
}

export const absolute = (path) => /^(?:\/|[a-z]:[\\/]|\\\\)/i.test(path);
export const basename = (path) => normalize(path).split("/").pop() || path;
export function dirname(path) {
  const value = normalize(path),
    index = value.lastIndexOf("/");
  return index === 0
    ? "/"
    : index === 2 && value[1] === ":"
      ? value.slice(0, 3)
      : index < 0
        ? "."
        : value.slice(0, index);
}
export const extension = (path) => basename(path).split(".").pop().toLowerCase();
export const kind = (path) =>
  EXTERNAL.has(extension(path)) ? "external" : ["md", "markdown"].includes(extension(path)) ? "markdown" : "text";
