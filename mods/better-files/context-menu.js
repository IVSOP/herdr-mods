import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { openOverlay, closeOverlay, props, theme, window, spaces, run, readTextFile, appHome } from "herdr";
import { exists } from "fs/promises";
import { reveal } from "./reveal.js";
import { openDefault } from "./open-default.js";
import { download } from "./download.js";
import { deletePath } from "./delete.js";
import { reviewInCrit, isMarkdown } from "./crit.js";
import { isPinned, setPinned } from "./bookmarks.js";

const ITEMS = [
  ["Copy path", "absolute", "copy"],
  ["Copy relative path", "relative", "copy"],
  ["Open terminal here", "terminal", "terminal"],
  ["Open folder in new space", "space", "folder-plus"],
  ["Reveal in file manager", "reveal", "folder"],
  ["Copy file contents", "contents", "file"],
  ["Open in default app", "open", "external-link"],
  ["Review in Crit", "crit", "comment"],
];

export async function openPathMenu(root, path, on, dir, spaceId) {
  const windows = !on && window()?.platform === "windows";
  const base = windows ? root.replaceAll("\\", "/") : root;
  const absolute = `${base.replace(/\/$/, "")}/${path}`;
  const parent = path.includes("/") ? `${base.replace(/\/$/, "")}/${path.slice(0, path.lastIndexOf("/"))}` : base;
  const space = spaceId ?? spaces().find((space) => space.active && (space.machine ?? null) === (on ?? null))?.id;
  const crit =
    !dir &&
    isMarkdown(path) &&
    (on || window()?.platform !== "windows") &&
    (await exists(`${appHome()}/mods/crit/launch.py`).catch(() => false));
  const count =
    (dir ? 4 : 2) + (on ? 0 : 1) + (dir ? 0 : 2) + 1 + (space ? 1 : 0) + 1 + (crit ? 1 : 0) + (dir && on ? 1 : 0);
  openOverlay({
    mod: "better-files",
    kind: "popup",
    at: "pointer",
    width: 250,
    height: count * 31 + 42,
    props: {
      pathMenu: {
        absolute: windows ? absolute.replaceAll("/", "\\") : absolute,
        relative: windows ? path.replaceAll("/", "\\") : path,
        parent: windows ? parent.replaceAll("/", "\\") : parent,
        dir,
        crit,
        machine: on ?? null,
        space,
        pinned: isPinned(space, absolute, on),
      },
    },
  });
}

