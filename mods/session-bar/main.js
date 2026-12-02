// Git status for the active machine, and account quota read from this machine's quota-axi.
import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { BranchPicker } from "./branch-picker.js";
import {
  spaces,
  panes,
  focused,
  exec,
  watchFolder,
  theme,
  layout,
  props,
  run,
  notify,
  openOverlay,
  closeOverlay,
  shared,
  setShared,
} from "herdr";

const NAME = "session-bar";
const ICON = (name) => `mods/${NAME}/${name}.svg`;
const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false"];
const METER = { "5h": "ansi5", "7d": "ansi2" };
const PROVIDERS = { codex: ["Codex", "codex"], claude: ["Claude", "claude"], agy: ["Antigravity", "antigravity"] };
const quotaKey = (provider) => `session-bar.quota:${provider}`;
const quotaErrorKey = (provider) => `session-bar.quota-error:${provider}`;

function where() {
  const f = focused(),
    space = spaces().find((s) => s.active);
  const pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null;
  const on =
    f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : (space?.machine ?? null);
  return {
    cwd: pane?.cwd ?? f?.cwd ?? space?.folder ?? null,
    on,
    pane,
    terminal: pane?.terminal ?? f?.terminal ?? null,
    space,
  };
}

const resetIn = (at) => {
  if (!Number.isFinite(at) || at <= Date.now()) return null;
  const minutes = Math.ceil((at - Date.now()) / 60000),
    hours = Math.floor(minutes / 60);
  return hours >= 24
    ? `${Math.floor(hours / 24)}d ${hours % 24}h`
    : hours
      ? `${hours}h ${minutes % 60}m`
      : `${minutes}m`;
};
const resetTime = (at) => {
  if (!Number.isFinite(at)) return null;
  const date = new Date(at);
  if (!Number.isFinite(date.getTime())) return null;
  const time = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  return {
    time,
    date: `${String(date.getDate()).padStart(2, "0")}/${String(date.getMonth() + 1).padStart(2, "0")}/${date.getFullYear()}`,
  };
};
function parseQuota(stdout, provider) {
  const data = JSON.parse(stdout.slice(stdout.indexOf("{")));
  const account = data.providers?.find((p) => p.provider === provider);
  return (account?.windows ?? [])
    .filter((w) => (provider === "agy" || ["session", "weekly"].includes(w.kind)) && !w.shareOf)
    .map((w) => ({
      label: provider === "agy" ? (w.label || w.id).replace(/weekly/gi, "7d") : w.kind === "session" ? "5h" : "7d",
      id: w.id,
      percent: Number.isFinite(w.percentUsed)
        ? w.percentUsed
        : Number.isFinite(w.percentRemaining)
          ? 100 - w.percentRemaining
          : null,
      resetsAt: w.resetsAt ? Date.parse(w.resetsAt) : null,
    }))
    .filter((w) => Number.isFinite(w.percent));
}

// Corners follow the shown layout's pane frame: square in a flush layout, rounded in a card one.
function frameRadius() {
  let pane = null;
  const walk = (n) => {
    if (!n || pane) return;
    if (n.content?.tab && n.content.pane) pane = n.content.pane;
    for (const c of n.children ?? []) walk(c);
  };
  try {
    walk(layout());
  } catch {}
  const r = Number(pane?.radius ?? 6);
  return Math.max(0, Math.min(6, Number.isFinite(r) ? r : 6));
}

