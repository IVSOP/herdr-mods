import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { appHome, readTextFile, theme, props, closeOverlay } from "herdr";
import * as fs from "fs/promises";
import { filterMods, loadMods } from "./data.js";

export default class ModsManager extends View {
  init(_props, cx) {
    this.rows = [];
    this.warnings = [];
    this.loading = true;
    this.search = InputState.new({ placeholder: "Search mods" });
    this.search.on("change", (_event, cx) => cx.notify());
    cx.spawn(async (cx) => {
      try {
        const data = await loadMods(appHome(), fs, readTextFile);
        this.rows = data.rows;
        this.warnings = data.warnings;
      } catch (e) {
        this.error = String(e.message ?? e);
      }
      this.loading = false;
      cx.notify();
    });
  }
  close() {
    this.closed = true;
    this.search.release();
  }
  render() {
    const t = theme(),
      rows = filterMods(this.rows, this.search.value());
    const list = rows.map((row) => {
      const clone =
        typeof row.clone?.name === "string" && row.clone.name
          ? `Clone of ${row.clone.name}${row.clone.version ? ` (${row.clone.version})` : ""}`
          : row.saved
            ? `Likely saved edited copy of ${row.saved}`
            : "No clone origin recorded";
      const layouts = row.layouts.length ? `Layouts: ${row.layouts.join(", ")}` : "No direct layout references";
      return v_flex()
        .id(`mod-${row.id}`)
        .w_full()
        .px(14)
        .py(10)
        .gap(4)
        .border_b(1)
        .border_color(t.border)
        .child(
          h_flex()
            .gap(8)
            .items_center()
            .child(div().font_semibold().text_color(t.foreground).child(row.title))
            .when(row.title !== row.id, (el) =>
              el.child(div().min_w(0).truncate().text_color(t.dim).text_size(11).child(row.id)),
            ),
        )
        .child(div().text_size(12).text_color(t.muted).whitespace_normal().child(clone))
        .child(div().text_size(12).text_color(t.muted).whitespace_normal().child(layouts));
    });
    return v_flex()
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
          .items_center()
          .border_b(1)
          .border_color(t.border)
          .child(div().flex_1().font_semibold().child("Mods"))
          .child(
            div()
              .id("mods-close")
              .size(26)
              .flex()
              .items_center()
              .justify_center()
              .rounded(6)
              .cursor_pointer()
              .role("button")
              .tab_stop(true)
              .accessibility_label("Close")
              .tooltip("Close")
              .hover((s) => s.bg(t.hover))
              .focus((s) => s.bg(t.selected))
              .on_key_down((e, cx) => {
                if (e.key === "enter" || e.key === "space") {
                  cx.stop_propagation();
                  closeOverlay(props().overlay);
                }
              })
              .on_click(() => closeOverlay(props().overlay))
              .child(svg("mods/personal-workspace-chrome/x.svg").size(14).text_color(t.muted)),
          ),
      )
      .child(
        h_flex()
          .mx(14)
          .mt(10)
          .px(8)
          .gap(8)
          .h(34)
          .items_center()
          .border(1)
          .border_color(t.input)
          .rounded(6)
          .bg(t.surface)
          .child(svg("mods/personal-workspace-chrome/search.svg").size(14).text_color(t.muted))
          .child(Input.new(this.search).flex_1().min_w(0).h_full().text_size(12)),
      )
      .child(
        div()
          .px(14)
          .py(8)
          .text_size(12)
          .text_color(t.dim)
          .child(
            this.loading
              ? "Loading mods…"
              : this.error
                ? "Could not load mods"
                : `${rows.length} non-official ${rows.length === 1 ? "mod" : "mods"}`,
          ),
      )
      .when(Boolean(this.error), (el) => el.child(div().px(16).pb(8).text_color(t.ansi1).child(this.error)))
      .when(this.warnings.length > 0, (el) =>
        el.child(div().px(16).pb(8).text_size(11).text_color(t.ansi1).child(this.warnings.join("; "))),
      )
      .when(!this.loading && !this.error && !rows.length, (el) =>
        el.child(
          div()
            .px(16)
            .text_color(t.muted)
            .child(this.rows.length ? "No matching mods found" : "No non-official mods found"),
        ),
      )
      .child(v_flex().id("mods-manager-list").flex_1().min_h(0).overflow_y_scrollbar().children(list));
  }
}
