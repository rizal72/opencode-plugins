# oc-simulator: the record

The iOS Simulator in a side panel of the desktop app, and the tools that let an agent drive it. The user and the
agents look at the same device: the user can touch it, watch an agent use it, and stop that agent.

**State: finished, local, on trial.** After a day of tuning on their own gestures, the user found the scrolling
right. It is used for a while before deciding whether to publish it. Until then its source and its README
are on GitHub, and the root README lists it as not yet published.

## Goal and limits

- An agent (`tester` for a long trial, `orchestrator` for a quick check) opens an app, uses it as a person would
  and reports what fails, spending little context.
- Simulators only, on this Mac only. No physical iPhone.
- iOS first. The tools are named for what they do, not for Apple, so an Android emulator can sit behind the same
  names later; nothing of it is written.
- No tool erases or deletes a device. The tests hold that list, so adding one is a decision, not a slip.

## How it is made

Three layers: Apple's command line boots devices and opens apps, `idb_companion` gives touches, screen tree and video
over gRPC, and a page on this Mac shows the video inside the panel and sends the user's touches back. The panel and
the agents' tools stand on the same state, which is what keeps them on the same device.

`proto/idb.proto` is Meta's file, copied from the release tag of the installed companion, with its MIT license
beside it.

### One device for everybody

The state is one per server process, not per session. With a device per session, the tester's would never show
in the panel of the session that launched it, which is the one the user is looking at.

One agent drives at a time. The first call takes the device for its session, calls of that session queue, and
the hold outlasts the last call by `LEASE_MS`, the time a model takes to think. Another session gets an error
that names who is driving. **Stop** in the panel refuses every agent until the user lets them continue, and
the action under way goes no further than the step it is in; a boot already begun ends by itself. The user's own
touches always pass.

### Tools

They are Code Mode tools in the `simulator` namespace, so they cost a catalog line each instead of a schema in
every prompt, and an agent can chain tap, wait and read in one call.

- The screen is read as text because it costs an agent far less than a picture; a screenshot is for what text does
  not say: layout, colours, pictures.
- **Copy screenshot** goes through the clipboard because no plugin call attaches a picture to a message, and a path in
  the text is not a picture. It carries the file as well as the image, so the attachment keeps the device and the time as its name.
- A label that matches two elements is an error that lists them: a guess would tap something else.
- `type` sends keys only for unaccented letters, digits and spaces. A key code is a position that the device reads
  through its own layout, so on an Italian layout a typed `@` would be another character: any other text is added
  to the end of the focused field's value through accessibility. A password field reads as dots, so there it
  replaces what was typed.

`panel` opens and closes the panel in the session that calls it, so an agent can put the app in front of the user
and take it away after. The server half has no window to act on: it sends an event, and the panel's half obeys.

### The live screen

The page is served on `127.0.0.1`, on a port the system picks, behind a random path, and it answers only to its
own `Host`: another page in a browser on this Mac can neither guess the path nor reach it through a name of its
own. The panel shows it in an embed that exists only while the tab is visible; closing it stops the
video and lifts whatever the page held down.

idb sends one complete frame per message, so nothing has to be cut or joined before the page decodes it. A page
slow to read loses frames up to the next key frame instead of accumulating delay; the decoder's own queue is not
limited, and measured empty.

A drag is sent while it happens, not when it ends, and moves made while a batch travels collapse into the last one:
the finger is late by one trip at most.

### Processes

`idb_companion` starts at the first use of a device, on a private socket, and leaves by itself after
`IDLE_SECONDS` without calls: a server that dies leaves none behind.

A device left on holds about 6 GB, and with the tab closed nothing shows it. So one that the plugin turned on goes off
`UNUSED_MS` after the last open tab and the last agent; not at once, because a tab closed by mistake would cost the boot
and the app's state. A tab in a hidden panel counts as open: the user hides the panel to have more room, not because
they are done. A device started elsewhere is never touched, nor any while Apple's window is open: the user may be
working there. A server restart forgets which one was ours, so that one stays on.

Choosing another device turns off the one before, under the same two exceptions: the panel shows one, and the other
would stay on unseen. Going back costs a boot.

## Why these choices

- **`idb_companion`, not our own engine.** The hard part is Apple's private interface to the simulator, which
  changes with Xcode and which Meta has followed since 2015. It is MIT, prebuilt in Meta's Homebrew tap, and it
  already gives touches, tree and video in one process that stays open. Claude's desktop app builds on the same
  frameworks.
- **Not Blood.** The time goes to Apple's services and to the video encoder, not to our code, so a faster language
  buys nothing here; the private interfaces would have to be rewritten on a language that is pre-alpha.
- **Not serve-sim.** On Xcode 27 its keyboard needs Apple's Device Hub in front.
- **Not AXe as the engine.** GPL-3.0, one process per action, and taps reported unreliable on Xcode 27 with the Device
  Hub open.
- **Not a copy of `openplugins-io/opencode-ios-simulator`.** It is the most complete relative (MIT), but it keeps
  a device per session, fails when `xcode-select` points elsewhere, and draws the video as decoded pictures.
- **gRPC through its library.** Checked in both runtimes, Node and the Bun inside OpenCode.

## Traps

- **`simctl pbcopy` followed by Cmd+V pastes nothing**, although a copy made inside the device does paste. Hence
  the accessibility value.
- **`screen_dimensions` stays upright when the device turns**: the size comes from the active display instead.
- **An empty field reports its placeholder as its value.**
- **An app's sound comes out of the Mac's speakers**, with no window to show where it is from.
- **The switch in the app's Settings turns off the panel only.** Commenting out the config line turns off the tools too.
- **`xcode-select` may point at the Command Line Tools**, which have no simulator. The path is searched for and
  passed to each child as `DEVELOPER_DIR`; the machine's setting is never changed. Without it `idb_companion`
  refuses to start.
