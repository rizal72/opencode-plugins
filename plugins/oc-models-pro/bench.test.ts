// The benchmark cache across an upgrade: a copy written before aliases existed is read again, and still served
// when that fails.
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"

const cache = mkdtempSync(join(tmpdir(), "oc-models-pro-bench-"))
mkdirSync(join(cache, "oc-models-pro"), { recursive: true })
process.env.XDG_CACHE_HOME = cache
console.error = () => {}
writeFileSync(
	join(cache, "oc-models-pro", "bench.json"),
	JSON.stringify({ fetched: Date.now(), index: { "acme-big-5": { int: 50 } } }),
)
const { benchIndex } = await import("./bench.ts")

test("a copy from before aliases is served when it cannot be refreshed, and replaced when it can", async () => {
	globalThis.fetch = (() => Promise.reject(new Error("offline"))) as typeof fetch
	const old = await benchIndex()
	assert.deepEqual([old.index.get("acme-big-5")?.int, old.latest.size], [50, 0])

	let calls = 0
	globalThis.fetch = (async () => {
		calls++
		return Response.json({ one: { models: { "acme-big-6": { int: 60 } } } })
	}) as unknown as typeof fetch
	assert.equal((await benchIndex()).latest.get("acme-big"), "acme-big-6")
	assert.equal((await benchIndex()).index.get("acme-big-6")?.int, 60)
	assert.equal(calls, 1)
})
