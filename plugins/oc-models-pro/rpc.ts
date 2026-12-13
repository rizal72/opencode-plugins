// The two calls across the split, and the one row shape both surfaces sort.
import { Rpc } from "@opencode/plugin/rpc"

import { ORDER, type Row, type Section, type SortKey } from "./rows.ts"

const Count = { type: "number" }

const Row = {
	type: "object",
	properties: {
		providerID: { type: "string" },
		modelID: { type: "string" },
		name: { type: "string" },
		/** The provider's display name, as the host writes it. */
		provider: { type: "string" },
		/** Two letters from `tags.ts`. */
		tag: { type: "string" },
		/** Prices per million tokens; absent when the catalogue has none. */
		input: Count,
		output: Count,
		context: Count,
		/** Monthly limit ÷ the plan price. */
		credit: Count,
		/** @deprecated Never produced; kept in the public schema so an existing reader still compiles. */
		promo: Count,
		peak: Count,
		int: Count,
		/** Borrowed: Artificial Analysis, or the catalogue's own. */
		tps: Count,
		/** Measured on this machine, on this provider. */
		measured: Count,
		enabled: { type: "boolean" },
	},
	required: ["providerID", "modelID", "name", "provider", "tag", "credit", "enabled"],
	additionalProperties: false,
} as const

const Snapshot = {
	type: "object",
	properties: {
		rows: { type: "array", items: Row },
		/** `providerID/modelID` of the models the host keeps as favourites, from `model.json`. */
		favorites: { type: "array", items: { type: "string" } },
		/** How many offers the catalogue holds, and how many came out with a speed. */
		offers: Count,
		withSpeed: Count,
		/** False when the Go plan could not be read and no cache was there. */
		credits: { type: "boolean" },
		/** What failed, in the words the panel shows. Empty when everything came back. */
		problems: { type: "array", items: { type: "string" } },
	},
	required: ["rows", "favorites", "offers", "withSpeed", "credits"],
	additionalProperties: false,
} as const

/** The orders `rows.ts` knows, in the cycle the terminal walks: one list, no copy to drift. */
const Sort = { type: "string", enum: ORDER } as const

/** One block of the drawn list: a provider's name, or the label of the free bucket. */
const Group = {
	type: "object",
	properties: {
		/** Absent on the leading block and on the paying block in the flat layout. */
		title: { type: "string" },
		rows: { type: "array", items: Row },
	},
	required: ["rows"],
	additionalProperties: false,
} as const

/** What a client draws: the list already filtered, sorted and blocked, plus the snapshot's own figures. */
const Arranged = {
	type: "object",
	properties: {
		sections: { type: "array", items: Group },
		/** Rune's own starred models, `providerID/modelID`, empty when its database could not be read. */
		favorites: { type: "array", items: { type: "string" } },
		offers: Count,
		withSpeed: Count,
		credits: { type: "boolean" },
		problems: { type: "array", items: { type: "string" } },
	},
	required: ["sections", "favorites", "offers", "withSpeed", "credits"],
	additionalProperties: false,
} as const

export const Models = Rpc.define({
	id: "models",
	methods: {
		snapshot: {
			input: {
				type: "object",
				properties: { force: { type: "boolean" } },
				additionalProperties: false,
			},
			output: Snapshot,
		},
		arranged: {
			input: {
				type: "object",
				properties: {
					sort: Sort,
					/** Absent reads in the order's natural direction; "asc" and "desc" are the reader's flip. */
					direction: { type: "string", enum: ["asc", "desc"] },
					scope: { type: "string", enum: ["all", "paying", "favorites"] },
					grouped: { type: "boolean" },
					/** `providerID/modelID` of the model in use: `paying` keeps it, and `arrange` hoists it. */
					inUse: { type: "string" },
					force: { type: "boolean" },
				},
				required: ["sort", "scope", "grouped"],
				additionalProperties: false,
			},
			output: Arranged,
		},
		setFavorite: {
			input: {
				type: "object",
				properties: {
					providerID: { type: "string" },
					modelID: { type: "string" },
					/** Absent toggles. */
					on: { type: "boolean" },
				},
				required: ["providerID", "modelID"],
				additionalProperties: false,
			},
			output: {
				type: "object",
				properties: {
					/** False when the file could not be read or written: the panel says so instead of pretending. */
					ok: { type: "boolean" },
					favorites: { type: "array", items: { type: "string" } },
				},
				required: ["ok", "favorites"],
				additionalProperties: false,
			},
		},
	},
	// Present (empty) on purpose: a missing events map fails the whole plugin.
	events: {},
})

/** The wire form is the row both surfaces sort: one shape, declared once. */
export type ModelRow = Row

/** The drawn list, as `arranged` answers it. */
export interface ModelsArranged {
	/** One per provider when grouped, else the in-use block, the paying block and the free bucket. */
	sections: Section[]
	/** Rune's starred models; the snapshot's `favorites` are the host's `model.json`, a different list. */
	favorites: string[]
	offers: number
	withSpeed: number
	credits: boolean
	problems?: string[]
}

/** The sort a caller may name, re-exported so a client types its own state without importing `rows.ts`. */
export type { SortKey }

export interface ModelsSnapshot {
	rows: ModelRow[]
	favorites: string[]
	offers: number
	withSpeed: number
	credits: boolean
	problems?: string[]
}

export default Models
