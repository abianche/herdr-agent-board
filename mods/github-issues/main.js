// The open GitHub issues of the repo the focused terminal is in, read with the `gh` CLI.
// Issues with a linked pull request come first, then those nobody has started; oldest first in each.
// A click opens an issue in the browser; Start gives it to Claude in a new tab, in a
// git worktree of its own (.claude/worktrees/issue-<n>), so agents never share a checkout. props { bare } drops the panel's own frame.

import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { agents, exec, focused, layout, panes, props, run, shared, spaces, theme, window } from "herdr";
import { PR_FIELDS, prLine } from "./pr.js";

const MAX = 200;
const STALE = 3 * 60000;
const FIELDS = "number,title,labels,assignees,createdAt,url,closedByPullRequestsReferences";

const icon = (name, size) => svg(`mods/workspace-chrome/${name}.svg`).size(size).flex_none();

// Where the focused terminal is, and on which machine (as the Changes panel decides it).
function location() {
  const space = spaces().find((s) => s.active), f = focused();
  const pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder || null, on };
}

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// Off screen, there's no point asking GitHub.
function shown() {
  const root = layout(), panel = find(root, "panel"), body = find(root, "panel-body");
  return window()?.visible !== false && !panel?.hidden && (!body || body.active === "issues");
}

