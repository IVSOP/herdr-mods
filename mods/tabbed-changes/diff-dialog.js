// A file's diff in a dialog, like the native Changes mod's: hunk headers, tinted added and
// removed lines, one line number each, and horizontal scrolling. Nothing else.
import { div } from "gpui-kit";
import { v_flex, h_flex, v_virtual_list, Scrollbar } from "gpui-base";
import { props, closeOverlay, readTextFile, theme, settings } from "herdr";
import { readGit } from "./repository.js";
import * as G from "./git.js";
import { iconButton } from "./ui.js";

export class DiffDialog {
  init(cx) {
    const p = props() ?? {};
    this.overlay = p.overlay;
    this.source = p.source;
    this.file = p.file;
    this.rows = [];
    this.width = 300;
    this.loading = true;
    this.load(cx);
  }

  // Staged files against HEAD, the rest against the index, an untracked file as all-added lines.
  async lines() {
    const { root, on } = this.source,
      { group, path, fresh } = this.file;
    if (fresh) {
      const text = await readTextFile(`${root}/${path}`, { on }).catch(() => null);
      if (text === null) return ["Cannot preview this file (binary, too large, or unreadable)"];
      if (text.includes("\0")) return ["Binary file · no text diff"];
      return G.freshLines(text.slice(0, 400000));
    }
    const r = await readGit({ root, on }, [
      "diff",
      ...(group === "staged" ? ["--cached"] : []),
      "--no-ext-diff",
      "--no-textconv",
      "--no-color",
      "--",
      path,
    ]);
    if (r.code !== 0) throw new Error(r.stderr);
    const all = r.stdout.replace(/\n$/, "").split("\n"),
      first = all.findIndex((l) => l.startsWith("@@"));
    return first < 0 ? ["No text diff available"] : all.slice(first);
  }

  load(cx) {
    cx.spawn(async (cx) => {
      let lines;
      try {
        lines = await this.lines();
      } catch {
        lines = ["Cannot preview this diff (too large or unreadable)"];
      }
      const shown = lines.slice(0, 1500).map((l) => (l.length > 4000 ? `${l.slice(0, 4000)}… (line truncated)` : l));
      this.rows = G.diffRows(shown);
      this.width = Math.max(300, ...shown.map((l) => l.length * 7 + 50));
      this.loading = false;
      cx.notify();
    });
  }

  row(row, t) {
    if (row.kind === "@")
      return div().w_full().px(12).h(20).flex_none().truncate().bg(t.raised).text_color(t.accent).child(row.text);
    const number = row.next ?? row.old;
    return h_flex()
      .w_full()
      .h(20)
      .flex_none()
      .gap(6)
      .when(row.kind === "+", (e) => e.bg(`${t.ansi2}38`))
      .when(row.kind === "-", (e) => e.bg(`${t.ansi1}38`))
      .child(
        div()
          .w(34)
          .flex_none()
          .text_right()
          .text_color(row.kind === "+" ? t.ansi2 : row.kind === "-" ? t.ansi1 : t.muted)
          .child(number === undefined ? "" : String(number)),
      )
      .child(
        div()
          .w(10)
          .flex_none()
          .text_color(row.kind === "+" ? t.ansi2 : row.kind === "-" ? t.ansi1 : t.dim)
          .child(row.kind === "+" ? "+" : row.kind === "-" ? "−" : ""),
      )
      .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(row.text));
  }

  render() {
    const t = theme();
    const path = this.file?.path ?? "";
    const name = G.basename(path),
      dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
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
          .gap(8)
          .items_center()
          .border_b(1)
          .border_color(t.border)
          .child(div().flex_none().font_semibold().child(name))
          .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(dir))
          .child(iconButton("diff-close", "x", t, () => closeOverlay(this.overlay), { title: "Close" })),
      )
      .child(
        div()
          .flex_1()
          .min_h(0)
          .relative()
          .font_family(settings().font_family ?? "JetBrains Mono")
          .text_size(11)
          .child(
            div()
              .id("diff-x")
              .size_full()
              .overflow_x_scrollbar()
              .child(
                div()
                  .w_full()
                  .min_w(this.width)
                  .h_full()
                  .child(
                    v_virtual_list(
                      "diff-rows",
                      this.rows.length,
                      20,
                      (i) => String(i),
                      (range) => this.rows.slice(range.start, range.end).map((row) => this.row(row, t)),
                    ).size_full(),
                  ),
              ),
          )
          .child(Scrollbar.vertical("diff-rows").viewport_from_layout().absolute().inset_0())
          .when(this.loading, (e) => e.child(div().absolute().top(6).px(12).text_color(t.dim).child("Loading diff…"))),
      );
  }
}
