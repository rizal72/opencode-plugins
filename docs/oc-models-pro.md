# oc-models-pro

**Status: working.** `/models-pro` renders the model list in a session panel — prices, context,
intelligence and the Go credit in columns — and switches the model in the session. Open items, all
decided against for now, are at the foot of this file.

The same table is a side panel in the desktop app, OpenCode (Rune), opened with `⌘⇧L` (see *Rune half*).

Port of Pi's `pi-model-pro`. Command `/models-pro` (plugin `plugins/oc-models-pro/`), beside the native
`/models`: the native picker is untouched — there is no `remove` in either registry, and shadowing
`model.list` was never tried.

## Why a panel and not a dialog

The picker first shipped as `ui.dialog.select` with one padded row per model. It worked, and died on a
measurement: a 70-character ruler row in the dialog stopped at **position 60**. The cap belongs to the
*option text*, not to the dialog, which is about twice as wide — but it meant prices, context,
intelligence and the credit could never sit side by side.

That route was then deleted rather than kept as a fallback: the native `/models` already *is* that
dialog, so a copy of it is a worse duplicate. The fallback for a panel that disappoints is the native
picker itself.

## The two letters in the first column

Every row carries its provider, because the flat view has no headers to say it.

`tags.ts` gives every provider two letters, unique in the catalogue:

- **`opencode` → OC, `opencode-go` → GO** — the host's own providers, present in every installation, so
  those two tags are reserved: no derived one may take them, even when the provider is absent.
- everything else comes from the **display name**, which is the only place a merged name still shows its
  seams: `OpenRouter` → OR, `DeepSeek` → DS, `GitHub Copilot` → GC. A camelCase split only happens when
  the name has no separator, so a brand like `GitHub` stays one word.
- **collisions** are resolved by walking the name for a free pair, skipping doubled letters: `Google`
  would ask for GO, finds it reserved, and becomes **GL**. The walk runs in alphabetical order of id, so
  the same catalogue yields the same tags in every session and whatever order the providers arrive in.

`node plugins/oc-models-pro/tags.ts --self-check` covers the reserved pair, the three names above, the
`Google` case, two providers with the same name, and the order independence.

## How it behaves

`ui.slot({ append: "session.panel", render: (panel) => <Show when={panel.name === "oc-models-pro"}>… })`
carries the list, and `ui.panel.open("oc-models-pro")` opens it — false outside a session. On a wide
terminal it takes the right half and the sidebar gives way; on a narrow one the host makes it full
screen.

The keys are in the plugin's `README.md`. Hovering *is* selecting, as in the native lists.

`ctrl+y` is full screen because `f11` never reached the panel in the terminal, and `ctrl+f` marks a
favourite exactly where the native dialog does it; `f` alone cannot be a key, it would be typed into the
search.

A line of its own under the title carries the legend, in parentheses — `×N = Go credit`,
`peak*2 = the tariff doubles at peak` — because a column of `×8` and `peak*2` means nothing on its own.

The keys live in a layer registered inside the panel component (`enabled: () => panel.focused`), so
they are active only while the panel owns input and cannot take `esc` from the prompt.

`Invio` switches and closes, then — **only if `model.json` has no `variant` entry for that model** —
opens the host's own variant picker (`Default` plus `ui.model.variant.list()`). The answer is applied
with `ui.model.variant.set`, which is what writes the file: the panel keeps no variant state of its
own. A saved `default` counts as an answer, so the question does not return; cancelling leaves the model
without one, and then it does — the same behaviour as the native picker. The answer is only asked for
when the host reports the new model as current: a switch that never lands shows no dialog, rather than
writing a variant to whatever model happens to be selected.

**Nothing is announced on success.** The composer shows the new model and the transcript carries the
note, as with the native picker; only a switch that does not land is announced, naming the model still
running (see *How the switch reaches the client*).

Every cell is cut to its width, so nothing can shift a row's columns to the right. The marker cell holds `●` for the
model in use and `*` for a favourite. The star is not drawn inside the `favorites` scope, where nearly every row is
one: the exception is the model in use, which the scope keeps even when it is not a favourite, and that row stays
unstarred. The sort and the scope are signals: as plain variables they left the title saying "effective price"
whatever the list was sorted by.

## How the switch reaches the client