function parseStatus(stdout) {
  const g = { branch: null, upstream: "", ahead: 0, behind: 0, changed: 0, staged: 0, untracked: 0, conflicts: 0 };
  for (const rec of stdout.split("\0")) {
    if (rec.startsWith("## ")) {
      const body = rec.slice(3);
      g.branch = body.startsWith("HEAD (no branch)")
        ? "detached"
        : (body.match(/^(?:No commits yet on |Initial commit on )?(.+?)(?:\.\.\.|\s|$)/)?.[1] ?? body);
      g.upstream = body.match(/\.\.\.(\S+)/)?.[1] ?? "";
      g.ahead = Number(body.match(/ahead (\d+)/)?.[1] ?? 0);
      g.behind = Number(body.match(/behind (\d+)/)?.[1] ?? 0);
      continue;
    }
    if (rec.length < 4) continue;
    const xy = rec.slice(0, 2);
    g.changed++;
    if (xy === "??") {
      g.untracked++;
      continue;
    }
    if (/U/.test(xy) || xy === "AA" || xy === "DD") {
      g.conflicts++;
      continue;
    }
    if (xy[0] !== " ") g.staged++;
  }
  return g;
}

// Finds the layout block that shows `mod` and makes it visible: selects it in every stack
// on the way and shows every node above it. False when the layout has no such block.
function revealMod(mod) {
  const path = [];
  const walk = (n) => {
    if (!n) return false;
    path.push(n);
    if (n.content?.mod === mod) return true;
    for (const c of n.children ?? []) if (walk(c)) return true;
    path.pop();
    return false;
  };
  let found = false;
  try {
    found = walk(layout());
  } catch {}
  if (!found) return false;
  path.forEach((n, i) => {
    if (n.type === "stack" && path[i + 1]?.id) run("layout.select", { stack: n.id, child: path[i + 1].id });
    if (i > 0 && n.id) run("layout.show", { id: n.id });
  });
  return true;
}

export default class SessionBar extends View {
  init(_props, cx) {
    this.popup = props()?.popup ?? null;
    if (props()?.role === "branches") {
      this.picker = new BranchPicker();
      this.picker.init(cx);
      return;
    }
    if (this.popup) return;
    this.git = null;
    const provider = localStorage.getItem("quota-provider");
    this.quotaProvider = Object.hasOwn(PROVIDERS, provider) ? provider : "codex";
    this.width = 1000;
    cx.timer.every(8000, (cx) => this.refresh(cx));
    cx.timer.every(120000, (cx) => this.readQuota(cx));
  }

