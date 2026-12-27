// oc-models-pro: intelligence per model, from the stencil.so catalog.
//
// Runnable standalone for its self-check: node plugins/oc-models-pro/bench.ts --self-check

import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, join } from "node:path"

export const CATALOG = "https://catalog.stencil.so/models.json"

const CACHE_DIR = process.env.XDG_CACHE_HOME || join(homedir(), ".cache")
const CACHE = join(CACHE_DIR, "oc-models-pro", "bench.json")
const GRACE_MS = 6 * 60 * 60 * 1000

export interface Bench {
	int: number
	tps?: number
}

export interface Catalog {
	/** By model name, and by `provider/id` for what a provider says of its own offer. */
	index: Map<string, Bench>
	/** Family to the key of its newest version, scored or not: what an alias stands for. Empty when the family has
	 *  versions and none is surely the newest. */
	latest: Map<string, string>
}

interface Cached {
	fetched: number
	index: Record<string, Bench>
	/** Absent in a cache written before aliases were resolved. */
	latest?: Record<string, string>
}

/** Labels a catalogue attaches to a model that are not part of its name. */
const LABELS = "-(?:latest|contributor|free|preview|exp|thinking)$"

/** A name or an id as catalogues spell it, with nothing taken off. */
export function slugOf(name: string): string {
	return name
		.toLowerCase()
		.replace(/\+/g, "-plus")
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-|-$/g, "")
}

