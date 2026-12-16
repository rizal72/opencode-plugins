// oc-models-pro Rune half: a port of gui.tsx (Solid + CSS) to Rune's CommonJS and ui.*.
// One feature: the side panel that compares and sorts the catalogue. Columns, formats, the width and the
// cadence are gui.tsx's; what is dropped is named where it would have been drawn.
const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");

// --- from gui.tsx: the cadence, the timeout and the width.
const REFRESH_MS = 5 * 60 * 1000;
const RPC_TIMEOUT_S = 15;
// The width the panel takes each time it is opened or its tab selected: the owner's chosen width, where the
// table's columns sit with hardly a name cut. A drag holds until then.
const PANEL_WIDTH = 548;
// How long the width is watched after an opening: a first showing can land before the side region takes a
// width, and Rune offers no signal for when it does (tps-meter's fitWidth).
const WIDTH_TRIES = 15;
const WIDTH_STEP_S = 0.1;
// No signal says the composer's model changed, so it is looked at once a second (docs/rune-plugins.md).
const POLL_S = 1;

// --- rows.ts's orders, in its sequence. "recent" is a sort, not a column: no header owns it.
const ORDER_KEYS = [
	"effective",
	"input",
	"output",
	"inputSum",
	"context",
	"int",
	"speed",
	"recent",
	"provider",
	"name",
];
const ORDER_LABEL = {
	effective: "effective price",
	input: "input price",
	output: "output price",
	inputSum: "input + output",
	context: "context window",
	int: "intelligence",
	speed: "speed",
	recent: "recently used",
	provider: "provider",
	name: "name",
};
// An order reading from the largest figure down.
const ORDER_DESC = { context: true, int: true, speed: true };
// The orders a column owns: only those can have their direction flipped, because only a column gives the
// reader a control to flip it.
const COLUMNS = { name: true, input: true, output: true, context: true, int: true, speed: true };

// --- the columns: one width each, on the header and on every row, so the two line up.
const PAD = 8;
const GAP = 6;
const ROW_H = 24;
const NAME_MIN = 144;
const STAR_W = 12;
// A reload restarts every signal's version at zero, and the host keeps the rows a virtual list built under
// the same version: without this, the old code's rows survived a hot reload.
const BOOT = Date.now();
const W_IN = 45;
const W_OUT = 55;
const W_CTX = 38;
const W_INT = 38;
const W_TPS = 42;
const W_CREDIT = 36;
const W_NOTE = 40;

// --- from gui.tsx: the cells' formats, unchanged.
function usd(value) {
	if (value === undefined) return "";
	if (value === 0) return "free";
	return String(Math.round(value * 1000) / 1000);
}
function tokens(value) {
	if (value === undefined) return "";
	if (value >= 1000000) return (value / 1000000).toFixed(value % 1000000 === 0 ? 0 : 1) + "M";
	if (value >= 1000) return Math.round(value / 1000) + "K";
	return String(value);
}
/** The terminal's note in four characters; the footer spells the mark out. */
const note = (row) => (row.peak ? "*" + row.peak : "");
const idOf = (row) => row.providerID + "/" + row.modelID;
const keyOf = (model) => (model && model.providerId ? model.providerId + "/" + model.modelId : undefined);