  // ── git ──────────────────────────────────────────────────────────────────────────────
  refresh(cx) {
    const { cwd, on } = where();
    if (!cwd) {
      this.git = null;
      return;
    }
    if (this.loading) {
      this.again = true;
      return;
    }
    const key = JSON.stringify([cwd, on]);
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        const g = (args) => exec("git", [...READ, ...args], { cwd, on });
        const top = await g(["rev-parse", "--show-toplevel"]).catch(() => null);
        if (top?.code !== 0) {
          if (this.key === key) this.git = null;
          return;
        }
        const [status, stash] = await Promise.all([
          g(["status", "--porcelain=v1", "-z", "-b", "--untracked-files=normal"]),
          g(["rev-list", "--walk-reflogs", "--count", "refs/stash"]).catch(() => null),
        ]);
        if (this.key !== key || status.code !== 0) return;
        this.git = {
          ...parseStatus(status.stdout),
          stash: stash?.code === 0 ? Number(stash.stdout.trim()) || 0 : 0,
          top: top.stdout.trim(),
          cwd,
          on,
        };
        this.watchRepo(this.git.top, on, cx);
      } catch {
        if (this.key === key) this.git = null;
      } finally {
        this.loading = false;
        if (this.again) {
          this.again = false;
          this.refresh(cx);
        }
        cx.notify();
      }
    });
  }

  watchRepo(top, on, cx) {
    if (on || this.watched === top) return;
    this.watched = top;
    cx.spawn(async (cx) => {
      try {
        while (this.watched === top) {
          await watchFolder(top);
          if (this.watched === top) this.refresh(cx);
        }
      } catch {
        if (this.watched === top) this.watched = null;
      }
    });
  }

  readQuota(cx) {
    if (this.quotaLoading) return;
    this.quotaLoading = true;
    cx.spawn(async (cx) => {
      let output = null;
      try {
        let r = await exec("quota-axi", ["--json"]).catch(() => null);
        if (r?.code !== 0) r = await exec("sh", ["-c", 'exec "${SHELL:-/bin/sh}" -lic "quota-axi --json" </dev/null']);
        if (r.code === 0) output = r.stdout;
      } catch {}
      for (const provider of Object.keys(PROVIDERS)) {
        let meters = null;
        try {
          if (output) meters = parseQuota(output, provider);
        } catch {}
        if (meters?.length) setShared(quotaKey(provider), { meters, at: Date.now() });
        setShared(quotaErrorKey(provider), !meters?.length);
      }
      this.quotaLoading = false;
      cx.notify();
    });
  }

  // ── actions ──────────────────────────────────────────────────────────────────────────
  openPanel(mod) {
    if (!revealMod(mod)) run("pane.split", { direction: "right", mod });
  }

  openPopup(kind, height) {
    openOverlay({
      mod: NAME,
      kind: "popup",
      width: 280,
      height,
      props: {
        popup: {
          kind,
          git: this.git,
        },
      },
    });
  }

  openQuota(meter, info, stale) {
    openOverlay({
      mod: NAME,
      kind: "popup",
      at: "pointer",
      width: 280,
      height: 200,
      props: { popup: { kind: "quota", meter, at: info.at, stale } },
    });
  }

  // ── drawing ──────────────────────────────────────────────────────────────────────────
  chip(id, t, R, { icon, iconColor, color, tip, label, onClick }, ...kids) {
    return h_flex()
      .id(id)
      .h(20)
      .px(7)
      .gap(5)
      .flex_none()
      .items_center()
      .rounded(R)
      .text_size(12)
      .text_color(color ?? t.muted)
      .when(Boolean(tip), (el) => el.tooltip(tip))
      .when(Boolean(label), (el) => el.accessibility_label(label))
      .when(Boolean(onClick), (el) =>
        el
          .cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => {
            onClick(cx);
            cx.notify();
          }),
      )
      .when(Boolean(icon), (el) =>
        el.child(
          svg(ICON(icon))
            .size(11)
            .flex_none()
            .text_color(iconColor ?? color ?? t.dim),
        ),
      )
      .children(kids.filter((k) => k !== null && k !== undefined && k !== ""));
  }

  meterColor(t, label, pct) {
    return pct >= 95 ? t.ansi1 : pct >= 80 ? t.ansi3 : (t[METER[label] ?? "accent"] ?? t.accent);
  }

  track(t, pct, color, w = 46, h = 4) {
    return div()
      .w(w)
      .h(h)
      .flex_none()
      .bg(t.raised)
      .child(
        div()
          .h_full()
          .w(Math.max(pct > 0 ? 2 : 0, (w * pct) / 100))
          .bg(color),
      );
  }

  renderPopup() {
    const t = theme(),
      p = this.popup,
      close = () => closeOverlay(props().overlay);
    if (p.kind === "provider") {
      return v_flex()
        .size_full()
        .p(6)
        .gap(2)
        .bg(t.popover ?? t.surface)
        .child(div().px(8).py(4).text_size(11).text_color(t.dim).child("Usage provider"))
        .children(
          p.providers.map((provider) => {
            const [name, icon] = PROVIDERS[provider];
            const select = () => {
              localStorage.setItem("quota-provider", provider);
              setShared("session-bar.provider", provider);
              close();
            };
            return h_flex()
              .id(`sb-provider-${provider}`)
              .h(34)
              .px(8)
              .gap(9)
              .items_center()
              .rounded(frameRadius())
              .cursor_pointer()
              .role("button")
              .tab_stop(true)
              .accessibility_label(`${name} usage${p.provider === provider ? ", selected" : ""}`)
              .hover((s) => s.bg(t.hover))
              .focus((s) => s.bg(t.hover))
              .on_click(select)
              .on_key_down((event) => {
                if (event.key === "enter" || event.key === "space") select();
              })
              .child(image(`icons/${icon}.svg`).size(16).flex_none())
              .child(div().flex_1().text_size(12).text_color(t.foreground).child(name))
              .when(p.provider === provider, (el) => el.child(svg(ICON("check")).size(13).text_color(t.accent)));
          }),
        );
    }
    if (p.kind === "agy-usage") {
      return v_flex()
        .size_full()
        .p(12)
        .gap(8)
        .bg(t.popover ?? t.surface)
        .child(div().font_semibold().text_color(t.foreground).child("Antigravity limits"))
        .child(
          v_flex()
            .id("sb-agy-limits")
            .flex_1()
            .min_h(0)
            .gap(8)
            .overflow_y_scrollbar()
            .children(
              p.meters.map((m) =>
                v_flex()
                  .gap(3)
                  .child(
                    h_flex()
                      .gap(8)
                      .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(m.label))
                      .child(
                        div()
                          .text_color(t.muted)
                          .child(`${Math.round(100 - m.percent)}%`),
                      ),
                  )
                  .child(this.track(t, 100 - m.percent, this.meterColor(t, m.label, m.percent), 240, 4))
                  .when(Boolean(resetTime(m.resetsAt)), (el) =>
                    el.child(
                      div()
                        .text_size(10)
                        .text_color(t.dim)
                        .child(`Resets ${resetTime(m.resetsAt).date} ${resetTime(m.resetsAt).time}`),
                    ),
                  ),
              ),
            ),
        );
    }
    if (p.kind === "quota") {
      const m = p.meter,
        remaining = Math.max(0, Math.min(100, 100 - m.percent));
      const reset = resetTime(m.resetsAt),
        countdown = resetIn(m.resetsAt);
      const line = (name, value) =>
        h_flex()
          .items_center()
          .justify_between()
          .child(div().text_color(t.dim).child(name))
          .child(div().text_color(t.foreground).child(value));
      return v_flex()
        .size_full()
        .p(14)
        .gap(9)
        .bg(t.popover ?? t.surface)
        .text_size(12)
        .child(
          div()
            .font_semibold()
            .text_color(t.foreground)
            .child(m.label === "5h" ? "5-hour limit" : m.label === "7d" ? "7d limit" : m.label),
        )
        .child(
          h_flex()
            .items_center()
            .gap(6)
            .child(
              div()
                .text_size(24)
                .font_semibold()
                .text_color(t.foreground)
                .child(`${Math.round(remaining)}%`),
            )
            .child(div().text_color(t.dim).child("remaining")),
        )
        .child(this.track(t, remaining, this.meterColor(t, m.label, m.percent), 252, 5))
        .child(line("Resets", reset ? `${reset.time} · ${reset.date}` : "Unavailable"))
        .child(line("Time remaining", countdown ?? (reset ? "Reset time passed" : "Unavailable")))
        .child(
          div()
            .text_size(10)
            .text_color(p.stale ? t.ansi3 : t.dim)
            .child(`${p.stale ? "Stale · " : ""}Updated ${Math.max(0, Math.floor((Date.now() - p.at) / 60000))}m ago`),
        );
    }
    const item = (id, label, sub, act) =>
      v_flex()
        .id(id)
        .px(10)
        .py(6)
        .gap(1)
        .rounded(frameRadius())
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_click(() => {
          close();
          act();
        })
        .child(div().text_size(12.5).text_color(t.foreground).child(label))
        .when(Boolean(sub), (el) => el.child(div().text_size(11).text_color(t.dim).child(sub)));
    const gitRun = (args, doing, done) => {
      const g = p.git;
      notify({ title: `${doing}…`, level: "info", timeout: 1500 });
      exec("git", args, { cwd: g.cwd, on: g.on })
        .then((r) =>
          notify(
            r.code === 0
              ? { title: done, body: (r.stderr || r.stdout).trim().split("\n").pop(), level: "success", timeout: 3000 }
              : { title: `${doing} failed`, body: (r.stderr || r.stdout).trim(), level: "error", timeout: 6000 },
          ),
        )
        .catch((e) =>
          notify({ title: `${doing} failed`, body: String(e?.message ?? e), level: "error", timeout: 6000 }),
        );
    };
    if (p.kind === "git") {
      const g = p.git,
        up = g.upstream || "its upstream";
      return v_flex()
        .id("sb-git")
        .size_full()
        .p(5)
        .bg(t.popover ?? t.surface)
        .children(
          [
            g.ahead
              ? item("sb-push", `Push ${g.ahead} commit${g.ahead === 1 ? "" : "s"}`, `to ${up}`, () =>
                  gitRun(["push"], "Pushing", "Pushed"),
                )
              : null,
            g.behind
              ? item("sb-pull", `Pull ${g.behind} commit${g.behind === 1 ? "" : "s"}`, `from ${up}`, () =>
                  gitRun(["pull", "--ff-only"], "Pulling", "Pulled"),
                )
              : null,
            item("sb-fetch", "Fetch", "update ↑ ↓ from the remote", () => gitRun(["fetch"], "Fetching", "Fetched")),
          ].filter(Boolean),
        );
    }
  }

  close() {
    this.picker?.close();
  }

  render(cx) {
    if (this.picker) return this.picker.render(cx);
    if (this.popup) return this.renderPopup();
    const t = theme(),
      w = where();
    const key = JSON.stringify([w.cwd, w.on]);
    if (key !== this.key) {
      this.key = key;
      this.git = null;
      this.refresh(cx);
    }
    if (!this.quotaStarted) {
      this.quotaStarted = true;
      this.readQuota(cx);
    }
    const provider = shared("session-bar.provider") ?? this.quotaProvider;
    const providers = ["codex", "claude", ...(shared(quotaKey("agy")) || provider === "agy" ? ["agy"] : [])];
    const R = frameRadius(),
      g = this.git,
      i = shared(quotaKey(provider)),
      wide = this.width >= 900,
      mid = this.width >= 620;
    const quotaError = shared(quotaErrorKey(provider)) === true;
    const stale = Boolean(i && (quotaError || Date.now() - i.at > 600000));
    const branch = g?.branch ?? w.pane?.branch ?? w.space?.branch ?? null;
    const chip = (id, opts, ...kids) => this.chip(id, t, R, opts, ...kids);
    const left = [
      branch
        ? chip(
            "sb-branch",
            {
              icon: "git-branch",
              iconColor: t.muted,
              color: t.foreground,
              label: `Branch ${branch}; switch branch`,
              tip: g?.upstream ? `Tracks ${g.upstream} · click to switch branch` : "Click to switch branch",
              onClick: () => {
                if (!g) return;
                openOverlay({
                  mod: "session-bar",
                  kind: "dialog",
                  width: 520,
                  height: 420,
                  props: { role: "branches", source: { root: g.top, on: g.on } },
                });
              },
            },
            div()
              .max_w(wide ? 260 : 160)
              .truncate()
              .child(branch),
            svg(ICON("chevron-down")).size(11).text_color(t.dim),
          )
        : null,
      g?.ahead
        ? chip(
            "sb-ahead",
            {
              icon: "arrow-up",
              color: t.ansi6,
              tip: `${g.ahead} to push`,
              onClick: () => this.openPopup("git", g.behind ? 3 * 44 + 10 : 2 * 44 + 10),
            },
            String(g.ahead),
          )
        : null,
      g?.behind
        ? chip(
            "sb-behind",
            {
              icon: "arrow-down",
              color: t.ansi4,
              tip: `${g.behind} to pull`,
              onClick: () => this.openPopup("git", g.ahead ? 3 * 44 + 10 : 2 * 44 + 10),
            },
            String(g.behind),
          )
        : null,
      g?.changed
        ? chip(
            "sb-changed",
            {
              icon: "pencil",
              iconColor: t.muted,
              color: t.ansi11 ?? t.ansi3,
              tip: `${g.changed} uncommitted (${g.untracked} untracked) · open Changes`,
              onClick: () => this.openPanel("tabbed-changes"),
            },
            String(g.changed),
          )
        : null,
      g?.staged && mid
        ? chip("sb-staged", { icon: "plus", color: t.ansi2, tip: `${g.staged} staged` }, String(g.staged))
        : null,
      g?.conflicts
        ? chip(
            "sb-conflicts",
            {
              icon: "triangle-alert",
              color: t.ansi1,
              tip: `${g.conflicts} with conflicts · open Changes`,
              onClick: () => this.openPanel("tabbed-changes"),
            },
            String(g.conflicts),
          )
        : null,
      g?.stash && mid
        ? chip(
            "sb-stash",
            { icon: "archive", color: t.dim, tip: `${g.stash} stash${g.stash === 1 ? "" : "es"}` },
            String(g.stash),
          )
        : null,
    ].filter(Boolean);
    const right = [
      chip(
        "sb-quota-provider",
        {
          tip: "Choose usage provider",
          label: `${PROVIDERS[provider][0]} usage; choose provider`,
          onClick: () =>
            openOverlay({
              mod: NAME,
              kind: "popup",
              at: "pointer",
              width: 190,
              height: providers.length === 3 ? 144 : 108,
              props: { popup: { kind: "provider", provider, providers } },
            }),
        },
        image(`icons/${PROVIDERS[provider][1]}.svg`).size(14).flex_none(),
        PROVIDERS[provider][0],
        svg(ICON("chevron-down")).size(11).text_color(t.dim),
      ),
      ...(provider === "agy" && i?.meters?.length > 2
        ? [
            chip(
              "sb-agy-usage",
              {
                label: `Antigravity: ${i.meters.length} limits; open usage details`,
                onClick: () =>
                  openOverlay({
                    mod: NAME,
                    kind: "popup",
                    at: "pointer",
                    width: 280,
                    height: 300,
                    props: { popup: { kind: "agy-usage", meters: i.meters } },
                  }),
              },
              `All ${i.meters.length}`,
            ),
          ]
        : []),
      ...(provider === "agy" ? (i?.meters ?? []).slice(0, 2) : (i?.meters ?? [])).map((m) =>
        chip(
          `sb-m-${m.id ?? m.label}`,
          {
            tip: `${m.label} · ${Math.round(100 - m.percent)}% remaining`,
            label: `${m.label}: ${Math.round(100 - m.percent)}% remaining; open quota details`,
            onClick: () => this.openQuota(m, i, stale),
          },
          div().max_w(110).truncate().text_color(t.dim).child(m.label),
          this.track(t, 100 - m.percent, this.meterColor(t, m.label, m.percent)),
          div().child(`${Math.round(100 - m.percent)}%`),
          ...(resetTime(m.resetsAt)
            ? [
                div()
                  .text_color(t.dim)
                  .child(`${m.label !== "5h" ? `${resetTime(m.resetsAt).date} ` : ""}${resetTime(m.resetsAt).time}`),
              ]
            : []),
        ),
      ),
      ...(stale ? [div().text_size(10).text_color(t.ansi3).child("Stale")] : []),
      ...(!i
        ? [
            div()
              .text_size(11)
              .text_color(t.dim)
              .child(quotaError && !this.quotaLoading ? "Quota unavailable" : "Loading quota…"),
          ]
        : []),
    ];
    return h_flex()
      .id(NAME)
      .size_full()
      .px(14)
      .gap(8)
      .items_center()
      .overflow_hidden()
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .text_size(12)
      .text_color(t.muted)
      .on_size_change((size, cx) => {
        if (Math.abs(size.width - this.width) > 8) {
          this.width = size.width;
          cx.notify();
        }
      })
      .children(left)
      .child(div().flex_1().min_w(8))
      .children(right);
  }
}
