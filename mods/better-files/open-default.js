import { exec, window } from "herdr";

export async function openDefault(path, on = null) {
  if (on) throw new Error("Open in default app is only available for local files");
  const platform = window()?.platform;
  const result =
    platform === "macos"
      ? await exec("open", [path])
      : platform === "windows"
        ? await exec("explorer.exe", [path])
        : // GUI descendants must not hold Herdr's captured output pipes open.
          await exec("sh", ["-c", 'exec gio open "$1" </dev/null >/dev/null 2>&1', "better-file-preview-open", path]);
  if (result.code !== 0) throw new Error(result.stderr.trim() || "Cannot open this file in its default app");
}
