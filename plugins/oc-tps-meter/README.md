# oc-tps-meter

Tokens per second, step by step: how fast each answer in the session came, in a panel of the desktop app.
A bar chart, one bar per step (it scrolls sideways when the session outgrows the panel), the model behind
each step, and what the session spent in tokens.

## Install

```sh
opencode plugin add @rizal72/oc-tps-meter
```

Or by hand, one line in `~/.config/opencode/opencode.jsonc`:

```jsonc
"plugins": ["@rizal72/oc-tps-meter"]
```

## Update

V2 applies an update by itself only to a package that names what to follow (`@latest`, a range, a `#branch`), from OpenCode version 2.4.0 on; anything else waits until you ask:

```sh
opencode plugin check     # which of the installed packages are behind
opencode plugin update    # apply them, and let the server reload
```

Or follow `@latest`, which OpenCode updates by itself.

## Desktop

`gui/` has the gauge in the header and the panel, `/tps` included. The chart is drawn on a canvas,
since a redrawn image flickers in Rune, and the hover hint is plain text. Numbers and dates follow the interface
language, where the retired Electron half followed the system's. It installs in one step with the package:
`opencode plugin add @rizal72/oc-tps-meter`. It needs the desktop app of OpenCode 2.6.4 or later, which asks once to enable it, and again
after each update of the package.

## What it leaves out

No live speed: a step counts once it has finished, so nothing moves while a reply is streaming. No subagents:
they run in their own session. No cost and no quota: the app's own header shows what the session cost, and
[`oc-budget`](../oc-budget/README.md) shows what is left to spend. No history: the session on screen is the
only thing it measures.

## How it works

It reads the session's own messages through the app every two seconds while the tab is open, and measures each
step between its first token and the end of the stream. Nothing is stored, nothing leaves the machine. The
measurement, its thresholds and the traps behind it: [`docs/oc-tps-meter.md`](../../docs/oc-tps-meter.md).

Requires OpenCode v2. JavaScript, no server half, no runtime dependencies.