The host owns the model: it keeps a **selection per (session, agent)** in its own memory, the composer
shows it at once, and the prompt sends it to the server. The native picker writes it with the host's
`model.set`; the request to the server follows with the next prompt, model *and* variant
(`{providerID, id, variant}`), and the note in the transcript is the server's answer to that request.

The plugin API has no `model.set` — `ui.model` reads the selection and changes its variant, nothing
more — so a plugin **cannot write it directly**. Asking the server instead (`session.switchModel`)
changes the session on the server and nothing on screen: the client's selection wins, and at the next
prompt the client sends its own back, undoing the change. That was the panel's path from its first
commit, and it looked like it worked only because the early version reported "selected" without
checking. The mechanism is confirmed upstream: the TUI takes a model change only to confirm a switch it
started itself.

What a plugin **can** reach is the host's own command for it: `model.cycle_favorite` ends on the first
favourite — the same internal call the native picker makes — so the panel prepares the list for that
call and puts it back right after. One entry is what makes the call safe to repeat: whatever is
selected, it lands on that entry, so a second dispatch covers the moment the host had not read the file
yet. The favourite list is a transport, not a choice: the model you pick from the panel need not be a
favourite, and the list is restored as it was — also when the switch does not land.

Two things follow. The variant is resolved by the host, as the native picker resolves it (the entry
saved for that model in `model.json`), so nothing has to travel in a request. And the success toast is
gone: the composer is the notice, the transcript note is the server's; only a switch that does not land
is announced.

