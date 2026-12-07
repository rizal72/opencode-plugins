// oc-git Rune half: a port of gui.tsx (Solid) to Rune's CommonJS.
// Names, strings, tones, rows and the label are kept as they are there; only the drawing changes.
const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");

// --- from gui.tsx: the poll's cadence ---
const REFRESH_MS = 3000;
// gui.tsx has no timeout of its own: the desktop client's RPC call ends on its own. Rune's does not, and
// a read that never settles would hold `reading` forever and leave the pill stale, so it gets a bound.
const RPC_TIMEOUT_S = 15;

module.exports = plugin.defineWindow((ctx) => {
	const Server = ctx.GetService("Server");
	const Sessions = ctx.GetService("Sessions");
	const Console = ctx.GetService("Console");

	// { server, directory, status }: what the last good read said, and where.
	let state;
	// The next tick, setInterval's rebuild.
	let timer;
	// The directory whose read is in flight: one guard per directory, so a stale completion cannot clear
	// the flag of the read that is actually current (gui.tsx's `reading`).
	let reading;
	// When that read began: a read that never settles must not stop the polling for good.
	let readingSince = 0;
	let pill;

	// The host re-calls `show` on Contribution.Refresh (api.md, ComposerPillSpec), and `show` must be
	// synchronous, so a state change is published here rather than by a signal.
	function redraw() {
		if (pill) pill.Refresh();
	}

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

	// setInterval's cadence: armed before the read starts, so a slow read never moves the next tick.
	function armTick() {
		if (timer) timer.cancel();
		timer = task.delay(REFRESH_MS / 1000, () => {
			// The handle that is running must not be cancelled by its own re-arm: that ends the callback.
			timer = undefined;
			armTick();
			refresh();
		});
	}

	function hide(directory) {
		// A late failure from the previous session must not wipe the fresh state of this one.
		const session = Sessions.Routed();
		if (session != null && session.directory !== directory) return;
		state = undefined;
		redraw();
	}

	function refresh() {
		const session = Sessions.Routed();
		const directory = session != null ? session.directory : undefined;
		// The session's own server, not the app's: the read must happen where the files are.
		const server = session != null ? session.serverId : undefined;
		if (!directory || !server) return;
		if (reading === directory && Date.now() - readingSince < RPC_TIMEOUT_S * 2000) return;
		// A server that is not live cannot answer: gui.tsx's client would reject, so the pill hides.
		if (!Server.IsLive()) {
			hide(directory);
			return;
		}

		reading = directory;
		readingSince = Date.now();
		Server.RpcAsync("git", "status", { directory }, { timeout: RPC_TIMEOUT_S })
			.then((res) => {
				// A slow answer for the directory left behind must not overwrite the one on screen.
				const now = Sessions.Routed();
				if (now == null || now.directory !== directory || now.serverId !== server) return;
				const status = rpcOutput(res);
				// A failed read hides the pill: a capsule has no room to say an error.
				state = status.ok ? { server, directory, status } : undefined;
				Console.Log("git: read ok, " + (status.ok ? status.branch : "not a repository"));
				redraw();
			})
			.catch((error) => {
				Console.Log("git: read failed: " + (error instanceof Error ? error.message : String(error)));
				hide(directory);
			})
			.finally(() => {
				if (reading === directory) reading = undefined;
			});
	}

	// gui.tsx's createEffect: one poller for the session on screen, restarted when it changes.
	function restart() {
		if (timer) timer.cancel();
		timer = undefined;
		const session = Sessions.Routed();
		if (session == null || !session.directory || !session.serverId) {
			state = undefined;
			redraw();
			return;
		}
		refresh();
		armTick();
	}

	const TONE_COLOR = { success: "status-success", warning: "status-warning", danger: "status-danger" };

	// gui.tsx's show(): nothing when the state belongs to another directory or another server.
	function viewFor(props) {
		const session = Sessions.Get(props.sessionId || "") || Sessions.Routed();
		if (session == null) return undefined;
		const current = state;
		if (!current || current.directory !== session.directory) return undefined;
		if (current.server !== session.serverId) return undefined;
		const status = current.status;
		const added = status.added ?? 0;
		const modified = status.modified ?? 0;
		const untracked = status.untracked ?? 0;
		// Nothing at all without an upstream: `ahead` is absent then, a different fact from zero.
		const upstream = status.ahead === undefined ? undefined : `↑${status.ahead} ↓${status.behind ?? 0}`;
		const arrows = [
			(status.ahead ?? 0) > 0 ? `↑${status.ahead}` : "",
			(status.behind ?? 0) > 0 ? `↓${status.behind}` : "",
		]
			.filter(Boolean)
			.join(" ");
		const branch = status.branch ?? "";
		// Never below one: those counts are absurd, but a negative slice would mangle the name instead.
		const room = Math.max(1, 20 - (arrows ? arrows.length + 1 : 0));
		const shown = branch.length > room ? branch.slice(0, room - 1) + "…" : branch;

		const sum = added + modified + untracked;
		const tone = (count) => (count > 0 ? "warning" : "success");
		const capsuleTone = sum > 0 || (status.behind ?? 0) > 0 ? "warning" : "success";

		return {
			icon: "branch",
			label: `${shown} +${added} ±${modified} ?${untracked}${arrows ? " " + arrows : ""}`,
			title: "Git status",
			tone: capsuleTone,
			rows: [
				{ id: "branch", label: branch, icon: "branch", tone: capsuleTone },
				...(upstream === undefined ? [] : [{ id: "upstream", label: upstream }]),
				{ id: "added", label: `+${added} added`, icon: "plus", tone: tone(added) },
				{ id: "modified", label: `±${modified} changed`, icon: "pencil-line", tone: tone(modified) },
				{ id: "untracked", label: `?${untracked} untracked`, icon: "open-file", tone: tone(untracked) },
			],
		};
	}

	pill = ctx.AddComposerPill({
		id: "git",
		order: 10,
		show: (props) => viewFor(props),
		// Rune opens a menu only for a pill with renderMenu; the rows are the ones gui.tsx lists.
		renderMenu(view, props) {
			const current = viewFor(props);
			if (current == null) return null;
			// The host draws the frame only: the heading gui.tsx's menu carries is ours to draw.
			const rows = [
				ui.text(current.title, { key: "git-title", size: 12, tracking: -0.04, color: "text-muted", px: 8, py: 6 }),
			];
			for (const row of current.rows) {
				const children = [];
				if (row.icon) {
					children.push(ui.icon(row.icon, { key: "icon", size: 14, color: TONE_COLOR[row.tone] || "icon-base" }));
				}
				children.push(ui.text(row.label, { key: "label", size: 13, tracking: -0.04, tabular: true, color: "text-muted" }));
				rows.push(ui.row({ key: "git-" + row.id, h: 28, px: 8, gap: 8, align: "center" }, children));
			}
			return ui.col({ key: "git-menu", w: "full", gap: 2 }, rows);
		},
	});

	Sessions.RoutedChanged.Connect(() => restart());

	ctx.Disposing.Connect(() => {
		if (timer) timer.cancel();
		timer = undefined;
	});

	restart();
});
