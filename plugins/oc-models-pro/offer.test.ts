// Which offer a row is, and which public model an alias stands for. Synthetic names only.
import assert from "node:assert/strict"
import { test } from "node:test"

import { benchKeys, buildCatalog } from "./bench.ts"
import { rowOf, type OfferSources } from "./offer.ts"

/** One gateway's listing: id to score, `undefined` for a model listed without one. */
const listing = (scores: Record<string, number | undefined>) =>
	buildCatalog({ one: { models: Object.fromEntries(Object.entries(scores).map(([id, int]) => [id, { int }])) } })

const sources = (over: Partial<OfferSources> = {}): OfferSources => ({
	// The newest sits in the middle: neither the first nor the last listed may win by its place.
	bench: buildCatalog({
		one: { models: { "acme-big-4-9": { int: 40 }, "x/acme-big-5.3": { int: 60, tps: 90 }, "acme-big-5-2": { int: 50, tps: 80 } } },
		two: { models: { "acme-big-4-1-20250101": { int: 1 }, "acme-small-2": { int: 20 }, "acme-small-3": {} } },
	}),
	credits: new Map(),
	estimated: new Map(),
	measured: new Map(),
	providers: new Map(),
	tags: new Map(),
	...over,
})
const model = (over: object = {}) => ({
	providerID: "p",
	id: "big",
	modelID: "big",
	family: "acme-big",
	name: "Acme Big",
	cost: [],
	...over,
})
/** The score of a model whose offer id is its upstream id. */
const int = (id: string, over: object = {}, bench = sources().bench) =>
	rowOf(model({ id, modelID: id, ...over }), sources({ bench })).int

test("two offers of one upstream model stay two rows, each with its own speed", () => {
	const from = sources({ measured: new Map([["p/big", 100], ["p/big-work", 70]]) })
	const mine = rowOf(model(), from)
	const work = rowOf(model({ id: "big-work", name: "Acme Big (Work)" }), from)
	assert.deepEqual([mine.modelID, mine.measured], ["big", 100])
	assert.deepEqual([work.modelID, work.measured], ["big-work", 70])
	assert.equal(work.int, mine.int)
})

test("a short form and a -latest label follow the newest version, whatever the display name", () => {
	const row = rowOf(model(), sources())
	assert.deepEqual([row.int, row.tps], [60, 90])
	assert.equal(int("x/acme-big-latest", { name: "Acme Big Latest" }), 60)
	assert.equal(int("x/acme-big-latest:tee", { name: "Acme Big Latest (TEE)" }), 60)
	assert.equal(int("big", { name: "Anything (2nd account)" }), 60)
})

test("the borrowed speed follows the same version", () => {
	const estimated = new Map([["acme-big", { tps: 5 }], ["acme-big-5-3", { tps: 120 }], ["acme-big-5-2", { tps: 1 }]])
	assert.equal(rowOf(model(), sources({ estimated })).tps, 120)
})

test("a version that reads both ways is a blank: 4.20 is after 4.7 as a number and before it as a decimal", () => {
	assert.equal(int("big", {}, listing({ "acme-big-4-7": 34, "acme-big-4-20": 9 })), undefined)
	assert.equal(int("big", {}, listing({ "acme-big": 7, "acme-big-4-7": 34, "acme-big-4-20": 9 })), undefined)
	assert.equal(int("big", {}, listing({ "acme-big-4-7": 34, "acme-big-4-20": 9, "acme-big-5": 50 })), 50)
})

test("an explicit version never moves, even under an unversioned name", () => {
	assert.equal(int("acme-big-5-2[1m]"), 50)
	assert.equal(int("acme-big-4-6[1m]"), undefined)
	assert.equal(int("big", { name: "Acme Big 4.6" }), undefined)
})

test("a newest version with no score is a blank, not its predecessor's score nor a bare listing's", () => {
	const small = { family: "acme-small", name: "Acme Small" }
	assert.equal(int("small", small), undefined)
	assert.equal(int("small", small, listing({ "acme-small": 7, "acme-small-3": undefined })), undefined)
	assert.equal(int("big", {}, listing({ "acme-big": 10, "acme-big-5-3": 60 })), 60)
})

