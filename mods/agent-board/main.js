// Every agent as a card, in three columns: needs you, working, done.
// props { part: "head" | "cards" }: the titles are their own block so that only they
// drag the window; a draggable block next to the splitter would steal its drags.

import { View, div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, appHome, exec, panes, props, run, setAgentOrder, setShared, shared, spaces, terminals, theme, window } from "herdr";
import { PR_FIELDS, prLine } from "./pr.js";

const COLUMNS = [
  { id: "blocked", label: "Needs you", empty: "Nothing needs you" },
  { id: "working", label: "Working", empty: "Nobody is working" },
  { id: "done", label: "Done", empty: "Nothing finished yet" },
];

// Drops the status glyph or spinner an agent puts before its title.
const clean = (s) => (s ?? "").replace(/^(?:\[ [!.] \] |[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "").trim();

function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

const icon = (p, size, color) => !p?.icon ? null
  : p.tint ? svg(p.icon).size(size).flex_none().text_color(color)
  : image(p.icon).w(size).h(size).flex_none();

export default class AgentBoard extends View {
  init(_props, cx) {
    if (props()?.part === "head") return;
    this.work = {}; // terminal -> { title, message, issue, pr } from its Claude chat
    this.github = new Map(); // issue or pull request url -> { data, at, loading }
    this.follow(cx);
    cx.timer.every(8000, (cx) => { if (window()?.visible) this.follow(cx); });
    // Only the "5m" labels need this; everything else redraws by itself.
    cx.timer.every(30000, (cx) => { if (window()?.visible) cx.notify(); });
  }

  // What each agent is on, from its chat and from GitHub.
  follow(cx) {
    if (this.reading || !agents().length) return;
    this.reading = true;
    cx.spawn(async (cx) => {
      try {
        const r = await exec("python3", ["-I", `${appHome()}/mods/claude-chats/scan.py`, "--live"]);
        if (r.code === 0 && r.stdout !== this.raw) {
          this.raw = r.stdout;
          this.work = JSON.parse(r.stdout);
          cx.notify();
        }
      } catch {} // The cards still show what Herdr knows.
      this.reading = false;
      for (const w of Object.values(this.work)) {
        if (w.pr) this.fetch(cx, "pr", w.pr, PR_FIELDS, 60000);
        const issue = this.issueUrl(w);
        if (issue) this.fetch(cx, "issue", issue, "number,title,url", 30 * 60000);
      }
      // The Issues panel uses this to send you to the agent that is already on an issue.
      const links = Object.fromEntries(Object.entries(this.work).map(([at, w]) => [at, { issue: this.issueUrl(w), pr: w.pr }]));
      if (JSON.stringify(links) !== JSON.stringify(shared("agents.work") ?? {})) setShared("agents.work", links);
    });
  }

  issueUrl(w) {
    return w.issue ?? this.github.get(w.pr)?.data?.closingIssuesReferences?.[0]?.url ?? null;
  }

  fetch(cx, kind, url, fields, fresh) {
    const entry = this.github.get(url) ?? { data: null, at: 0 };
    if (entry.loading || Date.now() - entry.at < fresh) return;
    entry.loading = true;
    this.github.set(url, entry);
    cx.spawn(async (cx) => {
      try {
        const r = await exec("gh", [kind, "view", url, "--json", fields]);
        if (r.code === 0) entry.data = JSON.parse(r.stdout);
      } catch {}
      entry.at = Date.now();
      entry.loading = false;
      cx.notify();
    });
  }

  // Agents with their pane-less helpers, and the column each belongs in.
  cards() {
    const list = agents();
    const listed = new Set(list.map((a) => a.address));
    const live = terminals().filter((k) => k.parent && k.state === "live" && !listed.has(k.address));
    const under = (address) => live.filter((k) => k.parent === address).flatMap((k) => [k, ...under(k.address)]);
    const branches = new Map(panes().map((p) => [p.pane, p.branch]));
    const tabs = new Map(spaces().flatMap((s) => s.tabs).map((tab) => [tab.id, tab]));
    return list.map((a) => {
      const helpers = under(a.address);
      const stuck = helpers.filter((k) => k.status === "blocked" || k.status === "error");
      const busy = helpers.filter((k) => k.status === "working");
      const column = a.status === "blocked" || stuck.length ? "blocked"
        : a.status === "working" || (a.status === "idle" && busy.length) ? "working" : "done";
      const tab = tabs.get(a.tab);
      const work = this.work?.[a.address];
      const issue = work && this.github.get(this.issueUrl(work))?.data;
      const title = a.pane_name || issue?.title || (tab?.named && tab.panes === 1 ? tab.name : null) || work?.title
        || clean(a.title) || a.program?.name || a.address;
      return { a, column, stuck, busy, title, issue, branch: branches.get(a.pane), message: work?.message,
        pr: work?.pr && this.github.get(work.pr)?.data };
    });
  }

  // Pinned first, then unseen results, then the latest change.
  sort(cards) {
    return cards.sort((x, y) => Number(y.a.pinned) - Number(x.a.pinned)
      || Number(y.a.status === "done") - Number(x.a.status === "done")
      || (y.a.since ?? 0) - (x.a.since ?? 0));
  }

  card(t, c, now) {
    const { a, column } = c;
    const seen = a.status === "idle" && column === "done";
    const urgent = column === "blocked";
    const machine = a.address.includes("/") ? a.address.split("/")[0] : null;
    const where = [machine, a.space_name, c.branch].filter(Boolean).join(" · ");
    const age = a.since ? duration(now - a.since) : null;
    return v_flex()
      .id(`card-${a.address}`)
      .w_full()
      .flex_none()
      .px(12)
      .py(10)
      .gap(6)
      .rounded(9)
      .border(1)
      .border_color(a.focused ? t.accent : urgent ? t.blocked + "80" : t.border)
      .bg(t.surface)
      .cursor_pointer()
      .hover((s) => s.bg(t.raised))
      .on_click(() => run("pane.focus", { pane: a.pane }))
      .child(h_flex().w_full().gap(8).items_center()
        .children([icon(a.program, 15, t.foreground)].filter(Boolean))
        .when(Boolean(c.issue), (el) => el.child(div().id(`card-issue-${a.address}`).flex_none().text_size(12).text_color(t.dim)
          .hover((s) => s.text_color(t.foreground)).tooltip("Open issue on GitHub")
          .on_click((_e, cx) => { cx.stop_propagation(); cx.open_url(c.issue.url); }).child(`#${c.issue.number}`)))
        .child(div().flex_1().min_w(0).truncate().text_size(13).font_medium()
          .text_color(seen ? t.muted : t.foreground).child(c.title))
        .when(a.pinned, (el) => el.child(svg("mods/workspace-chrome/pin.svg").size(12).flex_none().text_color(t.dim)))
        .when(a.status === "done", (el) => el.child(div().size(7).flex_none().rounded_full().bg(t.done))))
      .child(h_flex().w_full().gap(8).items_center().text_size(11.5).text_color(t.dim)
        .child(div().flex_1().min_w(0).truncate().child(where))
        .when(Boolean(age), (el) => el.child(div().flex_none().child(age))))
      .when(Boolean(c.message), (el) => el.child(div().w_full().text_size(12).line_height("17px").text_color(t.muted)
        .max_h(34).overflow_hidden().child(c.message)))
      .when(Boolean(c.pr), (el) => el.child(prLine(t, c.pr, `card-pr-${a.address}`)))
      .children(c.stuck.map((k) => this.helper(t, k)))
      .when(c.busy.length > 0, (el) => el.child(div().text_size(11.5).text_color(t.muted)
        .child(`${c.busy.length} ${c.busy.length === 1 ? "helper" : "helpers"} working`)));
  }

  // A helper that is stuck has no pane of its own: clicking it peeks at it.
  helper(t, k) {
    return h_flex()
      .id(`helper-${k.address}`)
      .w_full()
      .px(8)
      .h(24)
      .items_center()
      .rounded(6)
      .bg(t.blocked + "1f")
      .text_size(11.5)
      .text_color(t.blocked)
      .cursor_pointer()
      .hover((s) => s.bg(t.blocked + "33"))
      .on_click((_e, cx) => { cx.stop_propagation(); run("terminal.peek", { terminal: k.address }); })
      .child(div().flex_1().min_w(0).truncate().child(`Helper needs you: ${k.name || k.program?.name || k.address}`));
  }

  heading(t, col, cards) {
    const mark = col.id === "working" && cards.length
      ? svg("mods/workspace-chrome/spinner.svg").size(11).flex_none().text_color(t.working).spin(900)
      : div().size(7).mx(2).flex_none().rounded_full().bg(cards.length ? t[col.id] : t.dim);
    return h_flex().flex_1().min_w(0).h(22).px(4).gap(7).items_center().text_size(12).font_medium()
      .child(mark)
      .child(div().text_color(col.id === "blocked" && cards.length ? t.blocked : t.foreground).child(col.label))
      .child(div().text_color(t.dim).child(String(cards.length)));
  }

  column(t, col, cards, now) {
    return v_flex().flex_1().min_w(0).h_full().min_h(0)
      .child(cards.length
        ? v_flex().id(`col-${col.id}`).flex_1().min_h(0).gap(8).overflow_y_scrollbar()
          .children(cards.map((c) => this.card(t, c, now)))
        : h_flex().h(58).flex_none().items_center().justify_center().rounded(9).border(1).border_color(t.border)
          .text_size(12).text_color(t.dim).child(col.empty));
  }

  render() {
    const t = theme();
    const now = Date.now();
    const cards = this.cards();
    const columns = COLUMNS.map((col) => ({ col, cards: this.sort(cards.filter((c) => c.column === col.id)) }));
    if (props()?.part === "head") {
      return h_flex().size_full().bg(t.chrome).px(12).pt(12).pb(8).gap(12).items_center()
        .children(columns.map((c) => this.heading(t, c.col, c.cards)));
    }
    // Next and previous agent walk the board: down each column, left to right.
    setAgentOrder(columns.flatMap((c) => c.cards.map((x) => x.a.address)));
    return h_flex().size_full().min_h(0).bg(t.chrome).px(12).pb(8).gap(12).items_start()
      .children(columns.map((c) => this.column(t, c.col, c.cards, now)));
  }
}
