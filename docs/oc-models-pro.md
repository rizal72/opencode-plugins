# oc-models-pro

**Status: working.** `/models-pro` renders the model list in a session panel — prices, context,
intelligence and the Go credit in columns — and switches the model in the session. Open items, all
decided against for now, are at the foot of this file.

The same table is a side panel in the desktop app, opened with `⌘⇧M` (see *Desktop half* below), and in
OpenCode (Rune) (see *Rune half*).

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

| key | does |
|---|---|
| `↑` `↓`, pointer | move the selection — hover *is* the selection, as in the native lists |
| click | select and switch |
| `Invio` | switch the model and close |
| `ctrl+o` | sort cycle: effective↑, in↑, out↑, in+out↑, ctx↓, int↓, speed↓, recently used, provider, name |
| `ctrl+s` | scope cycle: `all → favorites → paying` |
| `ctrl+g` | provider groups on/off |
| `ctrl+r` | order by recently used |
| `ctrl+u` | clear the search |
| `ctrl+f` | add or remove the selected model from favourites |
| `ctrl+y` | full screen |
| `esc` | clear the search, else close |

`ctrl+y` is full screen because `f11` never reached the panel in the terminal, and `ctrl+f` marks a
favourite exactly where the native dialog does it; `f` alone cannot be a key, it would be typed into the
search.

A line of its own under the title carries the legend, in parentheses — `×N = Go credit`,
`peak*2 = the tariff doubles at peak` — because a column of `×8` and `peak*2` means nothing on its own.
| `<leader>p` (`Ctrl+X` then `p`) | open the panel from anywhere |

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

Columns are 85 characters in all at the panel's widest: `NAME = 32` plus 53 of
fixed cells — in 6, out 6, ctx 5, int 5, `tok/s` 6, cred 4, note 6, the marker and the tag, and the nine
separators. The note cell holds a peak (`peak*2`), and the marker cell holds
`●` for the model in use and `*` for a favourite (a row can carry both). The star is not drawn inside
the `favorites` scope, where nearly every row is one — the exception is the model in use, which the
scope keeps even when it is not a favourite, and that row stays unstarred. Every cell is cut to its
width, so nothing can shift a row's columns to the right. Almost no row carries a note, so the note cell
keeps the width of its own name and the legend line underneath spells the marks out. The sort and the scope are signals: as plain
variables they left the title saying "effective price" whatever the list was sorted by.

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

The window has no Node and no environment, so the data is assembled on the other side of the split:
`index.ts` runs in the server half, reads the four sources and answers one `models.snapshot` with every
row, the credit table and the favourites (`rpc.ts`). The key and the caches are therefore the terminal's
own — the sidecar carries `ARTIFICIAL_ANALYSIS_API_KEY` and no `XDG_CACHE_HOME`, so `~/.cache` as
before (measured 2026-10-27). The window draws rows and nothing else.

The switch is the app's own: `ctx.screen.current()?.composer.setModel({ providerID, modelID })` writes
the host's selection, records the model as recent and lets the host resolve the variant; it returns
`false` when the model cannot be used, and only that is announced. **None of the transport above is
here** — no `cycle_favorite`, no rewrite of the favourites, no variant dialog. Issue #57771 and the
trick it describes are debt of the terminal alone: a desktop switch needs neither.

Two lists stop at the server's answer. The snapshot carries `enabled` and the panel keeps only those
rows, so a model switched off under *Manage models* is filtered here rather than trusted to the host's
promise. The app's own favourites are unreachable (their store belongs to the window), so the stars here
are `model.json`, the file the terminal writes — one list, two surfaces.

`fit.ts` does not apply: it counts columns of a terminal. Each track is sized to its own header instead
— the label sets the width, the figure fits inside it — and columns go in `fit.ts`'s order: tok/s and
the note, then context, then intelligence; the price figures never go, they are why the list exists. The
tracks live in `gui.tsx`; the header is padded by the scrollbar's measured width, because it sits outside
the scrolling list and would otherwise be wider than its rows.

