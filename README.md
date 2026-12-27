# OpenCode plugins

Plugins for OpenCode v2, built for my own workflow and published because they turned out useful to others.
The sources are here to be read and forked.

Each one says what it does in **the terminal**, in **the desktop app**, or in neither (a tool that only the
agent calls). One plugin, one state, two surfaces, GUI and TUI. OpenCode 2.6 replaced the Electron desktop app
with the native OpenCode on Rune: the desktop column below is the plugin's Rune half, a Psychoscript folder
shipped in the package. The Electron halves are retired (`docs/archive/gui-plugins.md`):

![The same plugins in the terminal and in the desktop app](screenshots/demo.webp)

| plugin | what it does | TUI | Desktop | npm |
|---|---|---|---|---|
| [`@rizal72/oc-models-pro`](plugins/oc-models-pro/README.md) | `/models-pro`: every model with its price, context, intelligence index, tok/s and the Go credit | ✓ | ✓ | ✓ |
| [`@rizal72/oc-budget`](plugins/oc-budget/README.md) | the paying provider's budget: sidebar, footer, `/budget` | sidebar, footer, `/budget` | the Go or Claude percentage and its ring in the session header, with a popover | ✓ |
| [`@rizal72/oc-tps-meter`](plugins/oc-tps-meter/README.md) | tokens per second, step by step: each step's speed, with the median, the peak and the wait for the first token | none | a gauge in the session header, and a side panel with a bar chart, one bar per step, scrolls sideways | ✓ |
| [`oc-simulator`](plugins/oc-simulator/README.md) | the iOS Simulator beside the chat: you and the agent use one device, and you can stop it at any time (macOS only, no Android) | none | a side panel with the live device, and the `simulator` tools for the agent | not yet |
| [`@rizal72/oc-git`](plugins/oc-git/README.md) | the repository: branch, the three counts, ahead/behind | sidebar, and the counts in the footer while dirty | a pill above the composer | ✓ |
| [`@rizal72/oc-coffee`](plugins/oc-coffee/README.md) | keeps the Mac awake while the agent or a command is working (macOS only) | coffee cup badge in the footer, `/coffee` | a coffee cup in the session header, with the four levels | ✓ |
| [`@rizal72/oc-notify`](plugins/oc-notify/README.md) | a notification on the phone when a turn ends | none | a settings page for the four choices | ✓ |
| [`@rizal72/oc-session-search`](plugins/oc-session-search/README.md) | `session_search`: keyword search over the transcripts of past sessions | none | none | ✓ |
| [`oc-context`](plugins/oc-context/README.md) | the Context block in the sidebar, with the window its percent is a percent of | sidebar | none | none |
| [`oc-donsetch`](plugins/oc-donsetch/README.md) | keeps the `donsetch` binary current | none | none | none |
| [`@rizal72/oc-ponytail-widget`](plugins/oc-ponytail-widget/README.md) | the ponytail level (**not maintained**) | badge in the footer | none (Electron only, retired) | ✓ |
| [`@rizal72/oc-plugin-updates`](plugins/oc-plugin-updates/README.md) | **deprecated**: OpenCode now updates the plugins that follow `@latest` by itself | a line in the sidebar, and a dialog on `/plugin-updates` | none (Electron only, retired) | ✓ |

The **Desktop** column is the half written for OpenCode on Rune: it lives in each plugin's `gui/` folder
(`plugin.toml`, CommonJS `init.js` and any icons) and ships in the package. `oc-ponytail-widget` and
`oc-plugin-updates` are frozen as published for the retired Electron app and have no desktop half on 2.6.

Something broken? Open an issue: https://github.com/rizal72/opencode-plugins/issues. Paste the error line
and the opencode version. That is the whole form.

A plugin that **vanishes after an update** (`opencode plugin list` no longer shows it, and it draws nothing)
is a server that reloaded plugins while the package was being replaced, and skipped the entry without
saying so. Restart it with `opencode service restart`: nothing is lost, and the plugin comes back.

