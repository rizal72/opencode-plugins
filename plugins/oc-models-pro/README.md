# @rizal72/oc-models-pro

A model picker that shows what a request costs: price in and out, context, intelligence, `tok/s` and the
Go credit, sorted by what a request actually costs. Enter switches.

## Install

```sh
opencode plugin add @rizal72/oc-models-pro
```

Or by hand, one line in `~/.config/opencode/opencode.jsonc`:

```jsonc
"plugins": ["@rizal72/oc-models-pro"]
```

## Update

V2 applies an update by itself only to a package that names what to follow (`@latest`, a range, a `#branch`), from OpenCode version 2.4.0 on; anything else waits until you ask:

```sh
opencode plugin check     # which of the installed packages are behind
opencode plugin update    # apply them, and let the server reload
```

Or follow `@latest`, which OpenCode updates by itself.

## TUI

`/models-pro`, or `Ctrl+X` then `p`, inside a session.

| key | does |
|---|---|
| `↑` `↓` | move the selection |
| `Enter` | switch to the model and close |
| `ctrl+o` | sort: effective, in, out, in+out, ctx, int, speed, recent, provider, name |
| `ctrl+s` | scope: all → favourites → paying |
| `ctrl+g` | provider groups on/off |
| `ctrl+f` | favourite on/off |
| `ctrl+r` | order by recently used |
| `ctrl+y` | full screen |
| `ctrl+u` | clear the search |
| `esc` | clear the search, else close |

## Desktop

`gui/` is the same table as a side panel: `⌘⇧L` (not `⌘⇧M`, which Rune binds to dictation), `/models-pro`, or the
command palette. Sort from the menu or by clicking a column, `all` / `favorites` / `paying` scopes, provider groups, a
search, and the model in use pinned above the list; a click switches model.

Two things differ from the terminal. The sort, filters and groups are done by the server half (its `arranged` call,
so the server half must be recent enough to answer it). And the favourites and the `recently used` order are **Rune's own**, read on
macOS, Windows (`%APPDATA%`) and Linux (`$XDG_DATA_HOME`, default `~/.local/share`) from the `rune-opencode`
profile and its `.stable` variant, from a copy of its database and never written: the star is shown, not
clicked, and a favourite is set with `⌘F` in Rune's own model picker. It installs in one step with the package:
`opencode plugin add @rizal72/oc-models-pro`. It needs the desktop app of OpenCode 2.6.4 or later, which asks once to enable it, and again
after each update of the package.

## How it works

| column | source |
|---|---|
| price, ctx | the host's own catalogue |
| int | Artificial Analysis with a free key, else catalog.stencil.so |
| tok/s | this machine's own sessions: the recent ones, or all of them when those are too few |
| ~tok/s | Artificial Analysis, with a free key |
| cred | the Go catalogue, `opencode-go` only; the desktop panel's refresh reads it again |

Favourites and recents are the native picker's (`~/.local/state/opencode/model.json`), so both agree; the
terminal's favourites path honours `XDG_STATE_HOME`. The switch is the app's own command. In the
terminal that command picks the first favourite, so the panel puts the chosen model there for a moment and then restores
your list.

## Optional: a free key for scores and speeds

`tok/s` is measured from your own sessions, so a model you never used has no number. A free key from
<https://artificialanalysis.ai/> fills those cells, marked with a `~`,
and reads `int` from its source instead of a catalogue that copies it:

```sh
# macOS and Linux, zsh or bash
echo 'export ARTIFICIAL_ANALYSIS_API_KEY="your-key"' >> ~/.zshrc && source ~/.zshrc
```

```powershell
# Windows
setx ARTIFICIAL_ANALYSIS_API_KEY "your-key"
```
