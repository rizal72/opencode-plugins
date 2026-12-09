// Parity: the Rune port must answer exactly what the reading side answers. Every exported symbol of
// ./metrics.ts is read twice, once from the TypeScript and once from the CommonJS port, over the same fixtures.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

import {
	atRightEnd,
	byModel,
	closed,
	followAfter,
	isSlow,
	median,
	MIN_SPAN_MS,
	MIN_TOKENS,
	p95,
	revertCut,
	scaleOf,
	SLOW_TTFT_MS,
	stepOf,
	summarise,
	BAR_PX,
	STEP_PX,
	visibleRange,
	type StepMessage,
} from "./metrics.ts"

const require = createRequire(import.meta.url)

// The package is `"type": "module"`, so Node reads a `.js` under `rune/` as ESM and a plain require fails with
// "module is not defined in ES module scope". Rune's loader takes CommonJS, so the port is compiled here the way
// that loader runs it: a `module`/`exports` pair and the test's own `require` in scope.
const loadCommonJS = (relative: string): any => {
	const file = fileURLToPath(new URL(relative, import.meta.url))
	const holder: { exports: any } = { exports: {} }
	new Function("module", "exports", "require", readFileSync(file, "utf8"))(
		holder,
		holder.exports,
		require,
	)
	return holder.exports
}

const rune: any = loadCommonJS("./rune/metrics.js")

const message = (over: Partial<StepMessage> = {}): StepMessage => ({
	id: "msg-1",
	time: { created: 1_000, firstToken: 1_400, streamed: 3_400, completed: 3_500 },
	tokens: { input: 100, output: 80, reasoning: 20, cache: { read: 0, write: 0 } },
	model: { providerID: "opencode-go", id: "deepseek-v4" },
	...over,
})

// One message per shape the panel has to tell apart.
const measured = message({ id: "measured" })
const tooFewTokens = message({ id: "too-few-tokens", tokens: { output: 12, reasoning: 4 } })
const tooShortSpan = message({
	id: "too-short-span",
	time: { created: 1_000, firstToken: 1_400, streamed: 1_500, completed: 1_600 },
})
const reasoningOnly = message({
	id: "reasoning-only",
	time: { created: 1_000, streamed: 3_400, completed: 3_500 },
	content: [{ type: "reasoning", time: { created: 1_400 } }, { type: "text", time: null }],
})
const noTime: StepMessage = { id: "no-time", tokens: { output: 100, reasoning: 20 } }
const open: StepMessage = {
	id: "open",
	time: { created: 9_000, firstToken: 9_400, streamed: 11_400 },
	tokens: { input: 900, output: 80, reasoning: 20, cache: { read: 5_000, write: 200 } },
	model: { providerID: "anthropic", id: "opus" },
}
const toolOnly = message({
	id: "tool-only",
	time: { created: 1_000, streamed: 3_400, completed: 3_500 },
	content: [{ type: "tool", time: { created: 3_100 } }],
})
const messages = [measured, tooFewTokens, tooShortSpan, reasoningOnly, noTime, open, toolOnly]

test("the constants are the same number", () => {
	assert.equal(rune.MIN_TOKENS, MIN_TOKENS)
	assert.equal(rune.MIN_SPAN_MS, MIN_SPAN_MS)
	assert.equal(rune.SLOW_TTFT_MS, SLOW_TTFT_MS)
	assert.equal(rune.BAR_PX, BAR_PX)
	assert.equal(rune.STEP_PX, STEP_PX)
	assert.deepEqual(Object.keys(rune).sort(), [
		"BAR_PX",
		"MIN_SPAN_MS",
		"MIN_TOKENS",
		"SLOW_TTFT_MS",
		"STEP_PX",
		"atRightEnd",
		"byModel",
		"closed",
		"followAfter",
		"isSlow",
		"median",
		"p95",
		"revertCut",
		"scaleOf",
		"stepOf",
		"summarise",
		"visibleRange",
	])
})

