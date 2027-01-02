# oc-notify

`@rizal72/oc-notify` on npm, so the README's npm column says so; a server half and a
settings page in the desktop app. No terminal half, on purpose.

A notification on the phone when a turn ends while you are not at the Mac, so a task started from the
mobile can be abandoned and picked up when it is over. The Apple Watch shows it as a mirrored
notification, with the phone's screen off and no watch app.

## The channel: ntfy

iOS delivers a web push only to a site installed in the home screen — a service worker, a VAPID pair and a
user gesture for the permission — and `new Notification()` has no supported path in Safari or in a webview.
The desktop app's browser pane cannot push either: the host ships `sw.js` and `site.webmanifest` and nothing
in it references `pushManager` or `showNotification`. An external relay with its own APNs credentials is the
only route to the lock screen; ntfy is that relay, and its address is the `server` setting.

A self-hosted ntfy needs `upstream-base-url: https://ntfy.sh` to reach iOS at all; without it the app polls
and the notification arrives hours late. That is the whole reason a self-hosted instance looks broken.

## The native path, and when it takes over

The server can notify a phone itself: a phone registers with it and carries a default level, a session may
override that level, and the server sends on a finished turn, on a permission request and on a form, then
clears the notification when the session is read. A plugin joins at `ctx.experimental.push.hook("send")`,
which runs before the send: it may rewrite the title, the body and `attention`, or set `skip`.

A plugin can also send its own: `ctx.experimental.push.send({ id, sessionID, title?, body, attention? })`, and
`clear(ids)` to take one back. The notification must name a session, which is what a tap opens; an unknown
session fails the call, and with no phone registered it does nothing. The server clears a plugin's notification
only when its session is archived or deleted. The raw device routes are not on `ctx`: a plugin cannot list or
patch devices, only send, clear and hook.

Those routes ship and validate (`PUT /api/experimental/push/device/<id>` takes `callbackURL`, `expiresAt`,
`publicKey`, `platform`, `name` and an optional level), but **the iOS app does not call them**: measured
2026-12-07 on 2.4.5, again 2026-12-18 on 2.6.1, and again 2027-01-01 on 2.7.0, with the app in daily use for a
month, `devices` is empty and the app asks only for the companion plugin
(`POST /api/rpc/mobile-notifications/pair`). An empty `devices` list therefore means "no phone registered a
device", never "the app is not paired": the app pairs with a session cookie and sends a per-prompt callback,
which is a different mechanism, and the mobile browser is the web UI on that cookie, not a push device. The
Android app does register: its parity doc says its notification page controls the phone through the push API
and has no plugin rows. The iOS source on the app repo's dev branch (`anomalyco/opencode-mobile`) still shows a
"Notify Plugin" row and no push registration. Draft pull request #529 on that repo (opened 2026-12-31 by an
Anomaly member, branch `ios/native-push`) moves iOS to the same built-in API Android uses; it is unmerged,
behind `dev`, and waits for the real-iPhone checklist in its description. The App Store listing is 1.0.3
(released 2026-12-15) while TestFlight builds cut `ios/v*` releases from `dev` twice a day; the App Store
release branch `release/app-store-1.0.4` was cut on 2026-12-31 before that pull request, so no App Store build
carries the change yet.

The companion (`opencode-mobile-notifications`) has not moved since its 0.1.2 and its repository is gone. It
never reads `/api/experimental/push` and carries no logic that removes itself when a device registers. Its
successor, `opencode-mobile/push-plugin`, says it steps aside once the server's built-in push accepts the
relay, which any https relay does since the built-in push took any callback URL.

The two channels coexist on purpose, and each covers what the other cannot. The companion plugin
(`opencode-mobile-notifications`) notifies a run prompted from the app: the prompt carries
`metadata.notification.callbackURL` and the plugin posts one encrypted box when that run ends, and every run of
a session whose *Always Notify* is on. It has no notion of presence, so such a run notifies even while the Mac
is in use, which is right, the phone asked for it. `oc-notify` covers the other half: turns started at the Mac,
and only past `awayAfter`. The one overlap is *Always Notify* together with `mode: away`, which sends two alerts
for the same turn; that switch stays an exception.

The check to make when a new iOS build arrives: `opencode api get /api/experimental/push` shows a non-empty
`devices`. The plugin's own removal is not a signal: nothing in the installed companion does it. When a device
does register while the companion stays installed, a turn started from the phone may reach it twice, once per
channel; that needs one measurement before the companion is dropped from the config.

An open upstream request asks for the same behaviour as `mode: away`: hold phone pushes while the person is
active on the computer. The `send` hook can hold them, but no presence signal exists in the SDK, so the
`ioreg` idle counter stays ours.

## The native channel, when it can be chosen

The setting would be `channel`, a key of the same file: `ntfy` (the default, so an existing install changes
nothing), `native` or `both`. `both` sends two alerts for one turn and exists for the changeover and for
testing. The text is oc-notify's in the native channel too, `finished HH:MM · <agent>`, because the `send`
hook may rewrite `body`. It needs a registered device, so on an iPhone it is useless until the check above
passes; an Android phone already qualifies.

