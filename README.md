# OpenCode plugins

Plugins for OpenCode v2, built for my own workflow and published because they turned out useful to others.
The sources are here to be read and forked.

Each one says what it does in **the terminal**, in **the desktop app**, or in neither (a tool that only the
agent calls). One plugin, one state, two surfaces, GUI and TUI. The desktop app is now two apps: the
Electron one and OpenCode (Rune), the Rust rewrite that replaces it (`Desktop: OpenCode (Rune)` below):

![The same plugins in the terminal and in the desktop app](screenshots/demo.webp)

| plugin | what it does | TUI | GUI | Rune | npm |
|---|---|---|---|---|---|
| [`@rizal72/oc-models-pro`](plugins/oc-models-pro/README.md) | `/models-pro`: every model with its price, context, intelligence index, tok/s and the Go credit | ✓ | ✓ | in the repository | ✓ |
| [`@rizal72/oc-budget`](plugins/oc-budget/README.md) | the paying provider's budget: sidebar, footer, `/budget` | sidebar, footer, `/budget` | the Go or Claude percentage and its ring in the session header, with a popover | in the repository | ✓ |
| [`@rizal72/oc-tps-meter`](plugins/oc-tps-meter/README.md) | tokens per second, step by step: each step's speed, with the median, the peak and the wait for the first token | none | a gauge in the session header, and a side panel with a bar chart, one bar per step, scrolls sideways | in the repository | ✓ |
| [`@rizal72/oc-git`](plugins/oc-git/README.md) | the repository: branch, the three counts, ahead/behind | sidebar, and the counts in the footer while dirty | a pill above the composer | in the repository | ✓ |
| [`@rizal72/oc-coffee`](plugins/oc-coffee/README.md) | keeps the Mac awake while the agent or a command is working (macOS only) | coffee cup badge in the footer, `/coffee` | a coffee cup in the session header, with the four levels | in the repository | ✓ |
| [`@rizal72/oc-notify`](plugins/oc-notify/README.md) | a notification on the phone when a turn ends | none | a settings page for the four choices | in the repository | ✓ |
| [`@rizal72/oc-session-search`](plugins/oc-session-search/README.md) | `session_search`: keyword search over the transcripts of past sessions | none | none | – | ✓ |
| [`oc-context`](plugins/oc-context/README.md) | the Context block in the sidebar, with the window its percent is a percent of | sidebar | none | – | none |
| [`oc-donsetch`](plugins/oc-donsetch/README.md) | keeps the `donsetch` binary current | none | none | – | none |
| [`@rizal72/oc-ponytail-widget`](plugins/oc-ponytail-widget/README.md) | the ponytail level (**not maintained**) | badge in the footer | a pill, and the only selector | none, not maintained | ✓ |
| [`@rizal72/oc-plugin-updates`](plugins/oc-plugin-updates/README.md) | **deprecated**: OpenCode now updates the plugins that follow `@latest` by itself | a line in the sidebar, and a dialog on `/plugin-updates` | a pill above the composer | none, deprecated | ✓ |

The **Rune** column is the half written for OpenCode (Rune). It lives in the repository, in each plugin's `rune/`
folder, and is not on npm yet: see `Desktop: OpenCode (Rune)`. The Electron halves (`gui.tsx`) are frozen: they
stay in the packages for the old app and get no new work.

Something broken? Open an issue: https://github.com/rizal72/opencode-plugins/issues. Paste the error line
and the opencode version. That is the whole form.

A plugin that **vanishes after an update** (`opencode plugin list` no longer shows it, and it draws nothing)
is a server that reloaded plugins while the package was being replaced, and skipped the entry without
saying so. Restart it with `opencode service restart`: nothing is lost, and the plugin comes back.

## Install

