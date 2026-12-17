// oc-tps-meter Rune half: a port of gui.tsx (Solid + CSS) to Rune's CommonJS and ui.*.
// Names, thresholds, strings, geometry and refresh cadence are kept as they are there; only the drawing and
// the data access change. The record is docs/oc-tps-meter.md, section "The Rune half".
const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
// A Rune folder imports nothing outside itself: metrics.js is the port of ../metrics.ts, and
// ../metrics.rune.test.ts pins the two to the same answers. data.js reads the messages over HTTP.
const metrics = require("./metrics.js");
const data = require("./data.js");

// --- from gui.tsx: the cadences, the width, the drawing's height.
const REFRESH_MS = 2000;
const HEADER_REFRESH_MS = 5000;
const PANEL_WIDTH = 360;
const HEIGHT = 120;
// A read that never settles must not stop the polling for good (the request's own timeout is 20 s).
const READ_TIMEOUT_S = 20;
const GUARD_MS = READ_TIMEOUT_S * 2000;
// Rune says when the newest messages change (Session.messagesVersion), so a poll skips the read while
// nothing moved; this is the longest it will trust that.
const TRUST_MS = 30000;
const PAD = 12;
const STEP_PX = metrics.STEP_PX;
const BAR_PX = metrics.BAR_PX;
// The "no value" mark of gui.tsx, kept out of the source as a literal.
const DASH = "\u2014";

// --- formatting, from gui.tsx.
function ttftParts(value) {
	if (value === undefined) return undefined;
	return value < 1000 ? [String(Math.round(value)), " ms"] : [(value / 1000).toFixed(1), " s"];
}
function ttftText(value) {
	const pair = ttftParts(value);
	return pair ? pair[0] + pair[1] : DASH;
}
function age(ms) {
	return ms < 60000 ? Math.round(ms / 1000) + "s" : Math.round(ms / 60000) + "m";
}
function sameDay(a, b) {
	const x = new Date(a);
	const y = new Date(b);
	return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate();
}

