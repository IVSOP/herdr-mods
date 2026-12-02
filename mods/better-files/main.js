import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, Button, HoverCard, v_virtual_list, VirtualListScrollHandle, Scrollbar } from "gpui-base";
import { spaces, panes, focused, exec, watchFolder, theme, settings, window, props, openOverlay, shared } from "herdr";
import { PathMenu, openPathMenu } from "./context-menu.js";
import { fileIcon } from "./file-icon.js";
import { bookmarks, setPinned } from "./bookmarks.js";
import { editorCommand, launchEditor } from "./open-editor.js";

function location() {
  const space = spaces().find((s) => s.active),
    f = focused();
  const pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null;
  const on =
    f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : (space?.machine ?? null);
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on, space: space?.id };
}
const PER_FOLDER = 500,
  TOTAL = 5000;

async function directory(path, on, limit = PER_FOLDER) {
  if (!on && window()?.platform === "windows") {
    const r = await exec("powershell", [
      "-NoProfile",
      "-Command",
      "& { param($p, $limit) @(Get-ChildItem -LiteralPath $p -Force -ErrorAction Stop | Where-Object Name -ne '.git' | Select-Object -First ($limit+1) | ForEach-Object { @{ name=$_.Name; dir=[bool]$_.PSIsContainer; link=[bool]($_.Attributes -band [IO.FileAttributes]::ReparsePoint) } }) | ConvertTo-Json -Compress } '" +
        path.replaceAll("'", "''") +
        "' " +
        limit,
    ]);
    if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
    const result = JSON.parse(r.stdout || "[]");
    return Array.isArray(result) ? result : [result];
  }
  const script =
    'n=0; for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*/}; [ "$name" = .git ] && continue; if [ -d "$p" ]; then kind=d; else kind=f; fi; [ -L "$p" ] && kind=${kind}l; printf "%s\\0%s\\0" "$kind" "$name"; n=$((n+1)); [ "$n" -gt "$2" ] && break; done; test -d "$1"';
  const r = await exec("sh", ["-c", script, "files", path, String(limit)], { on });
  if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
  const fields = r.stdout.split("\0"),
    out = [];
  for (let i = 0; i + 1 < fields.length; i += 2)
    out.push({ name: fields[i + 1], dir: fields[i][0] === "d", link: fields[i].endsWith("l") });
  return out;
}

export default class Files extends View {
  location() {
    const current = location();
    if (this.browse?.from !== JSON.stringify(current)) this.browse = null;
    return this.browse ? { ...current, cwd: this.browse.root } : current;
  }

  key() {
    return JSON.stringify(this.location());
  }

  init(_props, cx) {
    if (props()?.pathMenu) {
      this.menu = new PathMenu();
      this.menu.init(cx);
      return;
    }
    this.handle = cx.focus_handle();
    this.scroll = VirtualListScrollHandle.new();
    this.selected = null;
    this.actionRows = [];
    this.actionSlots = [];
    const files = this;
    this.FileAction = class extends View {
      init(p) {
        this.slot = p.slot;
        this.hovered = false;
      }
      currentFile() {
        const row = files.actionSlots[this.slot];
        return row && !row.dir && files.current(row.context) && files.rows().some((r) => r.path === row.path && !r.dir)
          ? row
          : null;
      }
      render() {
        const entry = files.actionSlots[this.slot],
          t = theme();
        return div()
          .id(`file-action-row-${this.slot}`)
          .absolute()
          .inset_0()
          .on_hover((on, cx) => {
            this.hovered = on;
            cx.notify();
          })
          .when(this.hovered && Boolean(entry) && !entry.dir, (el) =>
            el.child(
              div()
                .id(`file-editor-${this.slot}`)
                .absolute()
                .right(files.marks[entry.absolute] ? 29 : 8)
                .top(2)
                .size(24)
                .flex()
                .items_center()
                .justify_center()
                .rounded(6)
                .text_color(t.muted)
                .cursor_pointer()
                .role("button")
                .hover((s) => s.bg(t.hover).text_color(t.foreground))
                .tooltip("Open in Neovim")
                .accessibility_label("Open in Neovim")
                .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
                .on_click((_event, cx) => {
                  cx.stop_propagation();
                  const row = this.currentFile();
                  if (!row) return;
                  const space = spaces().find((s) => s.id === row.context.space);
                  if (!space) return;
                  launchEditor(
                    space,
                    row.context.cwd,
                    editorCommand(shared("tabbed-changes.editor"), row.absolute),
                    row.absolute.split(/[\\/]/).pop(),
                  ).catch(() => {});
                })
                .child(svg("mods/better-files/ui/neovim.svg").size(14)),
            ),
          );
      }
    };
    this.saved = new Map();
    this.entries = new Map();
    this.truncated = new Set();
    this.folders = new Set();
    this.pending = new Map();
    this.marks = {};
    this.changedFolders = new Set();
    this.refresh(cx);
    cx.timer.every(10000, (cx) => this.refresh(cx));
  }

