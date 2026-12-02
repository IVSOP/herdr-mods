import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { spaces, panes, focused, shared, theme, exec, appHome, window, machines, props } from "herdr";

const PYTHON = "python3";
const GIO = "gio";

export function currentRepository() {
  const space = spaces().find((s) => s.active);
  const focus = focused();
  const pane = focus?.pane ? panes().find((p) => p.pane === focus.pane) : null;
  const on =
    focus?.pane === null
      ? focus.terminal?.includes("/")
        ? focus.terminal.split("/")[0]
        : null
      : (space?.machine ?? null);
  return { cwd: pane?.cwd || focus?.cwd || space?.folder, on };
}

const key = (source) => JSON.stringify([source.on, source.cwd]);

function age(iso) {
  const seconds = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (!Number.isFinite(seconds)) return null;
  if (seconds < 90) return "just now";
  if (seconds < 5400) return `${Math.round(seconds / 60)}m ago`;
  if (seconds < 129600) return `${Math.round(seconds / 3600)}h ago`;
  return `${Math.round(seconds / 86400)}d ago`;
}

export default class Crit extends View {
  init(_props, cx) {
    this.busy = null; // "start" | "stop" while an action runs
    this.error = null;
    this.review = null; // { running, url, tunnel } for the current repository
    this.checked = null;
    this.checking = false;
    this.tunnels = new Map();
    this.handle = cx.focus_handle();
    this.hovered = false;
    cx.timer.every(5000, (cx) => this.refresh(cx));
  }

  launcher(action, source, ...extra) {
    return exec(PYTHON, [
      `${appHome()}/mods/crit/launch.py`,
      action,
      source.cwd,
      source.on ?? "",
      `${appHome()}/data/crit`,
      ...extra,
    ]);
  }

  remember(review) {
    this.review = review;
    if (review.tunnel) this.tunnels.set(review.tunnel.control, review.tunnel);
  }

  refresh(cx) {
    const source = currentRepository();
    if (this.busy || this.checking || !source.cwd) return;
    const requested = key(source);
    this.checking = true;
    cx.spawn(async (cx) => {
      try {
        const result = await this.launcher("status", source);
        if (this.busy || requested !== key(currentRepository())) return;
        if (result.code !== 0) throw new Error(result.stderr.trim() || "Could not read Crit status.");
        this.remember(JSON.parse(result.stdout));
        this.checked = requested;
        if (this.error?.startsWith("Status:")) this.error = null;
      } catch (error) {
        this.review = null;
        this.checked = requested;
        this.error = `Status: ${String(error.message ?? error)}`;
      } finally {
        this.checking = false;
        cx.notify();
      }
    });
  }

