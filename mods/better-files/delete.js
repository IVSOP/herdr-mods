import { exec, window } from "herdr";

// Deletes a file, or a folder with everything in it, here or on a machine. Refuses anything
// that is not a deeper-than-top-level absolute path, so a bad row can never remove "/" or "~".
export async function deletePath(menu) {
  const path = menu.absolute;
  if (
    typeof path !== "string" ||
    path.includes("\0") ||
    !path.startsWith("/") ||
    path.split("/").filter(Boolean).length < 2
  )
    throw new Error("Refusing to delete this path");
  if (!menu.machine && window()?.platform === "windows") throw new Error("Delete is not supported on Windows yet");
  const result = await exec("rm", [...(menu.dir ? ["-r"] : []), "-f", "--", path], { on: menu.machine ?? undefined });
  if (result.code !== 0) throw new Error(result.stderr.trim() || "Could not delete this path");
}
