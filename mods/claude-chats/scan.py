"""Lists Claude Code's saved chats on this computer as JSON, newest first. Read-only.

Chats live in ~/.claude/projects/<folder>/<session id>.jsonl and can be tens of MB, so only
the start (folder, first message) and the end (latest title, last activity) are read.
~/.claude/sessions/<pid>.json says which ones are running now. Archiving isn't in the chats:
the Claude desktop app and the VS Code extension each keep their own record of it.

With --live: only the chats open in Herdr, by terminal, with the issue and pull request each is
on and its latest message (the agent board reads this).
"""
import glob
import json
import os
import re
import sqlite3
import subprocess
import sys
from datetime import datetime
from urllib.parse import quote

ROOT = os.environ.get("CLAUDE_CONFIG_DIR") or os.path.expanduser("~/.claude")
APPS = os.path.expanduser("~/Library/Application Support")
TAIL = 256 * 1024
HEAD = 4 * 1024 * 1024
UUID = re.compile(r"^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$")


def record(line):
    try:
        value = json.loads(line)
        return value if isinstance(value, dict) else {}
    except ValueError:
        return {}


def typed_text(entry):
    """What the person typed, or None for tool results and injected messages."""
    if entry.get("type") != "user" or entry.get("isMeta") or entry.get("isSidechain"):
        return None
    if (entry.get("origin") or {}).get("kind", "human") != "human":
        return None
    content = (entry.get("message") or {}).get("content")
    parts = [content] if isinstance(content, str) else [
        p.get("text", "") for p in content or [] if isinstance(p, dict) and p.get("type") == "text"]
    for part in parts:
        text = " ".join(re.sub(r"</?pasted_content[^>]*>", " ", part).split())
        if text and not text.startswith(("<", "Caveat:", "[Request interrupted")):
            return text[:200]
    return None


def short_links(text):
    """GitHub links as repo#12: the sidebar is too narrow to reach the number otherwise."""
    return re.sub(r"https://github\.com/[^/\s]+/([^/\s]+)/(?:issues|pull)/(\d+)\S*", r"\1#\2", text)


def slash_command(entry):
    """"/review 12" for a chat that began with a command instead of a message."""
    content = (entry.get("message") or {}).get("content")
    if entry.get("type") != "user" or not isinstance(content, str):
        return None
    name = re.search(r"<command-name>(.*?)</command-name>", content, re.S)
    args = re.search(r"<command-args>(.*?)</command-args>", content, re.S)
    return f"{name.group(1)} {args.group(1) if args else ''}".strip()[:200] if name else None


def head(path, folder):
    cwd = first = prompt = command = None
    read = 0
    with open(path, "rb") as f:
        for line in f:
            read += len(line)
            if b'"cwd"' in line:
                entry = record(line)
                here = entry.get("cwd")
                if here:
                    first = first or here
                    # Claude resumes a chat only from the folder it is filed under.
                    if not cwd and re.sub(r"[^A-Za-z0-9]", "-", here) == folder:
                        cwd = here
                prompt = prompt or typed_text(entry)
                command = slash_command(entry) or command
            if (cwd and prompt) or read > HEAD:
                break
    return cwd or first, prompt, command


def tail(path, size):
    titles, at, continued, replied = {}, None, None, False
    with open(path, "rb") as f:
        f.seek(max(0, size - TAIL))
        for line in f:
            if b'-title"' in line or b'"continued-in"' in line or b'"timestamp"' in line:
                entry = record(line)
                kind = entry.get("type")
                if kind == "custom-title":
                    titles["custom"] = entry.get("customTitle")
                elif kind == "ai-title":
                    titles["ai"] = entry.get("aiTitle")
                elif kind == "continued-in":
                    continued = entry.get("continuedInSessionId")
                elif kind in ("user", "assistant") and entry.get("timestamp"):
                    at = entry["timestamp"]
                    replied = replied or kind == "assistant"
    return titles.get("custom") or titles.get("ai"), at, continued, replied


def running():
    """Session id -> where it runs: its Herdr terminal if it has one, and the app."""
    found = {}
    for path in glob.glob(os.path.join(ROOT, "sessions", "*.json")):
        try:
            with open(path) as f:
                info = json.load(f)
            pid = str(int(info["pid"]))
            ps = lambda *a: subprocess.run(["ps", *a, "-p", pid], capture_output=True, text=True).stdout
            if "claude" not in ps("-o", "comm=").lower():
                continue  # left behind by a process that is gone
            terminal = re.search(r"(?:^|\s)HC_TERMINAL_ID=(\S+)", ps("-E", "-ww", "-o", "command="))
            found[info["sessionId"]] = {"terminal": terminal and terminal.group(1), "app": info.get("entrypoint")}
        except (OSError, ValueError, KeyError, TypeError):
            continue
    return found