```sh
opencode plugin add @rizal72/oc-models-pro
opencode plugin add @rizal72/oc-budget
opencode plugin add @rizal72/oc-tps-meter
opencode plugin add @rizal72/oc-git
opencode plugin add @rizal72/oc-coffee
opencode plugin add @rizal72/oc-notify
opencode plugin add @rizal72/oc-session-search
opencode plugin add @rizal72/oc-ponytail-widget
```

These install the version current today and keep it. Add `@latest` to a name, or a range such as
`@^1.2.0`, and the package follows its own releases instead, which OpenCode applies by itself from OpenCode
version 2.4.0 on; a Git plugin follows a `#branch` the same way (`Update` below).

Each plugin directory is a package of its own: a `package.json`, an `index.ts` for the server half, a
`tui.tsx` for the terminal and a `gui.tsx` for the desktop app where one exists. The server half owns the
state; the two halves that draw only display it, which is why the same facts hold on both surfaces. A `rune/`
folder beside them (`plugin.toml` and `init.js`) is the half for OpenCode (Rune). `npm run check` type-checks
the TypeScript ones.

## Desktop: OpenCode (Rune)

OpenCode (Rune) is the Rust rewrite of the desktop app, with a plugin surface of its own. Every server half and
terminal half here runs on it unchanged; what it cannot load is the Electron window half, so six plugins carry a
second one, written for it: `oc-models-pro`, `oc-budget`, `oc-tps-meter`, `oc-git`, `oc-coffee` and `oc-notify`. Each
is a self-contained `rune/` folder in its package directory, and each says what it draws in its own README.

They are **not on npm yet**: the packages ship the Electron half, and OpenCode has not said how a package will
bring a Rune half with it. Until it does, a Rune half is installed by hand, in two steps:

1. The server half, as above (`opencode plugin add`, or a path in `opencode.jsonc` for a checkout).
2. A symlink from the `rune/` folder into the plugins folder of the Rune profile (macOS shown; on Windows it is
   `%APPDATA%\rune-opencode`, on Linux the XDG data directory):

```sh
ln -s "$PWD/plugins/oc-git/rune" "$HOME/Library/Application Support/rune-opencode/plugins/oc-git"
```

Rune reads its plugin folders at launch, so reopen the app; it asks once per plugin whether to enable it, and lists
what the plugin may do (`server-write`, for the ones that talk to their server half). A change to a folder asks
again. `oc-models-pro`'s Rune half needs a server half that answers its `arranged` call. This is the provisional way: when
OpenCode installs plugins in one step, this section is replaced by it.

## Update

Until OpenCode version 2.4.0, V2 checked package plugins at startup and never applied the update, so a
package only moved when you asked. From OpenCode version 2.4.0 a plugin that names what to follow moves by
itself: `name@latest`, a range such as
`name@^1.2.0`, or a Git branch such as `github:acme/plugin#main` is checked at startup and every 24 hours,
installed and reloaded in place, and a version that fails to load leaves the previous one running.

A bare name, a tag such as `@next`, a Git tag and an exact version stay where they are, and those move by hand:

```sh
opencode plugin check     # which of the installed packages are behind
opencode plugin update    # apply them, and let the server reload
```

[`@rizal72/oc-plugin-updates`](https://www.npmjs.com/package/@rizal72/oc-plugin-updates), a pill that did this
from the window, is **deprecated**: with `@latest` the app does it by itself, and Rune keeps package updates to its
own updater.

The ones marked `none` in the npm column are here to be read: `oc-context` takes over a built-in and needs a
line in `cli.json`, and `oc-donsetch` only updates a binary you install yourself, so neither is a package.
The rest install with `opencode plugin add`, and `oc-notify` asks for one thing more: the free ntfy app on
the phone.

Where these came from: [Why I left OpenCode for Pi, then came back for v2](https://www.reddit.com/r/opencodeCLI/comments/1xcgnpr/why_i_left_opencode_for_pi_then_came_back_for_v2/).

Speed figures that `models-pro` shows with a `~` come from [Artificial Analysis](https://artificialanalysis.ai/), used under their free API terms.
