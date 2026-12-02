// The Source Control panel, after VS Code's: Merge / Staged / Changes sections, per-file stage,
// unstage and discard, a commit box and push / pull. Clicking a file shows its diff in a dialog.
import { View, div } from "gpui-kit";
import { v_flex, h_flex, TextareaState, Textarea, v_virtual_list, Scrollbar } from "gpui-base";
import { spaces, panes, focused, watchFolder, theme, shared, setShared, openOverlay, window, props } from "herdr";
import { pushCurrent, pullCurrent, branchTarget } from "./branches.js";
import { Coalescer } from "./read-cache.js";
import { readGit, writeGit, invalidateReads, invalidateRepository, REPOSITORY_EVENT } from "./repository.js";
import * as G from "./git.js";
import { fileTreeRows } from "./file-tree.js";
import { openInEditor } from "./tabs.js";
import { iconButton, icon, fileIcon } from "./ui.js";

function panelButton(id, name, t, action, { color, title, busy = false, disabled = false, count = null } = {}) {
  const label =
    id === "refresh" ? "Refresh" : id === "fetch" ? (busy ? "Fetching…" : "Fetch") : busy ? "Pulling…" : "Pull";
  return h_flex()
    .id(id)
    .h(26)
    .px(8)
    .gap(5)
    .flex_none()
    .items_center()
    .justify_center()
    .rounded(6)
    .bg(t.raised)
    .text_size(12)
    .when(id === "fetch" || id === "pull", (e) => e.w(id === "pull" && count !== null ? 106 : 90))
    .when(!disabled, (e) => e.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)))
    .role("button")
    .tab_stop(!disabled)
    .accessibility_label(title ?? label)
    .tooltip(title ?? label)
    .text_color(disabled ? t.dim : (color ?? t.muted))
    .focus((s) => s.bg(t.selected).text_color(t.foreground))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => {
      cx.stop_propagation();
      if (!disabled) action(cx);
    })
    .on_key_down((e, cx) => {
      if (!disabled && (e.key === "enter" || e.key === "space")) {
        cx.stop_propagation();
        action(cx);
      }
    })
    .child(icon(busy ? "refresh" : name, 14).when(busy, (e) => e.spin(900)))
    .child(label)
    .when(count !== null, (e) =>
      e.child(div().id(`${id}-count`).px(4).rounded(4).bg(t.background).text_size(11).child(String(count))),
    );
}

// Where the panel looks: the focused terminal's folder. A mod pane with no folder keeps
// whatever repository the panel already shows.
function location(previous, _root) {
  const space = spaces().find((s) => s.active),
    f = focused();
  const pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null;
  if (previous && previous.space === space?.id && ((pane && pane.terminal === null) || (!pane?.cwd && !f?.cwd)))
    return previous;
  const on =
    f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : (space?.machine ?? null);
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on, space: space?.id };
}

export class Panel {
  init(cx) {
    this.staged = [];
    this.changes = [];
    this.conflicts = [];
    this.branch = null;
    this.message = "";
    this.collapsed = {};
    this.hover = null;
    this.confirm = null;
    this.loc = null;
    this.rowViews = [];
    this.rowSlots = [];
    this.rowHover = [];
    const panel = this;
    this.RowActions = class extends View {
      init(p) {
        this.slot = p.slot;
      }
      render() {
        const row = panel.rowSlots[this.slot],
          t = theme(),
          slot = this.slot;
        const dispatch = (_eventCx, action) => {
          const current = panel.rowSlots[slot];
          if (!row || !current || current.key !== row.key || current.context !== row.context) return;
          cx.timer.after(1, (parentCx) => {
            const latest = panel.rowSlots[slot];
            if (
              !latest ||
              latest.key !== row.key ||
              latest.context !== row.context ||
              panel.context !== row.context ||
              panel.key() !== row.context
            )
              return;
            if (row.file && !panel[row.file.group].includes(row.file)) return;
            if (row.section && panel[row.section.id] !== row.section.files) return;
            action(parentCx);
            parentCx.notify(panel.rowViews[slot]);
            parentCx.notify();
          });
        };
        return div()
          .id(`scm-action-${slot}`)
          .absolute()
          .inset_0()
          .on_hover((on, childCx) => {
            panel.rowHover[slot] = on ? (row?.key ?? null) : null;
            const target = row?.section ? `all:${row.section.id}` : row?.file && `${row.file.group}:${row.file.path}`;
            if (!on && target && panel.confirm === target) {
              dispatch(childCx, (cx) => {
                panel.confirm = null;
                cx.notify();
              });
            }
            childCx.notify();
          })
          .when(Boolean(row?.section || row?.file) && panel.rowHover[slot] === row.key, (e) =>
            e
              .bg(t.background)
              .child(
                row.section
                  ? panel.sectionHeader(row.section, row.section.files, t, dispatch)
                  : panel.fileRow(row, t, dispatch),
              ),
          );
      }
    };
    this.handle = cx.focus_handle();
    this.refreshQueue = new Coalescer();
    this.input = TextareaState.new({ placeholder: "Commit message" });
    this.input.set_auto_grow(2, 6);
    this.input.on("change", (_e, cx) => {
      const had = Boolean(this.message.trim());
      this.message = this.input.value();
      if (had !== Boolean(this.message.trim())) cx.notify();
    });
    this.input.on("focus", (_e, cx) => {
      this.typing = true;
      cx.notify();
    });
    this.input.on("blur", (_e, cx) => {
      this.typing = false;
      cx.notify();
    });
    this.refresh(cx);
    cx.timer.every(10000, (cx) => this.refresh(cx));
  }

