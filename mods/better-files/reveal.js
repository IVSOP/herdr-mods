import { exec, window } from "herdr";

export async function reveal(menu) {
  if (menu.machine) throw new Error("Reveal is only available for local files");
  const platform = window()?.platform;
  const result =
    platform === "macos"
      ? await exec("open", ["-R", menu.absolute])
      : platform === "windows"
        ? await exec("explorer.exe", [`/select,${menu.absolute}`])
        : // GUI descendants must not inherit Herdr's output pipes: exec waits for their EOF too.
          await exec("sh", [
            "-c",
            'exec gio open "$1" </dev/null >/dev/null 2>&1',
            "better-files-reveal",
            menu.relative ? menu.parent : menu.absolute,
          ]);
  if (result.code !== 0) throw new Error(result.stderr.trim() || "Cannot open the file manager");
}
