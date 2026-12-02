// Checkout dialog opened from the branch chip.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, v_virtual_list, Scrollbar } from "gpui-base";
import { props, exec, theme, closeOverlay, setShared } from "herdr";

const ROW = 34;
const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false"];
// Same key Source Control watches, so its lists refresh after a checkout.
const REPOSITORY_EVENT = "tabbed-changes.repository-changed";
const icon = (name, size) => svg(`mods/session-bar/${name}.svg`).size(size).flex_none();
const tidy = (text) =>
  String(text ?? "")
    .trim()
    .split("\n")
    .slice(-8)
    .join("\n")
    .slice(-500);

async function currentBranch(git) {
  let ref = null,
    sha = null;
  try {
    ref = (await git(["symbolic-ref", "--quiet", "HEAD"])).trim();
  } catch {}
  try {
    sha = (await git(["rev-parse", "--verify", "HEAD"])).trim();
  } catch {}
  return { ref, sha };
}
async function listBranches(git) {
  const text = await git([
    "for-each-ref",
    "--sort=-committerdate",
    "--format=%(refname)%09%(HEAD)%09%(upstream)%09%(worktreepath)",
    "refs/heads/",
  ]);
  return text
    .trimEnd()
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [ref, head, , worktree] = line.split("\t");
      return { ref, name: ref.slice(11), current: head === "*", worktree: worktree || null };
    });
}
async function switchBranch(git, selected, expected) {
  const current = await currentBranch(git);
  if (current.ref !== expected.ref || current.sha !== expected.sha)
    throw new Error("The current branch changed. Refresh the branch picker and try again.");
  const branch = (await listBranches(git)).find((b) => b.ref === selected.ref);
  if (!branch) throw new Error("That branch no longer exists. Refresh the picker.");
  if (branch.current) return;
  if (branch.worktree) throw new Error("This branch is checked out in another worktree.");
  await git(["switch", "--no-guess", "--", branch.name]);
}

function iconButton(id, name, t, onClick, title) {
  return div()
    .id(id)
    .w(24)
    .h(24)
    .flex_none()
    .flex()
    .items_center()
    .justify_center()
    .rounded(6)
    .cursor_pointer()
    .role("button")
    .tab_stop(true)
    .text_color(t.muted)
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .focus((s) => s.bg(t.selected).text_color(t.foreground))
    .tooltip(title)
    .accessibility_label(title)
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
    .child(icon(name, 14));
}

export class BranchPicker {
  init(cx) {
    const p = props() ?? {};
    this.source = p.source;
    this.overlay = p.overlay;
    this.branches = [];
    this.search = "";
    this.loading = false;
    this.busy = false;
    this.input = InputState.new({ placeholder: "Search branches" });
    this.input.on("change", (_e, cx) => {
      this.search = this.input.value();
      cx.notify();
    });
    this.input.focus();
    this.refresh(cx);
  }
  async git(args, read = false) {
    if (!this.source?.root) throw new Error("No repository selected.");
    const r = await exec("env", ["GIT_TERMINAL_PROMPT=0", "git", ...(read ? READ : []), ...args], {
      cwd: this.source.root,
      on: this.source.on ?? null,
    });
    if (r.code !== 0) throw new Error(tidy(r.stderr || r.stdout) || "Git command failed.");
    return r.stdout;
  }
  refresh(cx) {
    if (this.loading || this.busy) return;
    this.loading = true;
    this.error = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        this.expected = await currentBranch((args) => this.git(args, true));
        this.branches = (await listBranches((args) => this.git(args, true))).sort(
          (a, b) => Number(b.current) - Number(a.current),
        );
      } catch (e) {
        this.error = String(e.message ?? e);
      } finally {
        this.loading = false;
        cx.notify();
      }
    });
  }
  choose(ref, cx) {
    if (this.loading || this.busy) return;
    const branch = this.branches.find((b) => b.ref === ref);
    if (!branch) return;
    if (branch.current) {
      closeOverlay(this.overlay);
      return;
    }
    this.busy = true;
    this.error = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await switchBranch((args) => this.git(args), branch, this.expected);
        setShared(REPOSITORY_EVENT, {
          root: this.source.root,
          on: this.source.on ?? null,
          version: `${Date.now()}-${Math.random()}`,
        });
        closeOverlay(this.overlay);
      } catch (e) {
        this.error = String(e.message ?? e);
      } finally {
        this.busy = false;
        cx.notify();
      }
    });
  }
  close() {
    this.input.release();
  }
  render() {
    const t = theme(),
      query = this.search.toLowerCase();
    const shown = this.branches
      .filter((b) => b.name.toLowerCase().includes(query))
      .map((branch) => ({ key: `branch:${branch.ref}`, branch }));
    const list = v_virtual_list(
      "branch-picker-list",
      shown.length,
      ROW,
      (i) => shown[i].key,
      (range) =>
        shown.slice(range.start, range.end).map((row) =>
          h_flex()
            .h(ROW)
            .w_full()
            .pl(10)
            .pr(10)
            .gap(8)
            .items_center()
            .bg(row.branch.current ? t.selected : t.surface)
            .child(icon("git-branch", 14).text_color(t.muted))
            .child(div().flex_1().min_w(0).truncate().child(row.branch.name))
            .child(
              div()
                .flex_none()
                .text_size(11)
                .text_color(t.dim)
                .child(row.branch.current ? "current" : row.branch.worktree ? "in worktree" : "local"),
            ),
        ),
    )
      .on_item_click((key, cx) => this.choose(key.slice(7), cx))
      .size_full();
    return v_flex()
      .size_full()
      .min_h(0)
      .p(12)
      .gap(8)
      .bg(t.surface)
      .text_color(t.foreground)
      .text_size(13)
      .child(
        h_flex()
          .items_center()
          .gap(6)
          .child(div().flex_1().font_semibold().child(this.busy ? "Switching branch…" : "Checkout branch"))
          .child(iconButton("branches-refresh", "refresh", t, (cx) => this.refresh(cx), "Refresh branches"))
          .child(
            iconButton(
              "branches-close",
              "x",
              t,
              () => {
                if (!this.busy) closeOverlay(this.overlay);
              },
              "Close",
            ),
          ),
      )
      .child(div().text_size(11).text_color(t.dim).truncate().child(this.source?.root ?? ""))
      .child(Input.new(this.input).h(30).px(8).border(1).border_color(t.input).rounded(4).bg(t.background))
      .when(Boolean(this.error), (el) => el.child(div().text_size(12).text_color(t.ansi1).child(this.error)))
      .child(
        div()
          .flex_1()
          .min_h(0)
          .relative()
          .child(list)
          .child(Scrollbar.vertical("branch-picker-list").viewport_from_layout().absolute().inset_0()),
      )
      .when(!shown.length, (el) =>
        el.child(div().text_color(t.dim).child(this.loading ? "Loading branches…" : "No matching branches")),
      )
      .child(div().text_size(11).text_color(t.dim).child("Select a branch to switch to it"));
  }
}
