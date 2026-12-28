// What a pull request needs, in words. The same file is in github-issues and agent-board (a mod
// cannot import from another): change both.

import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";

export const PR_FIELDS = "number,title,url,state,isDraft,mergeable,headRefOid,reviewDecision,reviews,statusCheckRollup,closingIssuesReferences";

const FAILED = new Set(["FAILURE", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE", "ERROR"]);

// "failed" | "running" | "passed" | null when the repo runs none.
function checks(pr) {
  const latest = new Map();
  for (const c of pr.statusCheckRollup ?? []) {
    const name = `${c.workflowName ?? ""}/${c.name ?? c.context}`;
    const seen = latest.get(name);
    if (!seen || (c.startedAt ?? "") >= (seen.startedAt ?? "")) latest.set(name, c);
  }
  const all = [...latest.values()];
  if (!all.length) return null;
  if (all.some((c) => FAILED.has(c.conclusion || c.state))) return "failed";
  const pending = (c) => (c.status ? c.status !== "COMPLETED" : c.state === "PENDING" || c.state === "EXPECTED");
  return all.some(pending) ? "running" : "passed";
}

function review(pr) {
  if (pr.reviewDecision === "APPROVED") return "Approved";
  if (pr.reviewDecision === "CHANGES_REQUESTED") return "Changes requested";
  const last = (pr.reviews ?? []).filter((r) => r.state !== "PENDING")
    .sort((a, b) => (a.submittedAt < b.submittedAt ? 1 : -1))[0];
  if (!last) return "Not reviewed";
  return last.commit?.oid && last.commit.oid !== pr.headRefOid ? "New commits since review" : "Reviewed";
}

// { tone: a theme color's name, text }
export function prStatus(pr) {
  if (pr.state === "MERGED") return { tone: "accent", text: "Merged" };
  if (pr.state === "CLOSED") return { tone: "dim", text: "Closed" };
  const run = checks(pr);
  const conflict = pr.mergeable === "CONFLICTING";
  const text = [
    pr.isDraft ? "Draft" : null,
    conflict ? "Conflicts" : null,
    { failed: "Checks failed", running: "Checks running", passed: "Checks passed" }[run] ?? null,
    review(pr),
  ].filter(Boolean).join(" · ");
  const tone = conflict || run === "failed" || pr.reviewDecision === "CHANGES_REQUESTED" ? "blocked"
    : run === "running" ? "working" : run === "passed" && !pr.isDraft ? "done" : "dim";
  return { tone, text };
}

// "● PR #271  Checks passed · Reviewed": a click opens the pull request.
export function prLine(t, pr, id) {
  const { tone, text } = prStatus(pr);
  return h_flex().id(id).w_full().min_w(0).gap(6).items_center().text_size(11.5).cursor_pointer()
    .text_color(t.muted).hover((s) => s.text_color(t.foreground)).tooltip(`${pr.title}\n${text}`)
    .on_click((_e, cx) => { cx.stop_propagation(); cx.open_url(pr.url); })
    .child(tone === "working"
      ? svg("mods/workspace-chrome/spinner.svg").size(10).flex_none().text_color(t.working).spin(900)
      : div().size(7).flex_none().rounded_full().bg(t[tone] ?? t.dim))
    .child(div().flex_none().child(`PR #${pr.number}`))
    .child(div().flex_1().min_w(0).truncate().text_color(tone === "blocked" ? t.blocked : t.dim).child(text));
}
