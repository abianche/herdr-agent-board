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

## Needs

- Herdr (built on 0.1.21)
- [Claude Code](https://claude.com/claude-code) as `claude`
- [GitHub CLI](https://cli.github.com) as `gh`, signed in
- `python3`
- macOS: finding archived chats and matching chats to terminals is only tested there

## Install

Copy `layouts/agent-board.json` into `~/.config/herdr-app/layouts/` and the four folders in `mods/`
into `~/.config/herdr-app/mods/`, then pick the layout:

```sh
herdr-app do layout.switch '{"name":"agent-board"}'
```

## What it reads and runs

- `claude-chats` runs `scan.py`, which reads `~/.claude`, the Claude desktop app's session files and
  VS Code's state database. It never writes to them. It also runs `ps` to match running chats to
  terminals.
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
| `mods/board-tabs` | a copy of Herdr's `sheet-tabs` with an Issues button |

`pr.js` is the same file in `agent-board` and `github-issues`, because a mod can't import from
another one. Change both.
