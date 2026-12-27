# Rune plugins: the record

OpenCode 2.6 replaced the Electron desktop app with a native one, OpenCode on Rune. The server halves run on it
unchanged, and the terminal halves draw there as before. A desktop half is now a **Psychoscript folder**,
`plugins/<name>/gui/`: `plugin.toml`, a CommonJS `init.js`, and any `icons/*.svg` it draws. The package
export `./gui-experimental` points at `./gui/plugin.toml`, `files` names `gui`, and the app loads it from
the installed package. The official guide is https://opencode.ai/docs/build/plugins/gui. The 2.6 server skips a
legacy Electron `.cjs` bundle with the warning "legacy Electron .cjs GUI bundle is no longer supported": the
Electron surface and its traps are history, in `docs/archive/gui-plugins.md`.

## One package, the GUI folder

A plugin keeps its package directory and carries its GUI half in a `gui/` folder beside the other halves:

```
plugins/oc-budget/
  index.ts  tui.tsx             server, terminal
  gui/plugin.toml  gui/init.js  desktop
```

The terminal reads `package.json` and its exports; the desktop app loads the folder `./gui-experimental` points
at, which ships because `files` lists `gui`. No second repository and no second config are needed.

## Installing and publishing

**We support the latest OpenCode, not the oldest that would do.** A newer API, a narrower capability or a shared file
is taken as soon as the released app has it, and an older app is no reason to keep a copy or a workaround. The version
a half targets is the `contract` key of its `gui/plugin.toml`, and its README names the app that needs. What happens
to somebody who has not updated: `contract` is a declaration, so an older app with the same major version still loads
the half and logs one warning, and breaks at the call it does not have; a capability is a gate, so an app that does
not know its name refuses the whole manifest and the desktop half disappears.

A plugin installs in one step,
`opencode plugin add @rizal72/<name>`, the same on macOS, Windows and Linux. The desktop app then asks to
enable the plugin, again after each update, listing where it comes from and the capabilities it requests: the halves that
call their own server half declare `server-rpc`, needed for `Server.RpcAsync`. No symlink and no profile folder are involved. The app loads GUI parts only from
the plugins of the global config (`~/.config/opencode/opencode.json` or `.jsonc`) and only from its local
server, not from a remote one.

From a checkout, put the package directory's absolute path in the global config's `plugins`; the export resolves
the same way. A plugin folder placed in the app profile's own `plugins/` folder takes precedence over the package
with the same id (`rune-opencode/plugins/` for OpenCode Dev, `rune-opencode.stable/plugins/` for OpenCode),
so a leftover symlink from the retired install route must be removed or it hides the published
version. The symlink route itself is retired: it worked while the halves were local and unpublished, and the
package now carries the folder.

`oc-plugin-updates` and `oc-ponytail-widget` are frozen as published: Electron-only, with no GUI half on 2.6. A
change to a published `gui/` folder ships, so it needs a version bump.

## How Rune finds a plugin

Through the global config, not through scanning a profile folder: install with `opencode plugin add` or name
the package's path in the global config, and the desktop app asks once to enable the plugin. A development
directory can still be passed on the command line.

- **The switch in Settings is not a config line.** It writes an override into the app's own database and
  forgets the trust given. Nothing on disk moves, and editing that database from outside is not supported.
- **Trust is a hash of the whole folder**, so every edit asks "Enable plugin?" again. Measured on the six halves
  loaded from the checkout: bumping `version` in each `plugin.toml`, and nothing else, brought the prompt back for
  all six in the open window, with no restart and no reload. A release always moves that version
  (`scripts/release.sh`), so every user re-approves the plugin after every update. The development
  directory option never asks, and the hot-reload option reloads on save. The two together are the dev loop.
- **An installed plugin gets only the capabilities it declares.** From contract 1.20 a third-party plugin is
  default-deny: `capabilities = [...]` in `plugin.toml` lists the privileged APIs it may call, and the trust
  prompt shows them. `Server.RpcAsync` needs `server-rpc`, the narrow one, and never `server-write`; a half that only reads with GET
  (`Server.RequestAsync`, tps-meter) needs none.

## Developing: the one under work live, the others installed

The development directory option takes **one path**, and it **adds** to what is installed rather than
replacing it: the development path, the overrides and the installed folder are all read, and for one id the
development copy wins over the installed one. So the other plugins stay on screen while one is being written.

```sh
open -a "OpenCode Dev" --args --plugin-dir <repo>/plugins/<name>/gui --plugin-hot
```

