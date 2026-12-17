# oc-plugin-updates — the record

**Status: deprecated.** Since 2.4.0 the app updates what follows `@latest`, a range or a branch by itself, and in
OpenCode (Rune) `Plugins.CheckUpdatesAsync` and `Plugins.UpdateAsync` are reserved to built-in plugins (api.md,
*Capability* and the trust notes), so a Rune half could not do the one thing this plugin exists for. No Rune half is
written; the package is frozen as published, Electron-only, so it has no GUI half on 2.6; its terminal half stays
as it is, it carries a deprecation notice on npm, and the owner no longer loads it. What follows is the record of
what it did and why.

The pill that says which installed plugins have a newer version, and the click that updates them. It exists
because V2 checks and never applies: *"checks unpinned npm and Git plugins for updates
without changing the installed package"* — `opencode plugin check` reports, `opencode plugin update` is a
gesture the user has to know exists, and neither the window nor the terminal says a word. Measured
2026-10-29 on this machine: `github-panel` ran 0.1.0 with 0.2.0 published, through several app updates and
service restarts, and nothing surfaced it.

**Since OpenCode version 2.4.0 the domain is narrower.** A package that names what to follow, `@latest`,
a range or a Git branch, is checked at startup and every 24 hours, installed and reloaded in place, so it
never reaches the pill; a bare name, a tag, a Git tag and an exact version still stay put and still need
it. One job is worth the plugin on its own: a newer version that fails to load leaves the previous one
running, silently, and the pill is the only thing that says the package is behind. Our config now lets
its three third-party plugins follow upstream, and this pill is what is left to report anything that
does not (measured 2026-11-23 on OpenCode 2.4.0: a changed spec in `opencode.jsonc` appears in
`opencode plugin list` with no restart).

**Evaluating deprecation.** What keeps it alive is the one thing nothing else reports: a version that
failed to load. The day the app itself says, or `plugin check` says, that a version failed to load, the
pill has no job of its own, and the package is deprecated on npm with its record archived, rather than
maintained.

## The two calls

Both are the server's own routes; the CLI is only the client that knows how to reach them.

| route | body | answer |
|---|---|---|
| `POST /api/plugin/check` | `{"target": null}` | `{location, data: Plugin.Info[]}`; a package plugin carries `source.outdated: true` only when it is behind |
| `POST /api/plugin/update` | `{"targets": ["@scope/pkg", …]}` | `204` once every update finished, having told the active locations to reload — **no restart**; fails when any update fails |

