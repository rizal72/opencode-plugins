// oc-models-pro/aa.ts — intelligence and borrowed speed, from Artificial Analysis' free API.
//
// Runnable standalone for its self-check: node plugins/oc-models-pro/aa.ts --self-check

import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { slugOf } from "./bench.ts"

export const AA = "https://artificialanalysis.ai/api/v2/language/models/free"

const CACHE_DIR = process.env.XDG_CACHE_HOME || join(homedir(), ".cache")
const CACHE = join(CACHE_DIR, "oc-models-pro", "aa.json")
const GRACE_MS = 6 * 60 * 60 * 1000
/** Optional decoration must never hold the panel. */
const FETCH_MS = 5_000
/** A refresh costs one request per page of a small daily quota: a failed one is not repeated at every read. */
const RETRY_MS = 60 * 60 * 1000
/** Far above what they serve; past it the answer is not the list this was written for. */
const MAX_PAGES = 20

let failedAt = 0

interface Cached {
	fetched: number
	/** Named otherwise than the speed-only copy of earlier versions, which then counts as absent. */
	models: Record<string, Measured>
}

export interface Measured {
	/** `null` when they list the model and have not scored it, which is not the same as not knowing it. */
	int?: number | null
	tps?: number
}

export interface Borrowed {
	index: Map<string, Measured>
	/** The day of the kept copy, when it is served because the refresh failed; absent when it is current. */
	stale?: string
	/** The refresh failed and there was no copy to serve. */
	failed?: true
}

export function apiKey(): string | undefined {
	const key = process.env.ARTIFICIAL_ANALYSIS_API_KEY
	return key && key.trim() ? key.trim() : undefined
}

const EFFORTS = ["max", "xhigh", "high", "medium", "low", "minimal"]

/** The rows of one model are its effort levels: the model is its best score, then its highest effort. */
function rank(entry: any): number[] {
	const label = /\(([^)]*)\)/.exec(entry.name)?.[1].toLowerCase() ?? ""
	const effort = EFFORTS.indexOf(label.split(",")[0])
	return [
		entry.evaluations?.artificial_analysis_intelligence_index ?? -1,
		label.startsWith("non-reasoning") ? -EFFORTS.length - 1 : effort === -1 ? -EFFORTS.length : -effort,
		entry.performance_v3?.mean_output_tokens_per_second ?? 0,
	]
}

function above(a: number[], b: number[]): boolean {
	const at = a.findIndex((value, index) => value !== b[index])
	return at !== -1 && a[at] > b[at]
}

/** Keyed by name. The slug only fills a name nobody carries: they hand an undated one on to each new snapshot, so
 *  `foo-5` can be the slug of "Foo 5 1214" while "Foo 5" is still listed as the older model. */
export function buildIndex(payload: any): Map<string, Measured> {
	const best = new Map<string, any>()
	const slugs = new Map<string, string>()
	for (const entry of payload?.data ?? []) {
		if (typeof entry?.name !== "string") continue
		const key = slugOf(entry.name.replace(/\([^)]*\)/g, ""))
		const held = best.get(key)
		if (!key) continue
		if (!held || above(rank(entry), rank(held))) best.set(key, entry)
		if (typeof entry.slug === "string") slugs.set(slugOf(entry.slug), key)
	}
	for (const [slug, key] of slugs) if (!best.has(slug)) best.set(slug, best.get(key))
	return new Map(
		[...best].map(([key, entry]) => {
			const int = entry.evaluations?.artificial_analysis_intelligence_index
			const tps = entry.performance_v3?.mean_output_tokens_per_second
			return [key, { int: typeof int === "number" ? int : null, ...(typeof tps === "number" && tps > 0 ? { tps } : {}) }]
		}),
	)
}

/** A cache is a file on disk: a speed that is not a positive number is not a measurement. */
function fromCache(previous: Cached): Map<string, Measured> {
	const index = new Map<string, Measured>()
	for (const [key, entry] of Object.entries(previous.models)) {
		if (!entry) continue
		const { int, tps } = entry
		index.set(key, { int: typeof int === "number" ? int : null, ...(typeof tps === "number" && tps > 0 ? { tps } : {}) })
	}
	return index
}

async function cached(): Promise<Cached | undefined> {
	try {
		const copy = JSON.parse(await readFile(CACHE, "utf8")) as Cached
		// A day that cannot be read cannot be shown either: the copy counts as absent.
		return Number.isFinite(copy?.fetched) && !Number.isNaN(new Date(copy.fetched).getTime()) && copy.models ? copy : undefined
	} catch {
		return undefined
	}
}

