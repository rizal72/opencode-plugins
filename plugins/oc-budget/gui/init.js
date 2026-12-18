// oc-budget Rune half: a port of gui.tsx (Solid + CSS) to Rune's CommonJS and ui.*.
// Each block names the file it came from; functions, thresholds and strings are kept as they are there.
// The only rewording is the drawing: Rune has no CSS, so sizes, gaps and colours become ui.* props.
const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");

// --- from budget.ts: the two facts both halves must agree on ---
const GO_WARN_PERCENT = 90;
const DS_WARN_USD = 2;
const OR_WARN_USD = 5;
const ZEN_WARN_USD = 5;

const WALLET_NAME = {
	ds: { short: "DS", long: "DeepSeek" },
	or: { short: "OR", long: "OpenRouter" },
	zen: { short: "OC", long: "OpenCode" },
};

function payingWallet(model) {
	const provider = model?.providerID ?? "";
	if (provider === "deepseek") return "ds";
	if (provider === "openrouter") return "or";
	if (provider === "opencode" || provider === "opencode-zen") return "zen";
	if (provider === "opencode-go") return "go";
	if (provider === "claude-agent") return "cl";
	return "none";
}

function claudeFor(snapshot, model) {
	const own = model?.providerID === "claude-agent" && model.modelID ? snapshot?.cx?.[model.modelID] : undefined;
	return own ?? snapshot?.cl;
}

function connected(snapshot) {
	return !!(snapshot?.go || snapshot?.zen || snapshot?.ds || snapshot?.or || snapshot?.cl || snapshot?.cx);
}

function ageText(ms) {
	const minutes = Math.floor(ms / 60_000);
	if (minutes < 60) return minutes + "m";
	return Math.floor(minutes / 60) + "h " + (minutes % 60) + "m";
}

function windowPercent(window) {
	if (typeof window?.percent !== "number") return null;
	return window.status === "rate-limited" ? 100 : window.percent;
}

const WINDOW_ORDER = ["rolling", "weekly", "monthly"];

const WINDOW_LABEL = { rolling: "5h", weekly: "wk", monthly: "mo" };

function bindingWindow(go) {
	let best = null;
	for (const key of WINDOW_ORDER) {
		const percent = windowPercent(go?.[key]);
		if (percent === null) continue;
		if (!best || percent >= best.percent) best = { key, percent };
	}
	return best;
}

function countdown(iso) {
	if (!iso) return "";
	const target = Date.parse(iso);
	if (!Number.isFinite(target)) return "";
	const ms = target - Date.now();
	if (ms <= 0) return "now";
	const minutes = Math.floor(ms / 60_000);
	if (minutes < 60) return minutes + "m";
	const hours = Math.floor(minutes / 60);
	if (hours < 48) return hours + "h " + (minutes % 60) + "m";
	return Math.floor(hours / 24) + "d " + (hours % 24) + "h";
}

// --- from peak.ts: DeepSeek's two tariffs ---
const SIMULATE = undefined;
const WINDOWS = [
	[1, 4],
	[6, 10],
];
const clock = () => SIMULATE ?? Date.now();

function isPeak(now = Date.now()) {
	const date = new Date(now);
	const day = date.getUTCDay();
	if (day === 0 || day === 6) return false;
	const hour = date.getUTCHours() + date.getUTCMinutes() / 60;
	return WINDOWS.some(([from, to]) => hour >= from && hour < to);
}

function doubles(model, wallet, now = Date.now()) {
	if (!isPeak(now)) return false;
	const provider = model?.providerID ?? "";
	if (provider === "deepseek") return true;
	if (provider === "opencode-go" && wallet === "go") return /^deepseek/.test(model?.modelID ?? "");
	return false;
}