**The model in use sits outside the scroller too**, above the body and under the column header: the
comparison the panel exists for is against it, so it must not leave the screen while the rest scrolls. It
is drawn by the row component, with the tint and the dot it has inside the list, plus a bottom border that
says it is pinned rather than first. It is not a second rule: the pinned row and the body are cut from the
same `sections()` that `arrange` produces, so every scope, sort and grouping applies to both — including the
in-use row that the `favorites` and `paying` scopes keep on purpose — and the row is simply taken out of the
body's copy, nothing drawn twice. The band is keyed on the row, so switching model replaces it instead of
leaving the previous one on screen. A search that does not match it leaves nothing pinned, and a search that
matches nothing else says so under it. The same bar holds the scrollbar's width back, as the header does, or
its columns would not line up with the rows under it.

**The search field is what the bar shrinks, and its flex basis is its floor, not the width it opens at.**
That is the whole trick: a wrapping row breaks lines on the basis, so a basis of 120px keeps the filters on
the first line until the field has given back everything down to its floor, and `grow` fills the row's slack
again on a wide panel — up to the 280px it has always had. With the basis at the widest, the row would wrap
at once and the field would never shrink at all (which is exactly what the first attempt did). The whole bar
needs **574px of table inside a 582px region** to keep its controls on one row (measured 2026-11-10 from a
screenshot of a 1512px window: the four filter words and `effective price` take about 275px, three times what
a guess of ours had allowed).

**The X is ours, laid over the field's right end**: the app's `small` icon button, 20px square (measured
2026-11-10 on 2.2.x), rendered only while there is something to clear, so it takes no room from the layout and
costs the neighbouring 8px gap nothing. While it is there the input's own right padding grows by 24px, so a
long query is never typed under it; the selector stops at the `input` element, no internal slot is named.
`preventDefault` on the mousedown keeps the caret in the field and a click on the X hands the focus back to
it, so clearing is a click — or Enter on the button — and then typing.

The field's own clear button would have been the better X, and the app has one — but `ctx.ui` forwards a
fixed list of props and that one is not in it, so no cast can reach it (`docs/gui-plugins.md`, *Traps*).

**The panel keeps its width where the host keeps it, and notices the drag itself.** Omitted, the region follows
the conversation's width — what every other tab does, and what a window resize should go on doing — and the
drag that makes this panel narrower than that belongs to the panel, app-wide, in the store `Panel.width`
documents. The app only fills that store when a width is *declared*, so a sharing panel forgot the drag at the
next session; hence the one thing this half adds: a press within 10px of the panel's own edge, then a width at
`pointerup` (or `pointercancel`) that differs from the width at that press, handed to `ctx.layout.side.resize`
— the host storing it. The proximity is what keeps the promise honest: while the panel shares the
conversation's width, dragging the sidebar's splitter changes the panel's width too, and without it that
gesture would pin the panel for good. An observer is the wrong instrument twice over: it follows the drag live,
so there is nothing left to compare at the release, and it fires before the pointer comes up. The number passed
is the parent element's — the region the API speaks in, the table plus this panel's padding — with the table's
own as a fallback. So the panel opens at the app's default until the first drag, and at the user's from then
on, in every session (`docs/gui-plugins.md`, *Traps*).

## Rune half