**When upstream exposes `ui.model.set`**, the panel takes it on its own: `selectModel` checks for it at
runtime and uses it when present. Nothing else to remove — the list never leaves the file in that case.
Asked upstream as [anomalyco/opencode#57771](https://github.com/anomalyco/opencode/issues/57771).

## Desktop half

The Electron desktop half (`gui.tsx`: the column tracks, the scrollbar measurement, the resize edge and the
field's clear button) is history: its record is `docs/archive/gui-plugins.md`. The desktop half that ships is
the Psychoscript folder `plugins/oc-models-pro/gui/` described under *Rune half*.

## Rune half

`plugins/oc-models-pro/gui/`: the same side panel for OpenCode (Rune), `⌘⇧L` and `/models-pro` (not `⌘⇧M`: Rune binds it to
dictation). The rules for
a Rune half, and how it is installed, are in `docs/rune-plugins.md`.

**Why a panel, not the native picker.** Rune lets a plugin annotate the model picker (`Models.SetBadges`: one
short text per row) and nothing more: its order is fixed (favourites, recents, providers by popularity, newest
first) and no API sorts or filters it. A first version put `$in/$out · int N` on every row. It drew only in the
classic picker, unaligned and with gaps where a figure was missing, and not at all in the experimental
favourites picker, which draws no plugin badge. The labels were removed: the question this plugin answers is
"which is the cheapest, which the smartest", and only a sortable table answers it.

**The order is the server's.** A Rune folder may import nothing outside itself, so every other Rune half carries
a copy of its logic. This one does not: the server half answers `models.arranged` with the rows already
filtered, sorted and grouped by `arrangeFor` in `rows.ts`, the same `compare` and `arrange` the other surfaces
use. The window sends the reader's settings (sort, direction, scope, groups, the model in use) and filters only
the search, locally; `arrange` keeps the order inside each section, so a filter after it reads the same as a
filter before it. One copy of the rules, and a new RPC method rather than a changed one, so the terminal half
kept working on the old server code.

**Favourites and recents are Rune's own, read-only.** Rune keeps them in its database
(`<profile>/opencode.sqlite`, table `state`, `name = 'opencode.global.dat'`, `key = 'model'`, JSON with
`favorite[]` and `recent[]`), not in `model.json`, and no plugin API exposes them. The app holds the database
locked, so that even a read-only open fails with "database is locked"; `rune-prefs.ts` copies the file and its
WAL into a temp directory and reads the copy, re-copying only when an mtime moves; a failed read is not cached, and Refresh skips the cache. The files are
copied one after the other, so a write landing between two copies can tear that one read; the next read is a
new copy, which is why a failure is never kept. The profile is the one whose database was written last, so a
stable and a dev install side by side read the app in use. The profiles are read on macOS (`~/Library/Application
Support`), Windows (`%APPDATA%`) and Linux (`$XDG_DATA_HOME`, default `~/.local/share`), from `rune-opencode`
and its `.stable` variant. The first two are the app's own record (`dirs.rs` in its desktop source);
for Linux it says only that it follows XDG, and the folder that resolves to is in a Rune library that is not
public, so the data directory is inferred from where the other two keep the database, not read. It never writes: the app keeps the list in memory and would overwrite
any change. So the panel shows the star, the `favorites` scope and
the `recently used` order, and a star is set where Rune sets it, with `⌘F` in its own picker. The terminal's
`model.json` list is not read here: two lists of favourites would disagree, and the Rune one is the one in use.
The terminal's favourites path honours `XDG_STATE_HOME`.

The star has a fixed slot on every row, empty when the model is not a favourite, so a star never moves a name
out of line; there is no dot for the model in use, because the pinned row already says it. The scopes are
icons with their meaning as the tooltip: a list, a star, a dollar, and a folder for the provider groups.

**What is not ported**: the clickable star, the drag detection on the panel's edge (the shortcut opens the panel at
`PANEL_WIDTH`, the width where the columns sit with hardly a name cut, re-applied until the region takes it, as
tps-meter does, at each opening and each selection of the tab, so another panel's width is not inherited; a drag made
after the width has settled holds until then), and the container-query column
cascade (fixed column widths, the name takes what is left).

## When the panel is narrow

The host hands the panel a `width` in columns, and it is the only lever: `presentation` tells the same
story one step late and is not read. The thresholds live in `fit.ts`, with a self-check —
`node plugins/oc-models-pro/fit.ts --self-check` — because a layout bug here is invisible in a wide
terminal.

The name column gives way first, then whole columns, and the footer wraps instead of being cut. The table is fitted
to **one column less than the panel**: the scrollbox draws its scrollbar in the last one, over the row's last
character. `tok/s` goes first because a speed reading is the least decisive, then the note and the context; `int` goes
last because it is what the choice actually turns on. The name has a floor: below it a model name is unreadable, and a
column is worth more. Each column that leaves returns its space to the name.

## Scopes, and where the free models go

`ctrl+s` cycles `all → favorites → paying`; **`all` is the default**, because the free models are worth
seeing without a detour. `paying` hides every model whose input and output price are both zero — the
model in use excepted, so the panel never loses it. A missing price is not a free one: the figure stays
blank and the row stays with the paying models.

The first line carries the scope in **bold**, alone: the sort and the grouping are information, the scope
is the lens that changes the list.

Free models never enter the price order: zero is not the cheapest price, it is no price, and at the top
they would hide everything that costs something. With the provider groups on they keep their provider's
header and sit after its paying rows, in the active order — so a provider that only serves free models
still gets a group of its own, instead of vanishing into a bucket elsewhere. Flat, they all go under one
`Free` header at the end. Nothing marks them beyond the word `free` in the price column.

That whole paragraph is one function, `arrange` in `rows.ts`, called by both surfaces: it was written
twice, and the two copies drifted the first time a filter was added. Groups are keyed by `providerID` and
labelled with the display name, so two providers that share a name stay two groups.

A group header shows the provider first, the account in brackets: the host names an account-bound
provider `<account> / <Provider>`, and that order reads as if the account were the name. The swap
happens only when both sides have text, so a provider with no account — or an odd name — is printed as
it arrives, and an account switch needs no code.

**The model in use is the exception: it is the first row, free or not.** The split is about prices, and
the model in use is the state of the session, not a price to compare — so it is never buried in the
bucket. Flat it stays above the paying rows, grouped it leads its own group. The other free models are
untouched by the rule.

## Measurements that shaped the code

- **Theme colours arrive as RGBA objects** (`{buffer:[r,g,b,a]}`). `fg` takes them, a box background
  wants a string, so backgrounds go through a hex conversion. `background.action` is a *button
  structure*, not a colour, and the usable greys are `surface.base` / `surface.high`.
- **The selected row takes the theme's focused pair**, `text.action.primary.focused` on
  `background.action.primary.focused`. A text colour of our own choosing on that background broke when the
  theme turned it from cyan to dark grey: dark on dark. The pair's text can equal the normal one, so the row
  in use and the selected row are also bold, in both clients; a blue text was rejected because blue already
  means the model in use.
- **`panel.width` reads as pixels on the first render** and settles in columns later — the header
  shifted while the list stayed aligned. Columns are therefore fixed, not derived from it.
- **An `input` needs the native dialog's own recipe**: `traits = { status: "FILTER" }` on the ref, then
  `element.focus()` a tick later, plus `flexGrow`, a placeholder and the field colours. Without them it
  draws nothing and receives nothing.
- **Hover**: over/out fire in pairs a few milliseconds apart, so an `out` handler flickers the row off.
  The selection moves on `over`, and a wheel scroll suppresses it for a moment — the native list behaves
  the same way.
- **The host already owns panel focus**: `pane.focus.right` / `pane.focus.left`, default `<leader>right`
  and `<leader>left`. Nothing to build.
- **`ctrl+f` toggles a favourite** exactly where the native dialog does it, by editing the app's own
  `~/.local/state/opencode/model.json`: the entry goes into or out of `favorite[]` (all copies, if the
  file somehow holds duplicates), `recent[]` and `variant{}` are carried over, and the write is
  `.model.json.tmp` + rename — the leading dot keeps the temp name outside the `model.json.*` glob the
  host watches, so it never sees half a file. A missing file is created; only a real write error is
  reported. The host watches that path, and so does the panel while it is open (the directory, which
  survives the rename), so a favourite changed from the native picker lights the star here too.
- **The list follows the selection**: every row carries an id and the `scrollbox` is asked for
  `scrollChildIntoView`, so the arrows walk the whole list, not just the visible page.
- **Nothing else gives the prompt its focus back**: no host command does it from a plugin, so the panel
  keeps the renderer's focused renderable from when it mounted and calls `focusRenderable` on it once
  closed — what makes a click on a row behave like `esc`.
- **The keymap is published twice** — `context.keymap` and `ui.keymap` — and a build answers for one of
  them only: the command is registered on whichever accepts it, and the trace records which one took it.

## Data

- **Prices** are the catalogue's own, never adjusted. The order uses the **effective price** =
  `input ÷ credit`; `in+out` divides by credit too, while `in↑` and `out↑` stay list price — otherwise
  `in↑` would be the same sort as effective. **Peak is not in the ordering**: the catalogue price is the
  off-peak one and the order stays on it whatever the hour, with `peak*2` in the note saying the tariff
  doubles. Peak hours themselves live in `oc-budget`.
- **Peak is one fact per plugin, deliberately duplicated.** On `opencode-go` rows `peak*N` is the catalogue's own
  **declared** step, and only when it recurs by the hour: a factor with a **date** is a price change scheduled for that
  day, not a tariff. For providers whose *list* price doubles the catalogue has a single price, so `nativePeak()` holds
  the ratio. `oc-budget/peak.ts` holds the hours: the packages are published apart and each has to work alone.
  The catalogue carries DeepSeek's **off-peak** price (checked against its pricing page, 2026-10-28), so doubling it is
  right. Zen and OpenRouter set prices of their own and get no note.
- **The Go plan** — `multipliers.ts`, from OpenCode's own Go catalogue. The credit is the model's monthly allowance
  over the price of the plan, on `opencode-go` only, matched by upstream **id**: by display name, OpenRouter's copy of
  a model inherited the Go credit. The allowance already includes any promotion.
  - The plan **price** is not in that catalogue. It is read from the docs page, from the row that says `Go`: the first
    `$/month` on the page would become Go Plus after a reorder. The `.mdx` on GitHub is stale by design.
  - `promo`, in `rows.ts` and in the `./rpc` schema, is **deprecated and never set**: `./rpc` is a public export, so
    removing it would break a reader written against it.
- **A kept copy is served, and it says so.** A source that moves silently is the failure this closes: the table the
  credits first came from vanished, every fetch failed, and weeks-old allowances were served as today's.
- **A half-read catalogue is a failed read, not a fresh one.** A model on no Go plan is skipped, but a malformed
  allowance or a repeated id throws, and the old copy stays, marked stale: better a column that says it is old than one
  with a silent hole.
- **The live probe asserts no model and no figure**, or it would fail whenever the catalogue moves. The count of peak
  tariffs is **printed, not asserted**: none is legitimate, and looks the same as a renamed field, so a `0` there is to
  be checked by hand.
- **Intelligence, at the source** — `aa.ts`, with the key. The scores are Artificial Analysis' own and stencil copies
  them, not always from the right row: DeepSeek V4.1 Flash 1214 carried the score of its High effort instead of Max.
  - A model is its **best effort level**, score and speed from the same row. Run at a lower effort, it is worth less
    than the column says.
  - It is found by **name**; the slug only fills a name nobody carries, because they hand an undated slug on to each
    new snapshot while the older model keeps the undated name.
  - A model they list **without a score is a blank**, and stencil does not fill it: it would give an old model the
    score of its newer snapshot.
  - A stale copy keeps its speeds and drops its scores, because the scale changes with the index version. Its blanks
    stay blank.
- **Intelligence, copied** — `bench.ts`, from stencil's catalogue: what shows without the key, or for a model the source
  does not list. How much it scores is up to them and moves a lot. Its own speeds are the last fallback of that column.
- **An alias stands for its family's newest version.** `claude-agent` offers `opus`, `sonnet` and the like, which
  no catalogue lists; the host gives each a `family`, so a new release is followed without an edit. It is a deduction:
  when a provider moves its alias later than the catalogue lists the model, the figures run ahead for that while. A
  wrong figure is worse than a blank, so the rule is narrow, and each limit was a wrong figure on a real row:
  - Only the **id** makes an alias, by being the family's short form (`opus`) or its name with `-latest`. The
    display name is the user's to change, and the family's full name (`meta/muse-ember`) is a model listed under it,
    often the first version.
  - A digit in the id or the name is an explicit version and never moves.
  - A newest version **without a score is a blank**, never its predecessor's score nor a gateway's bare listing.
  - Versions that read both ways are a blank: Grok 4.20 comes before 4.7, so comparing numbers gave Grok Latest
    the older model. A family whose real tenth minor follows its ninth goes blank too, until the next major.
- **A figure is looked up as written first, then without labels and dates**, because two snapshots of one model are
  scored apart. A dated listing fills the undated name only when nobody lists that one. The route (`:tee`) is not part
  of the name, a `+` is, and the vendor is tried last.
- **No price for a subscription.** `claude-agent` declares none and the cells stay blank, although the API
  price of the same model is known. On Go the price and the credit make a real effective cost; a Claude plan
  has usage limits and no dollar credit, so a list price would sort the row by money nobody pays.
- **A row is the offer (`model.id`), not the upstream model (`model.modelID`).** Two accounts on one provider
  share the upstream id, and rows keyed on it merged them: choosing the second selected the first, on the wrong
  account, and both showed one speed. The row's `modelID` field carries the offer's id, the name the host's own calls
  use; the upstream id is read only for the public catalogues and the Go credit.
- **Speed, measured** — `tps.ts`, from this machine's own sessions, because the **same model differs by route** and
  its routes are rows of the same list: a figure measured elsewhere is not yours. It is the industry's "output speed":
  output and reasoning tokens over the time from the first token to the end of the stream.
  - **The window opens at the message's own first token.** Messages from before that field fall back to a
    **reasoning** part, which can read slightly fast. A **tool** part never counts: it starts when the model has
    already generated, and read a 105 t/s step as 466.
  - **`time.completed` is never used**: it includes work done after the stream.
  - **The median is taken twice**, within each session and then across them, so one long session cannot elect the
    figure. Recent sessions are preferred, and all history is used when they are too few.
  - **The trap this rests on**: `@opencode/ai` documents `output_tokens` as *inclusive* of reasoning, but the session
    store keeps the two in **separate buckets**, so they are added. If the host switches to inclusive the sum inflates:
    a turn with more reasoning than output proves they are still separate. Gemini counts thoughts apart anyway.
- **Speed, borrowed** — `aa.ts`, for the models never run here; its values carry a leading `~`. The free path ends in
  `/free`: without it the endpoint is Pro only and answers 403. The list is **paged** and every page spends the daily
  quota, so a refresh takes all of them or keeps the old copy, and a failed one waits before trying again.
  - **Without the key nothing happens**: no request, no error, and the copied figures stand in.
  - **Each process reads the key from its own environment**: the terminal's panel from the TUI, the desktop's from the
    server. One started before the variable was exported never sees it. The desktop app was found to read the login
    shell at its start, except with nushell and on Windows (in the source of its Electron version): there a key set in
    the shell's profile may not reach it.
  - **A stale copy names its day**, on the desktop under the header and in the terminal's trace. The previous endpoint
    was retired with a 410 that only reached `console.error`, and the panel showed old speeds for weeks.
  - **How many models get a figure** is in the trace (`<TMPDIR>/oc-models-pro.log`), which tells a thin column from
    a broken key.
  - Their terms ask for **attribution** and caching: the credit is in the repository's `README.md`.
- **No row is hidden** for being a duplicate: the same model on `deepseek` and on `opencode-go` is two
  offers. (An earlier rule kept only the cheapest and it hid `deepseek-v4-pro` from the provider hosting
  it.) Nor is a row dropped for missing data: its cell is **blank** instead of a claimed `0`, and blanks sort last
  in every order.
- **A credit other than 1 is always shown**, including below 1: the effective order divides by it, so a
  hidden `×0.5` would be a number the row moves by and never prints.
- **Failures are visible, not silent**: every fetch has a timeout, a plan that could not be read says `credits n/a`
  rather than passing every credit off as 1, and an old copy of the Go plan or of
  Artificial Analysis names its day. An old copy of stencil's does not: it only leaves a `console.error`. The caches
  are written aside and renamed, so a torn write cannot destroy the copy the failure path returns.
- **The keyboard layer is disposed by the host**: the trace logs how many `models-pro.*` commands the keymap exposes
  at each opening. The count stays the same; one that grows means a layer survived its panel.

## Not built, and why

- **A centred mode** — `mode: "panel" | "dialog"` in the plugin's own options, read when the command
  runs: `"plugins": [{ "package": "…/plugins/oc-models-pro", "options": { "mode": "dialog" } }]`. A plugin
  entry accepts `{ package, options }` and the plugin reads them from `context.options`, so it is one line
  at open and no runtime state. `dialog` is the same component inside `ui.dialog.show` with
  `ui.dialog.set({ size: "xlarge", centered: true })`, plus an adapter for what a dialog has no
  equivalent of (`sessionID` from the router, `close` → `dialog.clear()`, `width` fixed, `focused`
  assumed). Three measurements decide it, and a throwaway probe answers all three before
  this plugin is touched: how many columns `xlarge` really offers (the table needs its full width), whether a keymap
  layer mounted inside the dialog receives keys, and whether that layer dies on close (one that survives
  would take the prompt's keys).
- **A bundled snapshot of speeds**, as oh-my-pi ships behind its catalogue: it shows old figures on a fresh
  install, with no date to say so.
- **Retiring the native `/models`** — there is no documented way to disable a built-in command: `cli.json`
  can unbind a key (`"model.list": "none"`), and the `commands` config only defines new ones. Shadowing
  it by registering a command with the same id on a higher-priority layer is untested. Even if it worked
  it would cost more than it gains: the native dialog is a client widget that also works on the **home**
  screen, while this panel needs a session (`ui.panel.open` returns false there), and no API sets the
  **default** model — `ui.model` has no setter at all (see *How the switch reaches the client*). A picker
  that opens on the home and cannot apply anything would be worse than the fallback it replaces.

## Accepted, not fixed

- **Gateways disagree on the same model** in the copied scores. The provider's own entry comes first; without one,
  the first gateway read wins, with nothing to say which is right. The key avoids it: the source has one figure.
- **`Invio` while the search field holds text** switches the model, as in the native picker: the filter
  narrows the list, and Enter takes what is selected.
- **A concurrent write to `model.json` can lose a toggle**: `toggleFavorite` reads, edits and renames
  with no lock, while the host writes the same file on a model switch. The window is one read and one
  write, and the cost is one keypress; a lock of our own would be a second protocol to keep in step
  with the host's.
- **A switch that dies mid-flight leaves the favourites as one entry.** The list is the transport for
  the host's command, and it is restored a second later — a crash or a Ctrl+C inside that second keeps
  the prepared entry and drops the rest. The window is about a second and the cost is the favourite
  marks, not a session; a journal to survive it would be more machinery than the marks are worth.

## Where the rules live

Each file's header says what it does. What spans them: `offer.ts` builds a row and `rows.ts` orders the list, both
for the two surfaces, so neither rule has a second copy. The rules are pinned by the `*.test.ts` beside them, without
network or real model names; the `--self-check` of a module probes its live source.

## Publishing

It holds nothing about this machine: what it reads is the app's own files, public catalogues, and a source under the
user's own key. Published as `@rizal72/oc-models-pro`; procedure in `docs/publishing.md`.
