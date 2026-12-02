// Runs a terminal editor in its own tab, locally or on a remote machine, and closes that tab as
// soon as the editor exits. `hc run --rm` removes the terminal when it exits, so this works over
// SSH too, where the shell inside the tab cannot reach this app. An editor that fails to start or
// exits with an error waits for Enter, so its message stays readable.
import { exec, hc, panes, run } from "herdr";

const SCRIPT = `command -v "$1" >/dev/null 2>&1 || { printf '%s\\n' "$1 is not installed (or not on PATH). Install it or choose another editor."; printf 'Press enter to close.'; read -r _; exit 127; }
"$@"
code=$?
[ "$code" -eq 0 ] || { printf '\\n%s exited with status %s. Press enter to close.' "$1" "$code"; read -r _; }
exit "$code"`;

export function editorCommand(override, path) {
  const editor = typeof override === "string" && override.trim() ? override.trim() : "nvim";
  const name = editor.split(/[\\/]/).pop();
  return /^(n?vim?|vi|nano|micro|hx|helix|kak)$/.test(name)
    ? name === "hx" || name === "helix"
      ? [editor, `${path}:1`]
      : [editor, "+1", path]
    : [editor, path];
}

// `space` is a spaces() entry. Resolves once the terminal is running; the tab is then named and
// selected in the background.
export async function launchEditor(space, root, argv, name) {
  // The core labels a terminal with the space's id as its own machine knows it.
  const local = space.id.includes("/") ? space.id.slice(space.id.indexOf("/") + 1) : space.id;
  const args = ["run", "--json", "--bg", "--rm", "--no-parent", "--label", `herdr.space=${local}`];
  if (root) args.push("--cwd", root);
  if (space.machine) args.push("--on", space.machine);
  args.push("--", "sh", "-c", SCRIPT, "sh", ...argv);
  const result = await hc(args);
  if (result.code !== 0) throw new Error(result.stderr || result.stdout || "Cannot start the editor");
  const address = JSON.parse(result.stdout).address;
  // The window adopts the terminal a moment later; name and select its tab once it has.
  for (let tries = 0; tries < 20; tries++) {
    const pane = panes().find((p) => p.terminal === address);
    if (pane) {
      run("tab.rename", { id: pane.tab, name });
      run("tab.select", { id: pane.tab });
      return;
    }
    if (
      await exec("sleep", ["0.1"]).then(
        (r) => r.code !== 0,
        () => true,
      )
    )
      return;
  }
}