test("closed: a step is history only once it is completed", () => {
	for (const one of messages) assert.deepEqual(rune.closed(one), closed(one))
	assert.deepEqual(rune.closed(noTime), false)
	assert.deepEqual(rune.closed(open), false)
})

test("stepOf: every message shape lands on the same step", () => {
	// The cases the fixtures carry: measured, under MIN_TOKENS, under MIN_SPAN_MS, a reasoning-part only time,
	// no `time`, a tool-only part, and an open message.
	for (const one of messages) assert.deepEqual(rune.stepOf(one), stepOf(one))
	assert.deepEqual(rune.stepOf(measured), {
		id: "measured",
		created: 1_000,
		tokens: 100,
		tps: 50,
		ttft: 400,
		model: "opencode-go/deepseek-v4",
		measured: true,
	})
	assert.equal(rune.stepOf(tooFewTokens).measured, false)
	assert.equal(rune.stepOf(tooShortSpan).measured, false)
	assert.equal(rune.stepOf(reasoningOnly).tps, 50)
	assert.equal(rune.stepOf(toolOnly).measured, false)
	assert.equal(rune.stepOf(noTime).measured, false)
})

test("isSlow: above the threshold, and never on a missing wait", () => {
	for (const wait of [undefined, 0, SLOW_TTFT_MS, SLOW_TTFT_MS + 1, SLOW_TTFT_MS * 4]) {
		assert.deepEqual(rune.isSlow(wait), isSlow(wait))
	}
	assert.equal(rune.isSlow(undefined), false)
	assert.equal(rune.isSlow(SLOW_TTFT_MS), false)
	assert.equal(rune.isSlow(SLOW_TTFT_MS + 1), true)
})

test("median: nothing, an odd count and an even count", () => {
	const lists = [[], [10], [10, 20, 100], [10, 20, 100, 400], [5, 5]]
	for (const list of lists) assert.deepEqual(rune.median(list), median(list))
	assert.equal(rune.median([]), undefined)
	assert.equal(rune.median([10, 20, 100]), 20)
	assert.equal(rune.median([10, 20, 100, 400]), 60)
})

test("p95 and scaleOf: a hundred values with one freak", () => {
	const hundred = Array.from({ length: 100 }, (_, index) => (index === 99 ? 10_000 : 100))
	for (const list of [[], [100], [1, 2, 3], hundred]) {
		assert.deepEqual(rune.p95(list), p95(list))
		assert.deepEqual(rune.scaleOf(list), scaleOf(list))
	}
	assert.equal(rune.p95(hundred), 100)
	assert.equal(rune.scaleOf(hundred), 200)
})

test("revertCut: found, not found, and no revert at all", () => {
	const list: StepMessage[] = [
		{ id: "u1", type: "user", time: { created: 1_000 } },
		{ id: "a1", type: "assistant", time: { created: 2_000, completed: 2_100 } },
		{ id: "u2", type: "user", time: { created: 3_000 } },
		{ id: "a2", type: "assistant", time: { created: 4_000, completed: 4_100 } },
	]
	for (const id of ["u2", "u1", "a2", "gone", undefined]) assert.deepEqual(rune.revertCut(list, id), revertCut(list, id))
	assert.equal(rune.revertCut(list, "u2").found, true)
	assert.equal(rune.revertCut(list, "gone").found, false)
	assert.equal(rune.revertCut(list, "gone").messages.length, 4)
	assert.equal(list.length, 4)
})

