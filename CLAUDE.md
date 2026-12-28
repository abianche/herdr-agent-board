# Agent board for Herdr

Before anything else, read `~/.config/herdr-app/AGENTS.md` in full: Herdr's guide to layouts, mods,
commands and checks. Herdr rewrites it on every start, so it isn't in this repo. Never edit it. If
there is an `AGENTS.local.md` beside it, read that too.

This repo is the live `~/.config/herdr-app` folder: a saved edit changes the open window at once.

- Only `layouts/agent-board.json` and the mods `agent-board`, `board-tabs`, `claude-chats`,
  `claude-usage` and `github-issues` are ours. Herdr replaces its own layouts and mods on every start.
- `.gitignore` ignores everything by default. Add a line there for each new mod.
- `pr.js` is the same file in `agent-board` and `github-issues`: change both.
- `agent-board` reads chat details from `claude-chats/scan.py --live`.
- `scan.py` and `usage.py` must never write to Claude's or VS Code's files.
- After a change, run `herdr-app check` on the mod, then look at `herdr-app status` and a
  `herdr-app shot`. Someone may be working in the window: don't switch their space or tab.
- The repo is public. Never commit screenshots, chat titles, project names or home folder paths.
