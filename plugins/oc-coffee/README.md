# @rizal72/oc-coffee

Keeps the Mac awake while the agent is working, and lets it sleep between turns.

**macOS only**: it drives `caffeinate`. Elsewhere the plugin loads and the coffee cup never lights.

## Install

```sh
opencode plugin add @rizal72/oc-coffee
```

Or by hand, one line in `~/.config/opencode/opencode.jsonc`:

```jsonc
"plugins": ["@rizal72/oc-coffee"]
```

## Update

V2 applies an update by itself only to a package that names what to follow (`@latest`, a range, a `#branch`), from OpenCode version 2.4.0 on; anything else waits until you ask:

```sh
opencode plugin check     # which of the installed packages are behind
opencode plugin update    # apply them, and let the server reload
```

Or follow `@latest`, which OpenCode updates by itself.

## TUI

A coffee cup in the prompt footer, green while a run is active and grey when idle. `/coffee` opens the menu of
the four levels with the one in force marked, and `/coffee display` sets one without the menu.

## Desktop

`gui/` puts the coffee cup in the session header with the levels behind a click, and asks the same server, so
the level you pick is the level the terminal shows. macOS only, like the plugin: `plugin.toml` declares
`os` as macOS, so the desktop app does not load this half on Windows or Linux, and the server half already
reports the platform as unsupported there. It installs in one step with the package:
`opencode plugin add @rizal72/oc-coffee`. It needs the desktop app of OpenCode 2.6.4 or later, which asks once to enable it, and again
after each update of the package.

## How it works

| level | what is blocked |
|---|---|
| `off` | nothing |
| `idle` | idle sleep: `caffeinate -i` |
| `display` | idle and display sleep: `-i -d` |
| `system` | everything, and the user is declared active: `-i -d -s -u` |

The level and the child belong to the server half: one `caffeinate` runs, however many windows are open and
whichever client changed it. The keep-awake exists only while there is work (the agent's run, and any command
still running after the run has finished), and the child is bound to the server's process
(`caffeinate -w`), so it cannot outlive the thing that owns it. A closed window is not the signal; the end
of the work is. The host reports that leftover work when a session goes idle, which it does not after an
interruption or a failure: a command from an abandoned turn holds nothing, and a report is replaced only by
a successful one, so the keep-awake can outlive a command until that session next goes idle cleanly.

Requires OpenCode v2 and macOS. TypeScript, no build step, no runtime dependencies.
