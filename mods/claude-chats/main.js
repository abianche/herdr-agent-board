// Claude Code's past chats, newest first. A click resumes one in a new terminal tab, or goes
// to its tab if it is already open here. scan.py reads the list; nothing is written.
// Chats archived in the Claude app or VS Code stay out of it until searched for or asked for.

import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { appHome, exec, layout, notify, panes, run, shared, spaces, theme, window } from "herdr";

const PAGE = 60;
const REFRESH = 20000;
const APPS = { "claude-vscode": "VS Code", "claude-desktop": "the Claude app" };

// A folder's name; for one of Claude's worktrees, its repo's.
const base = (path) => path.replace(/\/\.claude\/worktrees\/.*$/, "").replace(/\/+$/, "").split("/").pop() || path;
const icon = (name, size) => svg(`mods/workspace-chrome/${name}.svg`).size(size).flex_none();

function age(ms) {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  return days < 7 ? `${days}d` : days < 365 ? `${Math.floor(days / 7)}w` : `${Math.floor(days / 365)}y`;
}

function sidebarWidth(node = layout()) {
  if (node?.id === "sidebar") return node.size?.px ?? null;
  for (const child of node?.children ?? []) {
    const width = sidebarWidth(child);
    if (width !== null) return width;
  }
  return null;
}

export default class ClaudeChats extends View {
  init(_props, cx) {
    this.chats = null;
    this.query = "";
    this.limit = PAGE;
    this.showArchived = false;
    this.opening = new Map(); // session id -> when it was clicked, until it shows as running
    this.input = InputState.new({ placeholder: "Search chats" });
    this.input.on("change", (_e, cx) => { this.query = this.input.value(); this.limit = PAGE; cx.notify(); });
    this.input.on("submit", (_e, cx) => {
      const first = this.query.trim() && this.matches()[0];
      if (first) this.open(first, cx);
    });
    this.refresh(cx);
    cx.timer.every(REFRESH, (cx) => { if (window()?.visible) this.refresh(cx); });
  }

