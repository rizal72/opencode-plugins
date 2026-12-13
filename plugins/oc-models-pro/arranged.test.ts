// What a client with no state of its own asks for: the list already filtered, sorted and blocked, so
// the rules the desktop keeps in its own memo live here once and both surfaces get them.
//
// No model is named: a fixture is a shape, not a fact about today's catalogue.
import assert from "node:assert/strict"
import { test } from "node:test"

import { arrangeFor, type Row, type Section } from "./rows.ts"

/** A paid row by default; `over` is the only thing a case varies. */
const row = (over: Partial<Row> = {}): Row => ({
	name: "Model",
	providerID: "p",
	modelID: "m",
	provider: "Provider",
	tag: "PR",
	input: 1,
	output: 1,
	credit: 1,
	enabled: true,
	...over,
})

const key = (entry: Row) => entry.providerID + "/" + entry.modelID
const flat = (sections: Section[]) => sections.flatMap((section) => section.rows)
const names = (sections: Section[]) => flat(sections).map((entry) => entry.name)

test("int descends and puts the rows with no score last", () => {
	const rows = [
		row({ name: "low", providerID: "a", modelID: "low", int: 10 }),
		row({ name: "blank", providerID: "a", modelID: "blank" }),
		row({ name: "high", providerID: "a", modelID: "high", int: 90 }),
	]
	const sections = arrangeFor(rows, { sort: "int", direction: "desc", scope: "all", grouped: true })
	assert.deepEqual(names(sections), ["high", "low", "blank"])
})

test("int ascending keeps the blanks last too: flipping a column never heads it with blanks", () => {
	const rows = [
		row({ name: "low", providerID: "a", modelID: "low", int: 10 }),
		row({ name: "blank", providerID: "a", modelID: "blank" }),
		row({ name: "high", providerID: "a", modelID: "high", int: 90 }),
	]
	const sections = arrangeFor(rows, { sort: "int", direction: "asc", scope: "all", grouped: true })
	assert.deepEqual(names(sections), ["low", "high", "blank"])
})

test("paying keeps the free row in use and drops every other free row", () => {
	const used = row({ name: "used", providerID: "a", modelID: "used", input: 0, output: 0 })
	const rows = [
		used,
		row({ name: "free", providerID: "a", modelID: "free", input: 0, output: 0 }),
		row({ name: "paid", providerID: "a", modelID: "paid", input: 2, output: 2 }),
	]
	const paying = arrangeFor(rows, { sort: "name", scope: "paying", grouped: true, inUse: key(used) })
	assert.deepEqual(names(paying).sort(), ["paid", "used"])

	const all = arrangeFor(rows, { sort: "name", scope: "all", grouped: true, inUse: key(used) })
	assert.deepEqual(names(all).sort(), ["free", "paid", "used"])
})

test("paying leaves no empty block for a provider whose rows were all free", () => {
	const rows = [
		row({ name: "free", providerID: "a", modelID: "free", provider: "A", input: 0, output: 0 }),
		row({ name: "paid", providerID: "b", modelID: "paid", provider: "B" }),
	]
	const sections = arrangeFor(rows, { sort: "name", scope: "paying", grouped: true })
	assert.deepEqual(sections.map((section) => section.title), ["B"])
	assert.ok(sections.every((section) => section.rows.length > 0))
})

test("the row in use leads the first block, grouped", () => {
	const used = row({ name: "used", providerID: "b", modelID: "used", provider: "B", input: 3, output: 3 })
	const rows = [
		row({ name: "first", providerID: "a", modelID: "first", provider: "A" }),
		row({ name: "sibling", providerID: "b", modelID: "sibling", provider: "B" }),
		used,
	]
	const sections = arrangeFor(rows, { sort: "name", scope: "all", grouped: true, inUse: key(used) })
	assert.equal(sections[0].title, "B")
	assert.equal(sections[0].rows[0], used)
})

test("the row in use leads the first block, flat", () => {
	const used = row({ name: "used", providerID: "b", modelID: "used", provider: "B", input: 3, output: 3 })
	const rows = [
		row({ name: "first", providerID: "a", modelID: "first", provider: "A" }),
		row({ name: "free", providerID: "a", modelID: "free", provider: "A", input: 0, output: 0 }),
		used,
	]
	const sections = arrangeFor(rows, { sort: "name", scope: "all", grouped: false, inUse: key(used) })
	assert.equal(sections[0].rows[0], used)
	assert.equal(sections[0].title, undefined)
	assert.equal(sections[sections.length - 1].title, "Free")
	assert.equal(flat(sections).filter((entry) => entry === used).length, 1)
})

test("a disabled row never appears, even when it is the one in use", () => {
	const off = row({ name: "off", providerID: "a", modelID: "off", enabled: false })
	const rows = [off, row({ name: "on", providerID: "a", modelID: "on" })]
	for (const grouped of [true, false]) {
		const sections = arrangeFor(rows, { sort: "name", scope: "all", grouped, inUse: key(off) })
		assert.deepEqual(names(sections), ["on"])
	}
})

test("no direction reads exactly like the order's natural direction", () => {
	const rows = [
		row({ name: "cheap", providerID: "a", modelID: "cheap", input: 1, output: 1, int: 20 }),
		row({ name: "dear", providerID: "a", modelID: "dear", input: 8, output: 8, int: 70 }),
		row({ name: "blank", providerID: "a", modelID: "blank", input: 4, output: 4 }),
	]
	// "effective" reads up, "int" reads down: both natural directions are covered.
	const up = names(arrangeFor(rows, { sort: "effective", scope: "all", grouped: true }))
	assert.deepEqual(up, names(arrangeFor(rows, { sort: "effective", direction: "asc", scope: "all", grouped: true })))
	assert.equal(up[0], "cheap")

	const down = names(arrangeFor(rows, { sort: "int", scope: "all", grouped: true }))
	assert.deepEqual(down, names(arrangeFor(rows, { sort: "int", direction: "desc", scope: "all", grouped: true })))
	assert.equal(down[0], "dear")
	assert.equal(down[down.length - 1], "blank")
})

test("favorites keeps the starred rows and the one in use, and nothing else", () => {
	const used = row({ name: "used", providerID: "b", modelID: "used", provider: "B" })
	const star = row({ name: "star", providerID: "a", modelID: "star", provider: "A" })
	const rows = [star, row({ name: "other", providerID: "a", modelID: "other", provider: "A" }), used]
	const sections = arrangeFor(rows, {
		sort: "name",
		scope: "favorites",
		grouped: true,
		favorites: [key(star)],
		inUse: key(used),
	})
	assert.deepEqual(names(sections).sort(), ["star", "used"])
	// An empty list is a filter, not the absence of one.
	assert.deepEqual(names(arrangeFor(rows, { sort: "name", scope: "favorites", grouped: true })), [])
})

test("recent reads the list first, in its own order, and the rest after", () => {
	const rows = [
		row({ name: "old", providerID: "a", modelID: "old" }),
		row({ name: "fresh", providerID: "a", modelID: "fresh" }),
		row({ name: "middle", providerID: "a", modelID: "middle" }),
		row({ name: "never", providerID: "a", modelID: "never" }),
	]
	const sections = arrangeFor(rows, {
		sort: "recent",
		scope: "all",
		grouped: true,
		recent: ["a/fresh", "a/middle"],
	})
	const order = names(sections)
	assert.deepEqual(order.slice(0, 2), ["fresh", "middle"])
	assert.equal(order.length, 4)
	assert.deepEqual(order.slice(2).sort(), ["never", "old"])
})