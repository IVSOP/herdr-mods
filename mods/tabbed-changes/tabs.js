// Opening files in a terminal-editor (Neovim) tab.
import { spaces, shared } from "herdr";
import { basename, editorArgv } from "./git.js";
import { launchEditor } from "./open-editor.js";

export const MOD = "tabbed-changes";
export const EDITOR_KEY = "tabbed-changes.editor"; // shared override, e.g. "nvim", "/opt/homebrew/bin/hx"

export const activeSpace = () => spaces().find((s) => s.active);
// The terminal editor: the shared override, else Neovim (it brings its own LSP).
const editorName = () => {
  const forced = shared(EDITOR_KEY);
  return typeof forced === "string" && forced.trim() ? forced.trim() : "nvim";
};

// Opens `path` (absolute) at `line` in a new tab running the editor. No install check up front:
// if the editor is missing the tab prints why and exits non-zero, which Herdr shows as an error toast.
export function openInEditor(_cx, source, path, line) {
  const space = activeSpace();
  if (!space) return;
  const editor = editorName(),
    argv = editorArgv(editor, path, line);
  launchEditor(space, source.root, argv, basename(path)).catch(() => {});
  return true;
}