  refresh(cx) {
    if (this.loading) return;
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        const r = await exec("python3", ["-I", `${appHome()}/mods/claude-chats/scan.py`]);
        if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop());
        this.chats = JSON.parse(r.stdout);
        this.error = null;
      } catch (e) {
        this.error = String(e?.message ?? e);
      }
      this.loading = false;
      cx.notify();
    });
  }

  matches() {
    const words = this.query.toLowerCase().split(/\s+/).filter(Boolean);
    return (this.chats ?? []).filter((c) => {
      if (c.archived && !words.length && !this.showArchived) return false;
      const text = `${c.title} ${base(c.cwd)}`.toLowerCase();
      return words.every((w) => text.includes(w));
    });
  }

  // The pane a chat is already running in, if it's one of Herdr's.
  pane(chat) {
    const terminal = chat.live?.terminal;
    return terminal ? panes().find((p) => p.terminal === terminal) : null;
  }

  // The space named after the chat's folder, else one with a terminal there, else the shown one.
  space(chat) {
    const local = spaces().filter((s) => !s.machine);
    const there = new Set(panes().filter((p) => p.cwd === chat.cwd).map((p) => p.tab));
    return local.find((s) => s.name === base(chat.cwd))
      ?? local.find((s) => s.tabs.some((tab) => there.has(tab.id)))
      ?? local.find((s) => s.active) ?? local[0];
  }

  open(chat, cx) {
    const pane = this.pane(chat);
    if (pane) { run("pane.focus", { pane: pane.pane }); return; }
    if (chat.gone) {
      notify({ title: "This chat's folder is gone", body: chat.cwd });
      return;
    }
    if (Date.now() - (this.opening.get(chat.id) ?? 0) < REFRESH) return;
    const argv = ["claude", "--resume", chat.id];
    const space = this.space(chat);
    const [command, args] = space
      ? ["tab.new", { space: space.id, folder: chat.cwd }]
      : ["space.new", { folder: chat.cwd, machine: "" }];
    if (chat.live) {
      // Two programs writing to one chat would tangle it, so offer a copy instead.
      notify({ title: `Already open in ${APPS[chat.live.app] ?? "another terminal"}`,
        body: "Click here to open a copy in a tab.",
        action: { name: command, args: { ...args, argv: [...argv, "--fork-session"] } } });
      return;
    }
    this.opening.set(chat.id, Date.now());
    run(command, { ...args, argv });
    cx.timer.after(4000, (cx) => this.refresh(cx));
    cx.notify();
  }

  row(t, chat, now) {
    const pane = this.pane(chat);
    const starting = !chat.live && now - (this.opening.get(chat.id) ?? 0) < REFRESH;
    return v_flex().id(`chat-${chat.id}`).w_full().flex_none().h(44).px(8).gap(2).justify_center().rounded(7)
      .cursor_pointer().tooltip(chat.gone ? `${chat.title} (folder is gone)` : chat.title)
      .when(chat.gone, (el) => el.opacity(0.5))
      .when(Boolean(pane?.focused), (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => this.open(chat, cx))
      .child(h_flex().w_full().gap(7).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(12.5)
          .text_color(chat.live ? t.foreground : t.muted).child(chat.title))
        .when(Boolean(chat.live), (el) => el.child(div().size(6).flex_none().rounded_full().bg(t.accent)))
        .when(starting, (el) => el.child(icon("spinner", 11).text_color(t.dim).spin(900))))
      .child(h_flex().w_full().gap(7).items_center().text_size(11).text_color(t.dim)
        .child(div().flex_1().min_w(0).truncate().child(base(chat.cwd)))
        .child(div().flex_none().child(chat.live ? "open" : `${chat.archived ? "archived · " : ""}${age(now - chat.at)}`)));
  }

  rail(t) {
    const expand = () => {
      const width = shared(JSON.stringify(["sidebar.width", shared("layout")]));
      run("layout.resize", { id: "sidebar", px: width >= 160 ? width : 224 });
    };
    return h_flex().size_full().pt(8).items_start().justify_center()
      .child(h_flex().id("chats-expand").size(26).items_center().justify_center().rounded(7).text_color(t.dim)
        .hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().tooltip("Past chats")
        .on_click(expand).child(icon("clock", 15)));
  }

  render() {
    const t = theme();
    if ((sidebarWidth() ?? 224) < 160) return this.rail(t);
    const now = Date.now();
    const found = this.matches();
    const searching = Boolean(this.query.trim());
    const archived = (this.chats ?? []).filter((c) => c.archived).length;
    const note = this.error ? `Couldn't read chats: ${this.error}`
      : !this.chats ? "Loading…"
      : !found.length ? (searching ? "No chats match" : archived ? "Every chat is archived" : "No past chats yet") : null;
    return v_flex().size_full().min_h(0).text_size(13)
      .child(h_flex().h(30).mt(4).px(16).gap(6).flex_none().items_center().text_size(11.5).font_medium().text_color(t.dim)
        .child("Past chats")
        .when(Boolean(this.chats), (el) => el.child(div().opacity(0.8).child(String(found.length))))
        .child(div().flex_1())
        .when(this.showArchived && !searching, (el) => el.child(
          div().id("chats-hide-archived").cursor_pointer().hover((s) => s.text_color(t.foreground))
            .on_click((_e, cx) => { this.showArchived = false; this.limit = PAGE; cx.notify(); })
            .child("Hide archived"))))
      .child(h_flex().h(28).mx(8).mb(4).px(9).gap(8).flex_none().items_center().rounded(7).bg(t.hover).text_color(t.dim)
        .on_key_down((e, cx) => {
          if (e.key !== "escape") return;
          cx.stop_propagation();
          this.input.set_value("");
          this.query = "";
          this.input.blur();
          cx.notify();
        })
        .child(icon("search", 13))
        .child(Input.new(this.input).flex_1().h_full().text_size(12.5).text_color(t.foreground)))
      .when(Boolean(note), (el) => el.child(div().px(16).py(6).text_size(12).text_color(t.dim).child(note)))
      .child(v_flex().id("chats").flex_1().min_h(0).px(8).pb(6).overflow_y_scrollbar().mode("hover")
        .children(found.slice(0, this.limit).map((c) => this.row(t, c, now)))
        .when(found.length > this.limit, (el) => el.child(
          h_flex().id("chats-more").h(30).px(8).flex_none().items_center().rounded(7).text_size(12).text_color(t.dim)
            .cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => { this.limit += PAGE; cx.notify(); })
            .child(`Show ${Math.min(PAGE, found.length - this.limit)} more`)))
        .when(archived > 0 && !searching && !this.showArchived && found.length <= this.limit, (el) => el.child(
          h_flex().id("chats-archived").h(30).px(8).gap(7).flex_none().items_center().rounded(7).text_size(12).text_color(t.dim)
            .cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => { this.showArchived = true; this.limit = PAGE; cx.notify(); })
            .child(icon("archive", 13))
            .child(`Show ${archived} archived`))));
  }
}
