// oc-notify Rune half: a port of gui.tsx (Solid + CSS) to Rune's CommonJS and ui.*.
// The server half is untouched: get and set are already registered there. Names, strings, validation and the
// save order are kept as in gui.tsx; only the drawing changes. The record is docs/oc-notify.md.
const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");

// --- from rpc.ts. A Rune folder imports nothing outside itself, so the contract's two values live here too.
const MODES = ["always", "away", "off"];
const TOPIC = /^[-_A-Za-z0-9]{1,64}$/;
const LABELS = {
	always: "Every turn",
	away: "Only when I am away",
	off: "Never",
};

// gui.tsx's RPC_TIMEOUT_MS, here the request's own timeout.
const TIMEOUT_S = 15;

const NOTE_MINUTES =
	"macOS's own idle counter: a screen switched off by hand still counts as away. On another system this mode notifies every turn.";
const NOTE_TITLE = "The title is what says which session finished. It travels in clear through the relay.";
const NOTE_TOPIC =
	"In the ntfy app on the phone: Subscribe to topic, then paste this string. It works as a password, whoever knows it can read what arrives here, so if it leaks, change it and subscribe to the new one in the app.";

// Frozen styles are decoded once by the host; each node adds only its own key or handler after them.
const TITLE = Object.freeze({ size: 14, weight: "medium", wrap: true });
const NOTE = Object.freeze({ size: 13, lineHeight: 19, color: "text-weak", wrap: true });
const ROW = Object.freeze({ gap: 8, py: 14 });
const BUTTONS = Object.freeze({ gap: 8, wrap: true });
const SIDE = Object.freeze({ align: "center", justify: "between", gap: 16 });
const PAD = Object.freeze({ py: 14 });

function messageOf(error) {
	return error instanceof Error ? error.message : String(error);
}

