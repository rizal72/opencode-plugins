// oc-coffee Rune half: a port of gui.tsx (Solid + CSS) to Rune's CommonJS and ui.*.
// Names, strings, tones, levels, geometry and the label are kept as they are there; only the drawing
// changes. The record is docs/oc-coffee.md.
const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");

// --- from rpc.ts: the levels, their flags and the line a row prints. Repeated because a Rune folder
// imports nothing outside itself, so changing one half means changing the other.
const LEVELS = ["off", "idle", "display", "system"];
const FLAGS = {
	off: [],
	idle: ["-i"],
	display: ["-i", "-d"],
	system: ["-i", "-d", "-s", "-u"],
};
function flagsText(level) {
	const flags = FLAGS[level] || [];
	return flags.length === 0 ? "no sleep prevention" : "caffeinate " + flags.join(" ");
}

// --- from gui.tsx: the poll, short so the cup lights while the agent is still working.
const REFRESH_MS = 2000;
// gui.tsx's RPC_TIMEOUT_MS, here the request's own `timeout`.
const RPC_TIMEOUT_S = 15;

// The reading is the same fact when these three agree: the poll is every two seconds and must not redraw
// a figure that would come out identical.
function sameReading(current, server, value) {
	return (
		current != null &&
		current.server === server &&
		current.value.level === value.level &&
		current.value.running === value.running &&
		current.value.held === value.held
	);
}

