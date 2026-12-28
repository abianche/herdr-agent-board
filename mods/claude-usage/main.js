// Claude usage: the plan's limits, and the tokens Claude Code used here in the last 7 days.
// The limits are what `claude -p /usage` prints: no model runs, so asking uses up nothing, and
// Claude Code does its own signing in. usage.py adds up the tokens from the saved chats.
// props { bare } drops the panel's own frame.

import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, layout, props, theme, window } from "herdr";

const STALE = 5 * 60000;
const TOP = 6;
const CHART = 84;

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// Off screen, there's nothing to keep up to date.
function shown() {
  const root = layout(), panel = find(root, "panel"), body = find(root, "panel-body");
  return window()?.visible !== false && !panel?.hidden && (!body || body.active === "usage");
}

// "Current week (all models): 10% used · day 1 of 7 · resets Jan 3, 2027 at 8pm (Europe/Rome)"
function parseLimits(text) {
  return text.split("\n").flatMap((line) => {
    const m = line.match(/^\s*(.+?):\s*(\d+(?:\.\d+)?)% used(.*)$/);
    if (!m) return [];
    const reset = m[3].match(/resets\s+(.+?)(?:\s*\([^()]*\))?\s*$/);
    return [{ name: m[1], percent: Number(m[2]), resets: reset?.[1] ?? null }];
  });
}

function count(n) {
  if (n >= 999.5e6) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 999.5e3) return `${(n / 1e6).toFixed(n < 9.95e6 ? 1 : 0)}M`;
  return n >= 1000 ? `${Math.round(n / 1000)}k` : String(n);
}

