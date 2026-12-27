// oc-git Rune half: a port of gui.tsx (Solid) to Rune's CommonJS.
// Names, strings, tones, rows and the label are kept as they are there; only the drawing changes.
const plugin = require("@opencode/plugin");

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
	// The poll's interval id.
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
		if (timer) clearInterval(timer);
		timer = undefined;
		const session = Sessions.Routed();
		if (session == null || !session.directory || !session.serverId) {
			state = undefined;
			redraw();
			return;
		}
		refresh();
		timer = setInterval(() => refresh(), REFRESH_MS);
	}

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
	});

	Sessions.RoutedChanged.Connect(() => restart());

	ctx.Disposing.Connect(() => {
		if (timer) clearInterval(timer);
		timer = undefined;
	});

	restart();
});