- **Quit the app first**: the arguments reach only a new process.
- **The folder and its `plugin.toml` must exist at launch.** Plugins are scanned then and only then, with or
  without hot reload: a folder created later needs one more launch. After that a save reloads it.
- **Point at the real `gui/` folder.** A symlink inside a folder of plugins was not measured to reload on save.
- **Several plugins under edit at once**: the others stay installed from their package paths; reopen after each
  batch, and each reopening asks for trust again.
- **Quitting the window does not stop the server**, which is its own process: agent sessions and their
  subagents carry on and report to the session.

- The plugin documentation is the official guide at https://opencode.ai/docs/build/plugins/gui and the spec in
  the app's repository, `packages/desktop/crates/opencode-plugin-spec/docs/` in `anomalyco/opencode`
  (`writing-a-plugin.md`, `api.md`). The contract version those pages name is the host's, so read it there
  rather than here.

## The rule: the same plugin, rewritten

The Rune half carries the same logic and labels as the half it replaces on the desktop. Only the language
changes: Solid and CSS become Rune's CommonJS and its declarative `ui.*`. Business logic keeps its names and
values, so refresh cadence, retry, thresholds, tones, label text and popover order match the record.

What is not ported is the workaround, not the intent: CSS strings, DOM measurements, a hand-written tooltip,
a hand-drawn ring. Rune has primitives for them (progress circle, popover, hover group), and where it gives
the intent for free the code is shorter.

**Shared logic lives inside `gui/`, and the other halves import it from there.** A Rune folder may import nothing
outside itself, but nothing stops the terminal half from reading into it, and the app compiles a `.ts` module on
load. So what two halves need sits in the folder, once, and `rpc.ts` or the terminal half imports it from there:
`budget.ts` and `peak.ts` in oc-budget, `levels.ts` in oc-coffee, `settings.ts` in oc-notify, `orders.ts` in
oc-models-pro. Such a file may import a type from outside, which is erased, and never a value;
`scripts/check-source.mjs` fails on one.

**The other way is a server method that does the work.** oc-models-pro's sort and grouping are one copy of the
rules, on the server because Rune's favourites and recents are read there: it answers `arranged` with the list already
drawn in order, and the Rune half only renders it (`docs/oc-models-pro.md`, *Rune half*). It costs a server
release; it is the better shape whenever the logic is more than a few constants.

## Traps, measured

- **`view.Memo` keys its own root.** A button that is a popover's anchor must sit one level below the memo's
  root, in a wrapper row, or its key is replaced and the popover finds nowhere to open.
- **A memo's version starts with a value made once per load** (`born`, `BOOT` in models-pro). An update or a save swaps the plugin under an
  open window, and signal counters start again from zero: a version equal to the old one can bring back the old
  drawing, whose handlers the app refuses because they belong to the plugin it replaced. The button is there and a
  click does nothing. Seen once on the budget, 2026-12-27, with the figure also stuck on an old value, which this
  does not explain; leaving the session view and coming back cleared it. If it happens again, look for
  `budget: read ok` in the plugin console before leaving the view: with it, the stale header is the app's.
- **A popover has no frame.** Background, border, radius, shadow and width are part of what the plugin draws:
  a bare block shows over the page with nothing behind it.
- **A cadence is `setInterval`, not a delay that re-arms itself.** `setInterval` and `clearInterval` are in the
  app's plugin types since OpenCode 2.6.0, so they raise no contract. `task.delay` is for a single wait: a retry, a
  settle.
- **A delay's callback must not cancel its own handle.** Re-arming from inside the callback with a helper that
  cancels the previous handle cancels the one that is running, which ends the callback: the poll then dies
  after its first tick and the figure goes stale without an error. Clear the variable first, then re-arm. The
  cost was a budget and a git pill frozen on their first reading.
- **A guard held across an async read needs a deadline.** A read that never settles would otherwise stop the
  polling for good; the guard releases after twice the request's timeout.
- **`opencode-desktop --plugin-index` is not a dry run.** It prints the list, but it also opens the whole app and
  starts a background server, on the port the owner's own server uses, a separate `HOME` included. Never run it, nor
  OpenCode Dev, while he is working.
- **With Rune open, `check-sdk` reads Rune's own server**, a development version, and fails although the SDK
  matches the app.
- **Rune's diff engine does not see untracked files**, so it cannot stand in for the poll that counts them.
- **Read the open state before toggling a popover**, not after, to decide whether the click opened it.
- **A plugin's own `icons/*.svg` beats the app's set**, and a name the app does not know draws as a folder.
  Our card for the money wallets is such a file: delete it and use the app's name the day the app has one.
