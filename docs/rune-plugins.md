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

The desktop half needs OpenCode 2.6 or later, the first release that loads a `plugin.toml` export; the API
version it targets is the `contract` key of its `gui/plugin.toml`. A plugin installs in one step,
`opencode plugin add @rizal72/<name>`, the same on macOS, Windows and Linux. The desktop app then asks to
enable the plugin, again after each update, listing where it comes from and the capabilities it requests: ours declare `server-write`,
needed for `Server.RpcAsync`. No symlink and no profile folder are involved. The app loads GUI parts only from
the plugins of the global config (`~/.config/opencode/opencode.json` or `.jsonc`) and only from its local
server, not from a remote one.

From a checkout, put the package directory's absolute path in the global config's `plugins`; the export resolves
the same way. A plugin folder placed in the app profile's own `plugins/` folder takes precedence over the package
with the same id (`rune-opencode/plugins/` for OpenCode Dev, `rune-opencode.stable/plugins/` for OpenCode),
so a leftover symlink from the retired install route must be removed or it hides the published
version. The symlink route itself is retired: it worked while the halves were local and unpublished, and the
package now carries the folder.

**The Electron halves are gone.** OpenCode 2.6 no longer loads them, and `gui.tsx`, `vite.config.ts`, `dist/`,
`scripts/build-gui.mjs`, `scripts/hooks/` and the `createEffect`/`createKeyed` rule in `check-source` are
deleted. `oc-plugin-updates` and `oc-ponytail-widget` are frozen as published: Electron-only, with no GUI half
on 2.6. A change to a published `gui/` folder ships, so it needs a version bump; the six packages with a GUI
half get a minor release for the move.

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
  prompt shows them. `Server.RpcAsync` needs `server-write`, so every half that calls its server half declares
  it; a half that only reads with GET (`Server.RequestAsync`, tps-meter) needs none. A 1.19 host accepts the key
  and ignores it (measured on oc-git: the plugin loaded and drew), so declaring it ahead of the host costs
  nothing.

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

**The logic is duplicated, because a Rune folder may import nothing outside itself.** A value both halves must
agree on therefore lives twice, and changing one means changing the other: the budget's thresholds and wallet
names (`budget.ts`), DeepSeek's peak windows and the `SIMULATE` switch (`peak.ts`), coffee's levels and their
flags (`rpc.ts`). `SIMULATE` set on one half only makes the two disagree.

**The exception is a server method that does the work.** oc-models-pro's sort and grouping are too large to
keep twice, so its server half answers `arranged` with the list already drawn in order, and the Rune half
only renders it (`docs/oc-models-pro.md`, *Rune half*). It costs a server release; it is the better shape
whenever the logic is more than a few constants.

## Traps, measured

- **`view.Memo` keys its own root.** A button that is a popover's anchor must sit one level below the memo's
  root, in a wrapper row, or its key is replaced and the popover finds nowhere to open.
- **A popover has no frame.** Background, border, radius, shadow and width are part of what the plugin draws:
  a bare block shows over the page with nothing behind it.
- **There is no interval timer, only a delay.** To keep an interval's cadence the next tick is armed *before*
  the read starts; re-arming after the answer makes a slow or forced read push the tick back.
- **A delay's callback must not cancel its own handle.** Re-arming from inside the callback with a helper that
  cancels the previous handle cancels the one that is running, which ends the callback: the poll then dies
  after its first tick and the figure goes stale without an error. Clear the variable first, then re-arm. The
  cost was a budget and a git pill frozen on their first reading.
- **A guard held across an async read needs a deadline.** A read that never settles would otherwise stop the
  polling for good; the guard releases after twice the request's timeout.
- **With Rune open, `check-sdk` reads Rune's own server**, a development version, and fails although the SDK
  matches the app.
- **Rune's diff engine does not see untracked files**, so it cannot stand in for the poll that counts them.
- **Read the open state before toggling a popover**, not after, to decide whether the click opened it.
- **A plugin's own `icons/*.svg` beats the app's set**, and a name the app does not know draws as a folder.
  Our card for the money wallets is such a file: delete it and use the app's name the day the app has one.
- **Nothing signals a change of the composer's model.** The provider is looked at once a second instead; the
  switch then shows at once. It goes the day a signal exists.

- **A new image per frame flickers.** `Images.FromSvg` decodes off the UI thread and the surface shows nothing
  until it lands, so a chart redrawn on every hover or scroll blinks. Draw changing graphics with boxes.
- **A plugin's own icon does not draw inside a `ui.virtualList` row**: there the name resolves against the app's set
  only, and an unknown name is a folder. The same `icons/<name>.svg` drew in the row pinned above the list and in
  a `ui.segmented`. Inside a virtual list, use an app icon or a text glyph (models-pro's star is `★`).
- **The app's icon set is not the Electron catalogue**: `star`, `star-filled` and `credit-card` are names there and
  folders here. Take a name from a built-in Rune plugin, or ship an SVG.
- **A plugin's own `.ts` file or a symlink to one is not loaded**: only `.js`, by `require("./name.js")`.
- **`Date.toLocale*String` ignores the locale and `performance` does not exist.** `I18n.Date` and
  `I18n.Number` are the way, and they follow the interface language, not the system's.
- **A `ui.surface` with no image still receives the pointer and the wheel**, in its own coordinates; the pointer
  leaving is not on it, it is the parent's `onHover` with `entered: false`.
- **A rich `ui.tooltip` around a memoised button vanished after its first showing**; the `help` prop did not.
- **`AddPanel`'s `width` did not set the side region's width**: call `Layout.ResizeSide` when opening, and again
  in `onFocus`: the region is shared, so a tab selected after another panel inherits that panel's width.
- **A pointer or wheel handler that changes state must fire the signal**, and the memo's version must hold
  everything drawn, or the figure freezes; one that includes a value changing every frame redraws for nothing.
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
| `metrics.js` and the other duplicated logic (budget thresholds, peak windows, coffee levels) | every Rune half | a way to import a file outside the plugin folder, or to load `.ts` |
| The chart as pinned boxes with an image-less surface | tps-meter | **it has one**: `ui.canvas`, since contract 1.22, not adopted yet. It would raise the half's `contract`, which is the oldest host it runs on |
| `Layout.ResizeSide` on every open | tps-meter | a panel `width` that takes |
| Tooltip as plain `help` text | tps-meter | `help` with rich content, or a stable `ui.tooltip` |
| Hover time without seconds, a long date on the axis | tps-meter | `I18n.Date` styles with seconds and numeric dates |
| Rune's favourites and recents read from a copy of its locked database | models-pro | a `Models` API for the picker's favourites and recents |
| The composer's model polled every second | budget, models-pro | a signal for the composer's model |
| Reads armed as delays, never intervals | every Rune half | an interval timer |