/** The model in an id: no vendor before it, and no route (`:free`) or context setting (`[1m]`) after it. */
function modelOf(id: string): string {
	return (id.split("/").pop() ?? "").replace(/[:@[].*$/, "")
}

/**
 * "DeepSeek V4.1 Flash 1017" and `deepseek-v4.1-flash` have to meet somewhere: this is the meeting
 * point. Labels and snapshot stamps come off in two rounds, since one can hide the other.
 */
export function benchKey(name: string): string {
	let key = slugOf(name)
	for (let round = 0; round < 2; round++) {
		key = key.replace(new RegExp(LABELS, "g"), "")
		// Four-digit floor, and never below four characters left: a real model number must survive.
		key = key.replace(/-\d{4,6}$/, (stamp) => (key.length - stamp.length >= 4 ? "" : stamp))
	}
	return key.replace(/^-|-$/g, "")
}

/** `acme-big-5-10` as family and version; a part of three digits or more is a date or a size, not a version. */
function versioned(key: string): { family: string; version: string[] } | undefined {
	const match = /^(.+?)-(\d{1,2}(?:-\d{1,2})*)$/.exec(key)
	return match ? { family: match[1], version: match[2].split("-") } : undefined
}

/** Compares versions part by part, reading what follows the first as a number (4.20 after 4.7) or as decimals
 *  (4.20 before 4.7): vendors write both. */
function newer(a: string[], b: string[], decimals: boolean): boolean {
	for (let at = 0; at < Math.max(a.length, b.length); at++) {
		const left = a[at] ?? "0"
		const right = b[at] ?? "0"
		if (Number(left) === Number(right)) continue
		return decimals && at > 0 ? left > right : Number(left) > Number(right)
	}
	return false
}

/** The newest version of each family, empty where the two readings disagree: a blank beats a wrong model. */
function newest(families: Map<string, Map<string, string[]>>): Map<string, string> {
	const latest = new Map<string, string>()
	for (const [family, versions] of families) {
		const [number, decimal] = [false, true].map((decimals) =>
			[...versions].reduce((best, entry) => (newer(entry[1], best[1], decimals) ? entry : best)),
		)
		latest.set(family, number[0] === decimal[0] ? number[0] : "")
	}
	return latest
}

/** A key met twice keeps the first row's int but takes the first speed that exists: the same model on several
 *  gateways is scored once, and the score without the figure must not hide it. */
function add(index: Map<string, Bench>, key: string, int: number, tps: number | undefined): void {
	const previous = index.get(key)
	if (!previous) index.set(key, { int, tps })
	else if (previous.tps === undefined && tps !== undefined) index.set(key, { int: previous.int, tps })
}

export function buildCatalog(catalog: Record<string, any>): Catalog {
	const index = new Map<string, Bench>()
	const stripped = new Map<string, Bench>()
	const families = new Map<string, Map<string, string[]>>()
	for (const [providerID, provider] of Object.entries(catalog)) {
		for (const [id, meta] of Object.entries((provider as any)?.models ?? {})) {
			const listed = modelOf(String(id))
			const key = benchKey(listed)
			if (!key) continue
			const found = versioned(key)
			if (found) families.set(found.family, (families.get(found.family) ?? new Map()).set(key, found.version))
			const int = (meta as any)?.int
			if (typeof int !== "number") continue
			const tps = typeof (meta as any)?.tps === "number" ? (meta as any).tps : undefined
			index.set(providerID + "/" + id, { int, tps })
			add(index, slugOf(listed), int, tps)
			if (key !== slugOf(listed)) add(stripped, key, int, tps)
		}
	}
	// A dated snapshot stands in for the undated name only where nobody lists that name itself.
	for (const [key, bench] of stripped) if (!index.has(key)) index.set(key, bench)
	return { index, latest: newest(families) }
}

function fromCache(cached: Cached): Catalog {
	return { index: new Map(Object.entries(cached.index ?? {})), latest: new Map(Object.entries(cached.latest ?? {})) }
}

async function cached(): Promise<Cached | undefined> {
	try {
		return JSON.parse(await readFile(CACHE, "utf8")) as Cached
	} catch {
		return undefined
	}
}

/** Grace, not freshness: a benchmark does not move between two coffee breaks. */
export async function benchIndex(): Promise<Catalog> {
	const previous = await cached()
	if (previous?.latest && Date.now() - previous.fetched < GRACE_MS) return fromCache(previous)
	try {
		const response = await fetch(CATALOG, {
			headers: { "user-agent": "oc-models-pro" },
			signal: AbortSignal.timeout(20_000),
		})
		if (!response.ok) throw new Error("HTTP " + response.status)
		const built = buildCatalog(await response.json())
		if (built.index.size === 0) throw new Error("catalog shape changed")
		await mkdir(dirname(CACHE), { recursive: true })
		const fresh: Cached = {
			fetched: Date.now(),
			index: Object.fromEntries(built.index),
			latest: Object.fromEntries(built.latest),
		}
		// The terminal and the server refresh the same file, each from its own process.
		const temporary = CACHE + "." + process.pid + ".tmp"
		await writeFile(temporary, JSON.stringify(fresh))
		await rename(temporary, CACHE)
		return built
	} catch (error) {
		console.error(
			`[oc-models-pro] benchmarks not refreshed: ${error instanceof Error ? error.message : String(error)}`,
		)
		return previous ? fromCache(previous) : { index: new Map(), latest: new Map() }
	}
}

/** Name first, id second: the name carries the model, the id carries the provider's label for it. */
export interface Named {
	name: string
	modelID: string
	providerID?: string
	family?: string
}

/** The keys a model may be listed under, in the order to try them: the name before the id, each as written and
 *  then without labels and dates. */
export function benchKeys(catalog: Catalog, model: Named): string[] {
	const id = modelOf(model.modelID)
	// Alone when it applies: a bare listing of the family is some gateway's own alias, of unknown age.
	const alias = aliasKey(catalog, model.family, model.name, id)
	if (alias !== undefined) return alias ? [alias] : []
	// The whole id last: Artificial Analysis writes some vendors into the name (`nvidia-nemotron-…`).
	const vendored = benchKey(model.modelID.replace(/[:@[].*$/, ""))
	// A label before a date hides it (`… 1214 Free`): the dated name is tried without the label too.
	const dated = slugOf(model.name).replace(new RegExp(LABELS), "")
	return [...new Set([slugOf(model.name), dated, benchKey(model.name), slugOf(id), benchKey(id), vendored])]
}

/**
 * The family's newest version, for an id that asks for it: the family's short form (`opus`), or its name with
 * `-latest`. The full name alone is a model listed under it, often the first version. The display name never
 * makes an alias, since the user can change it; a version stated there still rules one out.
 */
function aliasKey(catalog: Catalog, family: string | undefined, name: string, id: string): string | undefined {
	if (!family || /\d/.test(id) || /\d/.test(name.replace(/\([^)]*\)/g, ""))) return undefined
	const wanted = slugOf(family)
	const slug = slugOf(id)
	const base = slug.replace(/-latest$/, "")
	const asked = base === wanted ? slug !== base : base !== "" && wanted.endsWith("-" + base)
	return asked ? catalog.latest.get(wanted) : undefined
}

export function benchFor(catalog: Catalog, model: Named): Bench | undefined {
	const own = catalog.index.get(model.providerID + "/" + model.modelID)
	if (own) return own
	for (const key of benchKeys(catalog, model)) {
		const found = catalog.index.get(key)
		if (found) return found
	}
	return undefined
}

// Self-check: node plugins/oc-models-pro/bench.ts --self-check
if (process.argv[2] === "--self-check") {
	const run = async () => {
		const response = await fetch(CATALOG, { signal: AbortSignal.timeout(20_000) })
		if (!response.ok) throw new Error("self-check: HTTP " + response.status)
		const catalog = buildCatalog(await response.json())
		if (catalog.index.size === 0) throw new Error("self-check: no scored model, the catalogue changed shape")
		if (catalog.latest.size === 0) throw new Error("self-check: no family has a version")
		// A probe on the live source: it pins no model and no figure, since both move with the catalogue.
		const scored = [...catalog.latest.values()].filter((key) => catalog.index.has(key)).length
		console.log(
			"self-check ok: " + [...catalog.index.keys()].filter((key) => !key.includes("/")).length + " models scored, " + catalog.latest.size +
				" families, " + scored + " with a score on their newest version",
		)
	}
	run().catch((error) => {
		console.error(error)
		process.exit(1)
	})
}