  get all() {
    return [...this.conflicts, ...this.staged, ...this.changes];
  }
  key() {
    this.loc = location(this.loc, this.root);
    return JSON.stringify(this.loc);
  }
  source() {
    return { root: this.root, on: this.on ?? null };
  }

  watch(root, cx) {
    if (this.on || this.watched === root) return;
    this.watched = root;
    cx.spawn(async (cx) => {
      try {
        while (this.watched === root) {
          await watchFolder(root);
          if (this.watched === root) this.requestRefresh(cx);
        }
      } catch {
        this.watched = null;
      }
    });
  }

  requestRefresh(cx) {
    this.refreshQueue.request(
      (fn) => cx.timer.after(150, fn),
      (cx) => {
        invalidateReads();
        this.refresh(cx);
      },
    );
  }
  close() {
    this.watched = null;
    this.refreshQueue.cancel();
    this.input.release();
    for (const row of this.rowViews) row.release();
  }

  reset() {
    this.root = null;
    this.staged = [];
    this.changes = [];
    this.conflicts = [];
    this.branch = null;
    this.message = "";
    this.input.set_value("");
    this.error = null;
    this.note = null;
    this.watched = null;
    this.confirm = null;
  }

  refresh(cx) {
    const context = this.key();
    if (this.busy || (this.loading && context === this.context)) {
      this.dirty = true;
      return;
    }
    const { cwd, on } = this.loc,
      changed = context !== this.context,
      previousRoot = this.root,
      previousOn = this.on;
    this.context = context;
    const request = (this.request ?? 0) + 1;
    this.request = request;
    if (changed) {
      this.root = null;
      this.staged = [];
      this.changes = [];
      this.conflicts = [];
      this.branch = null;
    }
    if (!cwd) {
      this.reset();
      this.loading = false;
      return;
    }
    this.loading = true;
    this.dirty = false;
    cx.spawn(async (cx) => {
      try {
        const top = await readGit({ root: cwd, on }, ["rev-parse", "--show-toplevel"]);
        if (this.request !== request || this.key() !== context) return;
        if (top.code !== 0) {
          this.reset();
          this.error = "Not a Git repository";
          return;
        }
        const root = top.stdout.trim(),
          git = (args) => readGit({ root, on }, args);
        if (root !== previousRoot || on !== previousOn) {
          this.reset();
          this.sectionKey = JSON.stringify([on ?? null, root]);
          this.collapsed = { ...(shared("tabbed-changes.sections")?.[this.sectionKey] ?? {}) };
        }
        const numstat = async (args) => {
          const r = await git(["diff", ...args, "--numstat", "-z", "--no-renames"]);
          if (r.code !== 0) throw new Error(r.stderr);
          return G.parseNumstat(r.stdout);
        };
        const [status, head, staged, unstaged] = await Promise.all([
          git(["status", "--porcelain=v1", "-z", "-b", "--no-renames", "--untracked-files=all"]),
          git(["rev-parse", "--verify", "HEAD"]),
          numstat(["--cached"]),
          numstat([]),
        ]);
        if (status.code !== 0) throw new Error(status.stderr);
        const parsed = G.parseStatus(status.stdout, staged, unstaged);
        if (parsed.branch && !parsed.branch.detached) {
          const target = await branchTarget(async (args) => {
            const r = await git(args);
            if (r.code !== 0) throw new Error(r.stderr);
            return r.stdout;
          }, parsed.branch.name);
          parsed.branch.upstream = target?.label ?? null;
        }
        if (this.request !== request || this.key() !== context) return;
        this.root = root;
        this.on = on;
        this.hasHead = head.code === 0;
        Object.assign(this, {
          branch: parsed.branch,
          staged: parsed.staged,
          changes: parsed.changes,
          conflicts: parsed.conflicts,
          error: null,
        });
        this.watch(root, cx);
      } catch (e) {
        if (this.request === request && this.key() === context) this.error = String(e);
      } finally {
        if (this.request === request) {
          this.loading = false;
          if (this.dirty) this.refresh(cx);
          cx.notify();
        }
      }
    });
  }

