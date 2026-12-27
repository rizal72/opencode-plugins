// oc-models-pro/offer.ts: a catalogue model as the row both surfaces draw.
import type { Measured } from "./aa.ts"
import { benchFor, benchKeys, type Catalog } from "./bench.ts"
import { nativePeak, type Credits } from "./multipliers.ts"
import type { Row } from "./rows.ts"

export interface OfferSources {
	bench: Catalog
	/** The Go plan, keyed by the upstream model id. */
	credits: Map<string, Credits>
	/** Artificial Analysis, keyed by model name. */
	estimated: Map<string, Measured>
	/** Measured on this machine, keyed `providerID/id`. */
	measured: Map<string, number>
	/** Provider id to the host's display name. */
	providers: Map<string, string>
	tags: Map<string, string>
}

/**
 * `model.id` is the offer and `model.modelID` what is asked upstream: two accounts can offer the same
 * upstream model, so the row is identified by the first and only the public catalogues read the second.
 */
export function rowOf(model: any, from: OfferSources): Row {
	const cost = (model.cost ?? []).find((entry: any) => !entry.tier) ?? model.cost?.[0]
	const context = model.limit?.context
	const score = benchFor(from.bench, model)
	// The scores are Artificial Analysis' own; the catalogue copies them, and sometimes from the wrong row.
	const source = benchKeys(from.bench, model)
		.map((key) => from.estimated.get(key))
		.find((entry) => entry !== undefined)
	const int = source?.int === undefined ? score?.int : (source.int ?? undefined)
	// Three sources, one order: measured, then Artificial Analysis, then the catalogue.
	const measured = from.measured.get(model.providerID + "/" + model.id)
	const borrowed = measured === undefined ? (source?.tps ?? score?.tps) : undefined
	const plan = model.providerID === "opencode-go" ? from.credits.get(model.modelID) : undefined
	// The catalogue's declared tariff step first, the native rule second.
	const peak = plan?.peak ?? nativePeak(model.providerID)
	return {
		providerID: model.providerID,
		modelID: model.id,
		name: model.name,
		// The host names an account-bound provider `<account> / <Provider>`, which in a group header reads
		// as if the account were the thing: provider first, account in brackets.
		provider: (from.providers.get(model.providerID) ?? model.providerID).replace(/^(.+?) \/ (.+)$/, "$2 ($1)"),
		tag: from.tags.get(model.providerID) ?? model.providerID.slice(0, 2).toUpperCase(),
		...(typeof cost?.input === "number" ? { input: cost.input } : {}),
		...(typeof cost?.output === "number" ? { output: cost.output } : {}),
		...(typeof context === "number" ? { context } : {}),
		credit: plan?.credit ?? 1,
		...(peak !== undefined ? { peak } : {}),
		...(int !== undefined ? { int } : {}),
		...(borrowed !== undefined ? { tps: borrowed } : {}),
		...(measured !== undefined ? { measured } : {}),
		enabled: model.enabled !== false,
	}
}