  watch(root, cx) {
    if (this.on || this.watched === root) return;
    this.watched = root;
    const context = this.context;
    cx.spawn(async (cx) => {
      try {
        while (this.context === context) {
          await watchFolder(root);
          if (this.current(context)) this.refresh(cx);
        }
      } catch {
        if (this.context === context) this.watched = null;
      }
    });
  }

  current(context) {
    return this.context === context && this.key() === context.key;
  }

  expanded(path) {
    return [...this.folders].some((folder) => folder === path || folder.startsWith(path + "/"));
  }

  async loadFolder(path, context, depth = 0, seen = null, cx) {
    if (!this.current(context) || depth > 40) return;
    const pending = this.pending.get(path);
    seen?.add(path);
    let used = [...this.entries.entries()].filter(([p]) => p !== path).reduce((n, [, e]) => n + e.length, 0);
    if (seen && used >= TOTAL) {
      for (const cached of this.entries.keys())
        if (!seen.has(cached)) {
          this.entries.delete(cached);
          this.truncated.delete(cached);
        }
      used = [...this.entries.entries()].filter(([p]) => p !== path).reduce((n, [, e]) => n + e.length, 0);
    }
    if (used >= TOTAL) {
      this.limited = true;
      return;
    }
    const { on, cwd: root } = context;
    const probe = path && !this.expanded(path),
      limit = probe ? 1 : PER_FOLDER;
    if (context.reading < 4) context.reading++;
    else await new Promise((resolve) => (probe ? context.waiters.push(resolve) : context.waiters.unshift(resolve)));
    let entries;
    try {
      if (!this.current(context) || (probe && this.expanded(path))) return;
      entries = await directory(path ? `${root}/${path}` : root, on, limit);
    } finally {
      const next = context.waiters.shift();
      if (next) next();
      else context.reading--;
    }
    if (!this.current(context) || (probe && this.expanded(path))) return;
    used = [...this.entries.entries()].filter(([p]) => p !== path).reduce((n, [, e]) => n + e.length, 0);
    if (seen && used + Math.min(entries.length, limit) > TOTAL) {
      for (const cached of this.entries.keys())
        if (!seen.has(cached)) {
          this.entries.delete(cached);
          this.truncated.delete(cached);
        }
      used = [...this.entries.entries()].filter(([p]) => p !== path).reduce((n, [, e]) => n + e.length, 0);
    }
    // A two-entry probe identifies a branch; it is not a displayable folder listing.
    const listed =
      probe && entries.length > 1
        ? []
        : entries
            .slice(0, Math.max(0, Math.min(limit, TOTAL - used)))
            .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
    this.entries.set(path, listed);
    this.truncated.delete(path);
    if (entries.length > listed.length) {
      this.truncated.add(path);
      if (!probe || used + Math.min(entries.length, limit) > TOTAL) this.limited = true;
    }
    if (!probe && this.pending.get(path) === pending) this.pending.delete(path);
    cx?.notify();
    if (path && depth < 40 && entries.length === 1 && entries[0].dir && this.folders.delete(path))
      this.folders.add(`${path}/${entries[0].name}`);
    if (path && !this.expanded(path) && !(entries.length === 1 && entries[0].dir)) return;
    await Promise.all(
      listed
        .filter((entry) => entry.dir)
        .map(async (entry) => {
          try {
            await this.loadFolder(path ? `${path}/${entry.name}` : entry.name, context, depth + 1, seen, cx);
          } catch (e) {
            if (this.current(context)) this.error = String(e);
          }
        }),
    );
  }