- **Nothing signals a change of the composer's model.** The provider is looked at once a second instead; the
  switch then shows at once. It goes the day a signal exists.

- **A new image per frame flickers.** `Images.FromSvg` decodes off the UI thread and the surface shows nothing
  until it lands, so a chart redrawn on every hover or scroll blinks. Draw changing graphics with `ui.canvas`.
- **A plugin's own icon does not draw inside a `ui.virtualList` row**: there the name resolves against the app's set
  only, and an unknown name is a folder. The same `icons/<name>.svg` drew in the row pinned above the list and in
  a `ui.segmented`. Inside a virtual list, use an app icon or a text glyph (models-pro's star is `★`).
- **The app's icon set is not the Electron catalogue**: `star`, `star-filled` and `credit-card` are names there and
  folders here. Take a name from a built-in Rune plugin, or ship an SVG.
- **Ask for a module with its extension.** The app also resolves a bare name; the extension is our convention, so
  that `check-source` can tell a missing file. A `.ts` needs OpenCode 2.6.4, and a symlink is not loaded.
- **`ui.canvas` shapes have no opacity, and a line has round caps unless told otherwise.** The alpha goes in the
  colour: `Theme.Resolve(token)` answers `#RRGGBBAA`. A dashed line without `cap: "butt"` grows every dash by its width.
- **`Date.toLocale*String` ignores the locale and `performance` does not exist.** `I18n.Date` and
  `I18n.Number` are the way, and they follow the interface language, not the system's.
- **A `ui.surface` with no image still receives the pointer and the wheel**, in its own coordinates; the pointer
  leaving is not on it, it is the parent's `onHover` with `entered: false`.
- **A rich `ui.tooltip` around a memoised button vanished after its first showing**; the `help` prop did not.
- **`AddPanel`'s `width` did not set the side region's width**: call `Layout.ResizeSide` when opening, and again
  in `onFocus`: the region is shared, so a tab selected after another panel inherits that panel's width.
- **A pointer or wheel handler that changes state must fire the signal**, and the memo's version must hold
  everything drawn, or the figure freezes; one that includes a value changing every frame redraws for nothing.
- **Any update of a `session.header` slot makes a compact header flash expanded**: the app drops its remembered
  fit when a header slot's version moves, draws everything with labels, measures, compacts again. Read in the
  source and seen 2026-12-27 with the GitHub panel's chip, which rereads git every 4 s while the side region is
  open: a flash every 4 s, gone with that plugin off. Ours can trigger it too, so a header slot redraws only when
  what it shows changed. Upstream: anomalyco/opencode#76734.
- **To rule out a plugin, switch it off in Settings -> Extensions -> Plugins.** Commenting its config line stops
  the server half, and a desktop half linked in the profile's `plugins/` keeps running; removing the link is not
  noticed by an open app either.
- **`UiJustify` takes `"between"`, not CSS's `"space-between"`.** An invalid value does not throw in the
  script's own terms: the host stops the render and shows a settings-page error card, so no row is drawn.

## What differs from the Electron half

Each is deliberate and small; none changes what a reading says.

- The budget's popover does not close itself when the figure disappears under it.
- The budget asks every two seconds, with no error, for the first half minute without a reading: after a cold
  start the first read fails before the server answers, and the shared retry left `! budget` up for 30 s.
- The bar's track is the app's third surface tone, not the current colour at 16%; the panel's fill, border and
  weight take the nearest token, and 440 draws as regular.
- A server that is not live shows no figure and no error text.
- The budget's tooltip is not hidden while its panel is open.

## Workarounds to retire

Each is a place where Rune's surface was missing something, with the API whose arrival removes it. After a
Rune release, read what is new in its plugin API reference (every member says "Since 1.NN") and go through this
list first.

| Workaround | Where | Goes when Rune has |
|---|---|---|
| Numbers and times in the interface language, not the system's | tps-meter | an API for the system locale: then both halves agree again |
| `Layout.ResizeSide` on every open | tps-meter | a panel `width` that takes |
| Tooltip as plain `help` text | tps-meter | `help` with rich content, or a stable `ui.tooltip` |
| Hover time without seconds, a long date on the axis | tps-meter | `I18n.Date` styles with seconds and numeric dates |
| Rune's favourites and recents read from a copy of its locked database | models-pro | a `Models` API for the picker's favourites and recents |
| The composer's model polled every second | budget, models-pro | a signal for the composer's model |