function age(at) {
  const minutes = Math.floor((Date.now() - at) / 60000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  return days < 7 ? `${days}d` : days < 365 ? `${Math.floor(days / 7)}w` : `${Math.floor(days / 365)}y`;
}

function explain(message) {
  if (/not a git repository/i.test(message)) return "This folder isn't in a git repo.";
  if (/no git remotes|none of the git remotes/i.test(message)) return "This repo isn't on GitHub.";
  if (/gh auth login|not logged in/i.test(message)) return "Run gh auth login in a terminal to see issues.";
  if (/disabled issues/i.test(message)) return "Issues are turned off for this repo.";
  return message || "Couldn't read issues.";
}

export default class GitHubIssues extends View {
  init(_props, cx) {
    this.repos = new Map(); // place -> { issues, error, at, loading }
    this.key = null;
    this.starting = new Map(); // issue url -> when Start was clicked
    this.query = "";
    this.input = InputState.new({ placeholder: "Filter issues" });
    this.input.on("change", (_e, cx) => { this.query = this.input.value(); cx.notify(); });
    this.follow(cx);
    cx.timer.every(700, (cx) => this.follow(cx));
  }

  // Follows the focused terminal, and reads again once a list is old.
  follow(cx) {
    if (!shown()) return;
    const place = location(), key = JSON.stringify(place);
    if (key !== this.key) {
      this.key = key;
      this.query = "";
      this.input.set_value("");
      cx.notify();
    }
    const repo = this.repos.get(key);
    if (!repo || (!repo.loading && Date.now() - repo.at > STALE)) this.load(place, key, cx);
  }

  load({ cwd, on }, key, cx) {
    if (!cwd) return;
    const repo = this.repos.get(key) ?? { issues: null, error: null, at: 0 };
    if (repo.loading) return;
    repo.loading = true;
    this.repos.set(key, repo);
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const [r, prs, top] = await Promise.all([
          exec("gh", ["issue", "list", "--state", "open", "--limit", String(MAX), "--json", FIELDS], { cwd, on }),
          exec("gh", ["pr", "list", "--state", "open", "--limit", "50", "--json", PR_FIELDS], { cwd, on }),
          exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on }),
        ]);
        if (r.code !== 0) throw new Error(r.stderr.trim());
        repo.issues = JSON.parse(r.stdout).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
        if (prs.code === 0) repo.prs = new Map(JSON.parse(prs.stdout).map((pr) => [pr.url, pr]));
        // The main checkout, also when the terminal is in one of its worktrees.
        repo.root = top.code === 0 ? top.stdout.trim().replace(/\/\.git$/, "") : cwd;
        repo.error = null;
      } catch (e) {
        // A failed refresh (offline, say) keeps the last list and says so.
        repo.error = explain(String(e?.message ?? e));
      }
      repo.at = Date.now();
      repo.loading = false;
      cx.notify();
    });
  }

  label(t, l) {
    return h_flex().h(18).px(6).gap(5).flex_none().items_center().rounded(5).bg(t.hover).text_size(11).text_color(t.muted)
      .child(div().size(6).rounded_full().bg(/^[0-9a-f]{6}$/i.test(l.color) ? `#${l.color}` : t.dim)).child(l.name);
  }

  // The agent already on this issue, from what the agent board found in the chats.
  agent(issue) {
    const work = shared("agents.work") ?? {};
    const prs = issue.closedByPullRequestsReferences.map((pr) => pr.url);
    return agents().find((a) => work[a.address]?.issue === issue.url || prs.includes(work[a.address]?.pr));
  }

  launching(url) {
    return Date.now() - (this.starting.get(url) ?? 0) < 45000;
  }

  start(issue, cx) {
    const repo = this.repos.get(this.key), space = spaces().find((s) => s.active);
    if (!repo?.root || !space || this.launching(issue.url)) return;
    this.starting.set(issue.url, Date.now());
    run("tab.new", { space: space.id, folder: repo.root, name: `#${issue.number}`,
      argv: ["claude", "--worktree", `issue-${issue.number}`], task: `do ${issue.url}` });
    cx.timer.after(46000, (cx) => cx.notify());
    cx.notify();
  }

  action(t, issue) {
    const agent = this.agent(issue);
    const button = (label, tip, act) => h_flex().id(`issue-go-${issue.number}`).h(20).px(8).flex_none()
      .items_center().rounded(5).border(1).border_color(t.border).text_size(11).text_color(t.muted).cursor_pointer()
      .hover((s) => s.bg(t.selected).text_color(t.foreground)).tooltip(tip)
      .on_click((_e, cx) => { cx.stop_propagation(); act(cx); }).child(label);
    if (agent) return button("Go to agent", "Show the agent on this issue", () => run("pane.focus", { pane: agent.pane }));
    if (issue.closedByPullRequestsReferences.length) return null;
    if (this.launching(issue.url)) return div().flex_none().text_size(11).text_color(t.dim).child("Starting…");
    return button("Start", "Start Claude on this issue, in its own worktree", (cx) => this.start(issue, cx));
  }

  row(t, issue) {
    const prs = issue.closedByPullRequestsReferences.map((pr) => this.repos.get(this.key)?.prs?.get(pr.url)).filter(Boolean);
    const action = this.action(t, issue);
    const people = issue.assignees.map((a) => a.login).join(", ");
    return v_flex().id(`issue-${issue.number}`).w_full().flex_none().px(8).py(7).gap(5).rounded(7)
      .cursor_pointer().hover((s) => s.bg(t.hover)).tooltip("Open on GitHub")
      .on_click((_e, cx) => cx.open_url(issue.url))
      .child(h_flex().w_full().gap(8).items_start()
        .child(div().w(34).flex_none().text_size(12).line_height("18px").text_color(t.dim).child(`#${issue.number}`))
        .child(div().flex_1().min_w(0).text_size(12.5).line_height("18px").text_color(t.foreground).child(issue.title))
        .child(div().flex_none().text_size(11).line_height("18px").text_color(t.dim).child(age(Date.parse(issue.createdAt)))))
      .when(issue.labels.length > 0 || Boolean(people) || Boolean(action), (el) => el.child(
        h_flex().w_full().pl(42).gap(8).items_end()
          .child(h_flex().flex_1().min_w(0).gap(5).flex_wrap().items_center()
            .children(issue.labels.map((l) => this.label(t, l)))
            .when(Boolean(people), (el) => el.child(div().text_size(11).text_color(t.dim).child(people))))
          .when(Boolean(action), (el) => el.child(action))))
      .children(prs.map((pr) => h_flex().w_full().pl(42).child(prLine(t, pr, `issue-pr-${issue.number}-${pr.number}`))));
  }

  section(t, title, issues) {
    if (!issues.length) return [];
    return [
      h_flex().h(26).px(8).gap(6).flex_none().items_center().text_size(11.5).font_medium().text_color(t.dim)
        .child(title).child(div().opacity(0.8).child(String(issues.length))),
      ...issues.map((i) => this.row(t, i)),
    ];
  }

  render() {
    const t = theme();
    const bare = props()?.bare === true;
    const repo = this.repos.get(this.key);
    const all = repo?.issues ?? [];
    const words = this.query.toLowerCase().split(/\s+/).filter(Boolean);
    const found = all.filter((i) => {
      const text = `#${i.number} ${i.title} ${i.labels.map((l) => l.name).join(" ")} ${i.assignees.map((a) => a.login).join(" ")}`.toLowerCase();
      return words.every((w) => text.includes(w));
    });
    const started = (i) => i.closedByPullRequestsReferences.length > 0;
    const name = all[0]?.url.split("/")[4] ?? (this.key ? JSON.parse(this.key).cwd?.split("/").pop() : null) ?? "";
    const note = repo?.error ?? (!repo?.issues ? "Loading…" : !all.length ? "No open issues" : !found.length ? "No issues match" : null);
    return v_flex().size_full().min_h(0).text_color(t.foreground)
      .when(!bare, (el) => el.rounded(10).bg(t.background).border_1().border_color(t.border))
      .child(h_flex().h(bare ? 32 : 42).flex_none().pl(14).pr(8).gap(8).items_center().text_size(12.5)
        .child(div().font_medium().child("Issues"))
        .when(all.length > 0, (el) => el.child(div().text_color(t.dim).child(all.length === MAX ? `${MAX}+` : String(all.length))))
        .child(div().flex_1().min_w(0).truncate().text_right().text_color(t.dim).child(name))
        .child(h_flex().id("issues-refresh").size(24).flex_none().items_center().justify_center().rounded(6).text_color(t.dim)
          .hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().tooltip("Refresh")
          .on_click((_e, cx) => { if (this.key) this.load(JSON.parse(this.key), this.key, cx); })
          .child(repo?.loading ? icon("spinner", 12).spin(900) : svg("mods/github-issues/refresh.svg").size(13).flex_none())))
      .when(all.length > 0, (el) => el.child(
        h_flex().h(28).mx(8).mb(4).px(9).gap(8).flex_none().items_center().rounded(7).bg(t.hover).text_color(t.dim)
          .on_key_down((e, cx) => {
            if (e.key !== "escape") return;
            cx.stop_propagation();
            this.input.set_value("");
            this.query = "";
            this.input.blur();
            cx.notify();
          })
          .child(icon("search", 13))
          .child(Input.new(this.input).flex_1().h_full().text_size(12.5).text_color(t.foreground))))
      .when(Boolean(note), (el) => el.child(div().px(14).py(6).text_size(12).line_height("18px").text_color(t.dim).child(note)))
      .child(v_flex().id("issues").flex_1().min_h(0).px(6).pb(8).overflow_y_scrollbar().mode("hover")
        .children(this.section(t, "Has a pull request", found.filter(started)))
        .children(this.section(t, "Available", found.filter((i) => !started(i)))));
  }
}
