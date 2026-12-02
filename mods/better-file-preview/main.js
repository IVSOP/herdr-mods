import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Button, Editor, EditorState } from "gpui-base";
import { props, readTextFile, closeOverlay, exec, theme, settings, watchFolder, window, spaces, shared } from "herdr";
import { normalize, absolute, basename, dirname, kind } from "./paths.js";
import { renderMarkdown } from "./markdown.js";
import { editorCommand, launchEditor } from "./open-editor.js";

const LANG = {
  ts: "js",
  tsx: "js",
  mts: "js",
  cts: "js",
  jsx: "js",
  mjs: "js",
  toml: "yaml",
  jsonc: "json",
  svelte: "html",
  vue: "html",
};
const LIMIT = 400000;

export default class FilePreview extends View {
  init(_props, cx) {
    const { path, on = null, space, root } = props() ?? {};
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.on = on;
    this.closed = false;
    this.code = null;
    this.error = null;
    if (
      typeof path !== "string" ||
      path.includes("\0") ||
      !absolute(path) ||
      (on !== null && (typeof on !== "string" || !on))
    ) {
      this.error = "No valid file path was provided";
      return;
    }
    this.path = normalize(path);
    this.source = false;
    this.space = space ?? spaces().find((s) => s.active)?.id;
    this.root = root ?? dirname(this.path);
    this.text = null;
    this.truncated = false;
    this.watchFile(cx);
    this.reload(cx);
    cx.timer.every(10000, (cx) => this.reload(cx));
  }

  openEditor(cx) {
    const space = spaces().find((s) => s.id === this.space && (s.machine ?? null) === this.on);
    if (!space) {
      this.openError = "The file's space is no longer available on this machine.";
      cx.notify();
      return;
    }
    const overlay = props().overlay;
    launchEditor(space, this.root, editorCommand(shared("tabbed-changes.editor"), this.path), basename(this.path))
      .then(() => closeOverlay(overlay))
      .catch((error) => {
        this.openError = String(error?.message ?? error);
        cx.notify();
      });
  }

  reload(cx) {
    if (this.closed || !this.path) return;
    if (this.reading) {
      this.reading.again = true;
      return;
    }
    const path = this.path;
    const read = { again: false };
    this.reading = read;
    const current = () => !this.closed && this.reading === read;
    cx.spawn(async (cx) => {
      try {
        do {
          read.again = false;
          try {
            if (kind(path) !== "external") {
              let text;
              try {
                text = await readTextFile(path, { on: this.on });
              } catch {
                throw new Error("Cannot preview this file (too large or unreadable)");
              }
              if (!current()) return;
              if (text === null) throw new Error("This file is no longer available");
              if (text.includes("\0")) throw new Error("Binary file · no text preview");
              const value = text.slice(0, LIMIT);
              this.text = value;
              this.truncated = text.length > LIMIT;
              if (this.code) {
                if (this.code.value() !== value) this.code.set_value(value);
              } else {
                const t = theme(),
                  s = settings(),
                  ext = basename(path).includes(".") ? basename(path).split(".").pop().toLowerCase() : "txt";
                this.code = EditorState.new({
                  language: LANG[ext] ?? ext,
                  readonly: true,
                  value,
                  font_family: s.font_family ?? "Fira Code",
                  font_size: 13,
                  syntax: {
                    keyword: t.ansi5,
                    string: t.ansi2,
                    comment: t.dim,
                    function: t.ansi4,
                    type: t.ansi3,
                    number: t.ansi1,
                    constant: t.ansi6,
                  },
                });
              }
            }
            this.error = null;
          } catch (error) {
            if (!current()) return;
            this.error = String(error.message || error);
            this.code?.release();
            this.code = null;
            this.text = null;
            this.truncated = false;
          }
          cx.notify();
        } while (read.again && current());
      } finally {
        if (this.reading === read) this.reading = null;
      }
    });
  }

  watchFile(cx) {
    if (this.on) return;
    const file = this.path,
      dir = dirname(file),
      token = {};
    this.watchToken = token;
    cx.spawn(async (cx) => {
      try {
        let pending = watchFolder(dir);
        // Closing during path lookup can leave this first watch unawaited.
        pending.catch(() => {});
        const windows = window()?.platform === "windows";
        const physical = windows ? dir : (await exec("pwd", ["-P"], { cwd: dir })).stdout.trim() || dir;
        const pathKey = (value) => (windows ? normalize(value).toLowerCase() : normalize(value));
        const original = pathKey(file),
          canonical = pathKey(`${physical}/${basename(file)}`);
        while (!this.closed && this.watchToken === token) {
          const changed = await pending;
          if (this.closed || this.watchToken !== token) return;
          if (
            changed.some((path) => {
              const value = pathKey(path);
              return original === value || canonical === value || canonical.startsWith(value + "/");
            })
          )
            this.reload(cx);
          pending = watchFolder(dir);
        }
      } catch {
        /* Periodic refresh covers unavailable watches. */
      }
    });
  }

