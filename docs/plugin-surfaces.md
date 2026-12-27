# Client surfaces — the record

A plugin package has three parts: the **server**, which owns state, and two clients that draw it — the
terminal (`tui.tsx`, `docs/tui-plugins.md`) and the desktop app (the Psychoscript folder `plugins/<name>/gui/`,
`docs/rune-plugins.md`). This record holds what the two clients share; each surface keeps its own traps. The
retired Electron window half is history, in `docs/archive/gui-plugins.md`.

## One server, many clients

The clients own no state: what they draw comes from the server over the package's `rpc.ts`, and the server
is one process for the whole machine. Each client keeps only its **last reading** and refreshes it on its
own clock, so a change made on the server — a switch turned off, an update that landed — reaches the window
or the terminal at the next tick, never the instant it happens. That is why a test switch has to reach the
service, and why the service is the thing to restart — never the window.

The service is spawned by the first client that needs one and inherits *that* client's environment, so a
client left open respawns a clean service the moment it is stopped, and `opencode service restart` keeps
the same process image and cannot carry an environment either (measured 2026-10-30, twice). One command
does the whole pass:

```sh
scripts/oc-dev-env.sh on OC_PLUGIN_UPDATES_DEV=outdated   # closes the clients, restarts the service,
                                                          # reads the variable back from its process
scripts/oc-dev-env.sh off                                 # stops the service; the next client starts clean
```

It finds clients by **connection** to the service port, not by process name — the terminal runs
`opencode -c`, and a desktop window closed to the background can leave processes behind — closes them,
starts the service detached with the variables, and verifies by reading the environment of the process
that is now listening. A variable that did not arrive says so; it never looks like a success. It reopens
what it closed: the app through its bundle, a terminal in a new Ghostty window on the same command line.
`--help` names the shape.

**Editing a server half in the checkout needs no service restart.** Measured on `oc-budget` (a new field in the
snapshot, a changed schema in `rpc.ts`): the running server answered with the new shape without being touched,
so the file is reloaded on its own, and with it every local module the plugin imports, a new export included (read in
the 2.6.7 source; on 2026-10-27 a new export still needed a restart). What survives a reload is what a plugin keeps on
`globalThis`, such as coffee's machine (`docs/oc-coffee.md`). The desktop app's "reload
the plugin" prompt is the `gui/` half only, whose folder hash changed.

**Every plugin carries a switch for the states a real machine cannot produce** — a wallet nobody has
connected, an update that is not there. One environment variable, read by the half that computes the
state, inert unless it is set, named after the plugin. It answers **before** any cache and is never
cached: otherwise a real reading is served while the switch is on, and the fake outlives the variable it
came from.

## A slot exists only where its surface exists

Every surface a plugin draws into hangs off a screen, and the screens do not all exist at once.

| surface | exists on | documented as |
|---|---|---|
| TUI `app` | every screen — the root of the slot tree | TUI plugins, *Slots* |
| TUI `home.footer`, `home.footer.status` | the home screen | TUI plugins, *Slots* |
| TUI `sidebar.content`, `sidebar.footer`, `session.composer.top` | a session | TUI plugins, *Slots* |

The Electron GUI slots that used to sit in this table (`ComposerPill`, panels, `session.header`,
`session.panel.end`, `window.bottom`, `session.location.menu`) are history: see `docs/archive/gui-plugins.md`.
The desktop app's slots come from the Psychoscript surface, recorded in `docs/rune-plugins.md`.

So a plugin that draws in the sidebar or on a pill has nowhere to be until a session exists: a client opened
fresh sits on its own start screen, and those two surfaces are not there. In the terminal that means until a
message has been sent (measured 2026-10-30: the line appeared with the first prompt, never before). The
footer is the opposite case — it is on the start screen too, which is why `home.footer` and
`home.footer.status` exist — and a plugin that has to be visible earlier uses one of those; none of ours
does today.

## Child processes

Every child a server half starts carries `windowsHide: true`, and the reason is one failure, reported on
2026-11-16 as issue #5: on Windows 11 with the desktop app, `oc-plugin-updates` opened console windows
while it polled, because Node defaults that option to `false` and the flag was simply not passed. A console
window from a background check steals the focus from whatever the user is typing into.

Three call sites were wrong: the single `execFile` that posts to the app's own API in `oc-plugin-updates`,
and two in `oc-donsetch` — the `spawnSync` probe for `--version` at setup and the detached `spawn` of its
daily self-update. Neither `detached` nor `stdio: "ignore"` suppresses the window; the flag is the only
switch, and it does nothing on the other platforms.

The trap is the platform: a plugin written for macOS still **loads** on Windows, and anything a server half
runs before its `process.platform` guard runs there too. `oc-coffee` was reaping its own `caffeinate`
with `ps` before the guard, which is the same window from a plugin that can never work on that machine.

The cost is a version: a one-line flag still changes the tarball, so each package whose spawn is touched is
published again. Two were, for this.
