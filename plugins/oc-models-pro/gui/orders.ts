// The orders every surface offers: their names and the way each one reads. It sits in `gui/` because the desktop
// app loads nothing from outside that folder; how a row is measured stays in `rows.ts`.

/** In the sequence the menu shows and the terminal's `ctrl+o` walks. */
export const ORDER_KEYS = [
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
] as const

export type SortKey = (typeof ORDER_KEYS)[number]

export const ORDER_LABEL: Record<SortKey, string> = {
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
}

/** The orders where more is better, so the first row is the largest figure. */
export const ORDER_DESC: Partial<Record<SortKey, true>> = { context: true, int: true, speed: true }
