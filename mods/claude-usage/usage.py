"""Adds up the tokens in Claude Code's saved chats on this computer over the last 7 days, as JSON.
Read-only.

A reply is saved as several lines that repeat its usage, and a resumed chat can copy earlier
replies into a new file, so each reply is counted once, by its message id, at its largest count.
Cache reads are kept apart: they dwarf the rest and cost far less.
"""
import glob
import json
import os
import re
from datetime import datetime, timedelta

ROOT = os.environ.get("CLAUDE_CONFIG_DIR") or os.path.expanduser("~/.claude")
DAYS = 7


def number(value):
    return value if isinstance(value, int) else 0


def replies(since):
    """Message id -> (day, model, folder, new tokens, cache reads)."""
    found = {}
    for path in glob.glob(os.path.join(ROOT, "projects", "**", "*.jsonl"), recursive=True):
        try:
            if os.path.getmtime(path) < since.timestamp():
                continue
            folder = None  # where the chat started; later lines follow Claude's `cd`
            with open(path, "rb") as f:
                for line in f:
                    if folder is None and b'"cwd"' in line:
                        try:
                            folder = json.loads(line).get("cwd")
                        except (ValueError, AttributeError):
                            pass
                    if b'"usage"' not in line or b'"assistant"' not in line:
                        continue
                    try:
                        entry = json.loads(line)
                        if entry.get("type") != "assistant":
                            continue
                        message = entry["message"]
                        usage, model = message["usage"], message["model"]
                        when = datetime.fromisoformat(entry["timestamp"].replace("Z", "+00:00")).astimezone()
                        key = message["id"]
                        new = sum(number(usage.get(k)) for k in
                                  ("input_tokens", "cache_creation_input_tokens", "output_tokens"))
                        cached = number(usage.get("cache_read_input_tokens"))
                    except (ValueError, KeyError, TypeError, AttributeError):
                        continue
                    if when < since or model == "<synthetic>":
                        continue
                    if key not in found or new > found[key][3]:
                        found[key] = (when.date().isoformat(), model, folder or "", new, cached)
        except OSError:
            continue
    return found


def project(cwd):
    """The folder's name; for one of Claude's worktrees, its repo's."""
    return os.path.basename(re.sub(r"/\.claude/worktrees/.*$", "", cwd).rstrip("/")) or "Other"


def main():
    today = datetime.now().astimezone().replace(hour=0, minute=0, second=0, microsecond=0)
    dates = [(today.date() - timedelta(days=n)).isoformat() for n in reversed(range(DAYS))]
    since = datetime.fromisoformat(dates[0]).astimezone()
    days = {d: {"date": d, "tokens": 0, "cached": 0} for d in dates}
    models, projects = {}, {}
    for day, model, cwd, new, cached in replies(since).values():
        if day not in days:
            continue
        days[day]["tokens"] += new
        days[day]["cached"] += cached
        models[model] = models.get(model, 0) + new
        name = project(cwd)
        projects[name] = projects.get(name, 0) + new

    def ranked(totals):
        return [{"name": k, "tokens": v} for k, v in sorted(totals.items(), key=lambda i: -i[1]) if v]

    print(json.dumps({"days": list(days.values()), "models": ranked(models), "projects": ranked(projects)}))


main()