module.exports = plugin.defineWindow((ctx) => {
	const Server = ctx.GetService("Server");
	const Servers = ctx.GetService("Servers");
	const changed = ctx.CreateSignal();
	// The host can keep a memoised drawing across a reload of the plugin, handlers included, and refuses the old
	// ones: without this a new load that draws the same thing gets a dead button.
	const born = Date.now();
	// gui.tsx holds these two typed values in signals. Rune's field is a host-owned Editor: its text, selection
	// and undo live in the host, but this page reads at setup, so unsaved typing is not carried across a reload.
	const minutesEditor = ctx.CreateEditor("5");
	const topicEditor = ctx.CreateEditor("");

	// The last Snapshot, and the pieces the rows need between replies.
	let state;
	let mode = "always";
	let includeTitle = false;
	let problem;
	let saving = false;
	// A reply that lands after a newer read or write must not repaint the page with older values.
	let generation = 0;
	// A read already in flight: a health tick must not supersede it and leave the page with neither values nor an error.
	let reading = false;

	// gui.tsx prefers the app's own server even when the window shows another one. Rune's RpcAsync defaults to
	// the window's active server, so name the target explicitly: local, or the first listed one.
	function serverOptions() {
	const listed = Servers.List();
	const chosen = listed.find((entry) => entry.key === "local") || listed.find((entry) => entry.isLocal) || listed[0];
	return { server: chosen ? chosen.key : undefined, timeout: TIMEOUT_S };
	}

	function failureOf(res) {
	const json = res && res.json;
	if (json && typeof json.message === "string" && json.message) return json.message;
	if (res && typeof res.error === "string" && res.error) return res.error;
	if (res && typeof res.text === "string" && res.text) return res.text.slice(0, 200);
	return "HTTP " + ((res && res.status) || 0);
	}

	function rpcOutput(res) {
	if (!res || res.ok !== true) throw new Error(failureOf(res));
	const json = res.json;
	const output = json && json.output !== undefined ? json.output : json && json.data ? json.data.output : undefined;
	if (output === null || typeof output !== "object") throw new Error("empty answer");
	return output;
	}

	function show(next) {
	state = next;
	mode = next.mode;
	minutesEditor.SetText(String(next.awayAfter));
	includeTitle = next.includeTitle === true;
	topicEditor.SetText(next.topic || "");
	problem = undefined;
	changed.Fire();
	}

	function fail(value) {
	problem = value;
	changed.Fire();
	}

	// The file's truth, through the server: no copy of its own.
	function read() {
	const gen = ++generation;
	reading = true;
	const done = () => { reading = false; };
	if (!Server.IsLive()) {
	done();
	// gui.tsx stops at no server and leaves the loader. A settings page must say why instead.
	fail("No server is available");
	return Promise.resolve();
	}
	return Server.RpcAsync("notify", "get", {}, serverOptions())
	.then((res) => {
	done();
	if (gen !== generation) return;
	show(rpcOutput(res));
	})
	.catch((error) => {
	done();
	if (gen !== generation) return;
	fail(messageOf(error));
	});
	}

	// A click that failed must not leave its mode or switch drawn as chosen: the file never took it.
	function restoreClick() {
	if (!state) return;
	mode = state.mode;
	includeTitle = state.includeTitle === true;
	}

	// gui.tsx's createKeyed re-reads on mount, so a hand edit or another window's save is picked up before a
	// click writes. Here setup runs once, so a click reads again and keeps the file's values for every field
	// that click did not touch.
	function save(kind) {
	const awayAfter = Number(minutesEditor.Text());
	const topic = topicEditor.Text();
	if (saving) return;
	if (!Number.isFinite(awayAfter) || awayAfter < 0) {
	restoreClick();
	fail("Minutes of no input: a number, zero or more");
	return;
	}
	const gen = ++generation;
	saving = true;
	changed.Fire();
	if (!Server.IsLive()) {
	saving = false;
	restoreClick();
	fail("No server is available");
	return;
	}
	const touched = {
	mode: kind === "mode",
	awayAfter: !!state && awayAfter !== state.awayAfter,
	includeTitle: kind === "title",
	topic: !!state && topic !== state.topic,
	};
	Server.RpcAsync("notify", "get", {}, serverOptions())
	.then((res) => {
	if (gen !== generation) return;
	const fresh = rpcOutput(res);
	Server.RpcAsync(
	"notify",
	"set",
	{
	mode: touched.mode ? mode : fresh.mode,
	awayAfter: touched.awayAfter ? awayAfter : fresh.awayAfter,
	includeTitle: touched.includeTitle ? includeTitle : fresh.includeTitle,
	topic: touched.topic ? topic : fresh.topic,
	},
	serverOptions(),
	)
	.then((answer) => {
	if (gen !== generation) return;
	show(rpcOutput(answer));
	})
	.catch((error) => {
	if (gen !== generation) return;
	saving = false;
	restoreClick();
	changed.Fire();
	// The file kept its value: read it back, so a refused write cannot leave a row claiming otherwise.
	// A click made during that read owns the screen: do not paint an old error over its result.
	const before = generation;
	const message = messageOf(error);
	read().then(() => {
	if (generation === before + 1) fail(message);
	});
	})
	.finally(() => {
	if (gen !== generation) return;
	saving = false;
	changed.Fire();
	});
	})
	.catch((error) => {
	if (gen !== generation) return;
	saving = false;
	restoreClick();
	changed.Fire();
	fail(messageOf(error));
	});
	}

	// The two typed fields save on Enter or on the button; a switch and a choice save on the click.
	function dirty() {
	return !!state && (Number(minutesEditor.Text()) !== state.awayAfter || topicEditor.Text() !== state.topic);
	}

	// A new server, or a failed first read: try again. A health tick with nothing loaded is also a reason,
	// but once there is a reading the count alone must not overwrite text being typed.
	let serverCount = Servers.List().length;
	read();
	Servers.Changed.Connect(() => {
		const count = Servers.List().length;
		if (count !== serverCount) {
			serverCount = count;
			if (!saving && !reading) read();
		} else if (!state && !saving && !reading) {
			read();
		}
	});
	ctx.FocusChanged.Connect((gained) => {
		if (gained && !state && !saving && !reading) read();
	});

	ctx.AddSettingsPage({
		id: "notify",
		icon: "cloud-upload",
		title: "Push notification",
		entries: [{ id: "notify", title: "Push notification", description: "A notification on the phone when a turn ends" }],
		render: (view) => {
			const version = [born, changed.Version(), minutesEditor.Version(), topicEditor.Version()].join(":");
			return view.Memo("notify-page", version, () => {
				const nodes = [];
				if (!state) {
					nodes.push(ui.col(PAD, { key: "loading", w: "full" }, [ui.loader({ key: "loader" })]));
				} else {
					const buttons = MODES.map((entry) =>
						ui.button({
							key: "mode-" + entry,
							text: LABELS[entry],
							variant: mode === entry ? "contrast" : "neutral",
							disabled: saving,
							onPress: () => {
								mode = entry;
								changed.Fire();
								save("mode");
							},
						}),
					);
					const rows = [
						ui.col(ROW, { key: "row-mode", w: "full" }, [
							ui.text("When to notify", TITLE, { key: "title-mode" }),
							ui.row(BUTTONS, { key: "modes" }, buttons),
						]),
						ui.divider({ key: "rule-mode", color: "border-weak" }),
						ui.col(ROW, { key: "row-minutes", w: "full" }, [
							ui.text("Minutes of no keyboard or mouse input that count as away", TITLE, { key: "title-minutes" }),
							ui.field({
								key: "minutes",
								label: "Minutes away",
								editor: minutesEditor,
								disabled: saving || mode !== "away",
								onSubmit: () => save("fields"),
							}),
							ui.text(NOTE_MINUTES, NOTE, { key: "note-minutes" }),
						]),
						ui.divider({ key: "rule-minutes", color: "border-weak" }),
						ui.col(ROW, { key: "row-title", w: "full" }, [
							ui.row(SIDE, { key: "title-line" }, [
								ui.text("Send the session's title", TITLE, { key: "title-switch" }),
								ui.switch({
									key: "switch",
									label: "Send the session's title",
									checked: includeTitle,
									disabled: saving,
									onChange: (event) => {
										includeTitle = event.checked === true;
										changed.Fire();
										save("title");
									},
								}),
							]),
							ui.text(NOTE_TITLE, NOTE, { key: "note-title" }),
						]),
						ui.divider({ key: "rule-title", color: "border-weak" }),
						ui.col(ROW, { key: "row-topic", w: "full" }, [
							ui.text("Topic on ntfy.sh", TITLE, { key: "title-topic" }),
							ui.field({
								key: "topic",
								label: "ntfy topic",
								editor: topicEditor,
								invalid: !TOPIC.test(topicEditor.Text()),
								disabled: saving,
								onSubmit: () => save("fields"),
							}),
							ui.text(NOTE_TOPIC, NOTE, { key: "note-topic" }),
						]),
					];
					nodes.push(ui.col({ key: "rows" }, rows));
					if (dirty()) {
						nodes.push(
							ui.col(ROW, { key: "save-row", w: "full" }, [
								ui.button({
									key: "save",
									text: "Save",
									variant: "contrast",
									loading: saving,
									onPress: () => save("fields"),
								}),
							]),
						);
					}
					if (state.broken) {
						nodes.push(
							ui.col(ROW, { key: "broken", w: "full" }, [
								ui.text("The file on disk does not parse: these are the last settings that did.", NOTE, { key: "note-broken" }),
							]),
						);
					}
				}
				// Outside the loaded branch on purpose: the first read can fail, and that error is the one the
				// page must show instead of a loader that never stops.
				if (problem) nodes.push(ui.col(PAD, { key: "problem", w: "full" }, [ui.text(problem, NOTE, { key: "note-problem" })]));
				return ui.col({ key: "notify-page", w: "full" }, nodes);
			});
		},
	});
});
