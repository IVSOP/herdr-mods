// Notes for the shown tab: one markdown file per tab in ~/.config/herdr-app/tab-notes.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, TextareaState, Textarea, TextView, Popover } from "gpui-base";
import {
  spaces,
  agents,
  readTextFile,
  writeTextFile,
  appHome,
  theme,
  settings,
  shared,
  hc,
  notify,
  window,
  props,
} from "herdr";
import * as fs from "fs/promises";

const dir = () => `${appHome()}/tab-notes`;
const file = (id) => `${dir()}/${encodeURIComponent(id)}.md`;
const activeTab = () =>
  spaces()
    .find((s) => s.active)
    ?.tabs.find((t) => t.active) ?? null;

// Markdown marks taken out, for a task's text or a note's title.
const plain = (s) =>
  s
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\*\*|__|~~|`/g, "")
    .trim();
const title = (line) => plain(line.replace(/^\s*#+\s*/, "").replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, ""));

// GFM task items outside fenced code: where the mark between the brackets is (a UTF-16
// offset, as text ranges take), whether it is ticked, and the item's text.
function tasks(text) {
  const out = [];
  let fence = null,
    at = 0;
  for (const line of text.split("\n")) {
    const f = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !f[2].trim()) fence = null;
    } else if (f) fence = f[1];
    else {
      const m = line.match(/^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])\]\s+(.*)$/);
      if (m) out.push({ mark: at + m[1].length, done: m[2] !== " ", text: plain(m[3]) });
    }
    at += line.length + 1;
  }
  return out;
}

// The agent a note goes to: one in its tab (the focused one first), else the space's
// focused, idle or first agent.
function agentFor(tab) {
  const space = spaces().find((s) => s.tabs.some((t) => t.id === tab))?.id;
  const list = agents().filter((a) => a.space === space),
    here = list.filter((a) => a.tab === tab);
  return (
    here.find((a) => a.focused) ??
    here[0] ??
    list.find((a) => a.focused) ??
    list.find((a) => a.status === "idle") ??
    list[0] ??
    null
  );
}

// writeTextFile replaces the file atomically; passing what is on disk now makes it a plain overwrite.
async function save(id, text) {
  if (text.trim()) {
    await fs.mkdir(dir(), { recursive: true });
    await writeTextFile(file(id), text, await readTextFile(file(id)).catch(() => null));
  } else if (await fs.exists(file(id))) await fs.unlink(file(id));
}

export default class Notes extends View {
  init(_props, cx) {
    this.tab = null;
    this.input = null;
    this.dirty = false;
    this.gen = 0;
    this.pending = Promise.resolve();
    this.unsaved = new Map();
    this.handle = cx.focus_handle();
    this.mode = "insert";
    this.scroll = 0;
    this.viewH = 0;
    this.docH = 0;
    this.tasksOpen = false;
    this.focusSeen = 0;
    this.inputFocused = false;
    this.letGo = false;
    cx.timer.every(800, (cx) => this.flush(cx));
  }

  // Saves run one after another on this.pending, and a read waits for it, so an older
  // save never lands after a newer one and switching back never reads a half-saved note.
  // A failed save keeps its text in this.unsaved until its tab is shown again.
  flush(cx) {
    if (!this.dirty || !this.input || !this.tab) return;
    this.dirty = false;
    const id = this.tab,
      text = this.input.value();
    const prev = this.pending;
    let done;
    this.pending = new Promise((r) => {
      done = r;
    });
    cx.spawn(async (cx) => {
      await prev;
      try {
        await save(id, text);
        this.unsaved.delete(id);
        if (this.tab === id) this.error = null;
      } catch (e) {
        if (this.tab === id) {
          this.error = `Save failed: ${e}`;
          this.dirty = true;
        } else this.unsaved.set(id, text);
      } finally {
        done();
      }
      cx.notify();
    });
  }

  open(id, cx) {
    this.flush(cx);
    this.input?.release();
    this.input = null;
    this.inputFocused = false;
    this.tab = id;
    this.error = null;
    this.dirty = false;
    this.mode = "insert";
    this.scroll = 0;
    this.tasksOpen = false;
    if (!id) return;
    const gen = ++this.gen;
    cx.spawn(async (cx) => {
      await this.pending;
      let text = this.unsaved.get(id);
      if (text === undefined) {
        try {
          text = (await readTextFile(file(id))) ?? "";
        } catch (e) {
          // No editor: typing into an empty one would overwrite the note that failed to load.
          if (this.gen === gen) {
            this.error = `Cannot read note: ${e}`;
            cx.notify();
          }
          return;
        }
      }
      if (this.gen !== gen) return;
      // A textarea rather than an Editor: only a textarea can take the keyboard from a key press.
      this.input = TextareaState.new({ value: text });
      this.input.on("change", () => {
        this.dirty = true;
      });
      this.input.on("focus", (_e, cx) => {
        this.inputFocused = true;
        cx.notify();
      });
      this.input.on("blur", (_e, cx) => {
        this.inputFocused = false;
        cx.notify();
      });
      this.dirty = this.unsaved.has(id);
      cx.notify();
    });
  }

  setMode(mode, cx) {
    this.mode = mode;
    this.tasksOpen = false;
    if (mode === "insert") this.input.focus();
    else {
      this.handle.focus();
      this.flush(cx);
    }
    cx.notify();
  }

  // alt-shift-n: better-tabs shows the panel and stamps this shared key with the time.
  // A stamp from before this copy started (shared values persist) is old news.
  wantFocus(cx) {
    const ask = shared("tab-notes.focus");
    if (typeof ask !== "number" || ask <= this.focusSeen) return;
    this.focusSeen = ask;
    if (Date.now() - ask > 3000) return;
    const here = this.handle.is_focused() || (this.mode === "insert" && this.inputFocused);
    // Pressed while the notes have the keyboard: drop the focus target for a frame. Herdr
    // gives a keyboard whose holder left the screen back to the tab's focused pane.
    if (here) {
      this.letGo = true;
      this.inputFocused = false;
      cx.timer.after(50, (cx) => {
        this.letGo = false;
        cx.notify();
      });
      return;
    }
    // The panel may only be on screen a frame or two later.
    for (const ms of [30, 200])
      cx.timer.after(ms, () => {
        if (!this.handle.is_focused()) this.handle.focus();
      });
  }

  // The rendered note sits in a clipped box and moves up by this.scroll, so keys can scroll it.
  scrollTo(y, cx) {
    const next = Math.min(Math.max(0, this.docH - this.viewH), Math.max(0, y));
    if (next !== this.scroll) {
      this.scroll = next;
      cx.notify();
    }
  }

  // Ticks or unticks a task through the textarea, which keeps undo and the change event.
  toggle(task, cx) {
    const input = this.input;
    // The text may have changed since the list was drawn.
    const now = input && tasks(input.value()).find((x) => x.mark === task.mark);
    if (!now) return;
    input.set_selected_range({ start: now.mark, end: now.mark + 1 });
    input.replace(now.done ? " " : "x");
    this.dirty = true;
    this.flush(cx);
    cx.notify();
  }

  send(cx) {
    const text = this.input?.value().trim();
    if (!text || this.sending) return;
    const agent = agentFor(this.tab);
    if (!agent) {
      notify({ title: "No agent in this space", body: "Start an agent in this tab first.", level: "warning" });
      return;
    }
    const name = agent.program?.name ?? agent.address,
      what = text.split("\n").map(title).find(Boolean) ?? "";
    this.sending = true;
    this.error = null;
    cx.notify();
    cx.spawn(async (cx) => {
      const r = await hc(["send", agent.address, text]).catch((e) => ({ code: 1, stdout: "", stderr: String(e) }));
      this.sending = false;
      if (r.code === 0) notify({ title: `Note sent to ${name}`, body: what, level: "success" });
      else {
        this.error = `Send failed: ${(r.stderr || r.stdout).trim() || "Unknown error"}`;
        notify({ title: "Send failed", body: this.error, level: "error" });
      }
      cx.notify();
    });
  }

  async close() {
    await this.pending;
    if (this.dirty && this.input && this.tab) await save(this.tab, this.input.value());
  }

  tasksChip(t, list) {
    const done = list.filter((x) => x.done).length;
    const chip = div()
      .id("notes-tasks")
      .h(24)
      .px(8)
      .flex()
      .items_center()
      .rounded(6)
      .text_size(12)
      .cursor_pointer()
      .bg(this.tasksOpen ? t.selected : t.raised)
      .text_color(done === list.length ? t.ansi2 : t.muted)
      .hover((s) => s.bg(t.hover))
      .tooltip("Tasks done")
      .child(`${done}/${list.length}`);
    const row = (x, i) =>
      h_flex()
        .id(`notes-task-${i}`)
        .px(8)
        .py(6)
        .gap(8)
        .items_center()
        .rounded(6)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => this.toggle(x, cx))
        .child(
          div()
            .size(14)
            .flex_none()
            .flex()
            .items_center()
            .justify_center()
            .rounded(4)
            .border_1()
            .border_color(x.done ? t.accent : t.border)
            .bg(x.done ? t.accent : t.background)
            .text_size(10)
            .text_color(t.accent_foreground)
            .when(x.done, (el) => el.child(svg("mods/personal-workspace-chrome/check.svg").size(11))),
        )
        .child(
          div()
            .flex_1()
            .min_w(0)
            .text_size(12)
            .text_color(x.done ? t.dim : t.foreground)
            .when(x.done, (el) => el.line_through())
            .child(x.text || " "),
        );
    return Popover.new("notes-tasks-list")
      .open(this.tasksOpen)
      .on_open_change((open, cx) => {
        this.tasksOpen = open;
        cx.notify();
      })
      .trigger(chip)
      .content(
        v_flex()
          .id("notes-tasks-scroll")
          .mt(4)
          .min_w(240)
          .max_w(340)
          .max_h(360)
          .overflow_y_scrollbar()
          .p(6)
          .gap(2)
          .rounded(8)
          .border_1()
          .border_color(t.border)
          .bg(t.popover)
          .shadow_md()
          .children(list.map(row)),
      );
  }

  rendered(t) {
    const text = this.input.value();
    return div()
      .id("notes-view")
      .flex_1()
      .min_h(0)
      .relative()
      .overflow_hidden()
      .on_size_change((s, cx) => {
        this.viewH = s.height;
        this.scrollTo(this.scroll, cx);
      })
      .on_scroll_wheel((e, cx) => this.scrollTo(this.scroll - e.delta.y, cx))
      .child(
        div()
          .id("notes-doc")
          .absolute()
          .top(-this.scroll)
          .left(0)
          .right(0)
          .px(14)
          .py(10)
          .font_family(settings().font_family ?? "Fira Code")
          .on_size_change((s, cx) => {
            this.docH = s.height;
            this.scrollTo(this.scroll, cx);
          })
          .child(text.trim() ? TextView.markdown("notes-md", text) : div().text_color(t.dim).child("Empty note.")),
      );
  }

  render(cx) {
    const panelFocus = shared("custom-tabs.focus");
    if (
      !props()?.overlay &&
      panelFocus?.id === "tab-notes" &&
      panelFocus.token !== this.lastPanelFocus &&
      Date.now() - panelFocus.at < 2000
    ) {
      this.lastPanelFocus = panelFocus.token;
      // Herdr may hand the keyboard back to the previous holder a moment after the switch.
      for (const ms of [1, 40, 200])
        cx.timer.after(ms, () => {
          if (!window().active || shared("custom-tabs.focus")?.token !== panelFocus.token) return;
          if (this.mode === "insert" && this.input) {
            // The text box holds the keyboard, and the ring follows its focus event. That event can
            // be missed while the panel was hidden, so show the ring as soon as we take focus.
            this.input.focus();
            if (!this.inputFocused) {
              this.inputFocused = true;
              cx.notify();
            }
          } else if (!this.handle.is_focused()) this.handle.focus();
        });
    }
    const tab = activeTab();
    if ((tab?.id ?? null) !== this.tab) this.open(tab?.id ?? null, cx);
    this.wantFocus(cx);
    const t = theme(),
      insert = this.mode === "insert";
    const text = this.input?.value() ?? "",
      list = tasks(text);
    const small = (id, icon, tip, text, action, spinning = false) =>
      div()
        .id(id)
        .h(26)
        .px(8)
        .gap(5)
        .flex_none()
        .flex()
        .items_center()
        .justify_center()
        .rounded(6)
        .cursor_pointer()
        .text_size(12)
        .role("button")
        .tab_stop(true)
        .accessibility_label(tip)
        .bg(t.raised)
        .text_color(t.muted)
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .focus((s) => s.bg(t.selected).text_color(t.foreground))
        .tooltip(tip)
        .on_click(action)
        .on_key_down((e, cx) => {
          if (e.key === "enter" || e.key === "space") {
            cx.stop_propagation();
            action(e, cx);
          }
        })
        .child(
          svg(icon)
            .size(14)
            .when(spinning, (el) => el.spin(900)),
        )
        .child(text);
    // An accent border while the notes have the keyboard, like a focused terminal pane's:
    // the root's own focus style in normal mode, the textarea's focus events in insert.
    return v_flex()
      .id("notes")
      .size_full()
      .min_h(0)
      .rounded(10)
      .overflow_hidden()
      .bg(t.background)
      .border_1()
      .border_color(this.panelHovered || (insert && this.inputFocused) ? t.accent : t.border)
      .focus((s) => s.border_color(t.accent))
      .text_color(t.foreground)
      .text_size(13)
      .on_hover((over, cx) => {
        this.panelHovered = over && window().active;
        if (this.panelHovered) {
          if (insert && this.input) this.input.focus();
          else this.handle.focus();
        }
        cx.notify();
      })
      .when(!this.letGo, (el) => el.track_focus(this.handle))
      .child(
        h_flex()
          .h(42)
          .flex_none()
          .px(14)
          .gap(8)
          .items_center()
          .border_b(1)
          .border_color(t.border)
          .child(div().font_semibold().child("Notes"))
          .child(
            div()
              .flex_1()
              .min_w(0)
              .truncate()
              .text_size(12)
              .text_color(t.dim)
              .child(tab?.name ?? ""),
          )
          .when(list.length > 0, (el) => el.child(this.tasksChip(t, list)))
          .when(Boolean(this.input), (el) =>
            el.child(
              small(
                "notes-mode",
                insert ? "mods/markdown-notes/eye.svg" : "mods/personal-workspace-chrome/square-pen.svg",
                insert ? "Preview note" : "Edit note",
                insert ? "Preview" : "Edit",
                (_e, cx) => this.setMode(insert ? "preview" : "insert", cx),
              ),
            ),
          )
          .when(Boolean(text.trim()), (el) =>
            el.child(
              small(
                "notes-send",
                this.sending ? "mods/personal-workspace-chrome/spinner.svg" : "mods/markdown-notes/send.svg",
                this.sending ? "Sending…" : "Send this note to the tab's agent",
                this.sending ? "Sending…" : "Send",
                (_e, cx) => this.send(cx),
                this.sending,
              ),
            ),
          ),
      )
      .when(Boolean(this.error), (el) =>
        el.child(div().px(14).py(6).text_size(12).text_color(t.ansi1).child(this.error)),
      )
      .child(
        !this.input
          ? div()
              .p(14)
              .text_size(12)
              .text_color(t.dim)
              .child(!tab ? "No tab" : this.error ? "" : "Loading note…")
          : insert
            ? div()
                .flex_1()
                .min_h(0)
                .p(6)
                .child(
                  Textarea.new(this.input)
                    .size_full()
                    .px(8)
                    .py(4)
                    .font_family(settings().font_family ?? "Fira Code")
                    .text_size(13)
                    .text_color(t.foreground),
                )
            : this.rendered(t),
      );
  }
}