Where it plugs in: `channel` joins `Config`, the snapshot and the `set` schema; `save()` stops requiring a
`topic` when the channel has no ntfy; `experimental.idle` sends to ntfy only for `ntfy` and `both`; the
`send` hook, for `native` and `both`, applies `mode` and `awayAfter` to `turn` notifications by setting
`skip`, rewrites the body, and lets permission and form alerts through. The page gets a channel menu and shows
the topic field only when ntfy is in it.

### If the native channel replaces ntfy

The change, file by file:

- `index.ts`: the `experimental.idle` hook and the ntfy `fetch` go; a `push` send hook reads the config and
  sets `skip`. The sent-map, the quiet window, the prompt hook, `session.get` and the child and background
  checks go with them, because the server already sends once per finished turn and never for a child.
- `rpc.ts`: the snapshot and the set input keep `mode`, `awayAfter` and `broken`; `topic` and `includeTitle`
  go.
- `gui/init.js`: the page keeps the mode menu and the minutes field; the topic input and the title switch go.
- Config: the same file, minus `topic`, `server` and `includeTitle`. An old file that still carries them is
  read for the keys that remain.
- Device: one `PATCH /api/experimental/push/device/<id>` with `settings.default: "all"`. With `attention` the
  server drops a finished turn before the hook sees it; per-session bells stay untouched and remain the way
  to mute one session.
- `README.md` and this doc: the channel section follows the new transport; this section stays as the reason.

What the switch buys: a payload encrypted for the phone's key, permission and form alerts the plugin never sent,
a tap that opens the session, and the same Apple Watch mirroring. The server's own text is a plain `Finished` or
`Failed`; the hook can restore the agent and the time. The callback URL still points at a relay, OpenCode's
own, so what leaves is the third party and the clear text, not the relay itself.

## The trigger

`ctx.session.hook("experimental.idle", …)` — `session.d.ts:155-170`. It runs when a Session finishes model
work and has no pending input, and **not** after an interruption, a failure or a control-only compaction: a
stopped turn is silent by construction, not by a filter of ours. It is marked experimental, so a rename
would silence the plugin in every mode until it is updated.

The noisier fallback, `ctx.event.subscribe({ types: ["session.status"] })` filtered on
`status.type === "idle"`, fires exactly on the cases we do not want, so it was not used.

## What `experimental` promises: nothing

Measured 2026-11-01 on 2.2.5. The word marks instability, not a name kept for compatibility, and the
deprecation runs the other way: a stable client method is deprecated *toward* `client.experimental.…` with
`Removed in the next minor` on it (`client/dist/effect/generated/client.d.ts`), and the stable `ctx.generate`
says `Use experimental.generate.text` (`promise/plugin.d.ts:44`). The loader resolves one GUI entry,
`gui-experimental`, and has no `gui` fallback (`plugin/dist/host.js:40`); the protocol states that experimental
routes carry "no compatibility promise" (`protocol/dist/groups/experimental.js:5`,
`protocol/dist/client.js:50-52`); and the V1 → V2 migration dropped experimental hooks rather than aliasing
them (`opencode.ai/v2/docs/build/plugins/migrate-v1`).

So what can break here, and is repaired by an update rather than by an old name still working:
`experimental.idle`, the `gui-experimental` entry, and every `@deprecated` alias. That is the whole promise.

## The rules

Config: `~/.config/opencode/oc-notify.json`, read at every turn end and on every `rpc` call and never cached — an
edit applies at the next turn, with no restart.

The defaults are in `index.ts`: `shown()` for the settings, `send()` for the relay's address.

| key | meaning |
|---|---|
| `topic` | the ntfy topic; absent or outside `[-_A-Za-z0-9]{1,64}`, the plugin is silent |
| `mode` | `always`, `away`, `off` |
| `awayAfter` | minutes of no input that count as away |
| `includeTitle` | send the session's title |
| `server` | the relay's address, for a self-hosted one |

The body is `finished HH:MM · <agent>`; the title is the session's, or `OpenCode`. No file is no channel. A
file that does not parse keeps the last settings that parsed and appends `— config error` to the body: the
one failure that would otherwise be indistinguishable from an agent still working.

## "Away" is measured on the Mac, not on the phone

No client identity exists: nothing in `@opencode/{client,schema,protocol}` carries a presence, a user agent,
a device id or a session's origin, and `SessionInbox.Delivery` is only `steer | queue`. The phone cannot be
detected. `away` measures the complement: the turn counts as started away if the Mac had been idle when its
prompt was admitted, and as ended away if it is idle when the hook runs; either one notifies. Turning the
display off by hand leaves the last HID event at the mouse movement, so a dark screen is away.