  close() {
    this.closed = true;
    this.reading = null;
    this.watchToken = null;
    this.code?.release();
    this.code = null;
  }

  body(t) {
    if (kind(this.path || "") === "external")
      return div().flex_1().p(14).text_size(12).text_color(t.dim).child("This file has no text preview.");
    if (this.error) return div().flex_1().p(14).text_size(12).text_color(t.ansi1).child(this.error);
    if (kind(this.path || "") === "markdown" && !this.source && this.text !== null) {
      return v_flex()
        .id(`full-preview-markdown-${this.path}`)
        .flex_1()
        .min_h(0)
        .overflow_y_scrollbar()
        .p(16)
        .child(
          renderMarkdown(`full-preview-md-${this.path}`, this.text, t, {
            font_family: settings().font_family ?? "Fira Code",
          }),
        );
    }
    return this.code
      ? Editor.new(this.code).flex_1().min_h(0)
      : div().flex_1().p(14).text_size(12).text_color(t.dim).child("Loading file…");
  }

  render() {
    const t = theme(),
      type = kind(this.path || "");
    const button = (id, label, icon, action, active = false, text = label) =>
      Button.new(id)
        .h(26)
        .px(8)
        .gap(5)
        .flex_none()
        .flex()
        .items_center()
        .justify_center()
        .rounded(6)
        .bg(active ? t.selected : t.raised)
        .text_color(active ? t.foreground : t.muted)
        .text_size(12)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .focus((s) => s.bg(t.selected).text_color(t.foreground))
        .accessibility_label(label)
        .tooltip(label)
        .on_click(action)
        .child(svg(`mods/better-file-preview/${icon}.svg`).size(14))
        .child(text);
    return v_flex()
      .id("full-file-preview")
      .role("dialog")
      .accessibility_label("Full file preview")
      .track_focus(this.handle)
      .on_key_down((event, cx) => {
        if (event.key === "escape") {
          closeOverlay(props().overlay);
          cx.stop_propagation();
        }
      })
      .size_full()
      .min_h(0)
      .bg(t.background)
      .text_color(t.foreground)
      .text_size(13)
      .child(
        h_flex()
          .h(42)
          .flex_none()
          .px(14)
          .gap(8)
          .items_center()
          .border_b(1)
          .border_color(t.border)
          .child(div().font_semibold().flex_none().child("Full preview"))
          .child(
            div()
              .flex_1()
              .min_w(0)
              .truncate()
              .text_color(t.muted)
              .child(this.path || ""),
          )
          .when(Boolean(this.path), (el) =>
            el.child(
              button(
                "full-preview-editor",
                "Open in Neovim",
                "neovim",
                (_event, cx) => this.openEditor(cx),
                false,
                "Neovim",
              ),
            ),
          )
          .child(button("full-preview-close", "Close", "x", () => closeOverlay(props().overlay))),
      )
      .when(type === "markdown", (el) =>
        el.child(
          h_flex()
            .h(40)
            .flex_none()
            .px(14)
            .items_center()
            .border_b(1)
            .border_color(t.border)
            .child(
              h_flex()
                .id("preview-mode-tabs")
                .p(2)
                .gap(2)
                .items_center()
                .rounded(8)
                .bg(t.raised)
                .child(
                  button(
                    "full-preview-rendered",
                    "Preview",
                    "eye",
                    (_event, cx) => {
                      this.source = false;
                      cx.notify();
                    },
                    !this.source,
                  )
                    .role("tab")
                    .aria_selected(!this.source),
                )
                .child(
                  button(
                    "full-preview-source",
                    "Source",
                    "code",
                    (_event, cx) => {
                      this.source = true;
                      cx.notify();
                    },
                    this.source,
                  )
                    .role("tab")
                    .aria_selected(this.source),
                ),
            ),
        ),
      )
      .child(this.body(t))
      .when(Boolean(this.openError), (el) =>
        el.child(div().px(14).py(6).flex_none().text_color(t.ansi1).child(this.openError)),
      )
      .when(this.truncated, (el) =>
        el.child(
          div()
            .px(14)
            .py(6)
            .flex_none()
            .text_size(12)
            .text_color(t.muted)
            .child("Showing the first 400,000 characters"),
        ),
      );
  }
}