test("byModel: two models, measured steps only, and a tie broken by name", () => {
	const at = (id: string, created: number, tokens: number, model: StepMessage["model"]) =>
		message({
			id,
			model,
			time: { created, firstToken: created + 400, streamed: created + 2_400, completed: created + 2_500 },
			tokens: { output: tokens, reasoning: 0 },
		})
	const fast = { providerID: "opencode-go", id: "deepseek-v4" }
	const slow = { providerID: "anthropic", id: "opus" }
	const twoModels = summarise([
		at("a", 1_000, 20, fast),
		at("b", 1_500, 40, fast),
		at("c", 2_000, 60, fast),
		at("d", 3_000, 200, slow),
		at("e", 4_000, 100, slow),
		message({ id: "f", model: { providerID: "local", id: "tiny" }, time: { created: 5_000, completed: 5_100 }, tokens: { output: 4 } }),
	]).steps
	const tie = summarise([at("g", 1_000, 200, slow), at("h", 2_000, 20, fast)]).steps
	for (const steps of [[], twoModels, tie]) assert.deepEqual(rune.byModel(steps), byModel(steps))
	assert.deepEqual(
		rune.byModel(twoModels).map((row: { model: string }) => row.model),
		["opencode-go/deepseek-v4", "anthropic/opus"],
	)
	assert.deepEqual(
		rune.byModel(tie).map((row: { model: string }) => row.model),
		["anthropic/opus", "opencode-go/deepseek-v4"],
	)
})

test("visibleRange: count zero, scrolled past the end, and every window between", () => {
	const cases: [number, number, number][] = [
		[0, 0, 100],
		[0, 500, 40],
		[10, 0, 24],
		[10, 8, 16],
		[10, 8, 17],
		[10, 10_000, 40],
		[10, 8, 0],
		[1, 0, 100],
	]
	for (const [count, scrollLeft, viewport] of cases) {
		assert.deepEqual(rune.visibleRange(count, scrollLeft, viewport), visibleRange(count, scrollLeft, viewport))
	}
	assert.deepEqual(rune.visibleRange(0, 0, 100), { first: 0, last: -1 })
	assert.deepEqual(rune.visibleRange(10, 10_000, 40), { first: 9, last: 9 })
})

test("atRightEnd and followAfter: only the user's own scroll moves the latch", () => {
	const windows: [number, number, number][] = [
		[0, 40, 100],
		[0, 100, 100],
		[59, 100, 40],
		[58, 100, 40],
		[0, 100, 40],
	]
	for (const [scrollLeft, scrollWidth, clientWidth] of windows) {
		assert.deepEqual(rune.atRightEnd(scrollLeft, scrollWidth, clientWidth), atRightEnd(scrollLeft, scrollWidth, clientWidth))
	}
	const events = [
		{ user: true, scrollLeft: 100, scrollWidth: 1_000, clientWidth: 400 },
		{ user: true, scrollLeft: 600, scrollWidth: 1_000, clientWidth: 400 },
		{ user: false, scrollLeft: 600, scrollWidth: 1_000, clientWidth: 400 },
		{ user: false, scrollLeft: 0, scrollWidth: 1_000, clientWidth: 400 },
	]
	for (const current of [true, false]) {
		for (const event of events) assert.deepEqual(rune.followAfter(current, event), followAfter(current, event))
	}
	assert.equal(rune.followAfter(false, events[2]), false)
	assert.equal(rune.followAfter(false, events[1]), true)
	assert.equal(rune.followAfter(false, events[3]), false)
})

test("summarise: the same six-message mixed list answers the same summary", () => {
	const mixed: StepMessage[] = [
		message({ id: "a", time: { created: 3_000, firstToken: 3_400, streamed: 5_400, completed: 5_500 } }),
		message({
			id: "b",
			model: { providerID: "anthropic", id: "opus" },
			time: { created: 1_000, firstToken: 1_400, streamed: 3_400, completed: 3_500 },
			tokens: { input: 50, output: 40, reasoning: 10, cache: { read: 200, write: 50 } },
		}),
		message({ id: "c", time: { created: 2_000, firstToken: 2_400, streamed: 4_400, completed: 4_500 }, tokens: { output: 4, reasoning: 0 } }),
		open,
		noTime,
		reasoningOnly,
	]
	assert.deepEqual(rune.summarise(mixed), summarise(mixed))
	const summary = rune.summarise(mixed)
	assert.deepEqual(
		summary.steps.map((step: { id: string }) => step.id),
		["b", "reasoning-only", "c", "a"],
	)
	assert.equal(summary.measured, 3)
	assert.equal(summary.last.id, "a")
	for (const list of [[], [open], [noTime], messages]) assert.deepEqual(rune.summarise(list), summarise(list))
})
