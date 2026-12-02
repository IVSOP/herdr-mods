// Asks before a discard that deletes files, like the Files mod's delete confirmation.
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, closeOverlay, theme } from "herdr";
import { writeGit, invalidateRepository } from "./repository.js";
import * as G from "./git.js";

export class DiscardDialog {
  init(cx) {
    const p = props() ?? {};
    this.overlay = p.overlay;
    this.source = p.source;
    this.files = p.files;
    this.all = p.all;
    this.busy = false;
    this.error = null;
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  confirm(cx) {
    if (this.busy) return;
    this.busy = true;
    this.error = null;
    cx.spawn(async (cx) => {
      try {
        await G.discard(writeGit(this.source), this.files);
        closeOverlay(this.overlay);
      } catch (error) {
        this.error = String(error.message ?? error);
      } finally {
        invalidateRepository(this.source);
        this.busy = false;
        cx.notify();
      }
    });
    cx.notify();
  }

  button(id, label, danger, t, onClick) {
    return h_flex()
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
  }

  render() {
    const t = theme();
    const path = this.files[0].path,
      deleted = this.files.filter((f) => f.fresh).length;
    const action = this.all ? "Discard all" : "Delete";
    return v_flex()
      .id("scm-discard-confirm")
      .track_focus(this.handle)
      .w_full()
      .p(12)
      .gap(4)
      .bg(t.popover)
      .text_size(12.8)
      .on_key_down((event, cx) => {
        if (event.key === "enter") this.confirm(cx);
        else if (event.key === "escape") closeOverlay(this.overlay);
        else return;
        cx.stop_propagation();
      })
      .child(
        div()
          .truncate()
          .font_semibold()
          .text_color(t.foreground)
          .when(!this.all, (e) => e.tooltip(path))
          .child(this.all ? "Discard all changes?" : `Delete ${G.basename(path)}?`),
      )
      .child(
        div()
          .text_size(11)
          .text_color(t.dim)
          .whitespace_normal()
          .child(
            this.all
              ? `${deleted} untracked ${deleted === 1 ? "file" : "files"} will be deleted. This can't be undone.`
              : "This can't be undone.",
          ),
      )
      .child(
        h_flex()
          .pt(8)
          .gap(4)
          .justify_end()
          .child(this.button("scm-discard-cancel", "Cancel", false, t, () => closeOverlay(this.overlay)))
          .child(
            this.button(
              "scm-discard-yes",
              this.busy ? (this.all ? "Discarding…" : "Deleting…") : action,
              true,
              t,
              (_e, cx) => this.confirm(cx),
            ),
          ),
      )
      .when(Boolean(this.error), (e) =>
        e.child(
          div()
            .id("scm-discard-error")
            .pt(4)
            .truncate()
            .text_size(11)
            .text_color(t.ansi1)
            .tooltip(this.error ?? "")
            .child(this.error),
        ),
      );
  }
}