`plugins/oc-models-pro/rune/`: the same side panel for OpenCode (Rune), `⌘⇧L` and `/models-pro` (not `⌘⇧M`: Rune binds it to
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
filter before it. One copy of the rules, and a new RPC method rather than a changed one, so the terminal and the
Electron half kept working on the old server code.

**Favourites and recents are Rune's own, read-only.** Rune keeps them in its database
(`<profile>/opencode.sqlite`, table `state`, `name = 'opencode.global.dat'`, `key = 'model'`, JSON with
`favorite[]` and `recent[]`), not in `model.json`, and no plugin API exposes them. The app holds the database
locked, so that even a read-only open fails with "database is locked"; `rune-prefs.ts` copies the file and its
WAL into a temp directory and reads the copy, re-copying only when an mtime moves; a failed read is not cached, and Refresh skips the cache. The files are
copied one after the other, so a write landing between two copies can tear that one read; the next read is a
new copy, which is why a failure is never kept. The profile is the one whose database was written last, so a
stable and a dev install side by side read the app in use. Only macOS is looked at (`~/Library/Application
Support`): on another host the panel says the favourites are unreadable and works without them. It never writes: the app
keeps the list in memory and would overwrite any change. So the panel shows the star, the `favorites` scope and
the `recently used` order, and a star is set where Rune sets it, with `⌘F` in its own picker. The terminal's
`model.json` list is not read here: two lists of favourites would disagree, and the Rune one is the one in use.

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

The name column gives way first, then whole columns, and the footer never truncates. The table is fitted
to **one column less than the panel** — the scrollbox draws its scrollbar in the last column, so a row
that filled the panel lost its last character behind it — while the footer uses the whole panel width.
Widths below are **panel** columns; the name runs down through the range shown, then the next column
falls.

| panel | name | dropped | footer |
|---|---|---|---|
| ≥ 103 | 32 | — | one line |
| 86–102 | 32 | — | two lines |
| 78–85 | 24 → 31 | — | two lines |
| 71–77 | 24 → 30 | `tok/s` | two lines |
| 64–70 | 24 → 30 | + `note` | two lines |
| 58–63 | 24 → 29 | + `ctx` | two lines |
| 52–57 | 24 → 29 | + `int` | two lines from 54, three below |
| ≤ 51 | 24, clipped | all four | three or more |

`tok/s` goes first because a speed reading is the least decisive of the four; `int` goes last because it
is what the choice actually turns on. The name stops at 24 characters — below that a model name is unreadable and a column
is worth more. The table fills the panel again after each drop, so a column leaving returns its space to
the name; the trade is a step up in name width at each threshold. The legend shortens to
`×N credit · peak*2` under 72 columns rather than being cut mid-sentence.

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
  The selection moves on `over`, and a wheel scroll suppresses it for 150 ms — the native list behaves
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
- **Peak is one fact per plugin, deliberately duplicated.** `peak*N` reaches only `opencode-go` rows, and
  it is the catalogue's own **declared** step: the largest `cost.multipliers[].factor` the model carries
  inside a **recurring hour window** (2 for both DeepSeek models, with the UTC hours attached, which this
  plugin does not read). A factor whose guard carries a **`date`** is a price change scheduled upstream for
  that day, not a tariff that steps up during it, and its row keeps today's price with no note — the same
  when the guard carries both a date and hours. A step of `1` is no note either. Both are fixtures in
  `multipliers.test.ts`, because the shapes are what matter, not which model carries one today. The
  catalogue lists a single price per model, so nothing there can report a second tariff on its own; the
  rows whose *list* price doubles get the ratio from `nativePeak()` in `multipliers.ts` instead. Two copies
  of one fact, one per package, because they are published apart and neither may import the other: each
  has to work alone. `oc-budget/peak.ts` owns the hour and the wallet; this plugin owns only which list
  price doubles, which is why the note is static and the ordering never looks at the clock.
  Verified 2026-10-28 against DeepSeek's own pricing page — `deepseek-flash` $0.15 off-peak / $0.30 peak,
  `deepseek-v4-pro` $0.66 / $1.32 — and the catalogue carries the **off-peak** figures, so `*2` is the
  truth and not a guess. Zen is excluded by the rule itself (its DeepSeek price is flat), and so is
  OpenRouter (its prices are its own).
- **The Go plan** — `plugins/oc-models-pro/multipliers.ts`, from
  `https://opencode.ai/inference/go/v1/models` (JSON, no auth), cached one day at
  `$XDG_CACHE_HOME/oc-models-pro/go-limits.json`, else `~/.cache/oc-models-pro/go-limits.json`, a day the
  GUI's Refresh skips on demand.
  The credit is `go.monthly_usage.go` ÷ the $10 plan, on `opencode-go` only. The catalogue writes the
  **id** (`opencode-go/glm-5.3`), not a display name, and those ids match the host catalogue's `modelID`
  exactly (32 of 32 measured 2026-11-17; the host carries two models the endpoint does not, which simply
  get no credit), so the lookup is exact and the old display-name normalisation is gone: by name alone,
  OpenRouter's "DeepSeek V4.1 Flash" inherited the Go credit. A free model carries no `monthly_usage` and
  no row. **The allowance is already the promoted figure**: GLM-5.3 reads $100 here while the obsolete
  table said $15, and the catalogue has no struck-through base, so there is no promotion note to draw and
  none is computed. The field that carried it (`promo`, in `rows.ts` and in the `./rpc` schema) stays as
  **deprecated and never set**: `./rpc` is a public export, so a reader written against it keeps
  compiling, and nothing draws the mark any more. The plan **price** is the one thing this endpoint does
  not carry: it is read from the
  plan row whose first cell says `Go` on `https://opencode.ai/v2/docs/console/go/` — not the first
  `$/month` on the page, which a table reordered to put Go Plus first would turn into a doubled price for
  every credit. That page is all the plan table is used for since 2026-11-17: the per-model table it used
  to hold went away that day and a fetch of it parsed 0 rows, which is what moved the source. The `.mdx`
  on GitHub is stale by design — never cache from it. A cache written before the catalogue source is
  ignored (it holds `limits` by display name), so the switch costs one refetch.
- **A kept copy is served, and it says so.** `goPlan()` answers a one-day cache without fetching (the GUI's
  Refresh passes `force` to skip the day and read Go now), and on a
  failed read it serves the copy it has; what it also returns is the **day** the figures were fetched and
  whether they are stale. The desktop warns under the header (`go plan: cached copy from <day>`), the
  terminal puts `· credits stale <day>` in the title, and with no copy at all the fallback stays what it
  was: `credits n/a` and every credit at 1. A source that moves silently is the failure this closes: the
  per-model table vanished, every fetch failed, and weeks of stale allowances were served as if they were
  today's.
- **A half-read catalogue is a failed read, not a fresh one.** A model offered on no Go plan simply has
  no `monthly_usage` and is skipped. A `monthly_usage.go` that is there but is not a positive number, or
  an id appearing twice, throws instead: the refresh then keeps yesterday's copy and marks it stale, which
  is the difference between a column that says it is old and a column with a silent hole where one model's
  credit should be.
- **Two guards, two jobs.** `multipliers.test.ts` pins the rules (`node:test`, no network, synthetic
  payloads, no model named), and it is what CI runs; the live self-check
  (`node plugins/oc-models-pro/multipliers.ts --self-check`) is a release probe on the real source, with
  the same 20 s timeout as the plugin: every paid row must arrive and must be the row it came from, every
  credit must follow that row's own allowance, and ids must be unique. It names no model and asserts no
  figure: a probe that pins today's catalogue is a probe that fails for the wrong reason when the
  catalogue moves. The count of peak tariffs is **printed, not asserted** — a flat catalogue is not a
  fault, so a `0` there is a prompt to look at the field by hand, and that is the limit of this probe: a
  renamed `cost.multipliers` looks exactly like a catalogue with no peak tariffs.
- **Intelligence** — `plugins/oc-models-pro/bench.ts`, from `https://catalog.stencil.so/models.json`,
  cached 6 h at `$XDG_CACHE_HOME/oc-models-pro/bench.json` (else `~/.cache`). 4612 of 9050 entries
  carry `int`; **`tps` is on none of them** today (measured 2026-10-19; the same URL served it for 1004 of 1191 models on 2026-10-14 —
  stencil regenerates its payload from models.dev and the speed field went with the old generation).
  Stencil's ids are qualified (`alibaba/deepseek-v4.1-flash`), so the key is built from **our model's
  display name** with labels (`latest`, `contributor`, `free`, `preview`, `exp`, `thinking`) and snapshot
  stamps (`1017`) stripped, falling back to the id: that is what makes "DeepSeek V4.1 Flash 1017" meet
  `deepseek-v4.1-flash`. Its own `tps` stays the last fallback in the speed column, after `tps.ts` and
  `aa.ts`. Coverage over the 469 models of this install: **248 matched**, seven misses on
  `opencode-go`, all genuinely absent upstream. Self-check:
  `node plugins/oc-models-pro/bench.ts --self-check`.
- **Speed, measured** — `plugins/oc-models-pro/tps.ts`, from this machine's own sessions. Per assistant
  turn: `(tokens.output + tokens.reasoning) ÷ (streamed − firstToken)`, i.e. the number
  the industry publishes — Artificial Analysis' "output speed", and `completion_tokens` as OpenAI,
  Anthropic and OpenRouter bill it, where reasoning is part of the output. Both instants come from the
  message itself (`time.firstToken`, `time.streamed`). The earlier version opened the window at the first
  content part carrying a timestamp, and a text-only answer has no such part: those steps were dropped
  silently. Measured 2026-11-13 over the whole store — 20,611 assistant rows, 18,415 measurable before
  the change and 18,432 after, so **17 recovered, all in the last seven days**, and none lost.
  A part's timestamp stays the fallback for messages recorded before `firstToken` existed, and it is taken from
  a **reasoning** part only: 1–2 ms after the first token on most rows, more than 2 ms on 37 of the 364
  comparable ones, up to 119 ms, which reads up to **17.8% fast**. The median of the mix does not move; a
  single fallback row can.
  **A tool part is never a candidate** (fixed 2026-11-14, 0.4.2). Its time is when the call begins, after the
  model has generated: on rows carrying both parts it opens the window at 23% of the real one, turning a
  105 t/s step into 466. Until this fix it supplied 3,790 of the 18,948 samples, and the per-model medians read
  4–10% high — `deepseek-v4.1-flash` 157 → 148, `deepseek-flash` 215 → 206, `minimax-m3.1-flash-free` 141 →
  127. An old step with no reasoning part is now unmeasured, where until this version its tool part opened the
  window — the same rule the panel already followed.
  `time.completed` is never used: it carries post-stream bookkeeping, so a message without `streamed` is
  not measured at all — 331 rows carry none, the newest 2026-11-13, and none of them was measurable
  before either, being too short or too small. Turns under 200 ms or under 20 tokens are dropped; the
  figure is the **median** per `providerID/modelID`, over the **last 7 days** when
  that window holds at least three turns, over all of history when it does not. The median is taken
  twice — within each session, then across sessions — so one long-running session cannot elect the
  figure on its own. Cheap enough to recompute at every panel
  open: measured 2026-10-27, a few thousand turns cost about a tenth of a second in the host and about a
  third under node, where `bun:sqlite` is missing and the `sqlite3` CLI carries the read. Why it is not a
  catalogue number: the **same model differs by route**, and the two routes for one model are rows in the
  same list — a figure measured elsewhere is not your figure.
  **The trap this rests on**: `@opencode/ai` documents `output_tokens` as *inclusive* of reasoning, with
  `reasoning_tokens` a subset; the session store keeps them as **separate buckets** (measured 2026-10-27: one
  turn carried more reasoning tokens than output, impossible for a subset), and the contract's `total()` adds
  them. If the host ever switches to inclusive, the sum inflates the number — detectable by that same
  invariant, because a subset can never exceed its superset. Gemini is the known exception: its
  `candidatesTokenCount` excludes thoughts, which are counted separately.
- **Speed, borrowed** — `plugins/oc-models-pro/aa.ts`, from `https://artificialanalysis.ai/api/v2/data/llms/models`,
  free with an account (1,000 requests a day), key in `ARTIFICIAL_ANALYSIS_API_KEY`, cached 6 h at
  `$XDG_CACHE_HOME/oc-models-pro/aa.json`. Field `median_output_tokens_per_second`, mapped with the same
  name/slug normalisation `bench.ts` uses. **Without the key nothing happens**: no request, no cache, no
  error, and the column shows only what was measured. Values from here carry a leading `~` in the panel.
  How many of the models on offer actually get a figure is not written here: it moves with their
  catalogue and with ours. The panel's trace line prints it, in `<TMPDIR>/oc-models-pro.log`, as
  `N/M with a speed` — which is also how a thin column is told apart from a broken key.
  Their terms ask for **attribution** and for caching. The credit sits in the repository's `README.md`; the
  plugin README carries the link only to get a key.
  The key is read from the environment of the **TUI process**, which is the one that draws the panel and
  runs this module — not the server's. A TUI started before the variable was exported never sees it: a
  process reads its environment at birth. The desktop app re-reads the login shell before starting
  (`zsh -il -c "env -0"`, packages/desktop/src/main/lifecycle/environment.ts:31) with a 5 s timeout, and
  reads nothing on nushell or Windows.
- **No row is hidden** for being a duplicate: the same model on `deepseek` and on `opencode-go` is two
  offers. (An earlier rule kept only the cheapest and it hid `deepseek-v4-pro` from the provider hosting
  it.) Nor is a row dropped for missing data: a model with no price entry or no `limit` keeps its line
  with a **blank** cell instead of a claimed `0`, and blanks sort last in every order.
- **A credit other than 1 is always shown**, including below 1: the effective order divides by it, so a
  hidden `×0.5` would be a number the row moves by and never prints.
- **Failures are visible, not silent**: each fetch carries its own timeout (Go catalogue 20 s, plan page
  20 s, Artificial Analysis 5 s), a plan that could not be read (and no cache to fall back on) puts
  `credits n/a` in the title rather than passing every credit off as 1, a copy served in place of a failed
  read names its day on both surfaces, an unreadable `model.json` leaves a line in the trace, and the
  three caches are written to a `.tmp` file and renamed, so a torn write cannot destroy the copy the
  failure path returns.
- **The keyboard layer is disposed by the host, measured**: each mount logs how many `models-pro.*`
  commands the keymap exposes — three openings in a row read 10 each time, never 20, so no layer
  survives its panel. The same line is the alarm if that ever changes.

## Not built, and why

- **A centred mode** — `mode: "panel" | "dialog"` in the plugin's own options, read when the command
  runs: `"plugins": [{ "package": "…/plugins/oc-models-pro", "options": { "mode": "dialog" } }]`. A plugin
  entry accepts `{ package, options }` and the plugin reads them from `context.options`, so it is one line
  at open and no runtime state. `dialog` is the same component inside `ui.dialog.show` with
  `ui.dialog.set({ size: "xlarge", centered: true })`, plus an adapter for what a dialog has no
  equivalent of (`sessionID` from the router, `close` → `dialog.clear()`, `width` fixed, `focused`
  assumed) — some 40 lines. Three measurements decide it, and a throwaway probe answers all three before
  this plugin is touched: how many columns `xlarge` really offers (the table needs 85), whether a keymap
  layer mounted inside the dialog receives keys, and whether that layer dies on close (one that survives
  would take the prompt's keys).
- **A speed column source — closed 2026-10-27.** The column is filled by our own measurement (`tps.ts`)
  and, for unused models, by Artificial Analysis under a key (`aa.ts`). What oh-my-pi does was checked and
  is not the model to copy: its live number is its own per-turn measurement, and its catalog fallback
  reads `catalog.stencil.so/models.json.zstd` — a `tps` field that served 0 of 8947 models on 2026-10-27,
  kept alive by a bundled snapshot (`packages/catalog/src/models.json`) whose upstream date is not
  recorded. Their picker therefore shows stale `~` values on a fresh install.
  Taking `int` from Artificial Analysis too remains a separate decision, not taken: it would move every
  number already read here (of 142 keys shared with stencil, only 78 agree).
- **Retiring the native `/models`** — there is no documented way to disable a built-in command: `cli.json`
  can unbind a key (`"model.list": "none"`), and the `commands` config only defines new ones. Shadowing
  it by registering a command with the same id on a higher-priority layer is untested. Even if it worked
  it would cost more than it gains: the native dialog is a client widget that also works on the **home**
  screen, while this panel needs a session (`ui.panel.open` returns false there), and no API sets the
  **default** model — `ui.model` has no setter at all (see *How the switch reaches the client*). A picker
  that opens on the home and cannot apply anything would be worse than the fallback it replaces.

## Accepted, not fixed

- **Gateway collisions in the benchmark index** (`benchKey`): two gateways publish different `int` for
  the same normalised name (`hy3` 25.3 on 23 of them, 22.7 on 5), and the index keeps the first row it
  meets. Pi prefers the `opencode-go` / `opencode` row. Measured on this install: of 271 keys, 262 agree
  everywhere, and the divergent ones are models not used here — so the preference would change nothing
  today and is not added.
- **`console.error` is the only channel outside the TUI** when a fetch fails: what a user can act on is
  already in the panel — `credits n/a` for the plan, a blank column for the score.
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

## Files

- `plugins/oc-models-pro/tui.tsx` — the terminal panel, its keys and its rows.
- `plugins/oc-models-pro/gui.tsx` — the desktop panel, in the app's own components.
- `plugins/oc-models-pro/index.ts` — the server half: the four sources, the snapshot, the 60 s cache.
- `plugins/oc-models-pro/rpc.ts` — the three calls across the split: `models.snapshot` and `models.setFavorite` for the
  terminal and Electron, `models.arranged` for Rune.
- `plugins/oc-models-pro/rune/` — the Rune half: `init.js` and `plugin.toml`.
- `plugins/oc-models-pro/rune-prefs.ts` — Rune's own favourites and recents, read from a copy of its database.
- `plugins/oc-models-pro/rows.ts` — what a row means to both surfaces, and what a list of them becomes: effective price, free, the orders, and `arrange`; `--self-check`.
- `plugins/oc-models-pro/prefs.ts` — `model.json`: read, write, toggle.
- `plugins/oc-models-pro/multipliers.ts` — the Go plan and the credits.
- `plugins/oc-models-pro/multipliers.test.ts` — the rules behind that column, on synthetic payloads; no network, no model named.
- `plugins/oc-models-pro/stale.test.ts` — the kept copy: served, and the day it comes from travels with it.
- `plugins/oc-models-pro/bench.ts` — the intelligence index.
- `plugins/oc-models-pro/tps.ts` — this machine's measured speed.
- `plugins/oc-models-pro/aa.ts` — the borrowed speed, under a key.
- `plugins/oc-models-pro/fit.ts` — the column widths at each terminal size. TUI-only: the panel measures itself.
- `plugins/oc-models-pro/tags.ts` — the two letters per provider.
- The closed work order, with every measurement taken on the way: `docs/archive/models-pro.md`.

## Publishing

Publishable as it stands: it reads the app's own `model.json` and public catalogues, and its only constant
is the Go plan in `multipliers.ts` — a fact about Go, not about this machine. Published as
`@rizal72/oc-models-pro`; procedure in `docs/publishing.md`.