  refresh(cx) {
    const { cwd, on, space } = this.location(),
      next = this.key();
    if (next !== this.context?.key) {
      if (this.context) this.saved.set(this.context.key, { folders: this.folders, selected: this.selected });
      const saved = this.saved.get(next);
      this.context = { key: next, cwd, on, space, reading: 0, waiters: [] };
      this.root = cwd;
      this.on = on;
      this.entries = new Map();
      this.truncated = new Set();
      this.folders = new Set(saved?.folders);
      this.selected = saved?.selected ?? null;
      this.pending = new Map();
      this.marks = {};
      this.changedFolders = new Set();
      this.watched = null;
      this.error = null;
      this.limited = false;
      this.loading = false;
    }
    if (!cwd || this.loading) return;
    const context = this.context;
    const loading = { slow: false };
    this.loading = loading;
    cx.timer.after(300, (cx) => {
      if (this.current(context) && this.loading === loading && !this.entries.has("")) {
        loading.slow = true;
        cx.notify();
      }
    });
    this.limited = false;
    this.error = null;
    cx.spawn(async (cx) => {
      try {
        const seen = new Set(),
          expanded = [...this.folders];
        await this.loadFolder("", context, 0, seen, cx);
        if (!this.current(context)) return;
        // A user expansion during refresh may have loaded children outside this scan.
        if (expanded.length === this.folders.size && expanded.every((path) => this.folders.has(path))) {
          for (const path of this.entries.keys())
            if (!seen.has(path)) {
              this.entries.delete(path);
              this.truncated.delete(path);
            }
        }
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on }).catch(() => null);
        const marks = {},
          changedFolders = new Set();
        if (top?.code === 0) {
          // Writes nothing under .git (index lock, fsmonitor cookie): the folder watch would refresh again.
          const status = await exec(
            "git",
            [
              "--no-optional-locks",
              "-c",
              "core.fsmonitor=false",
              "status",
              "--porcelain=v1",
              "-z",
              "--no-renames",
              "--untracked-files=normal",
            ],
            { cwd, on },
          ).catch(() => null);
          if (status?.code === 0)
            for (const entry of status.stdout.split("\0").filter(Boolean).slice(0, TOTAL)) {
              const xy = entry.slice(0, 2),
                path = `${top.stdout.trim()}/${entry.slice(3)}`;
              marks[path] =
                xy === "??" || xy.includes("A") ? "A" : xy.includes("U") ? "U" : xy.includes("D") ? "D" : "M";
              for (let slash = path.indexOf("/"); slash >= 0; slash = path.indexOf("/", slash + 1))
                changedFolders.add(path.slice(0, slash));
            }
        }
        if (!this.current(context)) return;
        this.marks = marks;
        this.changedFolders = changedFolders;
        this.watch(cwd, cx);
      } catch (e) {
        if (this.current(context)) this.error = String(e);
      } finally {
        if (this.context === context) this.loading = false;
        cx.notify();
      }
    });
  }

  toggle(path, cx) {
    if (this.expanded(path)) {
      for (const folder of [...this.folders])
        if (folder === path || folder.startsWith(path + "/")) {
          this.folders.delete(folder);
        }
    } else {
      this.folders.add(path);
      if (!this.pending.has(path)) {
        const context = this.context;
        const pending = { slow: false };
        this.pending.set(path, pending);
        cx.timer.after(300, (cx) => {
          if (this.current(context) && this.pending.get(path) === pending && this.expanded(path)) {
            pending.slow = true;
            cx.notify();
          }
        });
        cx.spawn(async (cx) => {
          try {
            await this.loadFolder(path, context, path.split("/").length, null, cx);
          } catch (e) {
            if (this.current(context)) this.error = String(e);
          } finally {
            if (this.context === context && this.pending.get(path) === pending) this.pending.delete(path);
            cx.notify();
          }
        });
      }
    }
    cx.notify();
  }

  collapseAll(cx) {
    this.folders.clear();
    cx.notify();
  }

  close() {
    for (const row of this.actionRows ?? []) row.release();
  }

  fullPreview(file) {
    if (!this.root || !file) return;
    const root = !this.on && window()?.platform === "windows" ? this.root.replaceAll("\\", "/") : this.root;
    openOverlay({
      mod: "better-file-preview",
      kind: "dialog",
      width: 0.85,
      height: 0.85,
      props: {
        path: `${root.replace(/\/$/, "")}/${file}`,
        on: this.on ?? null,
        space: this.context?.space,
        root,
      },
    });
  }

  openBookmark(bookmark, cx) {
    if (bookmark.on !== (this.on ?? null)) return;
    const slash = bookmark.path.lastIndexOf("/"),
      parent = bookmark.path.slice(0, slash) || "/";
    const root = bookmark.dir ? bookmark.path : /^[A-Za-z]:$/.test(parent) ? parent + "/" : parent;
    this.browse = { from: JSON.stringify(location()), root };
    this.refresh(cx);
    if (!bookmark.dir) this.fullPreview(bookmark.path.slice(slash + 1));
    cx.notify();
  }

  pinnedRows(pins, t) {
    const space = this.context.space;
    return v_flex()
      .flex_none()
      .px(6)
      .pb(6)
      .border_b(1)
      .border_color(t.border)
      .child(div().px(8).py(6).text_size(11).font_semibold().text_color(t.dim).child("Pinned"))
      .child(
        v_flex()
          .id("files-pins")
          .max_h(168)
          .overflow_y_scrollbar()
          .children(
            pins.map((pin, index) => {
              const slash = pin.path.lastIndexOf("/"),
                name = pin.path.slice(slash + 1) || pin.path;
              return h_flex()
                .items_center()
                .gap(3)
                .child(
                  Button.new(`files-pin-${index}`)
                    .h(28)
                    .flex_1()
                    .min_w(0)
                    .px(8)
                    .gap(7)
                    .flex()
                    .items_center()
                    .rounded(7)
                    .text_color(t.foreground)
                    .cursor_pointer()
                    .hover((s) => s.bg(t.hover))
                    .accessibility_label(`Open pinned ${pin.dir ? "folder" : "file"} ${pin.path}`)
                    .on_click((_event, cx) => this.openBookmark(pin, cx))
                    .on_mouse_down("right", (_event, cx) => {
                      cx.stop_propagation();
                      openPathMenu(pin.path.slice(0, slash + 1), pin.path.slice(slash + 1), pin.on, pin.dir, space);
                    })
                    .child(
                      image(fileIcon(pin.path, pin.dir, false, Boolean(settings().dark)))
                        .size(16)
                        .flex_none(),
                    )
                    .child(div().flex_1().min_w(0).truncate().tooltip(pin.path).child(name)),
                )
                .child(
                  HoverCard.new(`files-unpin-tooltip-${index}`)
                    .open_delay(500)
                    .close_delay(0)
                    .trigger(
                      Button.new(`files-unpin-${index}`)
                        .size(24)
                        .flex_none()
                        .flex()
                        .items_center()
                        .justify_center()
                        .rounded(5)
                        .text_color(t.dim)
                        .cursor_pointer()
                        .hover((s) => s.bg(t.hover).text_color(t.accent))
                        .accessibility_label(`Unpin ${pin.path}`)
                        .on_click((_event, cx) => {
                          cx.stop_propagation();
                          setPinned(space, pin.path, pin.on, pin.dir, false);
                        })
                        .child(svg("mods/better-files/ui/close.svg").size(12)),
                    )
                    .content(
                      div()
                        .role("tooltip")
                        .px(8)
                        .py(4)
                        .rounded(5)
                        .bg(t.surface)
                        .border_1()
                        .border_color(t.border)
                        .text_size(12)
                        .text_color(t.foreground)
                        .child("Unpin from this space"),
                    ),
                );
            }),
          ),
      );
  }

  rows(prefix = "", depth = 0, out = []) {
    if (out.length >= TOTAL || depth > 40) return out;
    for (const entry of this.entries.get(prefix) ?? []) {
      if (out.length >= TOTAL) break;
      let path = prefix ? `${prefix}/${entry.name}` : entry.name,
        name = entry.name,
        link = Boolean(entry.link);
      if (entry.dir)
        while (path.split("/").length < 40 && !this.truncated.has(path)) {
          const children = this.entries.get(path);
          if (children?.length !== 1 || !children[0].dir) break;
          path += `/${children[0].name}`;
          name += `/${children[0].name}`;
          link = Boolean(children[0].link);
        }
      const open = this.expanded(path);
      out.push({ path, name, dir: entry.dir, link, open, depth, parent: prefix });
      if (entry.dir && open) this.rows(path, depth + 1, out);
    }
    return out;
  }

  selectedIndex(rows) {
    let index = rows.findIndex((row) => row.path === this.selected);
    if (index < 0 && this.selected && rows.length) {
      index = rows.findIndex((row) => row.dir && row.path.startsWith(this.selected + "/"));
      if (index < 0) index = rows.findLastIndex((row) => row.dir && this.selected.startsWith(row.path + "/"));
      if (index < 0) index = 0;
      this.selected = rows[index].path;
    }
    return index;
  }

  select(path, cx) {
    this.selected = path;
    this.handle.focus();
    cx.notify();
  }

  activate(path, cx) {
    const row = this.rows().find((row) => row.path === path);
    if (!row) return;
    this.select(path, cx);
    if (row.dir) this.toggle(path, cx);
    else this.fullPreview(path);
  }

  navigate(event, cx) {
    if (event.modifiers?.control || event.modifiers?.alt || event.modifiers?.platform) return;
    const rows = this.rows();
    if (!rows.length) return;
    const index = this.selectedIndex(rows),
      row = rows[Math.max(0, index)];
    if (event.key === "down") this.select(rows[Math.min(index + 1, rows.length - 1)].path, cx);
    else if (event.key === "up") this.select(rows[index < 0 ? rows.length - 1 : Math.max(0, index - 1)].path, cx);
    else if (event.key === "right") {
      this.select(row.path, cx);
      if (row.dir && !row.open) this.toggle(row.path, cx);
      else if (row.dir && rows[index + 1]?.parent === row.path) this.select(rows[index + 1].path, cx);
    } else if (event.key === "left") {
      this.select(row.path, cx);
      if (row.dir && row.open) this.toggle(row.path, cx);
      else if (row.parent) this.select(row.parent, cx);
    } else if (event.key === "enter") this.activate(row.path, cx);
    else return;
    const selected = this.selectedIndex(this.rows());
    if (selected >= 0) this.scroll.scroll_to_item(selected, "center");
    cx.stop_propagation();
    cx.notify();
  }

  resizeActions(height, cx) {
    const count = Math.ceil(height / (28 * (settings().zoom ?? 1))) + 8;
    if (count <= this.actionRows.length) return;
    while (this.actionRows.length < count)
      this.actionRows.push(cx.new(this.FileAction, { slot: this.actionRows.length }));
    cx.notify();
  }

  row(row, t, action) {
    const { path, name, dir, link, open, depth } = row,
      selected = path === this.selected;
    const root = !this.on && window()?.platform === "windows" ? this.root.replaceAll("\\", "/") : this.root;
    const absolute = `${root.replace(/\/$/, "")}/${path}`,
      mark = this.marks[absolute],
      changed = dir && this.changedFolders.has(absolute),
      loading = dir && open && Boolean(this.pending.get(path)?.slow);
    return h_flex()
      .id(`file-${path}`)
      .relative()
      .role("tree_item")
      .accessibility_label(loading ? `${name}, loading` : changed ? `${name}, contains changes` : name)
      .aria_selected(selected)
      .when(selected, (el) => el.aria_active_descendant().bg(t.selected))
      .h(28)
      .flex_none()
      .pl(8 + depth * 18)
      .pr(8)
      .gap(7)
      .items_center()
      .rounded(7)
      .cursor_pointer()
      .hover((s) => s.bg(selected ? t.selected : t.hover))
      .child(
        dir
          ? svg(`mods/better-files/ui/chevron-${open ? "down" : "right"}.svg`)
              .size(12)
              .flex_none()
              .text_color(t.dim)
              .when(loading, (el) => el.spin(900))
          : div().w(12).flex_none(),
      )
      .child(
        image(fileIcon(path, dir, open, Boolean(settings().dark)))
          .size(16)
          .flex_none(),
      )
      .child(div().flex_1().min_w(0).truncate().child(name))
      .when(Boolean(link), (el) =>
        el.child(svg("mods/better-files/ui/link.svg").size(12).flex_none().text_color(t.dim)),
      )
      .when(changed, (el) => el.child(div().size(6).flex_none().rounded_full().bg(t.blocked)))
      .when(!dir, (el) => el.child(div().w(24).flex_none()))
      .when(!dir && Boolean(mark), (el) =>
        el.child(
          div()
            .w(14)
            .flex_none()
            .text_right()
            .text_size(11)
            .text_color(mark === "A" ? t.ansi2 : mark === "D" || mark === "U" ? t.ansi1 : t.blocked)
            .child(mark),
        ),
      )
      .when(Boolean(action), (el) => el.child(action));
  }

  render(cx) {
    if (this.menu) return this.menu.render(cx);
    const panelFocus = shared("custom-tabs.focus");
    if (
      !props()?.overlay &&
      panelFocus?.id === "files" &&
      panelFocus.token !== this.lastPanelFocus &&
      Date.now() - panelFocus.at < 2000
    ) {
      this.lastPanelFocus = panelFocus.token;
      // Herdr may hand the keyboard back to the previous holder a moment after the switch.
      for (const ms of [1, 40, 200])
        cx.timer.after(ms, () => {
          if (window().active && shared("custom-tabs.focus")?.token === panelFocus.token && !this.handle.is_focused())
            this.handle.focus();
        });
    }
    if (this.key() !== this.context?.key) this.refresh(cx);
    const t = theme();
    const pins = bookmarks(this.context?.space).filter((pin) => pin.on === (this.on ?? null));
    const rows = this.rows();
    const root = !this.on && window()?.platform === "windows" ? this.root?.replaceAll("\\", "/") : this.root;
    this.selectedIndex(rows);
    return v_flex()
      .id("files")
      .size_full()
      .min_h(0)
      .rounded(10)
      .overflow_hidden()
      .bg(t.background)
      .border_1()
      .border_color(this.panelHovered ? t.accent : t.border)
      .focus((s) => s.border_color(t.accent))
      .track_focus(this.handle)
      .text_color(t.foreground)
      .text_size(13)
      .on_hover((over, cx) => {
        this.panelHovered = over && window().active;
        if (this.panelHovered) this.handle.focus();
        cx.notify();
      })
      .child(
        h_flex()
          .h(42)
          .flex_none()
          .px(14)
          .gap(8)
          .items_center()
          .border_b(1)
          .border_color(t.border)
          .child(div().flex_none().font_semibold().child("Files"))
          .child(
            div()
              .flex_1()
              .min_w(0)
              .truncate()
              .text_size(12)
              .text_color(t.dim)
              .child(this.root?.split(/[\\/]/).pop() ?? ""),
          )
          .child(
            div()
              .size(12)
              .flex_none()
              .when(this.loading?.slow && !this.entries.has(""), (el) =>
                el
                  .accessibility_label("Loading files")
                  .child(svg("mods/personal-workspace-chrome/spinner.svg").size(12).text_color(t.dim).spin(900)),
              ),
          )
          .when(Boolean(this.browse), (el) =>
            el.child(
              Button.new("files-current-folder")
                .size(24)
                .flex_none()
                .flex()
                .items_center()
                .justify_center()
                .rounded(5)
                .text_color(t.muted)
                .cursor_pointer()
                .hover((s) => s.bg(t.hover))
                .accessibility_label("Back to current folder")
                .on_click((_event, cx) => {
                  this.browse = null;
                  this.refresh(cx);
                  cx.notify();
                })
                .child(svg("mods/better-files/ui/arrow-left.svg").size(14)),
            ),
          )
          .child(
            Button.new("files-collapse-all")
              .h(26)
              .px(8)
              .gap(5)
              .flex_none()
              .flex()
              .items_center()
              .justify_center()
              .rounded(6)
              .bg(t.raised)
              .text_size(12)
              .cursor_pointer()
              .text_color(t.muted)
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .focus((s) => s.bg(t.selected).text_color(t.foreground))
              .tooltip("Collapse all folders")
              .accessibility_label("Collapse all folders")
              .on_click((_e, cx) => this.collapseAll(cx))
              .child(svg("mods/better-files/ui/fold-vertical.svg").size(14))
              .child("Collapse"),
          ),
      )
      .when(pins.length > 0, (el) => el.child(this.pinnedRows(pins, t)))
      .child(
        v_flex()
          .id("files-tree-panel")
          .role("tree")
          .accessibility_label("Files")
          .tab_stop(true)
          .on_mouse_down("left", () => this.handle.focus())
          .on_key_down((event, cx) => this.navigate(event, cx))
          .flex_1()
          .min_h(0)
          .p(6)
          .child(
            div()
              .id("files-tree-viewport")
              .flex_1()
              .min_h(0)
              .relative()
              .on_size_change((size, cx) => this.resizeActions(size.height, cx))
              // shortcut: list extents ignore Herdr's zoom; remove manual scaling when the host fixes it.
              .child(
                v_virtual_list(
                  "files-tree",
                  rows.length,
                  28 * (settings().zoom ?? 1),
                  (index) => rows[index].path,
                  (range) =>
                    rows.slice(range.start, range.end).map((row, offset) => {
                      const slot = (range.start + offset) % this.actionRows.length;
                      const action = offset < this.actionRows.length ? this.actionRows[slot] : null;
                      if (action)
                        this.actionSlots[slot] = {
                          ...row,
                          context: this.context,
                          absolute: `${root.replace(/\/$/, "")}/${row.path}`,
                        };
                      return this.row(row, t, action);
                    }),
                )
                  .size_full()
                  .track_scroll(this.scroll)
                  .on_item_click((path, cx) => this.activate(path, cx))
                  .on_item_secondary_click((path, _event, cx) => {
                    const row = this.rows().find((row) => row.path === path);
                    if (!row) return;
                    cx.stop_propagation();
                    this.select(path, cx);
                    openPathMenu(this.root, path, this.on, row.dir, this.context.space);
                  }),
              )
              .child(Scrollbar.vertical("files-tree").viewport_from_layout().absolute().inset_0()),
          )
          .when(
            Boolean(this.error) || (!this.entries.get("")?.length && (this.entries.has("") || !this.loading)),
            (el) =>
              el.child(
                div()
                  .p(8)
                  .text_size(12)
                  .text_color(t.dim)
                  .child(this.error || (this.root ? "No files" : "No folder")),
              ),
          )
          .when(this.limited, (el) =>
            el.child(
              div()
                .p(8)
                .text_size(11)
                .text_color(t.dim)
                .child("File list limited to 500 entries per folder and 5,000 total"),
            ),
          ),
      );
  }
}
