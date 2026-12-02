import { exec, appHome, window } from "herdr";

const PYTHON = "python3";
const GIO = "gio";

export const isMarkdown = (path) => /\.(md|markdown|mdx)$/i.test(path);

// Starts (or reuses) a Crit review of one document through the Crit mod's launcher, then opens it.
export async function reviewInCrit(path, on = null) {
  if (!on && window()?.platform === "windows") throw new Error("Crit review is not available on Windows");
  const directory = path.slice(0, path.lastIndexOf("/")) || "/";
  const result = await exec(PYTHON, [
    `${appHome()}/mods/crit/launch.py`,
    "open-file",
    directory,
    on ?? "",
    `${appHome()}/data/crit`,
    path,
  ]);
  if (result.code !== 0) throw new Error(result.stderr.trim() || "Could not start Crit for this file");
  const { url } = JSON.parse(result.stdout);
  const opened =
    window()?.platform === "macos"
      ? await exec("open", [url])
      : await exec("sh", ["-c", 'exec "$1" open "$2" </dev/null >/dev/null 2>&1', "better-files-crit", GIO, url]);
  if (opened.code !== 0) throw new Error(`Open ${url} in your browser. ${opened.stderr.trim()}`);
}