An unknown target answers `400` with the server's own sentence (`Plugin packages are not in the current
server inventory: …`), which is what the pill shows when an update fails. Measured warm: a check is ~0.7 s,
a no-op update ~0.1 s; a real one is one package install per target, hence the 180 s guard.

A row omits a key rather than carrying it as `undefined`: the output validator checks that a key is present,
not what it holds, so an absent `id` or `version` is the only shape that passes (`docs/oc-git.md`, *The RPC
contract*, learned it the same way).

**Why the CLI and not an in-process call.** The plugin context carries `plugin: Pick<PluginApi, "list">` —
`list` alone. The routes exist on the server, but nothing in the SDK reaches them, so the server half spawns
`process.execPath api post …` (falling back to `opencode` on PATH), which is a separate client process and
therefore cannot deadlock against the server it calls — and the one client that knows how the local server
authenticates.

**Bare names and pins only.** An exact version is reported `current`: the app treats a pin as deliberate,
measured 2026-10-30 (`@0.1.0` `current` while `0.2.0` was published), so a pinned package never appears in
the pill, and pinning is not a way to test it. A range was `current` on that same measurement for the same
reason; since OpenCode 2.4.0 it moves itself, so it does not arrive here either.

## The surface: `rows`, not `menu`

The list is fixed and the action is one click, so the host draws it. `detail` is the version — a bordered
chip at the row's end, which is what puts the name left and the version right without a line of our CSS. A
row with no `run` is not clickable, which is the whole busy guard: while an update is in flight every row
loses its action, so the server never sees a second call for the same machine.

The click closes the popover, so no outcome can be drawn inside it. That is why a failure lives on the
capsule — danger red, the reason as the popover's heading — and why the popover reopens with a red
`update failed` line among the rows, below `check failed` when both are set.
The alternative, a `menu` with its own error line, would have needed our own CSS for a layout the host
already gets right, and its width is fixed anyway.

## The TUI: signal in the sidebar, act in a dialog

The sidebar carries one line and nothing else — `↻ 2 updates`. The act happens in `ui.dialog.show`, a
centred modal (`ui.dialog.set({ size: "medium", centered: true })`, which has to follow `show`: `set` talks
to the *active* dialog) with a row per plugin and `Update all`, reachable by clicking the line or by
`/plugin-updates` (`keymap.layer`, with a palette entry).

**A layer is invisible without `mode: "global"`** — the trap that hid `/plugin-updates` for a day, and the
one rule every terminal half here shares: `docs/tui-plugins.md`, *A command is invisible without
`mode: "global"`*.

The line opens on `onMouseUp`, one of the documented OpenTUI handlers (`Interaction`, 0.8.0: a click is a
`down` and an `up`, and the framework synthesises no click event) — not a guess: opening on the press put the
dialog under the pointer and the release closed it again, one click in three. The release is the moment a
modal can survive the click that opened it.

The block was the first shape and it was the wrong one: a sidebar row is a click target with no affordance —
no focus, no selection, and no pointer to change — while a modal is the host's own surface for exactly those
three. The busy guard survives either way: a row without a click handler is not clickable, and the server
refuses a second update of its own. Two things the terminal still forces: the failure has no popover to hide
in, so it is a red line with the reason, and the version is padded to a fixed column because a dialog's
width is not ours to know either. No background highlight on a dialog row: a themed pair of colours can
resolve to the same value and the row goes blank, which is what the first version did.

**Every signal is read inside JSX.** A Solid component body runs once, so reading a signal there and
deciding in it froze the first version of this half at null, before the first check — `docs/oc-budget.md`
measured the same shape on its popover.

## The states

| state | capsule |
|---|---|
| nothing to update, reading fresh | nothing at all — a true zero |
| N behind | the count alone, `refresh`, warning |
| held reading, last check failed | `~N`, warning, the reason and the age of the reading as the heading |
| no reading at all, check failed | `plugins`, `circle-exclamation`, danger, error as the heading |
| an update running | `updating…`, rows inert |

The count is bare because the arrow and the rows say what it counts; the word lives in `title`, which is
the capsule's accessible name and the popover's heading. `tone` colours the icon, never the label
(`docs/archive/gui-plugins.md`).

The last three are *a pill never shows a stale value as fresh*: hiding is the fourth option and it is the
wrong one.

Neither half is told when the other updates something: each reads again on its own five-minute clock, so for
up to that long one can list a plugin the other has already moved. A click in that window is refused only
while an update is actually running (`busy`); afterwards it asks the CLI for packages that are already there,
which costs nothing and changes nothing.

## Cost and refresh

One read of the registry at most every six hours, kept across restarts in `ctx.storage` as JSON text
(`Schema.Json` is not a list of objects). Each half asks again every five minutes and the server answers from
that cache, so the frequent call is local and the network is paid at most four times a day.
`Plugins: check for updates` and the terminal's `/plugin-updates` force a read — the only way to ask while
the pill is invisible — while a click on the sidebar line opens the dialog with the cached list, because a
click is cheap and a registry read is not.

**A reading is served only while the live inventory still shows the versions it was taken from**
(`ctx.plugin.list`, in-process and free). An update run anywhere else — `opencode plugin update` in the
terminal, another window's CLI — leaves the stored reading alone, and the cache outlives the server, so a
restart does not clear it either: without the comparison the pill goes on offering packages that are already
installed. The
inventory carries no `outdated` flag, so it confirms a reading and never replaces the check: one that fails
the comparison is dropped and the check runs again, and one whose inventory cannot be read stands.

A stored reading is dropped, not repaired: a row that fails the contract would turn every check into a 500
until the TTL expired, and blames the read for a bad cache byte. A reading taken under a test switch carries
the switch's value and dies with it, because the cache outlives the server and the fake rows would otherwise
be served for six hours after the variable is gone.

A window can open on Home, where no session is routed and there is no client to ask: the first read is then
retried every three seconds, twenty times, rather than waiting out the five-minute clock.

## What it does not do

The version the plugin would become: `Plugin.Info` carries the installed `version` and `outdated: true`,
not the target, and `opencode plugin check` does not know it either. One lookup per package would buy it.

## Testing

`OC_PLUGIN_UPDATES_DEV=outdated|fail|slow` fakes what a healthy machine cannot reach: two rows to install,
an install that fails, an install that takes fifteen seconds. Those rows are decorative — nothing in them is
read from the registry, so their versions fall behind with every release and that is fine. The variable has
to reach the service — the whole of `docs/plugin-surfaces.md`, *One server, many clients*:

```sh
scripts/oc-dev-env.sh on OC_PLUGIN_UPDATES_DEV=outdated
```

Then a session with one message in it, and the line appears in the sidebar.

**Turning it off takes a restart, not an unset.** The server reads its environment when the process starts, so
a variable that is removed from the shell — or set to a different value — reaches nothing that is already
running: measured 2026-11-02, the pill kept offering the fake rows after the switch was gone, and `opencode
service restart` — not a new session, not a window reload — is what cleared it. The same restart is what
`scripts/oc-dev-env.sh off` performs.
