# opencode-plugins wiki

## Plugins
- [oc-budget](oc-budget.md): the active provider's budget in both clients, its credentials, the wallets, the Claude subscription, accounts and the report
- [oc-coffee](oc-coffee.md): keeping the Mac awake while the agent works, its levels, why the server owns them, the badge and its limits
- [oc-context](oc-context.md): the sidebar's context block, why the built-in is taken over, and how the figure is computed
- [oc-git](oc-git.md): the repository's state in the sidebar and the footer, its data, RPC contract and ceilings
- [oc-models-pro](oc-models-pro.md): the model table with prices, context and intelligence, how a switch reaches the client, and what was not built
- [oc-notify](oc-notify.md): the phone notification at the end of a turn, its channels, trigger and rules, and what leaves the machine
- [oc-session-search](oc-session-search.md): keyword search over past sessions, why it has no index, and why the scan is paged
- [oc-simulator](oc-simulator.md): the iOS Simulator in a side panel and the tools that drive it, design choices, traps and measurements
- [oc-tps-meter](oc-tps-meter.md): tokens per second by step, the metric, how the session is read, and how it differs from the app's own figure
- [DonSeTch and oc-donsetch](donsetch.md): the reader for pages that refuse an agent, its inventory, config trap, daily update check and undo

## Frozen plugins
- [oc-plugin-updates](oc-plugin-updates.md): the plugin update pill, and why the app's own updates made it unnecessary
- [oc-ponytail-widget](oc-ponytail-widget.md): the ponytail level in the footer, where the level comes from, and how a missing install is told

## Writing a plugin
- [Client surfaces](plugin-surfaces.md): what the terminal and the desktop app share, one server with many clients, where a slot exists, child processes
- [Rune plugins](rune-plugins.md): the desktop half as a Psychoscript folder, how the app finds it, how to develop one, traps and workarounds to retire
- [Terminal TUI plugins](tui-plugins.md): commands, pointer events and dialog rows in the terminal half
- [The sidebar](sidebar.md): its slots, the order of the blocks, and the built-in context block

## Releasing and the repository
- [Publishing](publishing.md): a new package, the tarball gate, compiled TUI halves, the workflow, catalogs, testing a published package and rolling back
- [The public repository](github.md): a push as a release, the protection of `main`, the issue form, and how reports could be automated
- [The README's demo](readme-demo.md): the recipe for the animated picture, and when to host it outside the repository

## Plans
- [Before oc-simulator is published](plans/oc-simulator.md): what is left to verify, and the steps to publish it

## Archive
- [Archive](archive/): closed subjects and superseded records, history and not current behaviour

## Outside the wiki
- [README](../README.md): what each plugin does and how to install it; each package has its own README under `plugins/`
- [Security policy](../SECURITY.md)