module.exports = plugin.defineWindow((ctx) => {
	const Sessions = ctx.GetService("Sessions");
	const Server = ctx.GetService("Server");
	const Toast = ctx.GetService("Toast");
	const Popover = ctx.GetService("Popover");
	const Theme = ctx.GetService("Theme");
	const changed = ctx.CreateSignal();

	// { server, value }: the last good reading, and whose server it is.
	let snapshot;
	// The next tick, setInterval's rebuild.
	let timer;
	// The server whose read is in flight: one guard per server, so a stale completion cannot clear the
	// flag of the read that is actually current (gui.tsx's `reading`).
	let reading;
	// When that read began: a read that never settles must not stop the polling for good.
	let readingSince = 0;

	function rpcOutput(res) {
		if (!res || res.ok !== true) {
			throw new Error((res && res.error) || "HTTP " + ((res && res.status) || 0));
		}
		const json = res.json;
		const output =
			json && json.output !== undefined ? json.output : json && json.data ? json.data.output : undefined;
		if (output === null || typeof output !== "object") throw new Error("empty answer");
		return output;
	}

	function readingFor(session) {
		const current = snapshot;
		if (!current || session == null || current.server !== session.serverId) return undefined;
		return current.value;
	}

	// gui.tsx's refresh(): the session's own server, one read at a time.
	function refresh() {
		const session = Sessions.Routed();
		if (session == null) return;
		const server = session.serverId;
		if (reading === server && Date.now() - readingSince < RPC_TIMEOUT_S * 2000) return;
		// A server that is not live cannot answer: the last good reading stays, and says nothing.
		if (!Server.IsLive()) return;
		reading = server;
		readingSince = Date.now();
		Server.RpcAsync("coffee", "snapshot", {}, { timeout: RPC_TIMEOUT_S })
			.then((res) => {
				// A slow answer for the server left behind must not overwrite the one on screen.
				const now = Sessions.Routed();
				if (now == null || now.serverId !== server) return;
				const value = rpcOutput(res);
				if (sameReading(snapshot, server, value)) return;
				snapshot = { server, value };
				changed.Fire();
			})
			.catch(() => {
				// Keep the last good reading: a failed read says nothing about the level.
			})
			.finally(() => {
				if (reading === server) reading = undefined;
			});
	}

	// setInterval's cadence: armed before the read starts, so a slow read never moves the next tick.
	function armTick() {
		if (timer) timer.cancel();
		timer = task.delay(REFRESH_MS / 1000, () => {
			// The handle that is running must not be cancelled by its own re-arm: that ends the callback,
			// and the poll then dies after its first tick without an error.
			timer = undefined;
			armTick();
			refresh();
		});
	}

	// gui.tsx's createEffect on the routed session: one poller for the session on screen.
	function restart() {
		if (timer) timer.cancel();
		timer = undefined;
		const session = Sessions.Routed();
		if (session == null) {
			snapshot = undefined;
			// A panel over a figure that is no longer drawn cannot be reached: close it with the reading.
			if (Popover.IsOpen("coffee")) Popover.Close();
			changed.Fire();
			return;
		}
		// gui.tsx closed the panel when the figure under it went away, and another server has no reading.
		if (readingFor(session) === undefined && Popover.IsOpen("coffee")) Popover.Close();
		refresh();
		armTick();
	}

	// gui.tsx's choose() plus pick(): the panel is dismissed first, then the write, whose answer is the
	// state after it, so a click repaints without waiting for the poll.
	function pick(level) {
		const session = Sessions.Routed();
		if (session == null) return;
		const server = session.serverId;
		Popover.Close();
		Server.RpcAsync("coffee", "set", { level }, { timeout: RPC_TIMEOUT_S })
			.then((res) => {
				snapshot = { server, value: rpcOutput(res) };
				changed.Fire();
			})
			.catch((error) => {
				Toast.Show({
					title: "Coffee",
					description: error instanceof Error ? error.message : String(error),
					variant: "error",
				});
			});
	}

	// The cup in the session header (@gui.tsx HeaderCoffee): lit while `caffeinate` is up, the level
	// beside it, and the four levels in the panel.
	function renderFigure(value, compact, open) {
		const children = [
			// "coffee-cup" is our own icons/coffee-cup.svg: the glyph the terminal's badge draws too.
			ui.icon("coffee-cup", {
				key: "mark",
				size: 16,
				color: value.held ? "status-success" : open ? "text-base" : "text-faint",
				// .occ-ok keeps its own colour, so only a quiet cup takes the hover one.
				hoverGroupColor: value.held ? undefined : "text-base",
			}),
		];
		if (!compact) {
			children.push(
				ui.text(value.level, {
					key: "label",
					size: 13,
					weight: "regular",
					tracking: -0.04,
					noWrap: true,
					color: open ? "text-base" : "text-faint",
					hoverGroupColor: "text-base",
				})
			);
		}
		// The memo keys its own root, so the button, the popover's anchor, sits one level down.
		return ui.row({}, [
			ui.row(
				{
					key: "coffee-figure",
					role: "button",
					focusable: true,
					// The tooltip names the level, so it still reads when `compact` leaves only the cup.
					label: "Coffee: " + value.level,
					// The hint is wider than the panel and would show beside it, so an open panel has none.
					help: open ? undefined : "Coffee: " + value.level,
					h: 28,
					px: 6,
					gap: 5,
					align: "center",
					radius: 6,
					hoverGroup: true,
					hover: "surface-hover",
					press: "surface-press",
					hoverTransition: "instant",
					fill: open ? "surface-press" : undefined,
					onPress: () =>
						Popover.Toggle({
							id: "coffee",
							anchorKey: "coffee-figure",
							triggerKey: "coffee-figure",
							side: "bottom",
							align: "end",
							gap: 6,
						}),
				},
				children
			),
		]);
	}

	// One level of the panel (@gui.tsx's row): a tick in a 14-wide slot, the name, and the flags at the
	// far right, where a count that comes and goes never moves a target under the pointer.
	function renderRow(level, current) {
		const here = level === current;
		const children = [
			ui.box(
				{ key: "check", w: 14, center: true },
				here ? [ui.icon("coffee-check", { key: "tick", size: 14, color: "status-success" })] : []
			),
			ui.text(level, {
				key: "name",
				size: 13,
				weight: "semibold",
				tracking: -0.04,
				color: here ? "status-success" : "text-base",
			}),
			ui.spacer(),
			ui.text(flagsText(level), {
				key: "detail",
				size: 12,
				tracking: -0.04,
				color: "text-muted",
				pl: 12,
			}),
		];
		return ui.row(
			{
				key: "row-" + level,
				role: "button",
				focusable: true,
				label: level + " " + flagsText(level),
				px: 6,
				py: 4,
				gap: 6,
				radius: 4,
				align: "center",
				hover: "surface-hover",
				hoverTransition: "instant",
				onPress: () => pick(level),
			},
			children
		);
	}

	// The panel (@gui.tsx's HeaderMenu children): the four levels, then the count below them.
	function renderPanel(value) {
		const rows = LEVELS.map((level) => renderRow(level, value.level));
		if (value.running > 0) {
			rows.push(
				ui.text("tasks running: " + value.running, {
					key: "running",
					size: 12,
					tracking: -0.04,
					w: "full",
					px: 6,
					pt: 4,
					textAlign: "end",
					color: "text-muted",
				})
			);
		}
		// A popover has no frame: background, border, radius and shadow are the plugin's to draw.
		return ui.col({ key: "coffee-popover" }, [
			ui.col(
				{
					key: "coffee-card",
					minW: 169,
					px: 6,
					py: 6,
					radius: 8,
					fill: "surface-1",
					border: "border-weak",
					shadow: "floating",
				},
				rows
			),
		]);
	}

	ctx.AddSlot({
		id: "coffee",
		at: "session.header",
		// After the app's figures (10) and the budget's (11), before its actions (20): gui.tsx's order 13.
		order: 13,
		render: (view, props) => {
			const session = Sessions.Get(props.sessionId || "") || Sessions.Routed();
			// No reading for this session's server: nothing at all, since an empty cup would claim "off".
			const value = readingFor(session);
			if (!value) return undefined;
			const compact = props.compact === true;
			const open = Popover.IsOpen("coffee");
			const theme = Theme.Current();
			// Everything the figure draws is in the version: the reading, the width, the panel, the theme.
			const version = [
				changed.Version(),
				compact,
				open,
				theme.id,
				Theme.IsDark(),
				value.level,
				value.held,
				value.running,
			].join(":");
			return view.Memo("coffee", version, () => renderFigure(value, compact, open));
		},
	});

	ctx.AddPopover({
		id: "coffee",
		// Rune's title is the popover's heading and accessible name; gui.tsx passes only aria-label.
		title: "Coffee",
		render: (view) => {
			const session = Sessions.Routed();
			const value = readingFor(session);
			if (!value) return undefined;
			const theme = Theme.Current();
			const version = [
				changed.Version(),
				theme.id,
				Theme.IsDark(),
				value.level,
				value.held,
				value.running,
			].join(":");
			return view.Memo("coffee-block", version, () => renderPanel(value));
		},
	});

	Sessions.RoutedChanged.Connect(() => restart());

	ctx.Disposing.Connect(() => {
		if (timer) timer.cancel();
		timer = undefined;
	});

	restart();
});