- **The package name is what keeps it unpublished.** The release workflow publishes every `@rizal72/*` package npm
  does not have, on a push to `main`. An unscoped name is skipped; a scoped one marked `private` would make
  `npm publish` fail and stop the run for the others.
- **The panel's code is not checked by `npm run check` beyond its syntax.** Type-checking `gui/init.js` against the
  app's `plugin-types/opencode.d.ts` found a call to a function that does not exist.
- **An error thrown by a call reaches the panel without its text**, as "RPC call failed": a missing Xcode or simulator
  left the panel with no reason. What the user must read travels in the answer instead.
- **The shared state lives on the process, not on the module**, so it would outlive a reload of the plugin. It
  carries a stamp of the source files and is replaced when they change: no restart, but the panel reconnects.
- **A canvas made with `desynchronized` hardly repaints in the app's panel**: one picture every 2 or 3 seconds, while
  the page received 55 frames a second.
- **The trackpad's inertia is not a finger.** After the fingers leave, macOS keeps sending wheel events for up to a
  second; followed, they hold the virtual finger down and the page settles late. `WheelEvent.momentum` exists in the
  app's engine but the panel never sets it: false on all 1,050 events of real gestures, so a synthetic event that sets
  it proves nothing. `wheelReader` tells inertia by its even slowing down instead: one lift per swipe on the recorded
  gestures. The lift comes 150 to 220 ms into a swipe, against more than a second.
- **A slow vertical drag is as even as inertia.** Taken for it, the finger lifted while the hand was still moving and
  the list froze at the first reversal. Up and down only a fast step sequence lifts, and an inertia that does not slow
  down is followed again; sideways that second touch would turn a second page, so it stays strict.
- **One swipe is one touch.** A touch on a running list brakes it, so every extra one is felt, above all when a fast
  run is reversed. Out of screen a drag lets go while still moving and iOS carries on; only a slow drag of a list
  touches again.
- **A fast inertia comes with irregular steps**, two or three in one (17, 49, 15, 39): judged singly or by three they
  look like a new push, and the list was touched again. The middle of five does not take them for one.
- **The finger starts with room ahead**, wherever the pointer is: from near the edge it ran out of screen at once.
- **A touch that moves a few points is a tap**, so a scroll touches the screen only past `START_PX`.
- **A finger that rests before lifting must say so.** iOS keeps the last speed it saw, so a half drag turned the page
  instead of coming back; one more move on the same point before the lift clears it.
- **A video stream is stopped by asking, never by cancelling.** idb runs `stopStreaming` only after a `stop` message:
  a cancelled stream goes on encoding, and each one slowed the next, from 27 to 13 frames a second in twelve openings.
  Asked, eight openings in a row stay at 60, and idb goes back to no CPU.
- **idb counts an open video as activity**, so a companion with a forgotten stream never leaves: one was found alive
  19 minutes later. A replaced copy of the plugin is retired, and a page gone before its video starts gets none.
- **Two callers that find the companion gone would start one each**, on the same socket: `connect` is one at a time.
- **An app is not on screen yet when `simctl launch` returns**: for 0.6 to 1.4 seconds the accessibility tree is
  still the previous app's. `launch` waits for its process to be the one in front, which the tree names.
- **A tap of no duration is ignored by a switch**, five times out of five, while buttons take it: a tap lasts
  `TAP_SECONDS`.
- **A swipe down that starts under the top bar moves nothing** when the page has a fixed header: it starts lower.
- **A screen still sliding gives places where nothing will be.** The first read after an action waits for two equal
  looks, up to `SETTLE_MS`: a page that never stops moving is read as it is.
- **Anything slow between two touches shows as a stall in a scroll.** A slow two-finger scroll lifts and touches
  again when it runs out of screen; asking `simctl` for the device and closing the input stream cost 200 ms each time.
  The companion is reused without asking, and the stream stays open for `REST_MS`: 9 ms.

## Measured

2026-12-26, Xcode 27.3, iOS 27.3, `idb_companion` 1.7.8, iPhone 18 Pro:

- The boot takes 9 s, opens no window and leaves the front app where it was; `idb_companion` answers about 1 s after
  its start.
- `read` mostly takes 0.1 to 0.5 s, more right after an app opens.
- In landscape the element centres and the video both turn with the interface.
- Physical keys go through the device's own layout: on an Italian one the panel's keyboard writes `à` and `è`.
- idb gives 58 to 60 frames a second, and the page's server passes them on without a gap; a still screen sends none.
- From a touch to the next frame, about 25 ms.
- Real gestures played back on a list of 10,000 rows: after three fast flicks, one the other way turns the list within
  about a tenth of a second, and it runs on for almost three.
- The `tester` agent used all 15 pages of a real app and reported each. Its one failure was the app's intent; what it
  found wrong in the tools is in *Traps*.
- Stop refused every tool call until the user let the agents continue.

## To verify

1. The same touches with Apple's Device Hub open.
2. The wait after `launch` has no test of its own: it was tried on the device only.
3. A side by side with the simulator pane of Claude's desktop app: same device, same gesture, one pane at a time.

## Before publishing

1. The scoped name, and `private` removed: *Traps* says why both keep it unpublished today.
2. The npm mark in its row of the root README, and a decision on telling the author of the plugin compared above.

## Left out

Until the trial says they are needed: picking an element in the panel to send it to the chat, two devices side by
side, erase with a confirmation, app logs, Android.