test("an id that is the family's full name is a model of its own, on any route or label", () => {
	for (const id of ["x/acme-big", "x/acme-big:free", "acme-big-contributor"]) {
		assert.equal(int(id), undefined)
		assert.equal(int(id, {}, listing({ "acme-big": 10, "acme-big-5-3": 60 })), 10)
	}
})

test("an alias of a family nobody numbers takes the bare listing", () => {
	assert.equal(int("acme-solo-latest", { family: "acme-solo", name: "Acme Solo Latest" }, listing({ "acme-solo": 55 })), 55)
})

test("neither a display name nor a piece of a word makes an alias", () => {
	assert.equal(int("acme-big-code", { name: "Acme Big Code" }), undefined)
	assert.equal(int("acme-big-code"), undefined)
	assert.equal(int("ig"), undefined)
})

test("a dated snapshot keeps its own score, and borrows the undated one when it has none", () => {
	const bench = listing({ "acme-big-5.3-1214": 37, "acme-big-5.3-1017": 31 })
	assert.equal(int("x/acme-big-5.3-1017", { name: "Acme Big 5.3 1017" }, bench), 31)
	assert.equal(int("x/acme-big-5.3-0901", { name: "Acme Big 5.3 0901" }, bench), 37)
	assert.equal(int("x/acme-big-5.3-free", { name: "Acme Big 5.3 1017 Free" }, bench), 31)
	const undated = listing({ "acme-big-5.3-1214": 37, "acme-big-5.3": 40 })
	assert.equal(int("x/acme-big-5.3", { name: "Acme Big 5.3" }, undated), 40)
	assert.equal(int("x/acme-big-5", { name: "Acme Big 5.3 0901" }, listing({ "acme-big-5": 9, "acme-big-5.3": 40 })), 40)
})

test("a plus is part of the name, and a vendor is tried only at the end", () => {
	const bench = listing({ "acme-big": 10, "acme-big-plus": 6 })
	assert.equal(int("x/acme-big-plus", { name: "Acme Big+", family: "acme-big-plus" }, bench), 6)
	assert.equal(int("x/acme-big", { name: "Acme Big" }, bench), 10)
	assert.equal(benchKeys(bench, { name: "Acme Big", modelID: "x/acme-big:free" }).at(-1), "x-acme-big")
})

test("the source's score replaces the catalogue's copy, a listed model with no score included", () => {
	const score = (entry: { int?: number | null }) => rowOf(model(), sources({ estimated: new Map([["acme-big-5-3", entry]]) })).int
	assert.equal(score({ int: 64 }), 64)
	assert.equal(score({ int: null }), undefined)
	// Known for its speed only: an old copy, whose scores are not mixed with today's.
	assert.equal(score({}), 60)
})

test("a provider's own listing outranks another gateway's entry of the same name", () => {
	const bench = buildCatalog({
		other: { models: { "acme-big-5.3-1214": { int: 37 } } },
		p: { models: { "acme-big-5.3": { int: 40 } } },
	})
	const offer = { id: "acme-big-5.3", modelID: "acme-big-5.3", name: "Acme Big 5.3 1214" }
	assert.equal(rowOf(model(offer), sources({ bench })).int, 40)
	assert.equal(rowOf(model({ ...offer, providerID: "q" }), sources({ bench })).int, 37)
})

test("no declared price stays blank, and the Go credit is read by the upstream id", () => {
	const row = rowOf(model(), sources())
	assert.ok(!("input" in row) && !("output" in row))
	const from = sources({ credits: new Map([["big", { credit: 6 }]]) as OfferSources["credits"] })
	assert.equal(rowOf(model({ providerID: "opencode-go", id: "other" }), from).credit, 6)
	assert.equal(rowOf(model(), from).credit, 1)
})