// --- from gui.tsx: the figure in the session header, beside the app's own context ring and cost ---
const PEAK_MARK = "\u2197";
const REFRESH_MS = 5 * 60 * 1000;
const PROVIDER_SWITCH_MS = 5_000;
const RETRY_MS = 30_000;
// A cold start: the server is not answering yet, so ask often and show no error for this long.
const WARMUP_MS = 30_000;
const WARMUP_RETRY_MS = 2_000;
const STALE_MS = 2 * REFRESH_MS;
const RPC_TIMEOUT_S = 15;

// The CSS's three alert classes (ocb-ok/ocb-warn/ocb-bad) on Rune's tokens.
const TONE_COLOR = { success: "status-success", warning: "status-warning", danger: "status-danger" };
const colorOf = (tone) => (tone ? TONE_COLOR[tone] : undefined);

const usd = (value) =>
	typeof value === "number" && Number.isFinite(value) ? "$" + value.toFixed(2) : "\u2014";

const percent = (value) => (value === null ? "\u2014" : Math.round(value) + "%");

const fill = (value) => Math.max(0, Math.min(100, value ?? 0));

function tone(value, warn, empty) {
	if (value === null) return undefined;
	if (value <= empty) return "danger";
	return value <= warn ? "warning" : "success";
}

function windowTone(value) {
	if (value === null) return undefined;
	if (value >= 100) return "danger";
	return value >= GO_WARN_PERCENT ? "warning" : "success";
}

function blockText(content, props) {
	return ui.text(content, { size: 13, tracking: -0.04, tabular: true, ...props });
}