  // --- diff -------------------------------------------------------------------------------------
  pick(f) {
    if (!this.root || this.loading) return;
    this.confirm = null;
    openOverlay({
      mod: "tabbed-changes",
      kind: "dialog",
      width: 0.8,
      height: 0.8,
      props: {
        role: "diff",
        source: this.source(),
        file: { group: f.group, path: f.path, fresh: f.fresh },
      },
    });
  }

  // --- opening ----------------------------------------------------------------------------------
  openEditor(f, cx) {
    if (this.root && !this.loading) openInEditor(cx, this.source(), `${this.root}/${f.path}`, 1);
  }

  fetch(cx) {
    this.work(cx, "Fetch", (git) => git(["fetch", "--no-tags", "origin"], ["GIT_TERMINAL_PROMPT=0"]));
  }

  // --- git writes -------------------------------------------------------------------------------
  // Runs git writes one after another, then refreshes. Failures show under the list.
  work(cx, label, job) {
    if (!this.root || this.busy || this.loading || this.context !== this.key()) return;
    const root = this.root,
      on = this.on,
      context = this.context;
    this.busy = label;
    this.note = null;
    this.confirm = null;
    const git = writeGit({ root, on });
    cx.spawn(async (cx) => {
      try {
        await job(git);
      } catch (e) {
        if (this.key() === context) this.note = `${label} failed: ${e.message ?? e}`;
      } finally {
        invalidateRepository({ root, on });
        this.busy = null;
        this.refresh(cx);
        cx.notify();
      }
    });
    cx.notify();
  }

  stage(files, cx) {
    this.work(cx, "Stage", (git) => G.runPaths(git, ["add"], files));
  }
  unstage(files, cx) {
    const prefix = this.hasHead ? ["reset", "-q"] : ["rm", "--cached", "-r", "-f", "-q"];
    this.work(cx, "Unstage", (git) => G.runPaths(git, prefix, files));
  }
  discard(files, cx) {
    this.work(cx, "Discard", (git) => G.discard(git, files));
  }
  // A discard that deletes files asks in a popup; any other is confirmed in the row.
  askDiscard(id, files, cx) {
    if (!files.some((f) => f.fresh)) this.confirm = id;
    else if (this.root && !this.busy && !this.loading) {
      this.confirm = null;
      openOverlay({
        mod: "tabbed-changes",
        kind: "popup",
        at: "pointer",
        width: 250,
        height: 140,
        props: {
          role: "discard",
          source: this.source(),
          files: files.map((f) => ({ path: f.path, fresh: Boolean(f.fresh) })),
          all: id.startsWith("all:"),
        },
      });
    }
    cx.notify();
  }
  commit(cx) {
    if (!this.message.trim() || !this.staged.length || this.busy || this.loading) return;
    const message = this.message.trim(),
      context = this.context;
    this.work(cx, "Commit", async (git) => {
      await git(["commit", "-m", message]);
      if (this.key() === context) {
        this.message = "";
        this.input.set_value("");
      }
    });
  }
  push(cx) {
    const b = this.branch;
    if (!b || b.detached) return;
    this.work(cx, "Push", (git) =>
      pushCurrent(async (args) => (await git(args, ["GIT_TERMINAL_PROMPT=0"])).stdout, {
        name: b.name,
        upstream: b.upstream,
      }),
    );
  }
  pull(cx) {
    const b = this.branch;
    if (!b || b.detached || !b.upstream) return;
    this.work(cx, "Pull", (git) =>
      pullCurrent(async (args) => (await git(args, ["GIT_TERMINAL_PROMPT=0"])).stdout, {
        name: b.name,
        upstream: b.upstream,
      }),
    );
  }

