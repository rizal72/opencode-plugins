# oc-budget

How much credit is left on the account behind the model you are using: a percentage for a subscription's
quota, a dollar balance for the Console's credits, DeepSeek or OpenRouter. It appears in the sidebar, in the
footer, in the desktop app's session header, and as `/budget` in the terminal.

It reads five wallets, and only the ones you have connected: **OpenCode Go** (the subscription's windows),
**Claude** (the Claude subscription's 5 hour and weekly quota), **OpenCode** (the Console's prepaid
balance), **DeepSeek** and **OpenRouter**. No configuration file of its own, no token stored or read by the
plugin: for four of the wallets the credentials are OpenCode's, the ones you already put there with
`opencode auth login`, and the Claude quota is read by running the official `claude` CLI, which loads the
account itself.

## Install

```sh
opencode plugin add @rizal72/oc-budget
```

Or by hand, one line in `~/.config/opencode/opencode.jsonc`:

```jsonc
"plugins": ["@rizal72/oc-budget"]
```

Then connect the wallets you care about, exactly as you would without it:

```sh
opencode auth login                    # the list, then pick one
opencode auth login opencode-go        # the Go subscription
opencode auth login opencode           # the Console account: this is what reads the credits
opencode auth login deepseek
opencode auth login openrouter
```

The Claude wallet is different: it exists while the **Claude Agent** provider is connected, which uses Claude
Code's own login (`claude auth login`), and the numbers come from that official `claude` CLI. The provider's
`settings.configDir` (one directory, or a list whose first entry is read) is handed to the CLI as
`CLAUDE_CONFIG_DIR`, so a dedicated login is read instead of the default one; a login that resolves to the
default directory is left without the variable. A model that sets its own `settings.configDir` is another
account: its quota is read from that directory and shown while that model is selected, and every other model
shows the provider's account. In a list, only the first entry is read. A provider
that sets its own `apiKey`, `authToken` or `baseURL` is not the subscription and carries no Claude wallet.
The CLI must be **2.1.325 or newer**: older or unreadable, the wallet shows a one-line error and the CLI is
never asked for usage.

Nothing else to configure. A wallet you never connected is simply not drawn.

## Update

V2 applies an update by itself only to a package that names what to follow (`@latest`, a range, a `#branch`), from OpenCode version 2.4.0 on; anything else waits until you ask:

```sh
opencode plugin check     # which of the installed packages are behind
opencode plugin update    # apply them, and let the server reload
```

Or follow `@latest`, which OpenCode updates by itself.

## What it shows

| wallet | what it is | connected with | colour |
|---|---|---|---|
| `GO nn%` | the Go subscription, with one bar per window | a Go key, or the Console account | green under 90 on all three, yellow when any is at 90, red when any is spent |
| `CL nn%` | the Claude subscription, with a bar for its 5 hour and weekly windows | Claude Agent connected, and the `claude` CLI signed in | green under 90 on both, yellow when either is at 90, red when either is spent |
| `OC $x.xx` | the Console's prepaid credits | the Console account | green above $5, yellow at or below, red at 0 |
| `DS $x.xx` | the native DeepSeek balance | a DeepSeek key | green above $2, yellow at or below, red at 0 |
| `OR $x.xx` | OpenRouter credits | an OpenRouter key | green above $5, yellow at or below, red at 0 |

Go prints a bar for each of its three windows, with the reset on the next line under it (`5h ████████████████████
2%` and its countdown below). The colour is the window that stops the subscription first: green while all
three are under
90, yellow once any is at 90, red once any is spent. The **figure** stays the month, because the three
percentages are shares of three different limits (the 5 hour window is 20% of the monthly limit, the week
50%), so a 5 hour window at 62% is a month at 12%; the hover hint names the window that is sounding. In a
header too narrow for the label only the mark is drawn, and the hover hint then carries the figure as well, so
the number is never lost to the width.

Claude has two windows and no month: the same bars (`5h`, `wk`), each reset under its own bar. The **figure**
is the week, the longest window there is, and the colour is still the window that stops the subscription
first: a spent 5 hour window paints it red while the week reads 12%. The header figure prints `CL nn%` with
a ring filled to the week, on the terminal's own colour rule. A `claude-agent` account without a CLI, or a
CLI signed out, shows the wallet's line with a short reason instead of numbers.

The figures refresh every five minutes; Claude's own reading is reused for one minute, keyed on the config
directory, so a model switch that forces a re-read still does not spawn the CLI twice in a row and a
credential switch reads the new account. A new login in the same directory is picked up after that minute.
The version check, the cache, the read in flight and the safety latch are shared by every project in the
server process.

Reaching any of the three limits stops the subscription's requests, unless the Console's **Extra Usage**
toggle is on (off by default on Go and Go Plus), in which case they continue on the prepaid balance. The
widget cannot see that toggle, so it never claims the credits are paying: a spent window is red, and the
credits keep their own line.

Each surface decides that from the model *it* is showing, because the terminal and the window have separate
model pickers on purpose. They agree on everything else.

## Collapsing the sidebar block

In the terminal, clicking the block's heading (**Budget**) collapses it, and clicking again opens it; the
arrow turns from `▼` to `▶`. The closed state is saved with the plugin's own durable storage, so it survives
a reload and a restart. Collapsed, the heading row keeps the paying wallet's figure, its colour and its peak
marker, plus `stale 12m` when the last reading is old and `failed` when the last read failed: the body is
gone, but those two cannot be. The desktop has no collapse; its popover opens and closes whole.

## Desktop

`gui/` draws the same figure in the session header, with the same thresholds and colours, and the popover with the bars
of each window. The server half and its figures are the same as everywhere. Two small differences: the popover does not
close itself when the figure disappears under it, and the bar's track is the app's own surface tone. It installs in
one step with the package: `opencode plugin add @rizal72/oc-budget`. It needs the desktop app of OpenCode 2.6.4 or
later, which asks once to enable it, and again after each update of the package.

## When something is missing, or wrong

The widget distinguishes the two, which is why it is worth a line.

- **Never connected → absent.** No line, no dash, no error. A dash would claim a reading that does not exist.
- **Connected but unreadable → its line, with the reason.** A fault is said, not hidden.
- **Go hides when neither of its two paths can read it**, so a free account does not carry a permanent error.
- A reading is cached for five minutes; the tooltip and the block say how old it is rather than pretending it
  is fresh.

## DeepSeek's two tariffs

DeepSeek charges less outside its peak hours, and the plugin marks the peak on the DS line so a price you
did not expect is explained. The windows are DeepSeek's and are computed in UTC, which makes them right across
a DST change. A Chinese public holiday is not encoded, so it reads as peak: over-warning, which is the safe
direction.

## Adding a provider of your own

The snapshot is a list of wallets, and both surfaces draw whatever it carries. A new wallet is one
resolver in the server half (`index.ts`: where to read it, which integration holds the key), one entry in the
threshold table and one name in the paying-wallet rule (`gui/budget.ts`). Fork the repository and add those three; a wallet with a layout of its own, as Go and Claude have, also
needs a branch in each surface.

## Limits

- The wallets above are the ones implemented. A provider outside them is not shown, and its model's row is
  the model's name without a figure. The plugin never guesses a balance.
- Claude's numbers are the text the `claude` CLI prints for `/usage`, which is not a contract: a wording the
  parser does not recognise shows an error line on that wallet, never a wrong number. If the CLI ever
  answers with a model turn instead of the local command, the plugin reports it and stops running the CLI
  for the rest of the server process.
- OpenCode Go's numbers come from the Console when it is connected and from the public usage endpoint
  otherwise; the two round differently by a percent, and the public one rounds down.
- Every figure is read from the provider's own source, so a change on their side arrives as a fault on that
  line, not as silence.
- The Claude reader was tested on macOS only; Windows is untested. On Windows the native `claude.exe` is
  looked up, and the npm `.cmd` shim is not supported.