module.exports = plugin.defineWindow((ctx) => {
	const Sessions = ctx.GetService("Sessions");
	const Server = ctx.GetService("Server");
	const Layout = ctx.GetService("Layout");
	const Theme = ctx.GetService("Theme");
	const I18n = ctx.GetService("I18n");
	const changed = ctx.CreateSignal();
	// Whole numbers wear the interface language's thousands separator (gui.tsx's toLocaleString, which the
	// Rune engine does not localise). Fractions keep toFixed, as there. Inside the setup because the service
	// belongs to this window.
	const num = (value) => I18n.Number(value);
	function speed(value) {
		return value >= 100 ? num(Math.round(value)) : value.toFixed(1);
	}
	function tpsText(value) {
		return value === undefined ? DASH : speed(value);
	}

	const store = data.createStore({
		request: (path) => Server.RequestAsync("GET", path, undefined, { timeout: READ_TIMEOUT_S }),
	});

	// Absolute local time, behind its date when asked.
	function clock(at, withDay) {
		return I18n.Date(at, withDay ? "monthDayTime" : "time");
	}

	// Everything the routed session shows, one object: a new session starts blank, so no figure of the
	// session before is ever drawn under this one's name.
	function fresh(key, sessionId) {
		return {
			key: key,
			// The server's own id: the key's own colons (a plugin server's key has one) cannot be cut apart.
			sessionId: sessionId,
			reading: undefined,
			failure: undefined,
			// A session on screen is being read, never "not routed".
			loading: key !== undefined,
			readAt: 0,
			version: undefined,
			busy: false,
			since: 0,
			seq: 0,
			hovered: undefined,
			scrollLeft: 0,
			// True while the window sits at the right end: written by the user's own scrolling only.
			follow: true,
			vw: PANEL_WIDTH - 2 * PAD,
			header: undefined,
			headerBusy: false,
			headerSince: 0,
			headerSeq: 0,
			headerVersion: undefined,
		};
	}
	let S = fresh(undefined, undefined);
	// The pending width check, see fitWidth().
	let widthTimer;
	// How long the width is watched after a showing: a first showing after launch can land before the side
	// region takes a width, and Rune offers no signal for when it does, so the width is read back instead.
	const WIDTH_TRIES = 15;
	const WIDTH_STEP_S = 0.1;

	function keyOf(session) {
		return session.serverId + ":" + session.id;
	}
	function panelState(sessionId) {
		return Layout.PanelState("tps", sessionId);
	}
	function panelVisible() {
		const session = Sessions.Routed();
		return session != null && panelState(session.id) === "visible";
	}
	function messageOf(error) {
		return error instanceof Error ? error.message : String(error);
	}

	// --- geometry: one bar per step, four pixels each, windowed by our own scroll offset.
	function stepsOf() {
		return S.reading ? S.reading.summary.steps : [];
	}
	function contentWidth() {
		return stepsOf().length * STEP_PX;
	}
	function maxScroll() {
		return Math.max(0, contentWidth() - S.vw);
	}
	function chartLeft() {
		return Math.max(0, S.vw - contentWidth());
	}
	// gui.tsx's settle(): follow the newest only when the window was already at the right end, and clamp an
	// offset the content no longer has.
	function settle() {
		const next = S.follow ? maxScroll() : Math.min(S.scrollLeft, maxScroll());
		// The bar the pointer was over is no longer where it pointed.
		if (next !== S.scrollLeft) S.hovered = undefined;
		S.scrollLeft = next;
	}

	// --- the panel's read: gui.tsx's read(), one at a time, only the latest may write.
	function readPanel(force) {
		const session = Sessions.Routed();
		if (session == null || !Server.IsLive()) return;
		const key = keyOf(session);
		if (S.key !== key) return;
		const now = Date.now();
		if (S.busy && now - S.since < GUARD_MS) return;
		// Whether a revert moves either version is not documented (Session has no revert field): the longest
		// wait before it shows is TRUST_MS.
		const version = session.messagesVersion + ":" + session.version;
		if (!force && S.reading && !S.failure && S.version === version && now - S.readAt < TRUST_MS) return;
		S.busy = true;
		S.since = now;
		S.seq += 1;
		const mine = S.seq;
		const state = S;
		if (!state.reading) {
			state.loading = true;
			changed.Fire();
		}
		store
			.read(session.id)
			.then((res) => {
				if (S !== state || mine !== state.seq) return;
				const same = state.reading && state.reading.summary === res.summary && !state.failure;
				state.reading = res;
				state.failure = undefined;
				state.version = version;
				state.readAt = Date.now();
				settle();
				if (!same) changed.Fire();
			})
			.catch((error) => {
				if (S !== state || mine !== state.seq) return;
				state.failure = { at: Date.now(), error: messageOf(error) };
				changed.Fire();
			})
			.finally(() => {
				if (S === state && mine === state.seq) {
					state.busy = false;
					if (state.loading) {
						state.loading = false;
						changed.Fire();
					}
				}
			});
	}

	// --- the header's read: the ten newest messages only, never the panel's walk.
	function readHeader(force) {
		const session = Sessions.Routed();
		if (session == null || !Server.IsLive()) return;
		const key = keyOf(session);
		if (S.key !== key) return;
		const now = Date.now();
		if (S.headerBusy && now - S.headerSince < GUARD_MS) return;
		const version = session.messagesVersion + ":" + session.version;
		if (!force && S.header && !S.header.failed && S.headerVersion === version && now - S.header.okAt < TRUST_MS) return;
		S.headerBusy = true;
		S.headerSince = now;
		S.headerSeq += 1;
		const mine = S.headerSeq;
		const state = S;
		store
			.header(session.id)
			.then((res) => {
				if (S !== state || mine !== state.headerSeq) return;
				const previous = state.header;
				// A page with no measured step is not a zero: the figure it already has stays.
				const step = res.step !== undefined ? res.step : previous ? previous.step : undefined;
				const next = { step: step, reverted: res.reverted, okAt: Date.now(), failed: false };
				state.header = next;
				state.headerVersion = version;
				const same =
					previous &&
					!previous.failed &&
					previous.reverted === next.reverted &&
					((previous.step && previous.step.id) || "") === ((step && step.id) || "") &&
					((previous.step && previous.step.tps) || 0) === ((step && step.tps) || 0);
				if (!same) changed.Fire();
			})
			.catch(() => {
				// The figure stays; its tooltip says how old it is.
				if (S !== state || mine !== state.headerSeq) return;
				if (state.header && !state.header.failed) {
					state.header = {
						step: state.header.step,
						reverted: state.header.reverted,
						okAt: state.header.okAt,
						failed: true,
					};
					changed.Fire();
				}
			})
			.finally(() => {
				if (S === state && mine === state.headerSeq) state.headerBusy = false;
			});
	}

	// setInterval's rebuild: the next tick is armed before the read starts, and the handle that is running
	// is cleared first, or its own re-arm would cancel it and end the callback.
	function loop(ms, fn) {
		let timer;
		function arm() {
			if (timer) timer.cancel();
			timer = task.delay(ms / 1000, () => {
				timer = undefined;
				arm();
				fn();
			});
		}
		arm();
		return () => {
			if (timer) timer.cancel();
			timer = undefined;
		};
	}
	const stopPanelLoop = loop(REFRESH_MS, () => {
		if (!panelVisible()) return;
		readPanel(false);
		// A failure's age moves with the clock.
		if (S.failure) changed.Fire();
	});
	const stopHeaderLoop = loop(HEADER_REFRESH_MS, () => {
		// Always: while the panel is open it answers for the header, but its first read may still be on the
		// way, and the figure must be current the moment the panel closes.
		readHeader(false);
		// The age in its hint moves with the clock.
		if (S.header && S.header.failed) changed.Fire();
	});

	function restart() {
		const session = Sessions.Routed();
		const key = session ? keyOf(session) : undefined;
		if (S.key === key) return;
		if (S.sessionId !== undefined) store.drop(S.sessionId);
		S = fresh(key, session ? session.id : undefined);
		changed.Fire();
		if (session) {
			readHeader(true);
			if (panelVisible()) readPanel(true);
		}
	}

	// gui.tsx applies the width once at mount. Here it is applied at once, then read back every 100 ms until it
	// holds for two reads in a row, so a call the region ignored (its first ever showing) is repeated, and a
	// drag made later is not fought.
	function fitWidth() {
		if (widthTimer) widthTimer.cancel();
		widthTimer = undefined;
		let tries = 0;
		let steady = 0;
		function step() {
			widthTimer = undefined;
			const session = Sessions.Routed();
			const state = session ? panelState(session.id) : "closed";
			// The tab left, or was closed: nothing to size.
			if (state === "closed" || state === "listed") return;
			if (state === "visible") {
				if (Math.abs(Layout.SideWidth() - PANEL_WIDTH) <= 1) {
					steady += 1;
					if (steady >= 2) return;
				} else {
					steady = 0;
					Layout.ResizeSide(PANEL_WIDTH);
				}
			}
			tries += 1;
			if (tries < WIDTH_TRIES) widthTimer = task.delay(WIDTH_STEP_S, step);
		}
		Layout.ResizeSide(PANEL_WIDTH);
		widthTimer = task.delay(WIDTH_STEP_S, step);
	}

	// gui.tsx's toggleOf(): show the panel at its width, or hide it and leave the tab in the strip.
	function toggle() {
		const session = Sessions.Routed();
		if (!session) return;
		if (panelState(session.id) === "visible") {
			Layout.HidePanel("tps");
			return;
		}
		Layout.OpenPanel("tps");
		fitWidth();
		readPanel(true);
	}

	// --- the step the panel's headline describes.
	function overIndex() {
		const steps = stepsOf();
		const index = S.hovered;
		return index !== undefined && index < steps.length ? index : undefined;
	}
	function lastStep() {
		return S.reading ? S.reading.summary.last : undefined;
	}
	function shownStep() {
		const index = overIndex();
		return index === undefined ? lastStep() : stepsOf()[index];
	}

	// --- the panel's drawing.
	const LABEL = Object.freeze({ size: 11, weight: "semibold", color: "text-faint", tracking: 0.6, tabular: true });
	const SMALL = Object.freeze({ size: 12, color: "text-faint", tabular: true });
	const FIGURE = Object.freeze({ weight: "semibold", color: "text-base" });

	function label(text, extra) {
		return ui.text(text.toUpperCase(), LABEL, extra || {});
	}
	function block(key, first, children) {
		const nodes = [];
		if (!first) nodes.push(ui.divider({ key: key + "-rule", color: "border-weak" }));
		nodes.push(ui.col({ key: key, w: "full", px: PAD, py: 14 }, children));
		return ui.col({ key: key + "-block", w: "full" }, nodes);
	}
	function note(key, text) {
		return ui.text(text, { key: key, size: 12, color: "text-faint", w: "full", pad: PAD });
	}
	// gui.tsx's Figures: the words stay faint, a figure is drawn bright.
	function figures(pieces) {
		return pieces.map((piece) => (typeof piece === "string" ? piece : { text: piece.figure, weight: "semibold", color: "text-base" }));
	}
	function countsPieces(summary, truncated) {
		const pieces = [
			num(summary.steps.length) + " steps · " + num(summary.measured) + " measured · median ",
			{ figure: tpsText(summary.median) },
			" t/s · peak ",
			{ figure: tpsText(summary.peak) },
			" t/s",
		];
		if (truncated) pieces.push(" · truncated");
		return pieces;
	}
	function dashes(prefix, y, width) {
		const nodes = [];
		for (let x = 0, k = 0; x < width; x += 6, k++) {
			nodes.push(ui.box({ key: prefix + k, pin: { left: x, top: y }, w: 3, h: 1, fill: "text-base", opacity: 0.3 }));
		}
		return nodes;
	}

	// The drawing: bars as boxes pinned in a clipped box, two dashed lines, and an image-less surface on top
	// that carries the pointer and the wheel. Only the bars in the window are built.
	function chartNode(summary) {
		const steps = summary.steps;
		const n = steps.length;
		const scale = summary.scale || 1;
		const vw = S.vw;
		const left = S.scrollLeft;
		const offset = chartLeft();
		const nodes = [];
		const first = Math.max(0, Math.floor((left - offset) / STEP_PX));
		const last = Math.min(n - 1, Math.ceil((left + vw - offset) / STEP_PX));
		const over = overIndex();
		for (let i = first; i <= last; i++) {
			const step = steps[i];
			const x = offset + i * STEP_PX - left;
			const hovered = i === over;
			if (step.tps === undefined) {
				// An unmeasured step: a 2 px mark at the baseline, so the slot says a step happened.
				nodes.push(ui.box({ key: "u" + i, pin: { left: x, bottom: 0 }, w: BAR_PX, h: 2, fill: "text-base", opacity: hovered ? 1 : 0.45 }));
				continue;
			}
			const slow = metrics.isSlow(step.ttft);
			const high = Math.min(HEIGHT, Math.max(1, (step.tps / scale) * HEIGHT));
			// Red when that step waited too long for its first token: the colour carries the wait.
			nodes.push(
				ui.box({
					key: "b" + i,
					pin: { left: x, bottom: 0 },
					w: BAR_PX,
					h: high,
					fill: slow ? "status-danger" : "text-base",
					opacity: slow ? (hovered ? 1 : 0.55) : hovered ? 1 : i === n - 1 ? 0.9 : 0.45,
				})
			);
			// Cut at the top: a bright cap says the bar goes on.
			if (step.tps > scale) nodes.push(ui.box({ key: "c" + i, pin: { left: x, top: 0 }, w: BAR_PX, h: 2, fill: "text-base" }));
		}
		if (summary.median !== undefined) {
			const y = Math.max(0, HEIGHT - (summary.median / scale) * HEIGHT);
			nodes.push.apply(nodes, dashes("m", y, vw));
		}
		// The top of the drawing, whatever the data does: the edge a cut bar is cut against.
		if (summary.scale) nodes.push.apply(nodes, dashes("t", 0, vw));
		nodes.push(
			ui.surface({
				key: "pointer",
				pin: { left: 0, top: 0, right: 0, bottom: 0 },
				onPointerMove: (event) => {
					const count = stepsOf().length;
					if (count === 0) return;
					const index = Math.max(0, Math.min(count - 1, Math.floor((event.x + S.scrollLeft - chartLeft()) / STEP_PX)));
					if (index !== S.hovered) {
						S.hovered = index;
						changed.Fire();
					}
				},
				onScroll: (event) => {
					const delta = (event.dx || 0) + (event.shift ? event.dy || 0 : 0);
					if (!delta) return;
					const next = Math.max(0, Math.min(maxScroll(), S.scrollLeft - delta));
					if (next === S.scrollLeft) return;
					S.scrollLeft = next;
					// Only a scroll the user made moves the latch (gui.tsx's followAfter).
					S.follow = metrics.atRightEnd(next, contentWidth(), S.vw);
					// The bar the pointer was over is no longer where it pointed.
					S.hovered = undefined;
					changed.Fire();
				},
			})
		);
		return ui.box(
			{
				key: "chart",
				w: "full",
				h: HEIGHT,
				clip: true,
				onHover: (event) => {
					if (event && event.entered === false && S.hovered !== undefined) {
						S.hovered = undefined;
						changed.Fire();
					}
				},
			},
			nodes
		);
	}

	function axisTexts(steps) {
		const range = metrics.visibleRange(steps.length, S.scrollLeft, S.vw);
		const start = steps[range.first] ? steps[range.first].created : undefined;
		const end = steps[range.last] ? steps[range.last].created : undefined;
		if (start === undefined || end === undefined) return ["", ""];
		const crosses = !sameDay(start, end);
		const today = Date.now();
		return [clock(start, crosses || !sameDay(start, today)), clock(end, crosses || !sameDay(end, today))];
	}
	function panText() {
		if (contentWidth() <= S.vw) return "";
		const right = metrics.atRightEnd(S.scrollLeft, contentWidth(), S.vw);
		if (S.scrollLeft <= 1) return "scroll →";
		return right ? "← scroll" : "← scroll →";
	}

	function headBlock(summary) {
		const step = shownStep();
		const over = overIndex();
		const text = over !== undefined && step ? clock(step.created, !sameDay(step.created, Date.now())) : "last measured";
		const parts = ttftParts(step ? step.ttft : undefined);
		const slow = metrics.isSlow(step ? step.ttft : undefined);
		const sub = [];
		if (step && step.model) {
			sub.push({ text: step.model, color: "text-base" });
			sub.push(" · ");
		}
		sub.push("TTFT ");
		sub.push({ text: parts ? parts[0] : DASH, weight: "semibold", color: slow ? "status-danger" : "text-base" });
		sub.push(parts ? parts[1] : "");
		return block("head", true, [
			label(text, { key: "head-label", mb: 6 }),
			ui.rich(
				[
					{ text: step && step.tps !== undefined ? speed(step.tps) : DASH, size: 28, weight: "bold" },
					{ text: " t/s", size: 14, weight: "regular", color: "text-muted" },
				],
				{ key: "head-figure", tabular: true }
			),
			// The wait always keeps its line, a dash when the step carries none.
			ui.rich(sub, { key: "head-sub", size: 12, color: "text-faint", mt: 2, truncate: true, noWrap: true }),
		]);
	}

	function chartBlock(summary) {
		const steps = summary.steps;
		const axis = axisTexts(steps);
		const modelRows = metrics.byModel(steps).map((row, i) =>
			ui.col({ key: "m" + i, w: "full", pt: i === 0 ? 0 : 6 }, [
				ui.text(row.model || DASH, { key: "mn", size: 12 }),
				ui.rich(
					figures([
						(row.steps === 1 ? "1 step" : num(row.steps) + " steps") + " · med ",
						{ figure: tpsText(row.median) },
						" t/s · peak ",
						{ figure: tpsText(row.peak) },
						" t/s",
					]),
					{ key: "mv", size: 12, color: "text-faint", tabular: true }
				),
			])
		);
		const nodes = [
			chartNode(summary),
			ui.row({ key: "axis", w: "full", mt: 4, align: "center" }, [
				ui.box({ key: "axis-l", grow: 1 }, [ui.text(axis[0], SMALL, { key: "al" })]),
				ui.text(panText(), { key: "axis-p", size: 10, color: "text-faint", tracking: 0.4, opacity: 0.8 }),
				ui.box({ key: "axis-r", grow: 1 }, [ui.text(axis[1], SMALL, { key: "ar", w: "full", textAlign: "end" })]),
			]),
			ui.rich(figures(countsPieces(summary, S.reading.truncated)), { key: "counts", size: 12, color: "text-faint", mt: 6, tabular: true }),
		];
		if (S.reading.revertLost) {
			nodes.push(
				ui.text("the revert point is older than the messages read: undone steps may be counted", {
					key: "lost",
					size: 12,
					color: "text-faint",
					mt: 4,
				})
			);
		}
		nodes.push(ui.col({ key: "models", w: "full", mt: 6 }, [label("by model", { key: "ml", mb: 6 })].concat(modelRows)));
		return block("chartb", false, nodes);
	}

	function totalRow(key, name, value) {
		return ui.row({ key: key, w: "full", gap: 12 }, [
			ui.text(name, { key: key + "-n", size: 12, color: "text-faint" }),
			ui.spacer(),
			ui.text(value, { key: key + "-v", size: 12, tabular: true }),
		]);
	}
	function totalsBlock(summary) {
		const t = summary.totals;
		const hit = t.cacheHit === undefined ? DASH : Math.round(t.cacheHit * 100) + "%";
		return block("totals", false, [
			label("totals", { key: "tl", mb: 6 }),
			totalRow("t1", "input", num(t.input)),
			totalRow("t2", "output", num(t.output)),
			totalRow("t3", "reasoning", num(t.reasoning)),
			totalRow("t4", "cache read", num(t.cacheRead)),
			totalRow("t5", "cache write", num(t.cacheWrite)),
			totalRow("t6", "cache hit", hit),
		]);
	}

	function renderPanel() {
		const children = [];
		const reading = S.reading;
		const failure = S.failure;
		if (reading && failure && failure.at > reading.readAt) {
			children.push(
				block("stale", true, [
					label("stale", { key: "sl", mb: 6 }),
					ui.text("read " + age(Date.now() - reading.readAt) + " ago, the last attempt failed: " + failure.error, {
						key: "st",
						size: 12,
						color: "text-faint",
					}),
				])
			);
		}
		if (!reading) {
			if (failure) children.push(note("fail", "The messages could not be read: " + failure.error));
			else children.push(note("wait", S.loading ? "reading this session's messages…" : "No session is routed."));
		} else if (reading.summary.steps.length === 0) {
			children.push(note("none", "No assistant step yet."));
		} else {
			children.push(headBlock(reading.summary), chartBlock(reading.summary), totalsBlock(reading.summary));
		}
		return ui.col({ key: "tps-panel", w: "full", h: "full", scrollY: true }, children);
	}

	ctx.AddPanel({
		id: "tps",
		title: "TPS",
		// "speed-test" is our own icons/speed-test.svg: the app's "window-analytics" does not exist here.
		icon: "speed-test",
		// The menu item below is the one launcher: the panel's own would list the plugin twice.
		launcher: false,
		width: PANEL_WIDTH,
		// Each time the tab is shown the width is the plugin's again (gui.tsx applies it at mount), once, so
		// a drag while it stays on screen is not fought.
		onFocus: () => {
			// Each time the tab is shown the width is the plugin's again (gui.tsx applies it at mount).
			fitWidth();
			readPanel(true);
		},
		render: (view, props) => {
			const width = Math.max(100, Math.floor((props.width || PANEL_WIDTH) - 2 * PAD));
			if (width !== S.vw) {
				S.vw = width;
				settle();
			}
			const theme = Theme.Current();
			const reading = S.reading;
			const version = [
				changed.Version(),
				width,
				theme.id,
				Theme.IsDark(),
				reading ? reading.readAt : 0,
				S.failure ? S.failure.at : 0,
			].join(":");
			return view.Memo("tps-panel", version, () => renderPanel());
		},
	});

	// --- the header: the speed of the last measured step, the panel it toggles.
	function headerFigure() {
		// The panel's own figure while it is open, with its deeper read and the revert cut.
		if (panelVisible() && S.reading) return { step: S.reading.summary.last, own: false, undone: false };
		const header = S.header;
		if (!header) return { step: undefined, own: true, undone: false };
		// A staged revert this page cannot locate: what is here may be work the panel has dropped.
		return { step: header.reverted ? undefined : header.step, own: true, undone: header.reverted };
	}

	function renderHeader(compact) {
		const shown = headerFigure();
		const step = shown.step;
		const figure = step && step.tps !== undefined ? speed(step.tps) : DASH;
		const slow = metrics.isSlow(step ? step.ttft : undefined);
		const parts = ttftParts(step ? step.ttft : undefined);
		const after = [];
		if (step && step.model) {
			// The model's own name, without the provider.
			const slash = step.model.indexOf("/");
			after.push(slash === -1 ? step.model : step.model.slice(slash + 1));
		}
		if (shown.undone) after.push("a revert is staged");
		const header = S.header;
		if (shown.own && header && header.failed) after.push("last read " + age(Date.now() - header.okAt));
		const hint = ["TPS: " + figure + " t/s", "TTFT: " + ttftText(step ? step.ttft : undefined)].concat(after).join(" · ");
		const help = ["TPS: " + figure + " t/s", "TTFT: " + ttftText(step ? step.ttft : undefined)].concat(after.length > 0 ? [after.join(" · ")] : []).join("\n");
		const tone = slow ? "status-danger" : undefined;

		const children = [ui.icon("speed-test", { key: "mark", size: 16, color: tone || "text-faint", hoverGroupColor: tone || "text-base" })];
		if (!compact) {
			// A slow step reddens the figure and the glyph, not the unit (gui.tsx's tpsh-slow).
			const ink = { size: 13, weight: "regular", tracking: -0.04, tabular: true, noWrap: true };
			children.push(
				ui.row({ key: "label", align: "center" }, [
					ui.text(figure, ink, { key: "figure", color: tone || ("text-faint"), hoverGroupColor: tone || "text-base" }),
					ui.text("t/s", ink, { key: "unit", ml: 4, color: "text-faint", hoverGroupColor: "text-base" }),
				])
			);
		}
		const button = ui.row(
			{
				key: "tps-figure",
				role: "button",
				focusable: true,
				label: hint,
				// The app's own hint, as the budget's and the coffee cup's: a rich ui.tooltip around the
				// button flickered out after the first hover. It cannot colour the slow TTFT red.
				help: help,
				helpSide: "bottom",
				h: 28,
				px: 6,
				gap: 5,
				align: "center",
				radius: 6,
				hoverGroup: true,
				hover: "surface-hover",
				press: "surface-press",
				hoverTransition: "instant",
				onPress: () => toggle(),
			},
			children
		);
		return ui.row({}, [button]);
	}

	ctx.AddSlot({
		id: "tps",
		at: "session.header",
		// After the budget's (11) and the coffee cup's (13) neighbours: gui.tsx's order 12.
		order: 12,
		render: (view, props) => {
			const session = Sessions.Routed();
			if (session == null) return undefined;
			const compact = props.compact === true;
			const shown = headerFigure();
			const theme = Theme.Current();
			const header = S.header;
			const version = [
				compact,
				panelVisible(),
				theme.id,
				Theme.IsDark(),
				shown.step ? shown.step.id + ":" + shown.step.tps + ":" + shown.step.ttft : "-",
				shown.undone,
				header ? header.failed : "",
				// An age in the hint moves with the clock, so it is part of what is drawn.
				header && header.failed ? Math.floor((Date.now() - header.okAt) / 5000) : "",
			].join(":");
			return view.Memo("tps-header", version, () => renderHeader(compact));
		},
	});

	ctx.AddCommand({
		id: "open",
		title: "TPS Meter",
		description: "Decode speed of every closed step in this session",
		keywords: "tps speed tokens decode throughput latency ttft",
		slash: { name: "tps" },
		requiresSession: true,
		run: () => toggle(),
	});

	ctx.AddMenuItem({
		menu: "session.panel",
		id: "tps",
		title: "TPS Meter",
		icon: "speed-test",
		description: "Decode speed of every closed step in this session",
		keybind: "tps.open",
		opened: (sessionId) => panelState(sessionId) !== "closed",
		run: () => toggle(),
	});

	Sessions.RoutedChanged.Connect(() => restart());
	ctx.Disposing.Connect(() => {
		if (widthTimer) widthTimer.cancel();
		widthTimer = undefined;
		stopPanelLoop();
		stopHeaderLoop();
	});

	restart();
});
