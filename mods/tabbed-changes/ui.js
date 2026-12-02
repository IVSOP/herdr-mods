import { div, svg, image } from "gpui-kit";
import { settings } from "herdr";
import { fileIcon as fileIconPath } from "./file-icon.js";

export const DIR = "mods/tabbed-changes/icons";
export const icon = (name, size = 14) => svg(`${DIR}/${name}.svg`).size(size).flex_none();

// A square icon button. Presses never reach the row under it.
export function iconButton(id, name, t, onClick, { color, active, size = 24, title } = {}) {
  return div()
    .id(id)
    .w(size)
    .h(size)
    .flex_none()
    .flex()
    .items_center()
    .justify_center()
    .rounded(6)
    .cursor_pointer()
    .role("button")
    .tab_stop(true)
    .text_color(active ? t.accent : (color ?? t.muted))
    .when(active, (e) => e.bg(t.selected))
    .hover((s) => s.bg(t.hover).text_color(active ? t.accent : t.foreground))
    .focus((s) => s.bg(t.selected).text_color(t.foreground))
    .when(Boolean(title), (e) => e.tooltip(title).accessibility_label(title))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => {
      cx.stop_propagation();
      onClick(cx);
    })
    .on_key_down((e, cx) => {
      if (e.key === "enter" || e.key === "space") {
        cx.stop_propagation();
        onClick(cx);
      }
    })
    .child(icon(name));
}

// An icon with a label, for a tab's header bar.
// The file-type icon for a path (Material Icon Theme subset), in colour.
export const fileIcon = (path, size = 16, folder = false, open = false) =>
  image(fileIconPath(path, folder, open, Boolean(settings().dark)))
    .size(size)
    .flex_none();