module.exports = plugin.defineWindow((ctx) => {
	const Server = ctx.GetService("Server");
	const Sessions = ctx.GetService("Sessions");
	const Composer = ctx.GetService("Composer");
	const Layout = ctx.GetService("Layout");
	const Menu = ctx.GetService("Menu");
	const Theme = ctx.GetService("Theme");
	const Toast = ctx.GetService("Toast");
	const changed = ctx.CreateSignal();
	// The search text is the host's: typing, the caret and undo survive a reload.
	const search = ctx.CreateEditor();

	function messageOf(error) {
		return error instanceof Error ? error.message : String(error);
	}
	function rpcOutput(res) {
		if (!res || res.ok !== true) throw new Error((res && res.error) || "HTTP " + ((res && res.status) || 0));
		const json = res.json;
		const output = json && json.output !== undefined ? json.output : json && json.data ? json.data.output : undefined;
		if (output === null || typeof output !== "object") throw new Error("empty answer");
		return output;
	}

	// --- the table's own settings.
	let table = { sections: [], favorites: [], credits: true, problems: [], loaded: false };
	let failure;
	let busy = false;
	let seq = 0;
	// The pending width check, see fitWidth().
	let widthTimer;
	let sort = "effective";
	let direction = "asc";
	let scope = "all";
	let grouped = true;
	// The server the drawn rows came from (Session.serverId, api.md's Session): another server's catalogue
	// says nothing about this one's.
	let tableServer;
	// providerID/modelID of the composer's model: the row every comparison is made against.
	let inUse = keyOf(Composer.Model());

	function serverOf() {
		const session = Sessions.Routed();
		return session ? session.serverId : undefined;
	}

	// The model in use is drawn, so a change of it is a redraw even when no read follows.
	function setInUse(next) {
		if (next === inUse) return;
		inUse = next;
		changed.Fire();
	}

	// A model the Rune app keeps as a favourite. The list is the server's answer, never a write from here.
	function isFavorite(row) {
		return table.favorites.indexOf(idOf(row)) !== -1;
	}

	function visible() {
		const session = Sessions.Routed();
		return session != null && Layout.PanelState("main", session.id) === "visible";
	}

	// Every change of sort, scope or model starts a read of its own, and only the latest may write: a guard
	// that dropped a read while another was in flight would lose the reader's last click.
	function load(force) {
		if (!Server.IsLive()) {
			// A read already in flight was asked with the settings before the reader's last change: it must
			// not land on top of them, so it is retired here and the line is drawn even when it says the
			// same thing as last time.
			seq += 1;
			busy = false;
			failure = "server not live";
			changed.Fire();
			return;
		}
		busy = true;
		seq += 1;
		const mine = seq;
		const from = serverOf();
		changed.Fire();
		const input = { sort: sort, direction: direction, scope: scope, grouped: grouped };
		if (inUse) input.inUse = inUse;
		if (force) input.force = true;
		Server.RpcAsync("models", "arranged", input, { timeout: RPC_TIMEOUT_S })
			.then((res) => {
				if (mine !== seq) return;
				const value = rpcOutput(res);
				table = {
					sections: value.sections || [],
					// The Rune app's own favourites, read-only here: they are set in its picker.
					favorites: value.favorites || [],
					credits: value.credits !== false,
					problems: value.problems || [],
					loaded: true,
				};
				tableServer = from;
				failure = undefined;
			})
			.catch((error) => {
				if (mine !== seq) return;
				failure = messageOf(error);
				Toast.Error("Models Pro", failure);
			})
			.finally(() => {
				if (mine !== seq) return;
				busy = false;
				changed.Fire();
			});
	}

	// --- the order: the menu's item and a column's header land here, so both obey one rule.
	function pickSort(key) {
		if (!ORDER_LABEL[key]) return;
		if (key === sort) {
			if (COLUMNS[key]) direction = direction === "asc" ? "desc" : "asc";
		} else {
			sort = key;
			direction = ORDER_DESC[key] ? "desc" : "asc";
		}
		load(false);
	}

	function openSort() {
		Menu.OpenAsync({
			anchorKey: "sort-button",
			side: "bottom",
			align: "start",
			label: "the order of the table",
			items: ORDER_KEYS.map((key) => ({ id: key, title: ORDER_LABEL[key], checked: sort === key })),
		})
			.then((picked) => {
				if (picked) pickSort(picked);
			})
			.catch((error) => Toast.Error("Models Pro", messageOf(error)));
	}

	function choose(row) {
		if (!Composer.Active()) return;
		Composer.SetModel(row.providerID, row.modelID);
		// The panel made this change, so it does not wait for the poll to hoist the row.
		setInUse(idOf(row));
		load(false);
	}

	// --- the drawing.
	const CELL = Object.freeze({ size: 12, tabular: true, noWrap: true, textAlign: "end" });
	const HEAD = Object.freeze({ size: 11, tracking: 0.4, noWrap: true, color: "text-faint" });

	function sortText(text, key) {
		if (sort !== key) return text;
		return text + (direction === "asc" ? " \u2191" : " \u2193");
	}
	const sortInk = (key) => (sort === key ? "text-strong" : "text-faint");

	function cell(key, text, cellWidth) {
		return ui.text(text, CELL, { key: key, w: cellWidth });
	}

	function modelCell(row, mine) {
		const children = [];
		// The app's star, read-only: Rune's own picker is where a favourite is set. Its slot is on every row,
		// empty or not, so a star never pushes the name out of line. No dot for the model in use: the
		// pinned row above the list already says which one it is.
		children.push(
			ui.box(
				{ key: "star", w: STAR_W, center: true },
				// A glyph, not the plugin's own icon: inside a virtual list's rows a plugin icon resolves against the
				// app's set only, and an unknown name draws as a folder (measured: the pinned row drew the star,
				// the list's rows a folder).
				isFavorite(row) ? [ui.text("\u2605", { key: "icon", size: 11, color: "text-muted" })] : []
			)
		);
		children.push(ui.text(row.tag, { key: "tag", size: 12, tabular: true, color: "text-faint" }));
		children.push(
			ui.text(row.name, {
				key: "name",
				size: 12,
				noWrap: true,
				truncate: true,
				weight: mine ? "semibold" : "regular",
			})
		);
		return ui.row({ key: "model", grow: 1, minW: NAME_MIN, gap: 4, align: "center" }, children);
	}

	function rowNode(key, row) {
		const mine = idOf(row) === inUse;
		return ui.row(
			{
				key: key,
				w: "full",
				h: ROW_H,
				px: PAD,
				gap: GAP,
				align: "center",
				radius: 4,
				selected: mine,
				hover: "surface-hover",
				press: "surface-press",
				role: "button",
				focusable: true,
				label: row.name + ", " + row.provider,
				onPress: () => choose(row),
			},
			[
				modelCell(row, mine),
				cell("in", usd(row.input), W_IN),
				cell("out", usd(row.output), W_OUT),
				cell("ctx", tokens(row.context), W_CTX),
				cell("int", row.int !== undefined ? row.int.toFixed(1) : "", W_INT),
				cell(
					"tps",
					row.measured !== undefined
						? String(Math.round(row.measured))
						: row.tps !== undefined
							? "~" + Math.round(row.tps)
							: "",
					W_TPS
				),
				cell("credit", row.credit !== 1 ? "\u00d7" + row.credit : "", W_CREDIT),
				cell("note", note(row), W_NOTE),
			]
		);
	}

	function headCell(key, text, sortKey, cellWidth) {
		return ui.row(
			{
				key: "h-" + key,
				w: cellWidth,
				h: ROW_H,
				align: "center",
				justify: "end",
				role: "button",
				focusable: true,
				label: text,
				onPress: () => pickSort(sortKey),
			},
			[ui.text(sortText(text, sortKey), HEAD, { key: "t", color: sortInk(sortKey) })]
		);
	}

	function headerRow() {
		return ui.row({ key: "head", w: "full", px: PAD, gap: GAP, align: "center" }, [
			ui.row(
				{
					key: "h-model",
					grow: 1,
					minW: NAME_MIN,
					align: "center",
					role: "button",
					focusable: true,
					label: "model",
					onPress: () => pickSort("name"),
				},
				[ui.text(sortText("model", "name"), HEAD, { key: "t", color: sortInk("name") })]
			),
			headCell("in", "$/M in", "input", W_IN),
			headCell("out", "$/M out", "output", W_OUT),
			headCell("ctx", "context", "context", W_CTX),
			headCell("int", "int", "int", W_INT),
			headCell("tps", "tok/s", "speed", W_TPS),
			// No order owns this column or the one after it, so neither is a control.
			ui.text("\u00d7", HEAD, { key: "h-credit", w: W_CREDIT, textAlign: "end" }),
			ui.text("note", HEAD, { key: "h-note", w: W_NOTE, textAlign: "end" }),
		]);
	}

	function toolbar() {
		const typed = search.Text();
		const tools = [
			// The field carries its own key, label and size, as oc-notify's fields do: wrapped in a bare box it
			// drew and took the hover but not the click.
			ui.field({
				key: "search",
				label: "Search models",
				editor: search,
				placeholder: "Search models",
				size: "small",
				icon: "magnifying-glass",
				// The X belongs with the text it clears.
				clearable: typed.length > 0,
				// A fixed width, wide enough for the placeholder with the icon and not a point more: a field that
				// grows takes the row and pushes the sort and the filters onto a second line.
				w: 150,
			}),
			ui.button({
				key: "sort-button",
				// The arrow is a control's own reading, not decoration: only a column owns a direction.
				text: COLUMNS[sort] ? sortText(ORDER_LABEL[sort], sort) : ORDER_LABEL[sort],
				size: "small",
				variant: "ghost",
				onPress: () => openSort(),
			}),
		];
		tools.push(
			busy
				? ui.loader({ key: "refresh", size: 16 })
				: ui.iconButton({ key: "refresh", icon: "outline-rotate-clockwise", label: "Refresh", size: "small", onPress: () => load(true) })
		);
		return ui.row({ key: "bar", w: "full", px: PAD, py: 6, gap: 8, align: "center", justify: "between", wrap: true }, [
			ui.row({ key: "tools", gap: 8, align: "center", shrink: true, wrap: true }, tools),
			ui.row({ key: "filters", gap: 6, align: "center" }, [
				ui.segmented({
					key: "scope",
					value: scope,
					items: [
						// The label is the tooltip, so it says what the list becomes.
						{ id: "all", icon: "bullet-list", label: "all models" },
						{ id: "favorites", icon: "mp-star", label: "favourites only" },
						{ id: "paying", icon: "mp-dollar", label: "paying models only" },
					],
					onChange: (event) => {
						const next = event.value === "paying" || event.value === "favorites" ? event.value : "all";
						if (next === scope) return;
						scope = next;
						load(false);
					},
				}),
				// An icon like the scopes beside it; the label is its tooltip.
				ui.iconButton({
					key: "groups",
					icon: "folder",
					label: "provider groups",
					help: "provider groups",
					size: "small",
					pressed: grouped,
					onPress: () => {
						grouped = !grouped;
						load(false);
					},
				}),
			]),
		]);
	}

	function warning(key, text) {
		return ui.text(text, { key: key, size: 12, color: "text-muted", px: PAD, py: 2, w: "full" });
	}

	function itemNode(item) {
		if (item.title !== undefined) {
			return ui.text(item.title.toUpperCase(), {
				key: item.key,
				size: 10,
				tracking: 0.4,
				color: "text-faint",
				px: PAD,
				pt: 8,
				pb: 4,
			});
		}
		return rowNode(item.key, item.row);
	}

	// gui.tsx's View: the filters cut every section, and an empty section is dropped with its rows.
	function filtered(needle) {
		const out = [];
		for (const section of table.sections) {
			const rows = section.rows.filter((row) =>
				(row.name + " " + row.provider + " " + row.modelID).toLowerCase().includes(needle)
			);
			if (rows.length) out.push({ title: section.title, rows: rows });
		}
		return out;
	}

	function drawPanel(rev) {
		const sections = search.Text().trim() ? filtered(search.Text().trim().toLowerCase()) : table.sections;
		// The model in use is what every comparison is made against, so it is drawn above the list.
		let pinned;
		if (inUse) {
			for (const section of sections) {
				const found = section.rows.find((row) => idOf(row) === inUse);
				if (found) {
					pinned = found;
					break;
				}
			}
		}
		const items = [];
		for (const section of sections) {
			// The pinned row is drawn above the list, so a section it emptied keeps no header either.
			const rows = pinned ? section.rows.filter((row) => idOf(row) !== inUse) : section.rows;
			if (rows.length === 0) continue;
			// Two providers can share a display name (rows.ts keeps them apart by id): the key follows the
			// rows, not the label.
			if (section.title) items.push({ key: "g:" + section.rows[0].providerID, title: section.title });
			for (const row of rows) items.push({ key: "r:" + idOf(row), row: row });
		}
		const children = [toolbar()];
		if (table.problems.length) children.push(warning("problems", table.problems.join(" \u00b7 ")));
		if (table.loaded && !table.credits) children.push(warning("credit", "Go credit unknown: the plan catalogue could not be read."));
		children.push(headerRow(), ui.divider({ key: "head-rule", color: "border-weak" }));
		if (pinned) {
			children.push(
				ui.col({ key: "pin", w: "full" }, [rowNode("pin-row", pinned), ui.divider({ key: "pin-rule", color: "border-weak" })])
			);
		}
		if (items.length) {
			children.push(
				ui.virtualList({
					key: "list",
					w: "full",
					grow: 1,
					count: items.length,
					estimatedRowHeight: ROW_H,
					// The memo's own version: a rebuild of the list must rebuild its rows.
					version: rev,
					rowKey: (index) => items[index].key,
					renderRow: (index) => itemNode(items[index]),
				})
			);
		} else {
			const empty = !table.loaded
				? failure || "reading the catalogue\u2026"
				: failure || (pinned ? "no other model matches" : "no model matches");
			children.push(ui.text(empty, { key: "empty", size: 12, color: "text-muted", px: PAD, py: 12 }));
		}
		children.push(ui.text("*N = the tariff at peak", { key: "fine", size: 11, color: "text-faint", px: PAD, py: 4 }));
		return ui.col({ key: "models-pro", w: "full", h: "full" }, children);
	}

	ctx.AddPanel({
		id: "main",
		title: "Models Pro",
		description: "Prices, context, intelligence and the Go credit, side by side",
		wide: true,
		render: (view, props) => {
			const theme = Theme.Current();
			const rev = [BOOT, changed.Version(), theme.id, Theme.IsDark(), search.Version(), props.width, table.loaded, table.credits].join(":");
			return view.Memo("models-pro", rev, () => drawPanel(rev));
		},
		onFocus: () => {
			// Each time the tab is selected the width is this plugin's again, as in tps-meter: another panel
			// may have left the region at its own.
			fitWidth();
			setInUse(keyOf(Composer.Model()));
			load(false);
		},
	});

	// The width is applied at once, then read back every 100 ms until it holds for two reads in a row, so a
	// call the region ignored (its first showing) is repeated, and a drag made later is not fought.
	function fitWidth() {
		if (widthTimer) widthTimer.cancel();
		widthTimer = undefined;
		let tries = 0;
		let steady = 0;
		function step() {
			widthTimer = undefined;
			const session = Sessions.Routed();
			const state = session ? Layout.PanelState("main", session.id) : "closed";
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

	// Show the table, or hide it and leave its tab in the strip: open, not toggle, so an upstream fix to
	// toggle cannot change what this shortcut does.
	function toggle() {
		const session = Sessions.Routed();
		if (session == null) return;
		if (Layout.PanelState("main", session.id) === "visible") {
			Layout.HidePanel("main", { sessionId: session.id });
			return;
		}
		setInUse(keyOf(Composer.Model()));
		Layout.OpenPanel("main", { sessionId: session.id });
		// A panel's own width does not set the region (docs/rune-plugins.md, Traps): ask for it.
		fitWidth();
		load(false);
	}

	ctx.AddCommand({
		id: "open",
		title: "Models Pro: the table",
		description: "Prices, context, intelligence and the Go credit, side by side",
		keywords: "model price context credit list",
		section: "model",
		// Not gui.tsx's mod+shift+m: Rune binds it natively (dictation), so the L of list.
		bind: "mod+shift+l",
		slash: { name: "models-pro" },
		requiresSession: true,
		featured: true,
		run: () => toggle(),
	});

	// --- the two delays: the five-minute read and the one-second look at the composer's model.
	let tick;
	// No interval timer: the next tick is armed before the read starts, and the handle that is running is
	// cleared first, or its own re-arm would cancel it (docs/rune-plugins.md, Traps).
	function armTick() {
		if (tick) tick.cancel();
		tick = task.delay(REFRESH_MS / 1000, () => {
			tick = undefined;
			armTick();
			// A snapshot costs the server work: only a panel somebody has open is kept current.
			if (visible()) load(false);
		});
	}

	let poll;
	function armPoll() {
		if (poll) poll.cancel();
		poll = task.delay(POLL_S, () => {
			poll = undefined;
			armPoll();
			if (!visible()) return;
			const next = keyOf(Composer.Model());
			if (next === inUse) return;
			setInUse(next);
			load(false);
		});
	}

	Sessions.RoutedChanged.Connect(() => {
		setInUse(keyOf(Composer.Model()));
		const server = serverOf();
		if (server !== tableServer) {
			// Another server's rows would be read as this one's: the table goes back to its empty state, and
			// an answer still on its way from the server just left is retired.
			table = { sections: [], favorites: [], credits: true, problems: [], loaded: false };
			tableServer = undefined;
			failure = undefined;
			seq += 1;
			busy = false;
			changed.Fire();
		}
		if (visible()) load(false);
	});
	ctx.Disposing.Connect(() => {
		if (tick) tick.cancel();
		if (poll) poll.cancel();
		if (widthTimer) widthTimer.cancel();
		tick = poll = widthTimer = undefined;
	});

	armTick();
	armPoll();
});