  // Runs a launcher action for `source`, then refreshes. `then` receives the parsed result.
  act(kind, action, source, cx, then) {
    if (this.busy || !source.cwd) return;
    this.busy = kind;
    this.error = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const result = await this.launcher(action, source);
        if (result.code !== 0) throw new Error(result.stderr.trim() || `Could not ${kind} Crit.`);
        const parsed = JSON.parse(result.stdout);
        if (key(source) === key(currentRepository())) {
          for (const tunnel of this.review?.tunnel ? [this.review.tunnel] : []) this.tunnels.delete(tunnel.control);
          if (action === "start") this.remember({ ...parsed, running: true, servers: this.review?.servers });
          else this.review = { ...this.review, ...parsed };
          this.checked = key(source);
        } else if (parsed.tunnel) this.tunnels.set(parsed.tunnel.control, parsed.tunnel);
        if (this.closed) {
          await this.close();
          return;
        }
        if (then) await then(parsed);
      } catch (error) {
        this.error = String(error.message ?? error);
      } finally {
        this.busy = null;
        cx.notify();
        this.refresh(cx);
      }
    });
  }

  start(cx, source = currentRepository()) {
    this.act("start", "start", source, cx, (review) => this.open(review.url));
  }

  stop(cx, source = currentRepository()) {
    this.act("stop", "stop", source, cx);
  }

  // Opens (or stops) the review of a single document without touching the repository review.
  document(kind, server, machine, cx) {
    if (this.busy) return;
    const stopping = kind === "stop";
    this.busy = stopping ? "stop" : "start";
    this.error = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const source = { cwd: server.cwd, on: machine };
        const result = await (stopping
          ? this.launcher("stop-file", source, server.file)
          : this.launcher("open-file", source, `${server.cwd}/${server.file}`));
        if (result.code !== 0) throw new Error(result.stderr.trim() || `Could not ${kind} the document review.`);
        const parsed = JSON.parse(result.stdout);
        if (parsed.tunnel) this.tunnels.set(parsed.tunnel.control, parsed.tunnel);
        if (!stopping) await this.open(parsed.url);
      } catch (error) {
        this.error = String(error.message ?? error);
      } finally {
        this.busy = null;
        cx.notify();
        this.refresh(cx);
      }
    });
  }

  stopAll(cx) {
    this.act("stop-all", "stop-all", currentRepository(), cx);
  }

  async open(url) {
    const platform = window()?.platform;
    const opened =
      platform === "macos"
        ? await exec("open", [url])
        : await exec("sh", ["-c", 'exec "$1" open "$2" </dev/null >/dev/null 2>&1', "crit-open", GIO, url]);
    if (opened.code !== 0) throw new Error(`Open ${url} in your browser. ${opened.stderr.trim()}`);
  }

  async close() {
    this.closed = true;
    await Promise.all(
      [...this.tunnels.values()].map((tunnel) =>
        exec("ssh", ["-S", tunnel.control, "-O", "exit", "--", tunnel.target]).catch(() => {}),
      ),
    );
  }

  button(id, label, enabled, primary, action, description, compact = false, icon = null) {
    const t = theme();
    return div()
      .id(id)
      .h(compact ? 26 : 30)
      .when(compact, (e) => e.px(10).flex_none())
      .when(!compact, (e) => e.flex_1())
      .min_w(0)
      .flex()
      .items_center()
      .justify_center()
      .rounded(6)
      .text_size(12)
      .font_semibold()
      .border(1)
      .border_color(primary ? t.border : t.input)
      .bg(primary ? t.raised : t.surface)
      .text_color(enabled ? (primary ? t.foreground : t.muted) : t.dim)
      .role("button")
      .tab_stop(enabled)
      .accessibility_label(description)
      .tooltip(description)
      .when(enabled, (e) =>
        e
          .cursor_pointer()
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .focus((s) => s.border_color(t.accent)),
      )
      .on_click((_e, cx) => enabled && action(cx))
      .on_key_down((e, cx) => {
        if (enabled && (e.key === "enter" || e.key === "space")) {
          cx.stop_propagation();
          action(cx);
        }
      })
      .when(Boolean(icon), (e) => e.gap(6).child(svg(`mods/crit/icons/${icon}.svg`).size(13).flex_none()))
      .child(label);
  }

  // "Label  value" on one line, like the Files header: white title, gray detail.
  row(label, value, color, copy) {
    const t = theme();
    return h_flex()
      .gap(8)
      .items_center()
      .child(div().flex_none().font_semibold().text_color(t.foreground).child(label))
      .child(
        div()
          .when(!copy, (e) => e.flex_1())
          .min_w(0)
          .text_size(12)
          .text_color(color ?? t.dim)
          .whitespace_normal()
          .child(value),
      )
      .when(Boolean(copy), (e) => {
        const done = this.copied === value;
        return e.child(
          div()
            .id(`crit-copy-${label}`)
            .flex_none()
            .size(22)
            .flex()
            .items_center()
            .justify_center()
            .rounded(4)
            .cursor_pointer()
            .role("button")
            .accessibility_label(`Copy ${label.toLowerCase()}`)
            .tooltip(done ? "Copied" : `Copy ${label.toLowerCase()}`)
            .hover((s) => s.bg(t.hover))
            .on_click((_e, cx) => {
              cx.write_to_clipboard(value);
              this.copied = value;
              cx.notify();
              cx.timer.after(1500, () => {
                if (this.copied === value) {
                  this.copied = null;
                  cx.notify();
                }
              });
            })
            .child(
              svg(`mods/crit/icons/${done ? "check" : "copy"}.svg`)
                .size(13)
                .flex_none()
                .text_color(done ? t.ansi2 : t.dim),
            ),
        );
      });
  }

  serverRow(server, i, machine, idle) {
    const t = theme();
    const name = server.cwd.split("/").filter(Boolean).pop() ?? server.cwd;
    const source = { cwd: server.cwd, on: machine };
    const started = age(server.started_at);
    return v_flex()
      .id(`crit-server-${i}`)
      .gap(6)
      .px(10)
      .py(8)
      .rounded(6)
      .border(1)
      .border_color(server.current ? t.accent : t.border)
      .bg(t.surface)
      .child(
        h_flex()
          .gap(8)
          .items_center()
          .child(div().min_w(0).truncate().font_semibold().text_color(t.foreground).child(name))
          .when(server.current, (e) => e.child(div().text_size(11).text_color(t.accent).child("current")))
          .child(div().flex_1()),
      )
      .child(div().min_w(0).truncate().text_size(11).text_color(t.dim).child(server.cwd))
      .child(
        div()
          .text_size(11)
          .text_color(t.muted)
          .child(
            [
              server.branch,
              server.id ? `session ${server.id}` : null,
              `port ${server.port}`,
              server.pid ? `pid ${server.pid}` : null,
              started,
            ]
              .filter(Boolean)
              .join(" · "),
          ),
      )
      .child(
        h_flex()
          .gap(8)
          .child(
            this.button(
              `crit-server-open-${i}`,
              "Open",
              idle,
              true,
              (cx) => this.start(cx, source),
              `Open the review for ${name}`,
              true,
              "open",
            ),
          )
          .child(
            this.button(
              `crit-server-stop-${i}`,
              "Stop",
              idle,
              false,
              (cx) => this.stop(cx, source),
              `Stop the review server for ${name}`,
              true,
              "stop",
            ),
          ),
      );
  }

  documentRow(server, i, machine, idle) {
    const t = theme();
    return v_flex()
      .id(`crit-document-${i}`)
      .gap(6)
      .px(10)
      .py(8)
      .rounded(6)
      .border(1)
      .border_color(t.border)
      .bg(t.surface)
      .child(
        h_flex()
          .gap(8)
          .items_center()
          .child(div().flex_none().size(6).rounded(3).bg(t.ansi2))
          .child(
            div().min_w(0).truncate().font_semibold().text_color(t.foreground).tooltip(server.file).child(server.file),
          ),
      )
      .child(div().min_w(0).truncate().text_size(11).text_color(t.dim).tooltip(server.cwd).child(server.cwd))
      .child(
        div()
          .text_size(11)
          .text_color(t.muted)
          .child(
            [server.id ? `session ${server.id}` : null, `port ${server.port}`, age(server.started_at)]
              .filter(Boolean)
              .join(" · "),
          ),
      )
      .child(
        h_flex()
          .gap(8)
          .child(
            this.button(
              `crit-document-open-${i}`,
              "Open",
              idle,
              true,
              (cx) => this.document("open", server, machine, cx),
              `Open the review of ${server.file}`,
              true,
              "open",
            ),
          )
          .child(
            this.button(
              `crit-document-stop-${i}`,
              "Stop",
              idle,
              false,
              (cx) => this.document("stop", server, machine, cx),
              `Stop the review of ${server.file}`,
              true,
              "stop",
            ),
          ),
      );
  }

  documentSection(known, source, idle) {
    const documents = (known?.servers ?? []).filter((server) => server.file);
    if (!documents.length) return null;
    const machine = source.on ?? null;
    return v_flex()
      .gap(10)
      .child(this.row("Documents", `${documents.length} open`))
      .children(documents.map((server, i) => this.documentRow(server, i, machine, idle)));
  }

  serverSection(known, source, idle) {
    const t = theme();
    const others = (known?.servers ?? []).filter((server) => !server.current && !server.file);
    const machine = source.on ?? null;
    return v_flex()
      .gap(10)
      .child(this.row("Other sessions", known ? `${others.length} running` : "Checking…"))
      .when(Boolean(known) && !others.length, (e) =>
        e.child(
          div()
            .text_size(12)
            .text_color(t.muted)
            .whitespace_normal()
            .child(`No other sessions running for Crit on ${machine ?? "this machine"}.`),
        ),
      )
      .children(others.map((server, i) => this.serverRow(server, i, machine, idle)))
      .when(others.length > 1, (e) =>
        e.child(
          h_flex().child(
            this.button(
              "crit-stop-all",
              this.busy === "stop-all" ? "Stopping…" : `Stop all (${others.length})`,
              idle,
              false,
              (cx) => this.stopAll(cx),
              "Stop every other Crit review on this machine and close their tunnels",
              false,
              "stop",
            ),
          ),
        ),
      );
  }

  render(cx) {
    // Selecting the Crit tab in the panel strip focuses it, like the other panels.
    const panelFocus = shared("custom-tabs.focus");
    if (
      !props()?.overlay &&
      panelFocus?.id === "crit" &&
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
    const t = theme();
    const source = currentRepository();
    const known = this.checked === key(source) ? this.review : null;
    if (source.cwd && this.checked !== key(source) && !this.checking && !this.busy) this.refresh(cx);
    const running = Boolean(known?.running);
    const idle = Boolean(source.cwd) && !this.busy;
    const [status, dot] =
      this.busy === "start"
        ? ["Starting…", t.ansi3]
        : this.busy === "stop" || this.busy === "stop-all"
          ? ["Stopping…", t.ansi3]
          : !source.cwd
            ? [null, null]
            : !known
              ? ["Checking…", t.dim]
              : running
                ? ["Running", t.ansi2]
                : ["Stopped", t.dim];
    const tunnel = known?.tunnel;
    const machineState = source.on ? machines().find((m) => m.name === source.on)?.layout : null;
    return v_flex()
      .id("crit")
      .size_full()
      .min_h(0)
      .rounded(10)
      .overflow_hidden()
      .bg(t.background)
      .border_1()
      .border_color(this.hovered ? t.accent : t.border)
      .focus((style) => style.border_color(t.accent))
      .track_focus(this.handle)
      .text_color(t.foreground)
      .text_size(13)
      .on_hover((over, cx) => {
        this.hovered = over && window().active;
        if (this.hovered) this.handle.focus();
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
          .child(div().flex_1().min_w(0).truncate().font_semibold().child("Crit"))
          .when(Boolean(source.on), (e) =>
            e.child(
              h_flex()
                .id("crit-machine")
                .h(22)
                .px(8)
                .gap(6)
                .items_center()
                .rounded(6)
                .bg(t.raised)
                .text_size(12)
                .text_color(t.muted)
                .tooltip(`Crit runs on ${source.on}`)
                .child(
                  div()
                    .size(6)
                    .flex_none()
                    .rounded(3)
                    .bg(machineState === "ready" ? t.ansi2 : t.dim),
                )
                .child(div().child(source.on)),
            ),
          )
          .when(Boolean(status), (e) =>
            e.child(
              h_flex()
                .gap(6)
                .items_center()
                .child(div().size(8).flex_none().rounded(4).bg(dot))
                .child(div().text_size(12).text_color(t.muted).child(status)),
            ),
          ),
      )
      .child(
        v_flex()
          .id("crit-body")
          .flex_1()
          .min_h(0)
          .overflow_y_scrollbar()
          .p(14)
          .gap(14)
          .child(
            v_flex()
              .gap(10)
              .child(this.row("Repository", source.cwd ?? "Select a repository in a space first."))
              .when(Boolean(known?.branch), (e) =>
                e.child(
                  div()
                    .text_size(12)
                    .text_color(t.muted)
                    .child(
                      `Review ${known.branch} with ${known.unresolved ?? 0} unresolved · ${known.resolved ?? 0} resolved`,
                    ),
                ),
              )
              .when(running && Boolean(known.session), (e) =>
                e.child(this.row("Session", known.session, t.muted, true)),
              )
              .when(running && Boolean(known.url), (e) => e.child(this.row("URL", known.url, t.accent)))
              .when(Boolean(tunnel), (e) =>
                e.child(
                  this.row("SSH tunnel", `localhost:${tunnel.port} → ${tunnel.target}:${tunnel.remote_port}`, t.muted),
                ),
              )
              .when(running && !known.url && Boolean(source.on), (e) =>
                e.child(this.row("SSH tunnel", "Not connected. Open Crit to reconnect.")),
              )
              .child(
                h_flex()
                  .gap(8)
                  .child(
                    this.button(
                      "crit-start",
                      this.busy === "start" ? "Starting…" : running ? "Open" : "Start",
                      idle,
                      true,
                      (cx) => this.start(cx),
                      running ? "Open the running Crit review" : "Start Crit for the current repository",
                      false,
                      running ? "open" : "play",
                    ),
                  )
                  .when(running || Boolean(tunnel) || this.busy === "stop", (e) =>
                    e.child(
                      this.button(
                        "crit-stop",
                        this.busy === "stop" ? "Stopping…" : "Stop",
                        idle,
                        false,
                        (cx) => this.stop(cx),
                        "Stop Crit and close its SSH tunnel",
                        false,
                        "stop",
                      ),
                    ),
                  ),
              ),
          )
          .child(div().h(1).flex_none().bg(t.border))
          .when(Boolean(known?.servers?.some((server) => server.file)), (e) =>
            e.child(this.documentSection(known, source, !this.busy)).child(div().h(1).flex_none().bg(t.border)),
          )
          .child(this.serverSection(known, source, !this.busy))
          .when(Boolean(this.error), (e) =>
            e.child(div().text_size(12).whitespace_normal().text_color(t.ansi1).child(this.error)),
          ),
      );
  }
}