Measured 2026-11-01, `ioreg -c IOHIDSystem`: `HIDIdleTime` grew 15.06 s in 15 s with
`PreventUserIdleSystemSleep 1` and `PreventUserIdleDisplaySleep 1` asserted — the host's "keep the Mac awake
while OpenCode is active" setting does not freeze the counter, so it does not make you permanently present.
One `ioreg` call costs 31 ms. `ioreg` exists only on macOS; on Windows and Linux the mode degrades to `always`
and notifies on every turn: one push too many beats a plugin that never speaks.

## One push, never two

- The loader instantiates a plugin once per open location — four identical loads of this one were in the log
  at once — so the sent-map lives on the process, behind `Symbol.for("oc-notify.machine")`.
- The check and the claim on a session are contiguous, with no `await` between them: a gap there would let two
  instances through and produce two notifications.
- Work still owned by the session silences the push, because the hook runs again when it ends: a background
  shell or a subagent would otherwise be announced as finished. A descendant's work is listed in
  `background` for information only (`session.d.ts:161-164`) and does not silence it.
- A child session never notifies: `parentID` is set, and its parent's hook reports the work.

Measured 2026-11-01, with `awayAfter: 0` so that absence could not mask anything: the turn that launched a
60 s background shell sent nothing; the shell's completion woke the session, and the notification arrived
once, at the end of the turn that followed it. A subagent finishing on its own sent nothing.

## Traps

- `ctx.session.get` takes `{ sessionID }`, not a string (`generated/client.d.ts:235`). A string fails the
  request, and a `.catch` around it turns the failure into a silent `return` — the first run sent nothing
  and logged nothing.
- A plugin's `console.error` has not been seen in `~/.local/share/opencode/log/opencode.log`. The observable
  of a send is the topic's own cache: `curl "https://ntfy.sh/<topic>/json?poll=1"`.
- HTTP headers do not carry UTF-8 reliably, so the message is published as JSON to `https://ntfy.sh/`: the
  title survives accents, and the topic stays out of the URL and out of the relay's access log.
- `Rpc.define` rejects a definition with no `events` key: the empty map is present on purpose, because a
  missing one fails the whole plugin.

## What leaves the machine

The topic, the session title (only with `includeTitle`), the agent and the time. Nothing from the transcript
and nothing from a tool call. It is clear text through ntfy.sh on its way to APNs, and the relay caches it
for twelve hours; anyone who knows the topic can subscribe and read it. The topic is chosen accordingly, and
it is the only protection: the free tier allows 250 messages a day per address. It lives in the config file
and nowhere else — never in this repository, never in a log.

## Limits

- **No way back into the session.** The web UI's route is `/server/:serverKey/session/:id`, and `serverKey`
  is a key of the client's own server list, which the server cannot know. A pair link is one-time and expires
  in five minutes, and `opencode://` carries no path. A `click` field could open the web UI at its root,
  where the session is picked from the list — not the session itself.
- A video playing keeps `HIDIdleTime` at zero, so a session ending while you watch one stays silent.
- Delivery to a closed app depends on ntfy.sh's APNs relay and on the app's *Instant notifications* setting.

## The page

`gui/` is the settings page, under the rules of `docs/rune-plugins.md`, which also says why the modes and the topic
rule live in it. The Electron page it replaced: `docs/archive/gui-plugins.md`. A `/push`
command in the terminal would use the same `rpc`, with no change in the server half.

**The typed fields are the host's, not signals.** Rune's `ui.field` takes an `Editor` from
`ctx.CreateEditor`; its text, selection, composition and undo live in the host, so the page does not keep a
second copy. `Editor.Version()` goes in the memo's version too, which is what shows the Save button as soon as a
field changes, and what clears it after a reply. In the Electron page the same two values were plain signals and
the dirty test read those. The page itself reads at setup and after a write, so a hot reload shows the file's
values again rather than carrying unsaved typing across.

**The read repeats, and the write checks first.** `createKeyed` becomes reads at setup, when the server count
changes, when no reading has succeeded yet, and when the window regains focus with nothing loaded, so a failed
first read is retried instead of leaving the loader forever. Once there is a reading, a health tick alone must
not overwrite text being typed. A read that lands after a newer one is dropped, and a read already in flight is not superseded by a health
tick. A click reads again just before writing and keeps the freshly read value for every field the user has
not changed since the last reading, so a field nobody touched cannot overwrite a hand edit or another
window's save. `Server.RpcAsync` names the local server explicitly, as
the Electron page preferred the builtin one. With no live server the page shows an error below the loader, like
the error row that the Electron page drew beside its fallback loader. A failed read or write shows the reply's `message` when it has one, then `error`, then the response text,
and only then the HTTP status. A click that fails puts its mode and switch back to what the file held.

**The layout is drawn, not a settings list.** `ui.settingsRow` puts the note under the title, while this page
puts it under the control, so the rows are `ui.col` blocks with `ui.text` and `ui.divider`. The switch has
no `hideLabel` equivalent: its accessible name is set on `ui.switch` and the visible title belongs to the row.
The icon name `cloud-upload` is kept from the Electron page and Rune draws it as a cloud in Settings navigation.
Long notes set `wrap` and their rows take the full width, so narrowing the window wraps them instead of
letting the last line run past the page.
