import * as fs from "fs/promises";
import { Buffer } from "buffer";
import { randomUUID } from "crypto";
import { appHome, home, hc, exec, window } from "herdr";

// Packs a folder into a temporary .tar.gz on its machine and prints the archive's path. A linked
// folder is resolved first, so the archive holds its contents instead of the link.
const ARCHIVE = `real=$(cd -P -- "$1" && pwd -P) || exit 1
[ "$real" != / ] || { echo "Cannot download this folder" >&2; exit 1; }
tmp=$(mktemp "\${TMPDIR:-/tmp}/better-files.XXXXXXXX") || exit 1
trap 'rm -f "$tmp"' EXIT
trap 'exit 1' HUP INT TERM
parent=\${real%/*}
tar -czf "$tmp" -C "\${parent:-/}" -- "\${real##*/}" || exit 1
trap - EXIT
printf %s "$tmp"`;

const quote = (value) => "'" + value.replaceAll("'", "''") + "'";

// Mods may only write under the app's folder, so a command does every write to ~/Downloads.
async function write(unix, powershell, ...paths) {
  const result =
    window()?.platform === "windows"
      ? await exec("powershell", ["-NoProfile", "-Command", `$ErrorActionPreference='Stop'; ${powershell}`])
      : await exec("sh", ["-c", unix, "better-files-download", ...paths]);
  if (result.code !== 0) throw new Error(result.stderr.trim() || "Cannot save the download in ~/Downloads");
}

// `name`, or `name (1)`, `name (2)`… so a download never replaces an existing file.
async function freePath(folder, name) {
  const [, stem, extension] = /^(.+?)((?:\.tar)?\.[^.]+)$/.exec(name) ?? [null, name, ""];
  let path = `${folder}/${name}`;
  for (let n = 1; await fs.exists(path); n++) path = `${folder}/${stem} (${n})${extension}`;
  return path;
}

// Base64 makes a 4 MiB piece about 5.3 MiB, which stays below Herdr's 8 MiB output limit.
const PIECE = 4 * 1048576;

async function copy(path, machine, part, chunk) {
  for (let block = 0; ; block++) {
    // One piece per command, without buffering the whole file.
    const response = await hc([
      "exec",
      "--json",
      "--on",
      machine,
      "--",
      "sh",
      "-c",
      'test -f "$1" && dd if="$1" bs="$3" skip="$2" count=1',
      "better-files-download",
      path,
      String(block),
      String(PIECE),
    ]);
    if (response.code !== 0) throw new Error(response.stderr.trim() || "Cannot download this file");
    const result = JSON.parse(response.stdout);
    if (result.error || result.code !== 0 || result.timed_out || result.truncated)
      throw new Error(result.error?.message || "Remote file read failed or was interrupted");
    const bytes = Buffer.from(result.stdout, "base64");
    if (bytes.length > PIECE) throw new Error("Invalid remote file response");
    if (!bytes.length) break;
    await fs.writeFile(chunk, bytes);
    await write(
      'cat "$1" >> "$2"',
      `$f=[IO.File]::Open(${quote(part)},[IO.FileMode]::Append); try { $b=[IO.File]::ReadAllBytes(${quote(chunk)}); $f.Write($b,0,$b.Length) } finally { $f.Dispose() }`,
      chunk,
      part,
    );
    if (bytes.length < PIECE) break;
  }
}

// Saves a file, or a folder as a .tar.gz, from a machine into ~/Downloads and returns where it went.
export async function download(path, machine, dir = false) {
  if (
    typeof path !== "string" ||
    typeof machine !== "string" ||
    !machine ||
    !path.startsWith("/") ||
    path.includes("\0")
  )
    throw new Error("Invalid remote path");
  let name = path.split("/").pop();
  if (!name || name === "." || name === "..") throw new Error("Invalid remote path");
  if (window()?.platform === "windows")
    // biome-ignore lint/suspicious/noControlCharactersInRegex: Windows filenames cannot contain control characters.
    name = "download-" + name.replace(/[<>:"\\|?*\x00-\x1f]/g, "_").replace(/[ .]+$/g, "_");
  if (dir) name += ".tar.gz";
  const downloads = `${home()}/Downloads`,
    staging = `${appHome()}/data/better-files/downloads`,
    id = randomUUID(),
    chunk = `${staging}/${id}.chunk`,
    part = `${downloads}/.better-files-${id}.part`;
  let archive = null;
  try {
    if (dir) {
      const packed = await exec("sh", ["-c", ARCHIVE, "better-files-archive", path], {
        on: machine,
        timeout: 600000,
      });
      if (packed.code !== 0) throw new Error(packed.stderr.trim() || "Cannot archive this folder");
      archive = packed.stdout;
      if (!archive.startsWith("/")) throw new Error("Invalid remote archive response");
    }
    await fs.mkdir(staging, { recursive: true });
    await write(
      'mkdir -p "$1" && : > "$2"',
      `$null=New-Item -ItemType Directory -Force -Path ${quote(downloads)}; [IO.File]::Create(${quote(part)}).Dispose()`,
      downloads,
      part,
    );
    await copy(archive ?? path, machine, part, chunk);
    const local = await freePath(downloads, name);
    await write(
      'mv -n "$1" "$2" && test ! -e "$1"',
      `Move-Item -LiteralPath ${quote(part)} -Destination ${quote(local)}`,
      part,
      local,
    );
    return local;
  } finally {
    // After a successful move the partial file is already gone.
    await write(
      'rm -f "$1"',
      `Remove-Item -Force -ErrorAction SilentlyContinue -LiteralPath ${quote(part)}`,
      part,
    ).catch(() => {});
    await fs.unlink(chunk).catch(() => {});
    if (archive?.startsWith("/")) await exec("rm", ["-f", "--", archive], { on: machine }).catch(() => {});
  }
}
