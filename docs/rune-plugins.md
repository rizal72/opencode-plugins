# Rune plugins: the record

OpenCode (Rune) is a second desktop client, written in Rust, with its own plugin surface. Our server halves run
on it unchanged. Our GUI halves do not: it never loads `./gui-experimental`, and says nothing when it skips
one. So a plugin that wants a figure there carries a **third GUI half**, written for Rune.

## One package, two artefacts

A plugin keeps its package directory and gains a `rune/` folder beside the other halves:

```
plugins/oc-budget/
  index.ts  tui.tsx  gui.tsx  dist/     Electron, terminal, server
  rune/plugin.toml  rune/init.js        Rune
```

Neither client reads the other's files: Rune takes only a folder with a `plugin.toml`, Electron and the
terminal read `package.json` and its exports. The `files` list of each package leaves `rune/` out, so npm
never ships it. No second repository and no second config are needed.

## Until the stable flip

Rune stable is not published yet. The converted halves stay local, symlinked from this repository into Rune's plugin folder, and are deliberately absent from npm. Do not publish a `rune/` folder before stable, and keep the Electron halves in their packages: the Electron client still loads `./gui-experimental`, and the old app remains downloadable until a cutover is announced.

Stable will be a separate app with its own profile, `rune-opencode.stable`, so nothing carries over from the dev profile, including settings and trust. The first-run migration reads the Electron profile, not `rune-opencode`. When stable lands, recreate the symlinks under its `plugins/` folder, approve trust again, and expect settings to start fresh. If an install command or a registry arrives, revisit the symlink step; the self-contained folder is the part that survives.

**The Electron halves are frozen and go at the flip.** Rune is the client these plugins are written for from now
on: no Electron half is changed or released again, and when Rune stable ships, `gui.tsx`, `dist/` and the
`./gui-experimental` export leave every package, whatever the old app still loads. Until then a change to a server
half made for Rune is released like any other when it only adds, a new RPC method beside the old ones: the
Electron and terminal halves keep working on it, and a `rune/` folder taken from a clone then finds the server it
needs on npm (oc-models-pro's `arranged`). A change that would break the Electron or terminal half waits for the
flip.

## How Rune finds a plugin

Not through `opencode.jsonc`. It scans folders, once, at launch, and loads each one that holds a
`plugin.toml`: its data directory's `plugins/`, an `plugins-override/` that replaces a built-in of the same
id, and a directory named on the command line for development. The server half is still loaded from our
config, which is why it works there at all.

- **Installing is putting the folder there**, by symlink so the code stays in this repository. Removing the
  symlink uninstalls.
- **The switch in Settings is not a config line.** It writes an override into the app's own database and
  forgets the trust given. Nothing on disk moves, and editing that database from outside is not supported.
- **Trust is a hash of the whole folder**, so every edit asks "Enable plugin?" again. The development
  directory option never asks, and the hot-reload option reloads on save. The two together are the dev loop.
- **An installed plugin gets only the capabilities it declares.** From contract 1.20 a third-party plugin is
  default-deny: `capabilities = [...]` in `plugin.toml` lists the privileged APIs it may call, and the trust
  prompt shows them. `Server.RpcAsync` needs `server-write`, so every half that calls its server half declares
  it; a half that only reads with GET (`Server.RequestAsync`, tps-meter) needs none. A 1.19 host accepts the key
  and ignores it (measured on oc-git: the plugin loaded and drew), so declaring it ahead of the host costs
  nothing.

## Developing: the one under work live, the others installed

The development directory option takes **one path**, and it **adds** to what is installed rather than
replacing it: the development path, the overrides and the installed folder are all scanned, and for one id the
development copy wins over the installed one. So the other plugins stay on screen while one is being written.

```sh
open -a "OpenCode (Rune)" --args --plugin-dir <repo>/plugins/<name>/rune --plugin-hot
```

- **Quit the app first**: the arguments reach only a new process.
- **The folder and its `plugin.toml` must exist at launch.** Plugins are scanned then and only then, with or
  without hot reload: a folder created later needs one more launch. After that a save reloads it.
- **Point at the real `rune/` folder.** A symlink inside a folder of plugins was not measured to reload on save.
- **Several plugins under edit at once**: install them all by symlink and reopen after each batch; each
  reopening asks for trust again.
- **Quitting the window does not stop the server**, which is its own process: agent sessions and their
  subagents carry on and report to the session.

- Rune's plugin documentation is the plugin spec in the app's repository, `packages/desktop/crates/opencode-plugin-spec/docs/` in `anomalyco/opencode` (`writing-a-plugin.md`, `api.md`), not on opencode.ai. The contract version those pages name is the host's, so read it there rather than here.

## The rule: the same plugin, rewritten

The Rune half behaves **and looks** like the Electron half. Only the language changes: Solid and CSS become
Rune's CommonJS and its declarative `ui.*`. Business logic keeps its names and values, so a diff by eye
against `gui.tsx` works: refresh cadence, retry, thresholds, tones, label text, popover order.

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
- **The symlinks follow the checkout.** A branch without the `rune/` folders leaves them dangling, and Rune
  skips both plugins without saying so.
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
| The chart as pinned boxes with an image-less surface | tps-meter | a drawing node, or a scroll container the plugin can move and start at its end |
| `Layout.ResizeSide` on every open | tps-meter | a panel `width` that takes |
| Tooltip as plain `help` text | tps-meter | `help` with rich content, or a stable `ui.tooltip` |
| Hover time without seconds, a long date on the axis | tps-meter | `I18n.Date` styles with seconds and numeric dates |
| Rune's favourites and recents read from a copy of its locked database | models-pro | a `Models` API for the picker's favourites and recents |
| The composer's model polled every second | budget, models-pro | a signal for the composer's model |
| Reads armed as delays, never intervals | every Rune half | an interval timer |
