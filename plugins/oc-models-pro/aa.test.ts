// The borrowed speeds: every page or none, and a failure that keeps the old copy, dated, without asking again.
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"

const cache = mkdtempSync(join(tmpdir(), "oc-models-pro-aa-"))
mkdirSync(join(cache, "oc-models-pro"), { recursive: true })
const file = join(cache, "oc-models-pro", "aa.json")
process.env.XDG_CACHE_HOME = cache
process.env.ARTIFICIAL_ANALYSIS_API_KEY = "test"

const age = () => writeFileSync(file, JSON.stringify({ fetched: 0, models: { kept: { int: 9, tps: 10 }, blank: { int: null }, torn: null } }))
const speed = (slug: string, tps: number) => ({
	name: slug,
	evaluations: { artificial_analysis_intelligence_index: 20 },
	performance_v3: { mean_output_tokens_per_second: tps },
})
let calls = 0
function serve(pages: Array<unknown[] | undefined>): void {
	calls = 0
	globalThis.fetch = (async (url: string) => {
		calls++
		const data = pages[Number(new URL(url).searchParams.get("page")) - 1]
		return data
			? Response.json({ pagination: { total_pages: pages.length }, data })
			: new Response("", { status: 500 })
	}) as unknown as typeof fetch
}
console.error = () => {}

const { aaIndex } = await import("./aa.ts")

test("every page is read, and the copy then answers without a request", async () => {
	age()
	serve([[speed("one", 50)], [speed("two", 70)], [{ name: "none", performance_v3: null }]])
	const fresh = await aaIndex()
	assert.deepEqual([...fresh.index], [["one", { int: 20, tps: 50 }], ["two", { int: 20, tps: 70 }], ["none", { int: null }]])
	assert.equal(fresh.stale, undefined)
	assert.equal(calls, 3)
	assert.equal((await aaIndex()).index.size, 3)
	assert.equal(calls, 3)
})

test("callers that arrive together share one read", async () => {
	age()
	serve([[speed("one", 50)], [speed("two", 70)]])
	const [a, b] = await Promise.all([aaIndex(), aaIndex()])
	assert.equal(a.index.size + b.index.size, 4)
	assert.equal(calls, 2)
})

test("one page missing keeps the old copy with its day, and does not spend the quota again", async () => {
	age()
	serve([[speed("one", 50)], undefined])
	const old = await aaIndex()
	assert.deepEqual([...old.index], [["kept", { tps: 10 }], ["blank", { int: null }]])
	assert.equal(old.stale, "1970-01-01")
	assert.equal(calls, 2)
	assert.equal((await aaIndex()).stale, "1970-01-01")
	assert.equal(calls, 2)
})

test("an empty page and an unreadable copy are failures, not a shorter list", async (t) => {
	// Past the wait the previous failure started.
	t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 2 * 60 * 60 * 1000 })
	writeFileSync(file, JSON.stringify({ fetched: 1e20, models: { kept: { tps: 10 } } }))
	serve([[speed("one", 50)], [], [speed("three", 70)]])
	const none = await aaIndex()
	assert.deepEqual([none.index.size, none.failed], [0, true])
	assert.equal(calls, 3)

	t.mock.timers.setTime(Date.now() + 2 * 60 * 60 * 1000)
	serve([[], [speed("two", 70)]])
	assert.equal((await aaIndex()).failed, true)
	assert.equal(calls, 1)
})

test("a model is its best effort, and its dated snapshots are models of their own", async () => {
	const { buildIndex } = await import("./aa.ts")
	const row = (name: string, slug: string, int: number | null, tps: number) => ({
		...speed(slug, tps),
		name,
		slug,
		evaluations: { artificial_analysis_intelligence_index: int },
	})
	const index = buildIndex({
		data: [
			row("Acme 5 1214 (High)", "acme-5-1214-high", 37, 90),
			row("Acme 5 1214 (Max, Default Fallback)", "acme-5", 40, 60),
			row("Acme 5 (Non-reasoning)", "acme-5-non-reasoning", null, 200),
			row("Acme 5 (Max)", "acme-5-0910", null, 70),
			row("Acme 5 (High)", "acme-5-0910-high", null, 80),
		],
	})
	assert.deepEqual(index.get("acme-5-1214"), { int: 40, tps: 60 })
	// Its slug belongs to the newer snapshot, its name does not.
	assert.deepEqual(index.get("acme-5"), { int: null, tps: 70 })
	const undated = buildIndex({ data: [row("Acme 6 0813 (Max)", "acme-6", 50, 78), row("Acme 6 0424 (Max)", "acme-6-0424", 55, 88)] })
	assert.deepEqual(undated.get("acme-6"), { int: 50, tps: 78 })
})