async function page(key: string, number: number): Promise<any> {
	const response = await fetch(AA + "?page=" + number, {
		headers: { "x-api-key": key, "user-agent": "oc-models-pro" },
		signal: AbortSignal.timeout(FETCH_MS),
	})
	if (!response.ok) throw new Error("HTTP " + response.status)
	return response.json()
}

/** Every page or none: a list missing one would blank its models and call itself fresh for hours. */
async function download(key: string): Promise<Map<string, Measured>> {
	const first = await page(key, 1)
	const pages = first?.pagination?.total_pages
	if (!Array.isArray(first?.data) || first.data.length === 0 || !Number.isInteger(pages) || pages < 1 || pages > MAX_PAGES)
		throw new Error("response shape changed")
	const rest = await Promise.all(Array.from({ length: pages - 1 }, (_, at) => page(key, at + 2)))
	if (rest.some((entry) => !Array.isArray(entry?.data) || entry.data.length === 0)) throw new Error("response shape changed")
	const built = buildIndex({ data: [first, ...rest].flatMap((entry) => entry.data) })
	const models = [...built.values()]
	if (!models.some((model) => model.int) || !models.some((model) => model.tps)) throw new Error("no model carries a figure")
	return built
}

function kept(previous: Cached | undefined): Borrowed {
	if (!previous) return { index: new Map(), failed: true }
	// Their scale changes with its version, so an old score is not mixed with new ones: only the speeds stay.
	const index = fromCache(previous)
	for (const entry of index.values()) if (entry.int !== null) delete entry.int
	return { index, stale: new Date(previous.fetched).toISOString().slice(0, 10) }
}

let reading: Promise<Borrowed> | undefined

/** Callers that arrive together share one read, or each would spend the quota on the same list. */
export function aaIndex(): Promise<Borrowed> {
	reading ??= read().finally(() => {
		reading = undefined
	})
	return reading
}

async function read(): Promise<Borrowed> {
	const key = apiKey()
	if (!key) return { index: new Map() }
	const previous = await cached()
	if (previous && Date.now() - previous.fetched < GRACE_MS) return { index: fromCache(previous) }
	if (Date.now() - failedAt < RETRY_MS) return kept(previous)
	try {
		const built = await download(key)
		await mkdir(dirname(CACHE), { recursive: true })
		// The terminal and the server refresh the same file, each from its own process.
		const fresh = CACHE + "." + process.pid + ".tmp"
		await writeFile(fresh, JSON.stringify({ fetched: Date.now(), models: Object.fromEntries(built) }))
		await rename(fresh, CACHE)
		return { index: built }
	} catch (error) {
		failedAt = Date.now()
		console.error(
			`[oc-models-pro] artificial analysis not refreshed: ${error instanceof Error ? error.message : String(error)}`,
		)
		return kept(previous)
	}
}

// Self-check: node plugins/oc-models-pro/aa.ts --self-check
if (process.argv[2] === "--self-check") {
	const run = async () => {
		// The mapping is the part that can be wrong without anyone noticing, so it is tested against
		// their documented response shape — no key, no spend, no network.
		const row = (name: string, int: number | null, tps?: number) => ({
			name,
			evaluations: { artificial_analysis_intelligence_index: int },
			performance_v3: tps === undefined ? null : { mean_output_tokens_per_second: tps },
		})
		const index = buildIndex({
			data: [row("Foo 2 (High)", 37, 90), row("Foo 2 (Max)", 40, 60), row("Foo (Non-reasoning)", null, 200), row("Foo (Max)", null, 70)],
		})
		if (index.get("foo-2")?.int !== 40 || index.get("foo-2")?.tps !== 60) throw new Error("self-check: the best effort did not win")
		if (index.get("foo")?.int !== null || index.get("foo")?.tps !== 70) throw new Error("self-check: an unscored model is not told apart")
		if (!apiKey()) {
			console.log("self-check ok: mapping holds; no ARTIFICIAL_ANALYSIS_API_KEY, live path not exercised")
			return
		}
		const live = await aaIndex()
		if (live.stale || live.failed) throw new Error("self-check: a key is set but the refresh failed")
		console.log("self-check ok: mapping holds; live " + live.index.size + " models keyed")
	}
	run().catch((error) => {
		console.error(error)
		process.exit(1)
	})
}