## What changes with OpenCode 2.6

OpenCode 2.6 replaced the Electron desktop app with a native one, and the desktop halves of these plugins moved
with it:

- **The terminal is unchanged.** Each package still ships its server half and its TUI half, and they load as
  before.
- **The desktop half needs OpenCode 2.6 or later**, and some plugins 2.6.4: each README says which. It is a `gui/`
  folder inside the package, which the Electron app of 2.5 and earlier does not load. On 2.5, pin the version you have (`npm view @rizal72/<name> versions`
  lists them), or the desktop half disappears with the update.
- **One command installs all of it.** `opencode plugin add` brings the server, the TUI and the desktop half
  together, and a line in the global config's `plugins` does the same. The desktop app loads the desktop half
  only from the global config (`~/.config/opencode/opencode.json` or `.jsonc`), never from a project's, and
  only from its own local server.
- **The app asks before it runs a plugin.** It lists where the plugin comes from and the capabilities it
  requests (ours declare `server-rpc` or `server-write`, needed to call their own server half), once per install
  and again after each update: every release changes the desktop folder, if only its manifest's version, and that is what
  the app checks. The prompt appears in the open window as the update lands, with no restart.
- **Remove the old symlinks.** The manual install that came before put a folder per plugin in the app profile's
  `plugins/` folder: `rune-opencode/plugins/` (OpenCode Dev) or `rune-opencode.stable/plugins/` (OpenCode),
  under `~/Library/Application Support` on macOS, `%APPDATA%` on Windows and the XDG data directory on Linux.
  A folder there takes precedence over the package with the same id and hides it, so delete ours.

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

The same command works on macOS, Windows and Linux. These install the version current today and keep it. Add
`@latest` to a name, or a range such as `@^1.2.0`, and the package follows its own releases instead, which
OpenCode applies by itself from OpenCode version 2.4.0 on; a Git plugin follows a `#branch` the same way
(`Update` below).

From a checkout, put the package directory's absolute path in the global config's `plugins`; the export
resolves the same way.

Each plugin directory is a package of its own: a `package.json`, an `index.ts` for the server half, a
`tui.tsx` for the terminal and, where the desktop app is served, a `gui/` Psychoscript folder (`plugin.toml`
and `init.js`). The server half owns the state; the halves that draw only display it, which is why the same
facts hold on both surfaces. `npm run check` type-checks the TypeScript ones.

## Desktop

Six plugins carry a desktop half for OpenCode on Rune: `oc-models-pro`, `oc-budget`, `oc-tps-meter`,
`oc-git`, `oc-coffee` and `oc-notify`. Each is a Psychoscript folder, `plugins/<name>/gui/`, shipped in the npm
package and installed by the same `opencode plugin add` command; the desktop app loads it from the plugins of
the global config, under the rules in `docs/rune-plugins.md`. `oc-models-pro` needs a server half recent
enough to answer its `arranged` call. `oc-ponytail-widget` and `oc-plugin-updates` are frozen as published:
their desktop part was the retired Electron app, and they have no desktop half on 2.6.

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
from the window, is **deprecated**: with `@latest` the app does it by itself, and OpenCode on Rune keeps
package updates to its own updater.

The ones marked `none` in the npm column are here to be read: `oc-context` takes over a built-in and needs a
line in `cli.json`, and `oc-donsetch` only updates a binary you install yourself, so neither is a package.
`oc-simulator` is on trial: until it is published it runs from a clone, as its README explains.
The rest install with `opencode plugin add`, and `oc-notify` asks for one thing more: the free ntfy app on
the phone.

Where these came from: [Why I left OpenCode for Pi, then came back for v2](https://www.reddit.com/r/opencodeCLI/comments/1xcgnpr/why_i_left_opencode_for_pi_then_came_back_for_v2/).

The intelligence scores in `models-pro`, and the speeds it shows with a `~`, come from [Artificial Analysis](https://artificialanalysis.ai/), used under their free API terms.