export class PathMenu {
  init(cx) {
    this.at = -1;
    this.busy = false;
    this.confirming = false;
    this.error = null;
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  choose(index, cx) {
    if (this.busy) return;
    const { pathMenu: menu, overlay } = props(),
      action = this.items(menu)[index][1];
    if (action === "delete") {
      this.confirming = true;
      this.error = null;
      cx.notify();
      return;
    }
    if (
      action === "download" ||
      action === "crit" ||
      action === "open" ||
      action === "reveal" ||
      action === "contents"
    ) {
      this.busy = true;
      this.downloading = action === "download";
      this.error = null;
      cx.spawn(async (cx) => {
        try {
          if (action === "reveal") await reveal(menu);
          else if (action === "crit") await reviewInCrit(menu.absolute, menu.machine);
          else if (action === "open") await openDefault(menu.absolute, menu.machine);
          else if (action === "download") await openDefault(await download(menu.absolute, menu.machine, menu.dir));
          else {
            const text = await readTextFile(menu.absolute, { on: menu.machine });
            if (text === null) throw new Error("This file is no longer available");
            if (text.includes("\0")) throw new Error("Binary files cannot be copied as text");
            cx.write_to_clipboard(text);
          }
          closeOverlay(overlay);
        } catch (error) {
          this.error = String(error.message ?? error);
        } finally {
          this.busy = false;
          cx.notify();
        }
      });
      cx.notify();
      return;
    }
    if (action === "pin") setPinned(menu.space, menu.absolute, menu.machine, menu.dir, !menu.pinned);
    if (action === "absolute" || action === "relative") cx.write_to_clipboard(menu[action]);
    closeOverlay(overlay);
    if (action === "terminal" && menu.space)
      run("tab.new", { space: menu.space, folder: menu.absolute, name: "shell" });
    else if (action === "terminal" || action === "space")
      run("space.new", { folder: menu.absolute, machine: menu.machine });
  }

  remove(cx) {
    if (this.busy) return;
    const { pathMenu: menu, overlay } = props();
    this.busy = true;
    this.error = null;
    cx.spawn(async (cx) => {
      try {
        await deletePath(menu);
        if (menu.pinned) setPinned(menu.space, menu.absolute, menu.machine, menu.dir, false);
        closeOverlay(overlay);
      } catch (error) {
        this.error = String(error.message ?? error);
        this.confirming = false;
      } finally {
        this.busy = false;
        cx.notify();
      }
    });
    cx.notify();
  }

  confirmView(menu, t) {
    const name = menu.absolute.split(/[\\/]/).filter(Boolean).pop() ?? menu.absolute;
    const button = (id, label, danger, onClick) =>
      h_flex()
        .id(id)
        .h(28)
        .px(12)
        .items_center()
        .justify_center()
        .rounded(7)
        .text_size(12)
        .text_color(danger ? t.ansi1 : t.muted)
        .when(danger, (e) => e.bg(`${t.ansi1}1f`))
        .cursor_pointer()
        .hover((s) => s.bg(danger ? `${t.ansi1}38` : t.hover).text_color(danger ? t.ansi1 : t.foreground))
        .on_click(onClick)
        .child(label);
    return v_flex()
      .id("files-delete-confirm")
      .track_focus(this.handle)
      .w_full()
      .p(12)
      .gap(4)
      .bg(t.popover)
      .text_size(12.8)
      .on_key_down((event, cx) => {
        if (event.key === "enter") this.remove(cx);
        else if (event.key === "escape") {
          this.confirming = false;
          cx.notify();
        } else return;
        cx.stop_propagation();
      })
      .child(div().truncate().font_semibold().text_color(t.foreground).tooltip(menu.absolute).child(`Delete ${name}?`))
      .child(
        div()
          .text_size(11)
          .text_color(t.dim)
          .whitespace_normal()
          .child(menu.dir ? "The folder and its contents will be removed." : "This can't be undone."),
      )
      .child(
        h_flex()
          .pt(8)
          .gap(4)
          .justify_end()
          .child(
            button("files-delete-cancel", "Cancel", false, (_e, cx) => {
              this.confirming = false;
              cx.notify();
            }),
          )
          .child(
            button("files-delete-confirm-yes", this.busy ? "Deleting…" : "Delete", true, (_e, cx) => this.remove(cx)),
          ),
      )
      .when(Boolean(this.error), (el) =>
        el.child(div().pt(4).text_size(11).text_color(t.ansi1).whitespace_normal().child(this.error)),
      );
  }

  items(menu) {
    return [
      ...(menu.space ? [[menu.pinned ? "Unpin from this space" : "Pin to this space", "pin", "pin"]] : []),
      ...ITEMS.slice(0, 2),
      ...(!menu.dir ? [ITEMS[5]] : []),
      ...(menu.crit ? [ITEMS[7]] : []),
      ...(menu.machine ? [["Download and open locally", "download", "external-link"]] : []),
      ...(!menu.machine ? [...(!menu.dir ? [ITEMS[6]] : []), ITEMS[4]] : []),
      ...(menu.dir ? ITEMS.slice(2, 4) : []),
      ["Delete", "delete", "trash"],
    ];
  }

  render() {
    const t = theme();
    const items = this.items(props().pathMenu);
    if (this.confirming) return this.confirmView(props().pathMenu, t);
    return v_flex()
      .id("files-path-menu")
      .role("menu")
      .track_focus(this.handle)
      .w_full()
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .on_key_down((event, cx) => {
        if (event.key === "down") this.at = (this.at + 1) % items.length;
        else if (event.key === "up") this.at = this.at <= 0 ? items.length - 1 : this.at - 1;
        else if (event.key === "enter" && this.at >= 0) this.choose(this.at, cx);
        else if (event.key === "escape") closeOverlay(props().overlay);
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .children(
        items.map(([label, , icon], index) =>
          h_flex()
            .id(`files-path-action-${index}`)
            .role("menu_item")
            .accessibility_label(label)
            .h(31)
            .px(8)
            .gap(9)
            .rounded(7)
            .items_center()
            .text_color(label === "Delete" ? t.ansi1 : t.foreground)
            .cursor_pointer()
            .when(index === this.at, (el) => el.bg(t.hover))
            .hover((s) => s.bg(t.hover))
            .on_click((_event, cx) => this.choose(index, cx))
            .child(
              svg(`mods/better-files/ui/${icon}.svg`)
                .size(14)
                .flex_none()
                .text_color(label === "Delete" ? t.ansi1 : t.muted),
            )
            .child(div().flex_1().child(label)),
        ),
      )
      .when(this.busy || Boolean(this.error), (el) =>
        el.child(
          div()
            .px(8)
            .py(6)
            .truncate()
            .text_size(11)
            .text_color(this.error ? t.ansi1 : t.dim)
            .tooltip(this.error ?? "")
            .child(this.error ?? (this.downloading ? "Downloading…" : "Working…")),
        ),
      );
  }
}