// claude-opus-5-6 -> Opus 5.6; a name of another shape stays as it is.
function modelName(id) {
  const m = id.match(/^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/);
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ""}` : id;
}

const weekday = (date) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(`${date}T12:00:00`).getDay()];

export default class ClaudeUsage extends View {
  init(_props, cx) {
    this.limits = null;
    this.tokens = null;
    this.at = 0;
    if (checking()) return;
    this.follow(cx);
    cx.timer.every(1000, (cx) => this.follow(cx));
  }

  follow(cx) {
    if (shown() && !this.loading && Date.now() - this.at > STALE) this.load(cx);
  }

  load(cx) {
    if (this.loading) return;
    this.loading = true;
    cx.notify();
    cx.spawn(async (cx) => {
      // Each half shows as soon as it's read; a failed refresh keeps the last numbers and says so.
      await Promise.all([
        this.readLimits().then(() => { this.limitsError = null; }, (e) => { this.limitsError = String(e?.message ?? e); }).then(() => cx.notify()),
        this.readTokens().then(() => { this.tokensError = null; }, (e) => { this.tokensError = String(e?.message ?? e); }).then(() => cx.notify()),
      ]);
      this.at = Date.now();
      this.loading = false;
      cx.notify();
    });
  }

  async readLimits() {
    // Safe mode leaves out the person's hooks, plugins and MCP servers; nothing is saved as a chat.
    const r = await exec("claude", ["-p", "/usage", "--safe-mode", "--no-session-persistence", "--output-format", "json"],
      { cwd: `${appHome()}/mods/claude-usage` });
    let answer = null;
    try { answer = JSON.parse(r.stdout); } catch {}
    if (r.code !== 0 || !answer || answer.is_error) {
      throw new Error(answer?.result || r.stderr.trim().split("\n").pop() || "Couldn't read the plan's limits.");
    }
    const limits = parseLimits(answer.result ?? "");
    if (!limits.length) throw new Error("Claude Code gave no plan limits. They need a Claude subscription and a connection.");
    this.limits = limits;
  }

  async readTokens() {
    const r = await exec("python3", ["-I", `${appHome()}/mods/claude-usage/usage.py`]);
    if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || "Couldn't read the saved chats.");
    this.tokens = JSON.parse(r.stdout);
  }

  meter(t, share, color, height) {
    return div().w_full().h(height).rounded(height / 2).bg(t.hover).overflow_hidden()
      .child(div().h_full().w(`${Math.max(0, Math.min(100, share))}%`).rounded(height / 2).bg(color));
  }

  limit(t, l) {
    const color = l.percent >= 90 ? t.blocked : l.percent >= 75 ? t.working : t.accent;
    return v_flex().w_full().flex_none().px(8).py(7).gap(6)
      .child(h_flex().w_full().gap(8).items_center().text_size(12.5)
        .child(div().flex_1().min_w(0).truncate().child(l.name))
        .child(div().flex_none().font_medium().child(`${l.percent}%`)))
      .child(this.meter(t, l.percent, color, 6))
      .when(Boolean(l.resets), (el) => el.child(div().text_size(11).text_color(t.dim).child(`Resets ${l.resets}`)));
  }

  heading(t, title, note) {
    return h_flex().h(26).mt(8).px(8).gap(8).flex_none().items_center().text_size(11.5).text_color(t.dim)
      .child(div().flex_1().min_w(0).truncate().font_medium().child(title))
      .when(Boolean(note), (el) => el.child(div().flex_none().child(note)));
  }

  note(t, text) {
    return div().w_full().flex_none().px(8).py(4).text_size(12).line_height("18px").text_color(t.dim).child(text);
  }

  chart(t, days) {
    const most = Math.max(1, ...days.map((d) => d.tokens));
    return h_flex().w_full().flex_none().px(8).pt(4).pb(6).gap(6).items_end()
      .children(days.map((d, i) => {
        const today = i === days.length - 1;
        return v_flex().id(`day-${d.date}`).flex_1().min_w(0).gap(4).items_center()
          .tooltip(`${d.date}: ${count(d.tokens)} tokens, plus ${count(d.cached)} read from cache`)
          .child(div().text_size(10.5).text_color(today ? t.foreground : t.dim).child(d.tokens ? count(d.tokens) : "–"))
          .child(div().w_full().h(Math.max(2, Math.round(CHART * d.tokens / most))).rounded(3)
            .bg(d.tokens ? t.accent : t.hover).opacity(today || !d.tokens ? 1 : 0.55))
          .child(div().text_size(10.5).text_color(today ? t.foreground : t.dim).child(today ? "Today" : weekday(d.date)));
      }));
  }

  // The biggest first; the tail is one row, so the rows still add up to the total.
  ranking(t, title, rows, name = (n) => n) {
    if (!rows.length) return [];
    const total = rows.reduce((sum, r) => sum + r.tokens, 0);
    const list = rows.slice(0, rows.length > TOP ? TOP - 1 : TOP).map((r) => ({ name: name(r.name), tokens: r.tokens }));
    const rest = rows.slice(list.length);
    if (rest.length) list.push({ name: `${rest.length} more`, tokens: rest.reduce((sum, r) => sum + r.tokens, 0) });
    return [
      this.heading(t, title),
      ...list.map((r) => v_flex().w_full().flex_none().px(8).py(4).gap(5)
        .child(h_flex().w_full().gap(8).items_center().text_size(12.5)
          .child(div().flex_1().min_w(0).truncate().child(r.name))
          .child(div().flex_none().text_size(11.5).text_color(t.dim).child(`${count(r.tokens)} · ${r.tokens / total < 0.005 ? "<1" : Math.round(100 * r.tokens / total)}%`)))
        .child(this.meter(t, 100 * r.tokens / total, t.muted, 3))),
    ];
  }

  render() {
    const t = theme();
    const bare = props()?.bare === true;
    const days = this.tokens?.days ?? [];
    const total = days.reduce((sum, d) => sum + d.tokens, 0);
    return v_flex().size_full().min_h(0).text_color(t.foreground)
      .when(!bare, (el) => el.rounded(10).bg(t.background).border_1().border_color(t.border))
      .child(h_flex().h(bare ? 32 : 42).flex_none().pl(14).pr(8).gap(8).items_center().text_size(12.5)
        .child(div().font_medium().child("Usage"))
        .child(div().flex_1().min_w(0).truncate().text_right().text_color(t.dim).child("Claude"))
        .child(h_flex().id("usage-refresh").size(24).flex_none().items_center().justify_center().rounded(6).text_color(t.dim)
          .hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().tooltip("Refresh")
          .on_click((_e, cx) => this.load(cx))
          .child(this.loading ? svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().spin(900)
            : svg("mods/claude-usage/refresh.svg").size(13).flex_none())))
      .child(v_flex().id("usage").flex_1().min_h(0).px(6).pb(8).overflow_y_scrollbar().mode("hover")
        .children((this.limits ?? []).map((l) => this.limit(t, l)))
        .when(Boolean(this.limitsError), (el) => el.child(this.note(t, this.limitsError)))
        .when(!this.limits && !this.limitsError, (el) => el.child(this.note(t, "Loading…")))
        .child(this.heading(t, "Tokens on this computer, last 7 days", this.tokens ? count(total) : null))
        .when(Boolean(this.tokensError), (el) => el.child(this.note(t, this.tokensError)))
        .when(!this.tokens && !this.tokensError, (el) => el.child(this.note(t, "Loading…")))
        .when(days.length > 0, (el) => el.child(this.chart(t, days)))
        .children(this.ranking(t, "By model", this.tokens?.models ?? [], modelName))
        .children(this.ranking(t, "By project", this.tokens?.projects ?? []))
        .when(days.length > 0, (el) => el.child(this.note(t, "Tokens leave out cache reads. Hover a day to see them."))));
  }
}
