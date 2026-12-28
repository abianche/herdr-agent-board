# Agent board

A layout for the [Herdr](https://herdr.dev) desktop app, for working through GitHub issues with
several Claude Code agents.

- **Board** (top): every agent as a card under Needs you, Working or Done, with its issue, latest
  message and pull request status.
- **Past chats** (sidebar): Claude Code chats saved on this computer. A click resumes one in a tab.
  Chats archived in the Claude desktop app or VS Code are hidden until you search or ask for them.
- **Issues** (right panel): open GitHub issues of the repo the focused terminal is in. Those with a
  pull request come first, then the rest, oldest first. **Start** opens a tab where Claude gets
  `do <issue link>` in a git worktree of its own.
- **Usage** (right panel): how much of your Claude plan's limits is used and when they reset, and the
  tokens Claude Code used on this computer in the last 7 days, by day, model and project.

## Needs

- Herdr (built on 0.1.21)
- [Claude Code](https://claude.com/claude-code) as `claude`
- [GitHub CLI](https://cli.github.com) as `gh`, signed in
- `python3`
- macOS: finding archived chats and matching chats to terminals is only tested there

## Install

Copy `layouts/agent-board.json` into `~/.config/herdr-app/layouts/` and the five folders in `mods/`
into `~/.config/herdr-app/mods/`, then pick the layout:

```sh
herdr-app do layout.switch '{"name":"agent-board"}'
```

## What it reads and runs

- `claude-chats` runs `scan.py`, which reads `~/.claude`, the Claude desktop app's session files and
  VS Code's state database. It never writes to them. It also runs `ps` to match running chats to
  terminals.
- `claude-usage` runs `usage.py`, which reads the chats in `~/.claude` and never writes to them, and
  `claude -p /usage`, which asks Anthropic for your plan's limits without running a model. Both run
  every 5 minutes, only while the panel shows.
- `agent-board` and `github-issues` run `gh` to read issues and pull requests, and `github-issues`
  runs `git` to find the repo.
- Resuming a chat or pressing Start runs `claude` in a new tab. Start creates a worktree under
  `.claude/worktrees/` in the repo.

## Mods

| Folder | What it is |
|---|---|
| `mods/agent-board` | the board; reads chat details through `claude-chats/scan.py` |
| `mods/claude-chats` | Past chats |
| `mods/github-issues` | the Issues panel |
| `mods/claude-usage` | the Usage panel |
| `mods/board-tabs` | a copy of Herdr's `sheet-tabs` with Issues and Usage buttons |

`pr.js` is the same file in `agent-board` and `github-issues`, because a mod can't import from
another one. Change both.
