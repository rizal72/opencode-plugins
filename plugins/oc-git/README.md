# @rizal72/oc-git

The repository's state, in the terminal and in the desktop app: the branch, then what has something to
commit (added, modified, untracked), then ahead/behind, which appears only when an upstream exists.

Each count is grey at zero and warning-yellow when it is not, so a clean repository reads quietly. The
branch being behind its upstream is the one other warning: it is never a resting state, so it turns the
status yellow even with nothing to commit. The plugin draws nothing outside a repository or on a machine
without git.

## Install

```sh
opencode plugin add @rizal72/oc-git
```

Or by hand, one line in `~/.config/opencode/opencode.jsonc`:

```jsonc
"plugins": ["@rizal72/oc-git"]
```

## Update

V2 applies an update by itself only to a package that names what to follow (`@latest`, a range, a `#branch`), from OpenCode version 2.4.0 on; anything else waits until you ask:

```sh
opencode plugin check     # which of the installed packages are behind
opencode plugin update    # apply them, and let the server reload
```

Or follow `@latest`, which OpenCode updates by itself.

## TUI

A block in the sidebar. While the repository is dirty the three counts also appear in the prompt footer,
where a narrow window has no sidebar left.

## Desktop

`gui/` draws the same pill above the composer: the label, the rows and the counts, polled from the server. It
installs in one step with the package: `opencode plugin add @rizal72/oc-git`. It needs the desktop app of OpenCode 2.6.4 or later, which asks once to enable it, and again
after each update of the package.

## How it works

One read of `git status --porcelain=v2 --branch` every three seconds, from the server half, shared by both
surfaces; a tick is skipped while the previous read is still running. Read-only: no hook, no git server,
nothing written.

Requires OpenCode v2. TypeScript, no build step, no runtime dependencies.