def archived():
    """Ids of the chats archived in the desktop app or in VS Code."""
    ids = set()
    for path in glob.glob(os.path.join(APPS, "Claude", "claude-code-sessions", "**", "*.json"), recursive=True):
        try:
            with open(path) as f:
                info = json.load(f)
            if info.get("isArchived"):
                ids.add(info.get("cliSessionId"))
        except (OSError, ValueError, AttributeError):
            continue
    state = os.path.join(APPS, "Code", "User", "globalStorage", "state.vscdb")
    if os.path.exists(state):
        try:
            db = sqlite3.connect(f"file:{quote(state)}?mode=ro", uri=True, timeout=5)
            row = db.execute("select value from ItemTable where key = 'Anthropic.claude-code'").fetchone()
            db.close()
            ids.update(json.loads(row[0]).get("hiddenSessionIds") or [] if row else [])
        except (sqlite3.Error, ValueError, AttributeError):
            pass
    return ids


def plain(text):
    """The first paragraph of a Markdown message, as one line of text."""
    for part in re.split(r"\n\s*\n", text):
        part = re.sub(r"!?\[([^\]]*)\]\([^)]*\)", r"\1", part)
        part = " ".join(re.sub(r"^\s*(#+|[-*>])\s+", "", part, flags=re.M).split())
        part = part.replace("**", "").replace("`", "")
        if part and not part.startswith(("|", "---")):
            return part[:300]
    return None


def on_now():
    """Terminal -> what its chat is about."""
    issue_link = re.compile(r"https://github\.com/[\w.-]+/[\w.-]+/issues/\d+")
    out = {}
    for session, where in running().items():
        paths = glob.glob(os.path.join(ROOT, "projects", "*", f"{session}.jsonl"))
        if not where["terminal"] or not paths:
            continue
        path = max(paths, key=os.path.getmtime)
        size = os.path.getsize(path)
        _, prompt, _ = head(path, os.path.basename(os.path.dirname(path)))
        title = tail(path, size)[0]
        links = issue_link.findall(prompt or "")
        pr = message = None
        with open(path, "rb") as f:
            f.seek(max(0, size - 8 * TAIL))
            for line in f:
                if not (b'"type":"assistant"' in line or b'"type":"user"' in line or b'"type":"pr-link"' in line):
                    continue
                entry = record(line)
                if entry.get("type") == "pr-link":
                    pr = entry.get("prUrl")
                elif entry.get("type") == "user":
                    links += issue_link.findall(typed_text(entry) or "")
                elif entry.get("type") == "assistant" and not entry.get("isSidechain"):
                    for part in (entry.get("message") or {}).get("content") or []:
                        if isinstance(part, dict) and part.get("type") == "text":
                            message = plain(part.get("text", "")) or message
        title = title or prompt
        out[where["terminal"]] = {"title": short_links(title) if title else None, "message": message,
                                  "issue": links[-1] if links else None, "pr": pr}
    print(json.dumps(out, sort_keys=True))


def main():
    live = running()
    put_away = archived()
    chats = []
    for path in glob.glob(os.path.join(ROOT, "projects", "*", "*.jsonl")):
        session = os.path.basename(path)[:-6]
        if not UUID.match(session):
            continue
        try:
            stat = os.stat(path)
            cwd, prompt, command = head(path, os.path.basename(os.path.dirname(path)))
            title, at, continued, replied = tail(path, stat.st_size)
        except OSError:
            continue
        # With its worktree removed, Claude resumes a chat from the repo's main folder.
        repo = cwd and cwd.split("/.claude/worktrees/")[0]
        if cwd and not os.path.isdir(cwd) and os.path.isdir(repo):
            cwd = repo
        title = title or prompt or (command if replied else None)
        if not cwd or not title:
            continue
        try:
            when = datetime.fromisoformat(at.replace("Z", "+00:00")).timestamp()
        except (AttributeError, ValueError):
            when = stat.st_mtime
        chats.append({"id": session, "title": short_links(" ".join(title.split())), "cwd": cwd, "at": int(when * 1000),
                      "gone": not os.path.isdir(cwd), "live": live.get(session),
                      "archived": session in put_away and session not in live, "next": continued})
    # A chat that moved on to a new session shows once, as the newer one.
    listed = {c["id"] for c in chats}
    chats = [c for c in chats if c.pop("next") not in listed]
    chats.sort(key=lambda c: -c["at"])
    print(json.dumps(chats))


on_now() if "--live" in sys.argv else main()
