// oc-simulator Rune half: the panel around the live screen. The screen itself is a local page of the server
// half (page.ts), shown in an embed that lives only while the tab is on screen: closing it stops the video.
const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");

const POLL_MS = 2000;
// The server turns the device off some minutes after the last sign of an open tab.
const OPEN_MS = 60000;
const RPC_TIMEOUT_S = 30;
const PANEL_WIDTH = 420;
const DRIVER_HEIGHT = 32;
const PAD = 8;

module.exports = plugin.defineWindow((ctx) => {
	const Server = ctx.GetService("Server");
	const Sessions = ctx.GetService("Sessions");
	const Layout = ctx.GetService("Layout");
	const Embeds = ctx.GetService("Embeds");
	const Composer = ctx.GetService("Composer");
	const Toast = ctx.GetService("Toast");

	const changed = ctx.CreateSignal();
	let state;
	let failure;
	// What the last redraw showed.
	let drawn;
	let reading = false;
	// The sessions with a Simulator tab, shown or in a hidden panel, and when the server last heard of them.
	const tabs = new Set();
	let told = 0;
	// { id, udid, url }: the embed on screen and what it was opened for.
	let embed;
	let opening = false;
	let landscape = false;
	let disposed = false;

	function rpcOutput(res) {
		if (!res || res.ok !== true) throw new Error((res && (res.error || res.text)) || "HTTP " + ((res && res.status) || 0));
		const json = res.json;
		const output = json && json.output !== undefined ? json.output : json && json.data ? json.data.output : undefined;
		if (output === null || typeof output !== "object") throw new Error("empty answer");
		return output;
	}

	const call = (method, input) => Server.RpcAsync("simulator", method, input || {}, { timeout: RPC_TIMEOUT_S }).then(rpcOutput);
	const message = (error) => (error instanceof Error ? error.message : String(error));

	const visible = () => {
		const session = Sessions.Routed();
		return session != null && Layout.PanelState("main", session.id) === "visible";
	};
	const current = () => (state ? state.devices.find((device) => device.udid === state.current) : undefined);

	function closeEmbed() {
		if (!embed) return;
		Embeds.Close(embed.id);
		embed = undefined;
	}

	// The embed follows the device and the tab.
	async function fitEmbed() {
		const device = current();
		if (!visible() || !device || !device.booted || state.booting) return closeEmbed();
		if (embed && embed.udid === device.udid && embed.url === state.url) return;
		if (opening || !Embeds.Available()) return;
		closeEmbed();
		opening = true;
		const url = state.url;
		try {
			const id = await Embeds.CreateAsync({ url, title: "Simulator screen" });
			embed = { id, udid: device.udid, url };
			// The tab may have closed while the page was being made.
			if (disposed || !visible()) closeEmbed();
		} catch (error) {
			failure = message(error);
		} finally {
			opening = false;
		}
	}

	async function accept(promise) {
		try {
			state = await promise;
			failure = undefined;
			await fitEmbed();
		} catch (error) {
			failure = message(error);
		}
		// Only what moved is worth a redraw.
		const now = JSON.stringify([state, failure, embed && embed.id]);
		if (disposed || now === drawn) return;
		drawn = now;
		changed.Fire();
	}

	async function refresh() {
		for (const session of [Sessions.Routed(), ...Sessions.Open()])
			if (session && Layout.PanelState("main", session.id) !== "closed") tabs.add(session.id);
		if (!visible()) {
			closeEmbed();
			for (const id of tabs) if (Layout.PanelState("main", id) === "closed") tabs.delete(id);
			if (tabs.size && Date.now() - told > OPEN_MS && Server.IsLive()) {
				told = Date.now();
				call("snapshot").catch(() => {});
			}
			return;
		}
		if (reading || !Server.IsLive()) return;
		reading = true;
		await accept(call("snapshot"));
		reading = false;
	}

	const act = (method, input) => () => accept(call(method, input));

	async function screenshot() {
		try {
			const { problem } = await call("screenshot");
			if (problem) throw new Error(problem);
			// No plugin call attaches a picture to a message: the user's own paste does.
			Composer.Focus();
			Toast.Show({ title: "Screenshot copied", description: "Press ⌘V to add it to your message, or paste it anywhere." });
		} catch (error) {
			Toast.Show({ title: "Screenshot", description: message(error), variant: "error" });
		}
	}

	function rotate() {
		landscape = !landscape;
		accept(call("rotate", { orientation: landscape ? "landscape_right" : "portrait" }));
	}

	const button = (key, text, onPress, more) => ui.button(Object.assign({ key, text, size: "small", variant: "ghost", onPress }, more));

	function header(device) {
		const busy = !!state.booting;
		return ui.row({ key: "head", w: "full", px: PAD, py: 6, gap: 8, align: "center", justify: "between" }, [
			ui.select({
				key: "device",
				label: "Simulator",
				placeholder: "Choose a simulator",
				value: state.booting || state.current || undefined,
				options: state.devices.map((item) => ({ value: item.udid, label: item.name + (item.booted ? " (running)" : "") })),
				disabled: busy,
				onChange: (event) => accept(call("start", { udid: event.value })),
			}),
			device && device.booted
				? button("off", "Turn off", act("shutdown"))
				: button("on", busy ? "Starting" : "Turn on", device ? act("start", { udid: device.udid }) : undefined, { disabled: busy || !device }),
		]);
	}

	// Who is driving, and the one button that takes the device back.
	function driver() {
		if (!state.agent && !state.stopped) return null;
		const name = state.agent ? state.agent.charAt(0).toUpperCase() + state.agent.slice(1) : "";
		return ui.row({ key: "driver", w: "full", h: DRIVER_HEIGHT, px: PAD, gap: 8, align: "center", justify: "between" }, [
			ui.text(state.stopped ? "Agents are stopped" : name + " is using the simulator", { key: "who", size: 12, color: "text-muted" }),
			state.stopped
				? button("resume", "Let agents continue", act("agents", { stopped: false }))
				: button("stop", "Stop", act("agents", { stopped: true }), { variant: "danger" }),
		]);
	}

	const note = (text) =>
		ui.col({ key: "note", w: "full", grow: 1, align: "center", justify: "center", pad: 24 }, [
			ui.text(text, { key: "t", size: 13, color: "text-muted", textAlign: "center" }),
		]);

	function screen(device) {
		if (state.booting) return note("Starting the simulator. The first time can take a minute.");
		if (!device || !device.booted) return note("Choose a simulator and turn it on.");
		if (!Embeds.Available()) return note("This version of OpenCode cannot show the live screen.");
		if (!embed) return note("Connecting");
		return ui.embed({ key: "screen", embed: embed.id, w: "full", grow: 1, label: "Simulator screen" });
	}

	function draw() {
		const problem = failure || (state && state.problem);
		if (!state) return note(problem || "Looking for simulators");
		// Who is driving stays on top: Stop must be there even when the devices cannot be read.
		if (!state.devices.length) return ui.col({ w: "full", h: "full" }, [driver(), note(problem || "Looking for simulators")]);
		const device = current();
		const on = !!(device && device.booted && !state.booting);
		return ui.col({ w: "full", h: "full" }, [
			header(device),
			// Its place is kept while the screen is on: a row that comes and goes would move the screen under a click.
			driver() || (on ? ui.box({ key: "driver", w: "full", h: DRIVER_HEIGHT }) : null),
			problem ? ui.text(problem, { key: "failure", size: 12, color: "text-muted", px: PAD, py: 4 }) : null,
			screen(device),
			on
				? ui.row({ key: "foot", w: "full", px: PAD, py: 6, gap: 8, align: "center", justify: "center" }, [
						button("home", "Home", act("press", { button: "home" })),
						button("rotate", "Rotate", rotate),
						button("shot", "Copy screenshot", screenshot),
					])
				: null,
		]);
	}

	ctx.AddPanel({
		id: "main",
		title: "Simulator",
		description: "The iOS Simulator, for you and for the agents",
		width: PANEL_WIDTH,
		onFocus: () => {
			Layout.ResizeSide(PANEL_WIDTH);
			refresh();
		},
		onClose: closeEmbed,
		// Never memoised: the host hides an embed that a render did not hand it again, and the picture stops.
		render: () => {
			changed.Version();
			return draw();
		},
	});

	Server.OnEvent("rpc.simulator.panel").Connect((event) => {
		const { sessionID, open } = event.data || {};
		if (!sessionID) return;
		if (open) Layout.OpenPanel("main", { sessionId: sessionID });
		else Layout.ClosePanel("main", { sessionId: sessionID });
	});

	// The page finished loading, or failed: the host has something new to show.
	Embeds.Changed.Connect((id) => {
		if (embed && embed.id === id) changed.Fire();
	});

	const timer = setInterval(refresh, POLL_MS);
	ctx.Disposing.Connect(() => {
		disposed = true;
		clearInterval(timer);
		closeEmbed();
	});
});