module.exports = plugin.defineWindow((ctx) => {
	const Server = ctx.GetService("Server");
	const Sessions = ctx.GetService("Sessions");
	const Composer = ctx.GetService("Composer");
	const Theme = ctx.GetService("Theme");
	const Console = ctx.GetService("Console");
	const Popover = ctx.GetService("Popover");
	const changed = ctx.CreateSignal();

	let snapshot;
	let failure;
	// One read per server, on that server's own client, as createEffect did.
	let reading;
	// When that read began: a read that never settles must not hold the guard for good.
	let readingSince = 0;
	// The tick (setInterval's cadence) and the retry (setTimeout's), one live delay each.
	let nextRead;
	let retryRead;
	let watcher;
	let lastProvider;
	let lastModel;
	let refreshNow;
	let warmUntil = 0;

	const routed = () => Sessions.Routed();
	const currentServer = () => {
		const session = routed();
		return session ? session.serverId : undefined;
	};

	// gui.tsx read screen.composer.model(); Composer.Model() is its Rune name. A panel or a narrow view may
	// have no composer, so the session's own model stands in.
	function modelFor(session) {
		const model = Composer.Model();
		if (model && model.providerId) return { providerID: model.providerId, modelID: model.modelId };
		// Model() is null when the chosen model left the catalog: that is a state, not a reason to guess.
		if (Composer.Active()) return undefined;
		return { providerID: session.providerId, modelID: session.modelId };
	}

	function rpcOutput(res) {
		if (!res || res.ok !== true) {
			throw new Error((res && res.error) || "HTTP " + ((res && res.status) || 0));
		}
		const json = res.json;
		const output = json && json.output !== undefined ? json.output : json && json.data ? json.data.output : undefined;
		if (output === null || typeof output !== "object") throw new Error("empty answer");
		return output;
	}

	// setInterval's cadence: armed before the read starts, so a slow or forced read never moves the next tick.
	function armTick() {
		if (nextRead) nextRead.cancel();
		nextRead = task.delay(REFRESH_MS / 1000, () => {
			// The handle that is running must not be cancelled by its own re-arm: that ends the callback.
			nextRead = undefined;
			armTick();
			refresh(false);
		});
	}

	// gui.tsx's retry: a failed read asks again in half a minute, before the tick.
	function armRetry(ms) {
		if (retryRead) retryRead.cancel();
		retryRead = task.delay(ms / 1000, () => {
			retryRead = undefined;
			refresh(false);
		});
	}

	// Rune only: with no reading from this server yet, a failure inside the warm-up is the server starting.
	function failed(server, message) {
		const warming = Date.now() < warmUntil && !(snapshot && snapshot.server === server);
		failure = warming ? undefined : message;
		armRetry(warming ? WARMUP_RETRY_MS : RETRY_MS);
		changed.Fire();
	}

	function refresh(force) {
		const server = currentServer();
		if (!server) return;
		// The Electron half's guard: a read already asking this server is not asked twice.
		if (reading === server && Date.now() - readingSince < RPC_TIMEOUT_S * 2000) return;
		if (!Server.IsLive()) {
			Console.Log("budget: server not live");
			failed(server, "server not live");
			return;
		}
		reading = server;
		readingSince = Date.now();
		Server.RpcAsync("budget", "snapshot", force ? { force: true } : {}, { timeout: RPC_TIMEOUT_S })
			.then((res) => {
				// A slow answer from the server polled before must not overwrite this one.
				if (currentServer() !== server) return;
				snapshot = { server, value: rpcOutput(res) };
				Console.Log("budget: read ok, at " + snapshot.value.at);
				failure = undefined;
				if (retryRead) retryRead.cancel();
				retryRead = undefined;
				changed.Fire();
			})
			.catch((error) => {
				// Keep the last good reading and retry sooner.
				if (currentServer() !== server) return;
				const message = error instanceof Error ? error.message : String(error);
				Console.Log("budget: read failed: " + message);
				failed(server, message);
			})
			.finally(() => {
				if (reading === server) reading = undefined;
			});
	}

	function restart() {
		if (nextRead) nextRead.cancel();
		if (retryRead) retryRead.cancel();
		nextRead = undefined;
		retryRead = undefined;
		refreshNow = undefined;
		failure = undefined;
		warmUntil = Date.now() + WARMUP_MS;
		if (!currentServer()) {
			snapshot = undefined;
			changed.Fire();
			return;
		}
		refreshNow = () => refresh(true);
		changed.Fire();
		refresh(false);
		armTick();
	}

	// gui.tsx's createKeyed on the provider: a switch forces a read only on a reading older than five seconds.
	function providerKey() {
		const session = routed();
		return session ? modelFor(session)?.providerID ?? "none" : "none";
	}

	function providerMoved() {
		const next = providerKey();
		const session0 = routed();
		const modelNow = session0 ? modelFor(session0)?.modelID : undefined;
		if (modelNow !== lastModel) {
			lastModel = modelNow;
			changed.Fire();
		}
		if (next === lastProvider) return;
		lastProvider = next;
		// The label follows the provider, so redraw now rather than at the next read.
		changed.Fire();
		const session = routed();
		const age = session ? figuresFor(session).age : 0;
		if (age > PROVIDER_SWITCH_MS && refreshNow) refreshNow();
	}

	// Everything the figure and its block say, computed once — gui.tsx's view().
	function figuresFor(session) {
		const current = snapshot;
		const error = failure;
		const model = modelFor(session);
		const now = clock();
		const atPeak = isPeak(now);

		if (!current || current.server !== session.serverId) {
			return {
				ready: false,
				empty: false,
				error,
				wallet: "none",
				stale: false,
				age: 0,
				atPeak,
				marked: false,
			};
		}

		const value = current.value;
		const wallet = payingWallet(model);
		const go = value.go;
		const rolling = windowPercent(go?.rolling);
		const weekly = windowPercent(go?.weekly);
		const monthly = windowPercent(go?.monthly);
		const cl = claudeFor(value, model);
		const clRolling = windowPercent(cl?.rolling);
		const clWeekly = windowPercent(cl?.weekly);
		const zen = value.zen?.available ?? value.zen?.balance;
		const age = Date.now() - value.at;

		const label =
			wallet === "go"
				? go
					? "GO \u00b7 " + percent(monthly)
					: undefined
				: wallet === "cl"
					? cl
						? "CL \u00b7 " + percent(clWeekly)
						: undefined
					: wallet === "zen"
						? value.zen
							? WALLET_NAME.zen.short + " \u00b7 " + usd(zen)
							: undefined
						: wallet === "ds"
							? value.ds
								? WALLET_NAME.ds.short + " \u00b7 " + usd(value.ds.balance)
								: undefined
							: wallet === "or"
								? value.or
									? WALLET_NAME.or.short + " \u00b7 " + usd(value.or.balance)
									: undefined
								: undefined;

		// The colour follows the nearest wall, the number stays the month. No reading is not "healthy".
		const binding = bindingWindow(go);
		const clBinding = bindingWindow(cl);
		const goTone = windowTone(binding?.percent ?? null);
		const walletTone =
			wallet === "go"
				? goTone
				: wallet === "cl"
					? windowTone(clBinding?.percent ?? null)
					: wallet === "zen"
						? tone(zen ?? null, ZEN_WARN_USD, 0)
						: wallet === "ds"
							? tone(value.ds?.balance ?? null, DS_WARN_USD, 0)
							: tone(value.or?.balance ?? null, OR_WARN_USD, 0);

		const goAlarm =
			binding && binding.key !== "monthly" && binding.percent >= GO_WARN_PERCENT
				? {
						label: WINDOW_LABEL[binding.key],
						percent: binding.percent,
						reset: countdown(go?.[binding.key]?.resetsAt),
					}
				: undefined;
		const clAlarm =
			clBinding && clBinding.key !== "weekly" && clBinding.percent >= GO_WARN_PERCENT
				? {
						label: WINDOW_LABEL[clBinding.key],
						percent: clBinding.percent,
						reset: countdown(clBinding.key === "rolling" ? cl?.rolling?.resetsAt : cl?.weekly?.resetsAt),
					}
				: undefined;
		const alarm = wallet === "cl" ? clAlarm : goAlarm;

		return {
			ready: true,
			empty: !connected(value),
			error,
			label,
			walletTone,
			wallet,
			stale: age > STALE_MS,
			age,
			atPeak,
			marked: doubles(model, wallet, now),
			alarm,
			go: go
				? {
						rolling,
						weekly,
						monthly,
						binding: binding?.percent ?? null,
						resets: {
							rolling: countdown(go.rolling?.resetsAt) || (go.rolling ? "now" : ""),
							weekly: countdown(go.weekly?.resetsAt) || (go.weekly ? "now" : ""),
							monthly: countdown(go.monthly?.resetsAt) || (go.monthly ? "now" : ""),
						},
						error: go.error,
					}
				: undefined,
			cl: cl
				? {
						rolling: clRolling,
						weekly: clWeekly,
						binding: clBinding?.percent ?? null,
						resets: {
							rolling: countdown(cl.rolling?.resetsAt),
							weekly: countdown(cl.weekly?.resetsAt),
						},
						error: cl.error,
					}
				: undefined,
			ds: value.ds && {
				figure: value.ds.balance,
				tone: tone(value.ds.balance ?? null, DS_WARN_USD, 0),
				note: value.ds.error,
			},
			or: value.or && {
				figure: value.or.balance,
				tone: tone(value.or.balance ?? null, OR_WARN_USD, 0),
				note: value.or.error,
			},
			zen: value.zen && { figure: zen, tone: tone(zen ?? null, ZEN_WARN_USD, 0), note: value.zen.error },
		};
	}

	// gui.tsx's shown(): which figure draws, and what it says.
	function shownState(f) {
		if (f.ready && f.label) {
			const ring =
				f.wallet === "go" && f.go ? f.go.monthly : f.wallet === "cl" && f.cl ? f.cl.weekly : undefined;
			const mark = ring !== undefined ? "ring" : "card";
			const shownTone = f.stale ? "warning" : f.walletTone;
			return { text: f.stale ? "~" + f.label : f.label, tone: shownTone, mark, ring };
		}
		if (f.error) return { text: f.stale ? "~budget" : "budget", tone: "danger", mark: "error" };
		if (f.ready && !f.label) return { text: f.stale ? "~budget" : "budget", tone: undefined, mark: "card" };
		return undefined;
	}

	// gui.tsx's seat() and hint().
	function seat(f) {
		return (
			f.error ??
			(f.empty
				? "Budget \u00b7 no provider connected"
				: !f.label
					? "Budget \u00b7 no wallet pays this model"
					: f.stale
						? "Budget \u00b7 last read " + ageText(f.age) + " ago"
						: f.alarm
							? "Budget \u00b7 " +
								f.alarm.label +
								" " +
								Math.round(f.alarm.percent) +
								"%" +
								(f.alarm.reset ? " \u00b7 reset " + f.alarm.reset : "")
							: "Budget \u2014 what pays, and every wallet")
		);
	}

	function hint(f) {
		return f.label
			? "Budget: " +
					f.label +
					(f.stale
						? " \u00b7 last read " + ageText(f.age) + " ago"
						: f.alarm
							? " \u00b7 " +
								f.alarm.label +
								" " +
								Math.round(f.alarm.percent) +
								"%" +
								(f.alarm.reset ? " \u00b7 reset " + f.alarm.reset : "")
							: "")
			: seat(f);
	}

	// The figure: the mark carries the colour, the click opens the block (@gui.tsx HeaderBudget).
	function renderFigure(f, shown, compact, open) {
		const color = colorOf(shown.tone);
		const children = [];
		if (shown.mark === "ring") {
			// The app's ring at the app's geometry: 16 px, a 2 px stroke (.ocb-mark, RING_STROKE).
			children.push(
				ui.progressCircle({
					key: "ring",
					appearance: "compact",
					size: 16,
					strokeWidth: 2,
					percentage: fill(shown.ring),
					progress: color || "text-faint",
				})
			);
		} else {
			children.push(
				// "budget-card" is our own icons/budget-card.svg, the card drawn before the app's set had one.
				ui.icon(shown.mark === "error" ? "circle-exclamation" : "budget-card", {
					key: "mark",
					size: 16,
					color: shown.mark === "error" ? color || "status-danger" : color || "text-faint",
				})
			);
		}
		if (!compact) {
			children.push(
				ui.text(shown.text, {
					key: "label",
					size: 13,
					weight: "regular",
					tracking: -0.04,
					tabular: true,
					noWrap: true,
					color: open ? "text-base" : "text-faint",
					// .ocb-head:hover colour, in the host's own hover group.
					hoverGroupColor: "text-base",
				})
			);
		}
		if (f.marked) {
			children.push(ui.text(PEAK_MARK, { key: "peak", size: 13, tracking: -0.04, tabular: true, color: "status-danger" }));
		}
		// The memo keys its root, so the button's own key (the popover's anchor) sits a level down.
		return ui.row({}, [
			ui.row(
				{
					key: "budget-figure",
					role: "button",
					focusable: true,
					label: shown.text,
					help: hint(f),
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
					onPress: () => {
						const wasOpen = Popover.IsOpen("budget");
						Popover.Toggle({
							id: "budget",
							anchorKey: "budget-figure",
							triggerKey: "budget-figure",
							side: "bottom",
							align: "end",
							gap: 6,
						});
						// gui.tsx's change(true): opening forces a read, past the server's cache.
						if (!wasOpen && refreshNow) refreshNow();
					},
				},
				children
			),
		]);
	}

	// One window: label, bar and percent on a row, the countdown under it (@gui.tsx WindowBar).
	function windowBar(label, pct, reset, mt) {
		const color = colorOf(windowTone(pct));
		const row = ui.row({ key: "line", w: "full", gap: 4, align: "center" }, [
			ui.text(label, {
				key: "label",
				size: 13,
				lineHeight: 13,
				tracking: -0.04,
				tabular: true,
				color: "text-muted",
				minW: 19.5,
			}),
			// .ocb-bar: height 6, radius 3, min-width 90, the track's fill behind the arc's width.
			ui.box(
				{ key: "bar", grow: 1, minW: 90, h: 6, radius: 3, clip: true, fill: "surface-3" },
				[ui.box({ key: "fill", w: `${fill(pct)}%`, h: 6, radius: 3, fill: color || "text-base" })]
			),
			ui.text(percent(pct), {
				key: "pct",
				size: 13,
				lineHeight: 13,
				tracking: -0.04,
				tabular: true,
				minW: 33.8,
				textAlign: "end",
				color,
			}),
		]);
		const children = [row];
		if (reset) {
			children.push(
				ui.text(reset + " \u21bb", {
					key: "reset",
					size: 11,
					tracking: -0.04,
					tabular: true,
					w: "full",
					mr: 37.8,
					mt: 2,
					textAlign: "end",
					color: "text-muted",
				})
			);
		}
		return ui.col({ key: "window-" + label, gap: 0, mt: mt || 0 }, children);
	}

	// @gui.tsx WalletLine.
	function walletLine(name, line, mark) {
		const color = colorOf(line.tone);
		const children = [
			ui.text(name, {
				key: "name",
				size: 13,
				weight: "semibold",
				tracking: 0.26,
				tabular: true,
				color,
			}),
			ui.spacer(),
			ui.text(usd(line.figure), {
				key: "figure",
				size: 13,
				tracking: -0.04,
				tabular: true,
				minW: 54.6,
				textAlign: "end",
				color,
			}),
		];
		if (mark) {
			children.push(
				ui.box({ key: "mark", w: 16, h: 16, center: true }, [
					ui.text(mark, { size: 13, tracking: -0.04, tabular: true, color: "status-danger" }),
				])
			);
		}
		const rows = [ui.row({ key: "line", w: "full", gap: 6, align: "center" }, children)];
		if (line.note) {
			rows.push(
				blockText(line.note, { key: "note", color: "text-muted" })
			);
		}
		return ui.col({ key: "wallet-" + name, gap: 5 }, rows);
	}

	function heading(name, color, mark) {
		const children = [
			ui.text(name, {
				key: "name",
				size: 13,
				weight: "semibold",
				tracking: 0.26,
				tabular: true,
				color,
			}),
		];
		if (mark) {
			children.push(ui.text(PEAK_MARK, { key: "peak", size: 13, tracking: -0.04, tabular: true, color: "status-danger", ml: 4 }));
		}
		return ui.row({ key: "heading-" + name, w: "full", gap: 6, align: "center" }, children);
	}

	// The block the figure opens: the terminal's block, in the same order (@gui.tsx Block).
	function renderBlock(session) {
		const f = figuresFor(session);
		const children = [];
		if (!f.ready) {
			children.push(blockText(f.error ?? "reading\u2026", { color: "text-muted" }));
			return ui.col({ key: "block", w: "full", gap: 5 }, children);
		}
		if (f.stale) {
			children.push(blockText("stale " + ageText(f.age), { key: "stale", color: "status-warning" }));
		}
		if (f.error) {
			children.push(blockText(f.error, { key: "error", color: "text-muted" }));
		}
		if (f.empty) {
			children.push(
				blockText("no provider connected", { key: "empty-1", color: "text-muted", w: "full", textAlign: "end" })
			);
			children.push(
				blockText("opencode auth login", { key: "empty-2", color: "text-muted", w: "full", textAlign: "end" })
			);
		}
		if (f.go) {
			children.push(heading("GO", colorOf(windowTone(f.go.binding)), f.atPeak));
			if (f.go.error) {
				children.push(blockText(f.go.error, { key: "go-error", color: "text-muted" }));
			} else {
				children.push(windowBar("5h", f.go.rolling, f.go.resets.rolling, 0));
				children.push(windowBar("wk", f.go.weekly, f.go.resets.weekly, 3));
				children.push(windowBar("mo", f.go.monthly, f.go.resets.monthly, 3));
			}
		}
		if (f.cl) {
			if (f.go) children.push(ui.divider({ key: "rule-1", color: "border-weak", my: 2 }));
			children.push(heading("Claude", colorOf(windowTone(f.cl.binding)), false));
			if (f.cl.error) {
				children.push(blockText(f.cl.error, { key: "cl-error", color: "text-muted" }));
			} else {
				children.push(windowBar("5h", f.cl.rolling, f.cl.resets.rolling, 0));
				children.push(windowBar("wk", f.cl.weekly, f.cl.resets.weekly, 3));
			}
		}
		if ((f.go || f.cl) && (f.ds || f.or || f.zen)) {
			children.push(ui.divider({ key: "rule-2", color: "border-weak", my: 2 }));
		}
		if (f.ds) children.push(walletLine(WALLET_NAME.ds.long, f.ds, f.atPeak ? PEAK_MARK : ""));
		if (f.or) children.push(walletLine(WALLET_NAME.or.long, f.or, ""));
		if (f.zen) children.push(walletLine(WALLET_NAME.zen.long, f.zen, ""));
		return ui.col({ key: "block", w: "full", gap: 5 }, children);
	}

	ctx.AddSlot({
		id: "budget",
		at: "session.header",
		// After the app's figures (10), before its actions (20) — gui.tsx's order 11.
		order: 11,
		render: (view, props) => {
			const session = Sessions.Get(props.sessionId || "") || Sessions.Routed();
			if (session == null) return undefined;
			const f = figuresFor(session);
			const shown = shownState(f);
			if (!shown) return undefined;
			const compact = props.compact === true;
			const open = Popover.IsOpen("budget");
			const theme = Theme.Current();
			const version = [
				changed.Version(),
				compact,
				open,
				theme.id,
				Theme.IsDark(),
				f.ready,
				f.label,
				f.error,
				f.stale,
				f.marked,
				f.walletTone,
			].join(":");
			return view.Memo("budget", version, () => renderFigure(f, shown, compact, open));
		},
	});

	ctx.AddPopover({
		id: "budget",
		// Rune's title is the popover's heading and accessible name; gui.tsx passes only aria-label.
		title: "Budget",
		render: (view) => {
			const session = Sessions.Routed();
			if (session == null) return undefined;
			const f = figuresFor(session);
			const theme = Theme.Current();
			const version = [changed.Version(), theme.id, Theme.IsDark(), f.ready, f.stale, f.stale ? ageText(f.age) : "", f.atPeak, f.error].join(
				":"
			);
			// .ocb-pop: the box is ours, the host only places it. 18em to 22em at 13px, 8px 10px padding, radius 8.
			return view.Memo("budget-block", version, () =>
				ui.col({ key: "budget-popover" }, [
					ui.col(
						{
							key: "budget-card",
							minW: 234,
							maxW: 286,
							px: 10,
							py: 8,
							radius: 8,
							fill: "surface-1",
							border: "border-weak",
							shadow: "floating",
						},
						[renderBlock(session)]
					),
				])
			);
		},
	});

	Sessions.RoutedChanged.Connect(() => {
		restart();
		lastProvider = providerKey();
	});
	// No composer-model signal in Rune: session changes and catalog changes are the closest alarm.
	Sessions.Changed.Connect(() => providerMoved());
	ctx.GetService("Models").Changed.Connect(() => providerMoved());

	// Rune has no signal for the composer's model, so the provider is looked at once a second: cheap, and the
	// switch is felt at once instead of at the next session or catalog event.
	function watchProvider() {
		watcher = task.delay(1, () => {
			providerMoved();
			watchProvider();
		});
	}

	ctx.Disposing.Connect(() => {
		if (nextRead) nextRead.cancel();
		if (retryRead) retryRead.cancel();
		if (watcher) watcher.cancel();
		nextRead = retryRead = watcher = undefined;
	});

	lastProvider = providerKey();
	restart();
	watchProvider();
});