  // --- drawing ----------------------------------------------------------------------------------
  pill(id, label, t, onClick) {
    return div()
      .id(id)
      .h(20)
      .px(8)
      .flex_none()
      .flex()
      .items_center()
      .rounded(5)
      .cursor_pointer()
      .bg(t.ansi1)
      .text_color(t.background)
      .text_size(11)
      .font_semibold()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        onClick(cx);
      })
      .child(label);
  }

  statusColor(s, t) {
    return s === "A" || s === "U" ? t.ansi2 : s === "D" || s === "!" ? t.ansi1 : t.blocked;
  }

  folderRow({ folder, name, key, depth }, t) {
    const closed = Boolean(this.collapsed[key]);
    return h_flex()
      .id(key)
      .w_full()
      .min_w(0)
      .h(26)
      .pl(20 + 14 * depth)
      .pr(8)
      .gap(6)
      .items_center()
      .rounded(6)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .role("tree_item")
      .accessibility_label(`${closed ? "Expand" : "Collapse"} ${folder}`)
      .tooltip(folder)
      .child(icon(closed ? "chevron-right" : "chevron-down", 12).text_color(t.dim))
      .child(fileIcon(folder, 16, true, !closed))
      .child(div().min_w(0).truncate().text_color(t.muted).child(name));
  }

  fileRow({ file: f, name, depth }, t, dispatch = null) {
    const id = `${f.group}:${f.path}`;
    const hovered = Boolean(dispatch),
      confirming = this.confirm === id;
    const actions = [];
    if (dispatch && confirming) {
      actions.push(this.pill(`ok-${id}`, "Discard", t, (cx) => dispatch(cx, (cx) => this.discard([f], cx))));
    } else if (hovered) {
      if (f.status !== "D") {
        actions.push(
          iconButton(`nvim-${id}`, "terminal", t, (cx) => dispatch(cx, (cx) => this.openEditor(f, cx)), {
            title: "Open in Neovim",
          }),
        );
      }
      if (f.group === "changes")
        actions.push(
          iconButton(
            `discard-${id}`,
            "undo",
            t,
            (cx) => {
              dispatch(cx, (cx) => this.askDiscard(id, [f], cx));
            },
            { title: "Discard changes" },
          ),
        );
      if (f.group === "staged")
        actions.push(
          iconButton(`unstage-${id}`, "minus", t, (cx) => dispatch(cx, (cx) => this.unstage([f], cx)), {
            title: "Unstage",
          }),
        );
      else
        actions.push(
          iconButton(`stage-${id}`, "plus", t, (cx) => dispatch(cx, (cx) => this.stage([f], cx)), { title: "Stage" }),
        );
    }
    return h_flex()
      .id(`row-${id}`)
      .w_full()
      .min_w(0)
      .overflow_hidden()
      .h(26)
      .flex_none()
      .pl(38 + 14 * depth)
      .pr(8)
      .gap(6)
      .items_center()
      .rounded(6)
      .cursor_pointer()
      .when(hovered, (e) => e.bg(t.hover))
      .hover((s) => s.bg(t.hover))
      .tooltip(f.path)
      .child(fileIcon(f.path, 16))
      .child(
        div()
          .flex_1()
          .min_w(0)
          .truncate()
          .text_color(f.status === "D" ? t.dim : t.foreground)
          .child(name),
      )
      .when(actions.length > 0, (e) => e.child(h_flex().flex_none().gap(2).children(actions)))
      .when(actions.length === 0 && (f.add > 0 || f.del > 0), (e) =>
        e.child(
          h_flex()
            .flex_none()
            .gap(5)
            .text_size(11)
            .when(f.add > 0, (r) => r.child(div().text_color(t.ansi2).child(`+${f.add}`)))
            .when(f.del > 0, (r) => r.child(div().text_color(t.ansi1).child(`−${f.del}`))),
        ),
      )
      .child(
        div()
          .w(14)
          .flex_none()
          .text_right()
          .text_size(11)
          .font_semibold()
          .text_color(this.statusColor(f.status, t))
          .child(f.status),
      );
  }

  sectionHeader(section, files, t, dispatch = null) {
    const id = section.id,
      closed = Boolean(this.collapsed[id]),
      all = `all:${id}`;
    const actions = [];
    if (dispatch && this.confirm === all) {
      actions.push(this.pill(`ok-${all}`, "Discard all", t, (cx) => dispatch(cx, (cx) => this.discard(files, cx))));
    } else if (dispatch) {
      if (id === "changes")
        actions.push(
          iconButton(
            "discard-all",
            "undo",
            t,
            (cx) => {
              dispatch(cx, (cx) => this.askDiscard(all, files, cx));
            },
            { title: "Discard all changes" },
          ),
        );
      if (id === "staged")
        actions.push(
          iconButton("unstage-all", "minus", t, (cx) => dispatch(cx, (cx) => this.unstage(files, cx)), {
            title: "Unstage all",
          }),
        );
      else
        actions.push(
          iconButton(`stage-all-${id}`, "plus", t, (cx) => dispatch(cx, (cx) => this.stage(files, cx)), {
            title: "Stage all",
          }),
        );
    }
    return h_flex()
      .id(`section-${id}`)
      .w_full()
      .min_w(0)
      .overflow_hidden()
      .h(28)
      .flex_none()
      .px(4)
      .gap(4)
      .items_center()
      .rounded(6)
      .cursor_pointer()
      .when(Boolean(dispatch), (e) => e.bg(t.hover))
      .hover((s) => s.bg(t.hover))
      .child(icon(closed ? "chevron-right" : "chevron-down", 13).text_color(t.dim))
      .child(div().font_semibold().text_size(12).text_color(t.muted).child(section.title))
      .child(
        div()
          .min_w(16)
          .h(16)
          .px(4)
          .flex()
          .items_center()
          .justify_center()
          .rounded(8)
          .bg(t.raised)
          .text_size(10)
          .text_color(t.muted)
          .child(String(files.length)),
      )
      .child(
        div()
          .text_size(11)
          .text_color(t.ansi2)
          .child(`+${files.reduce((n, f) => n + f.add, 0)}`),
      )
      .child(
        div()
          .text_size(11)
          .text_color(t.ansi1)
          .child(`−${files.reduce((n, f) => n + f.del, 0)}`),
      )
      .child(div().flex_1())
      .child(h_flex().flex_none().gap(2).children(actions));
  }

  headerBar(t) {
    return h_flex()
      .h(42)
      .flex_none()
      .px(14)
      .gap(8)
      .items_center()
      .border_b(1)
      .border_color(t.border)
      .child(div().flex_1().font_semibold().text_color(t.foreground).child("Changes"))
      .when(Boolean(this.root), (e) =>
        e.child(panelButton("refresh", "refresh", t, (cx) => this.refresh(cx), { title: "Refresh source control" })),
      );
  }
  remoteActions(t) {
    const b = this.branch,
      enabled = Boolean(b && !b.detached && this.hasHead && !this.busy && !this.loading);
    const ahead = b?.upstream ? (b.ahead ?? 0) : null;
    const behind = b?.upstream ? (b.behind ?? 0) : null;
    const commits = (count) => `${count} ${count === 1 ? "commit" : "commits"}`;
    return h_flex()
      .flex_none()
      .px(14)
      .py(6)
      .gap(5)
      .items_center()
      .border_t(1)
      .border_color(t.border)
      .child(
        panelButton("fetch", "cloud", t, (cx) => this.fetch(cx), {
          title: "Fetch origin",
          busy: this.busy === "Fetch",
          disabled: Boolean(this.busy || this.loading),
        }),
      )
      .child(
        panelButton(
          "pull",
          "arrow-down",
          t,
          (cx) => {
            if (enabled && b.upstream) this.pull(cx);
          },
          {
            busy: this.busy === "Pull",
            disabled: !enabled || !b?.upstream,
            count: behind,
            title: b?.upstream
              ? `Pull from ${b.upstream} · ${commits(behind)} behind (fast-forward only)`
              : "Pull requires an upstream branch",
          },
        ),
      )
      .child(
        h_flex()
          .id("push-branch")
          .h(26)
          .px(8)
          .gap(5)
          .flex_1()
          .min_w(0)
          .items_center()
          .justify_center()
          .rounded(6)
          .bg(t.raised)
          .text_color(enabled ? t.accent : t.dim)
          .when(enabled, (e) =>
            e
              .cursor_pointer()
              .hover((s) => s.bg(t.hover))
              .focus((s) => s.bg(t.selected)),
          )
          .role("button")
          .tab_stop(enabled)
          .accessibility_label(b?.upstream ? `Push · ${commits(ahead)} ahead` : "Publish branch")
          .tooltip(
            b?.upstream
              ? `Push ${b.name} to ${b.upstream} · ${commits(ahead)} ahead`
              : `Publish ${b?.name ?? "branch"} to origin`,
          )
          .on_click((_e, cx) => {
            if (enabled) this.push(cx);
          })
          .on_key_down((e, cx) => {
            if (enabled && (e.key === "enter" || e.key === "space")) {
              cx.stop_propagation();
              this.push(cx);
            }
          })
          .child(icon(b?.upstream ? "arrow-up" : "cloud-upload", 13))
          .child(
            div()
              .flex_1()
              .min_w(0)
              .truncate()
              .text_size(11)
              .child(
                this.busy === "Push"
                  ? b?.upstream
                    ? "Pushing…"
                    : "Publishing branch…"
                  : b?.upstream
                    ? "Push"
                    : "Publish branch",
              ),
          )
          .when(ahead !== null, (e) =>
            e.child(div().id("push-count").px(4).rounded(4).bg(t.background).text_size(11).child(String(ahead))),
          ),
      );
  }

  commitBox(t) {
    const count = this.staged.length;
    const enabled = Boolean(this.message.trim() && count > 0 && this.root && !this.busy && !this.loading);
    const label = this.busy === "Commit" ? "Committing…" : count ? `Commit ${count} staged` : "Commit";
    return v_flex()
      .flex_none()
      .p(10)
      .gap(8)
      .border_b(1)
      .border_color(t.border)
      .child(
        div()
          .id("commit-message")
          .w_full()
          .px(10)
          .py(6)
          .rounded(8)
          .border_1()
          .border_color(this.typing ? t.accent : t.border)
          .cursor_text()
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .child(Textarea.new(this.input).w_full().text_size(12).text_color(t.foreground)),
      )
      .child(
        div()
          .id("commit")
          .w_full()
          .h(30)
          .flex()
          .items_center()
          .justify_center()
          .rounded(8)
          .bg(enabled ? t.solid : t.raised)
          .text_color(enabled ? t.solid_foreground : t.muted)
          .text_size(12)
          .font_semibold()
          .role("button")
          .tab_stop(enabled)
          .accessibility_label(label)
          .when(enabled, (e) => e.cursor_pointer().focus((s) => s.bg(t.selected)))
          .on_click((_e, cx) => this.commit(cx))
          .on_key_down((e, cx) => {
            if (enabled && (e.key === "enter" || e.key === "space")) {
              cx.stop_propagation();
              this.commit(cx);
            }
          })
          .child(div().relative().top(1).child(icon("check", 13)))
          .child(div().ml(5).child(label)),
      )
      .when(Boolean(this.message.trim()) && !count && Boolean(this.root) && !this.loading, (e) =>
        e.child(div().text_size(11).text_color(t.dim).child("Stage changes with + to commit them")),
      );
  }

  render(cx) {
    const panelFocus = shared("custom-tabs.focus");
    if (
      !props()?.overlay &&
      panelFocus?.id === "changes" &&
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
    const event = shared(REPOSITORY_EVENT);
    if (
      event &&
      event.root === this.root &&
      (event.on ?? null) === (this.on ?? null) &&
      (event.version ?? event.at) !== this.lastRepositoryEvent
    ) {
      this.lastRepositoryEvent = event.version ?? event.at;
      invalidateReads();
      this.refresh(cx);
    }
    if (this.key() !== this.context) this.refresh(cx);
    const t = theme();
    const visible = G.SECTIONS.map((s) => ({ ...s, files: this[s.id] })).filter((s) => s.files.length > 0);
    const rows = visible.flatMap((section) => [
      { section, key: `section:${section.id}` },
      ...(this.collapsed[section.id] ? [] : fileTreeRows(section, this.collapsed)),
    ]);
    const list = div()
      .id("scm-list")
      .flex_1()
      .min_h(0)
      .p(6)
      .relative()
      .on_size_change((size, cx) => {
        const count = Math.ceil(size.height / 28) + 8;
        if (count <= this.rowViews.length) return;
        while (this.rowViews.length < count)
          this.rowViews.push(cx.new(this.RowActions, { slot: this.rowViews.length }));
        cx.notify();
      })
      .when(Boolean(rows.length), (e) =>
        e
          .child(
            v_virtual_list(
              "scm-files",
              rows.length,
              28,
              (i) => rows[i].key,
              (range) => {
                const stale = new Set();
                if (this.rowViews.length)
                  cx.timer.after(1, (c) => {
                    for (const slot of stale) {
                      const view = this.rowViews[slot];
                      if (!view) continue;
                      this.rowHover[slot] = null;
                      c.notify(view);
                    }
                  });
                return rows.slice(range.start, range.end).map((row, offset) => {
                  const slot = (range.start + offset) % this.rowViews.length,
                    action = offset < this.rowViews.length ? this.rowViews[slot] : null;
                  if (action) {
                    const previous = this.rowSlots[slot];
                    // The overlay view is cached and only repaints when notified, so one that is
                    // hovered keeps drawing its old row over whatever now sits in this slot.
                    if (
                      this.rowHover[slot] != null &&
                      (!previous || previous.key !== row.key || previous.context !== this.context)
                    )
                      stale.add(slot);
                    this.rowSlots[slot] = { ...row, context: this.context };
                  }
                  if (row.folder) return div().h(28).child(this.folderRow(row, t));
                  return div()
                    .h(28)
                    .relative()
                    .child(
                      row.section ? this.sectionHeader(row.section, row.section.files, t) : this.fileRow(row, t),
                    )
                    .when(Boolean(action), (e) => e.child(action));
                });
              },
            )
              .size_full()
              .on_item_click((key, cx) => {
                if (this.key() !== this.context) return;
                const row = rows.find((item) => item.key === key);
                if (row?.file) this.pick(row.file);
                else if (row) {
                  const key = row.section?.id ?? row.key;
                  if (this.collapsed[key]) delete this.collapsed[key];
                  else this.collapsed[key] = true;
                  setShared("tabbed-changes.sections", {
                    ...(shared("tabbed-changes.sections") ?? {}),
                    [this.sectionKey]: { ...this.collapsed },
                  });
                  cx.notify();
                }
              }),
          )
          .child(Scrollbar.vertical("scm-files").viewport_from_layout().absolute().inset_0()),
      )
      .when(!rows.length, (e) =>
        e.child(
          div()
            .p(8)
            .text_color(t.dim)
            .child(
              this.error || (this.loading ? "Loading changes…" : this.root ? "No uncommitted changes" : "No folder"),
            ),
        ),
      );

    return v_flex()
      .id("scm-panel")
      .size_full()
      .min_h(0)
      .rounded(10)
      .overflow_hidden()
      .bg(t.background)
      .border_1()
      .border_color(this.panelHovered || this.typing ? t.accent : t.border)
      .focus((s) => s.border_color(t.accent))
      .text_color(t.foreground)
      .text_size(13)
      .track_focus(this.handle)
      .on_hover((over, cx) => {
        this.panelHovered = over && window().active;
        if (this.panelHovered && !this.typing) this.handle.focus();
        cx.notify();
      })
      .on_mouse_down("left", () => this.handle.focus())
      .on_key_down((e, cx) => {
        if (e.key === "escape") {
          if (this.confirm) {
            this.confirm = null;
            cx.stop_propagation();
            cx.notify();
          } else if (this.typing) {
            this.typing = false;
            this.handle.focus();
            cx.stop_propagation();
            cx.notify();
          }
        }
      })
      .child(this.headerBar(t))
      .when(Boolean(this.root), (e) => e.child(this.commitBox(t)))
      .child(list)
      .when(["Stage", "Unstage", "Discard"].includes(this.busy), (e) =>
        e.child(
          div()
            .px(10)
            .py(6)
            .text_size(11)
            .text_color(t.muted)
            .child({ Stage: "Staging…", Unstage: "Unstaging…", Discard: "Discarding…" }[this.busy]),
        ),
      )
      .when(Boolean(this.root), (e) => e.child(this.remoteActions(t)))
      .when(Boolean(this.note), (e) =>
        e.child(
          div().px(10).py(6).border_t(1).border_color(t.border).text_size(11).text_color(t.ansi1).child(this.note),
        ),
      );
  }
}
