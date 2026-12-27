# oc-simulator

The **iOS Simulator beside the chat**: use your app in a side panel, or let an agent use it while you watch. You and
the agents share one device, and you can stop them at any time.

**macOS only**: the simulator is Apple's. Elsewhere the plugin loads and registers nothing.

**Not on npm.** It works and is on trial on its author's machine; it runs from a clone, and it may change without
notice.

## Install

1. Xcode in `/Applications`, with an iOS simulator. `xcode-select` can stay as it is.
2. Meta's `idb_companion`, which does the work underneath:

   ```sh
   brew tap facebook/fb
   brew install facebook/fb/idb-companion
   ```

3. The clone and its dependencies:

   ```sh
   git clone https://github.com/rizal72/opencode-plugins.git
   cd opencode-plugins && npm install
   ```

4. One line in `~/.config/opencode/opencode.jsonc`, with the path of your clone:

   ```jsonc
   "plugins": ["/path/to/opencode-plugins/plugins/oc-simulator"]
   ```

If Xcode, its iOS simulator or `idb_companion` is missing, nothing breaks: the plugin loads, and the panel and the
tools say what to install.

The panel needs the desktop app of OpenCode 2.6.4 or later, which asks once to enable it, and again after each change to
the panel. Comment the line out to turn off both the panel and the tools; the switch in the app's settings turns off
the panel only.

## Desktop

Open the **Simulator** panel, choose a device and turn it on: no simulator window opens and nothing takes the focus.

- **Mouse and trackpad**: a click is a tap, a drag is a finger, and two fingers scroll, flick and turn pages.
- **Keyboard**: click the screen, then type. The keys go through the layout set on the device.
- **Home** and **Rotate**, and **Copy screenshot**: press `⌘V` to add the picture to your message, or paste it in any app.
- **Stop** appears while an agent is driving. It refuses every agent until you press **Let agents continue**; your own
  touches always work.

**Turn off** frees everything: a running iPhone holds several gigabytes. If you forget, a device the plugin turned on
goes off by itself five minutes after its last tab is closed and no agent uses it. One you started from Xcode stays on,
and so does any while Apple's own simulator window is open. Hiding the side panel is not closing the tab.

One device at a time: choosing another turns it on and turns off the one before, with the same
exceptions. Each has its own apps and data.

## TUI

None: the terminal has nowhere to show the screen. The agents' tools work there too.

## For the agents

Ask in plain words: *"open the app in the simulator, try the sign-up form with wrong data and tell me what fails"*.
The tools are in Code Mode, as `tools.simulator.*`:

| tool | what it does |
|---|---|
| `devices`, `start`, `shutdown` | list the simulators, turn one on or off |
| `launch` | open an app by bundle id, or install it from a built `.app`; it comes back as it was left, or from its first screen with `restart` |
| `read` | the screen as text: the named elements in view, with place and value |
| `screenshot` | the screen as a picture, for layout and colours |
| `tap`, `swipe`, `type`, `press`, `rotate` | use it, naming an element or a point |
| `wait` | until something appears, or is gone |
| `panel` | open or close the panel beside the conversation |

None erases or deletes a device. One agent drives at a time: another session is told who has the device.

An agent that starts from a denied list needs `simulator_*` allowed in its `permissions`.

## Limits

Simulators only, not a real iPhone, and no Android. The app's sound comes out of the Mac's speakers.

## How it works

`idb_companion` gives the touches, the screen as text and the video; it starts at the first use and leaves by itself
when nobody needs it. The video reaches the panel through a page served on this Mac only, behind a random
address. The design, the reasons and the traps are in
[`docs/oc-simulator.md`](../../docs/oc-simulator.md).

`proto/idb.proto` comes from [idb](https://github.com/facebook/idb), MIT, © Meta Platforms, Inc.; its license is
beside it.

Requires OpenCode v2 and macOS. TypeScript, no build step.
