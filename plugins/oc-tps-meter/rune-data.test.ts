// The Rune client's data layer, tested where it lives: a stubbed GET that pages like the server does, no
// client and no window. What it pins is the shape the panel rests on: a slim record per message, the first
// read as a full walk, the next ones incremental, and a revert point that is never read as "none" on failure.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

import { revertCut, stepOf, summarise } from "./metrics.ts"

const require = createRequire(import.meta.url)

// The package is `"type": "module"`, so Node reads a `.js` under `gui/` as ESM and a plain require fails with
// "require is not defined in ES module scope". Rune's loader takes CommonJS, so the layer is compiled here the
// way that loader runs it: a `module`/`exports` pair and a `require` bound to the file's own directory, as
// `metrics.rune.test.ts` does for the port it reads.
const cache = new Map<string, any>()

const load = (file: string): any => {
	if (cache.has(file)) return cache.get(file)
	const holder: { exports: any } = { exports: {} }
	const folder = file.slice(0, file.lastIndexOf("/") + 1)
	const local = (spec: string) => (spec.slice(0, 1) === "." ? load(folder + spec) : require(spec))
	new Function("module", "exports", "require", readFileSync(file, "utf8"))(holder, holder.exports, local)
	cache.set(file, holder.exports)
	return holder.exports
}

const { slim, createStore } = load(fileURLToPath(new URL("./gui/data.js", import.meta.url)))

const BASE = 1_700_000_000_000

const message = (i: number): any => {
	const created = BASE + i * 1000
	if (i % 2 === 1) {
		return {
			id: "msg-" + i,
			type: "assistant",
			time: { created, firstToken: created + 300, streamed: created + 1300, completed: created + 1500 },
			tokens: { input: 100 + i, output: 50 + (i % 7) * 10, reasoning: 10 + (i % 5) * 5, cache: { read: i % 20, write: i % 3 } },
			model: { providerID: "opencode-go", id: "deepseek-v4" },
			content: [{ type: "text", time: null }, { type: "reasoning", time: { created: created + 350 } }],
			unknown: "dropped",
		}
	}
	return { id: "msg-" + i, type: "user", time: { created }, content: [{ type: "text", time: null }] }
}

/** A history of `count` messages, oldest first, every assistant one closed. */
const history = (count: number): any[] => {
	const all = []
	for (let i = 0; i < count; i += 1) all.push(message(i))
	return all
}

/** The same history with its last step still streaming: no `completed` yet. */
const open = (all: any[]): any[] => {
	const last = all[all.length - 1]
	const time = { created: last.time.created, firstToken: last.time.firstToken, streamed: last.time.streamed }
	return all.slice(0, -1).concat([{ ...last, time }])
}

/** The summary the panel expects, computed the long way over the raw history. */
const expected = (messages: any[], revert?: string) => {
	const cut = revertCut(messages, revert)
	return summarise(cut.messages.filter((m) => m.type === "assistant"))
}

const shape = (summary: any) => ({
	steps: summary.steps.length,
	measured: summary.measured,
	median: summary.median,
	peak: summary.peak,
	totals: summary.totals,
	last: summary.last,
})

/** A GET that pages like the server: newest first, `limit`, `cursor`, and the order on the first request only. */
const server = (messages: any[]) => {
	const state: any = {
		messages: messages.slice(),
		revert: undefined,
		nested: false,
		failSession: false,
		failMessages: false,
		limitBytes: 32 << 20,
		refused: 0,
		messageRequests: 0,
		sessionRequests: 0,
		orderOnCursor: 0,
	}
	state.request = (path: string) => {
		const split = path.indexOf("?")
		const base = split === -1 ? path : path.slice(0, split)
		const query = new URLSearchParams(split === -1 ? "" : path.slice(split + 1))
		if (base.endsWith("/message")) {
			state.messageRequests += 1
			if (state.failMessages) return Promise.resolve({ ok: false, status: 500 })
			const cursor = query.get("cursor")
			if (cursor !== null && query.get("order") !== null) state.orderOnCursor += 1
			const limit = Number(query.get("limit"))
			const offset = cursor ? Number(cursor.slice(1)) : 0
			const all = state.messages
			const data = []
			for (let i = all.length - 1 - offset; i >= 0 && data.length < limit; i -= 1) data.push(all[i])
			const reached = offset + data.length
			const json = { data, cursor: { next: reached < all.length ? "p" + reached : null, previous: null } }
			const text = JSON.stringify(json)
			if (Buffer.byteLength(text) > state.limitBytes) {
				state.refused += 1
				return Promise.resolve({
					ok: false,
					status: 0,
					error:
						"GET " +
						path +
						": body length Some(" +
						Buffer.byteLength(text) +
						") exceeds " +
						state.limitBytes +
						" bytes",
				})
			}
			return Promise.resolve({ ok: true, status: 200, json, text })
		}
		if (/^\/api\/session\/[^/]+$/.test(base)) {
			state.sessionRequests += 1
			if (state.failSession) return Promise.resolve({ ok: false, status: 500, error: "session down" })
			const revert = state.revert === undefined ? undefined : { messageID: state.revert }
			return Promise.resolve({
				ok: true,
				status: 200,
				json: state.nested ? { data: { id: "ses-1", revert } } : { id: "ses-1", revert },
			})
		}
		return Promise.resolve({ ok: false, status: 404, error: "no route" })
	}
	return state
}

const store = (state: any) => createStore({ request: state.request, now: () => 42 })

test("slim keeps the fields the metric reads and nothing else", () => {
	const raw = {
		id: "msg-1",
		type: "assistant",
		unknown: "dropped",
		extra: { deep: true },
		time: { created: 1000, firstToken: 1300, streamed: 2300, completed: 2500, spent: 99 },
		tokens: { input: 10, output: 20, reasoning: 5, cache: { read: 3, write: 1, hit: true }, total: 999 },
		model: { providerID: "opencode-go", id: "deepseek-v4", variant: "x" },
		content: [
			{ type: "text", time: { created: 5 }, text: "hello" },
			{ type: "reasoning", time: { created: 7 }, text: "thinking" },
			{ type: "tool", time: { created: 9 } },
		],
	}
	assert.deepEqual(slim(raw), {
		id: "msg-1",
		type: "assistant",
		time: { created: 1000, firstToken: 1300, streamed: 2300, completed: 2500 },
		tokens: { input: 10, output: 20, reasoning: 5, cache: { read: 3, write: 1 } },
		model: { providerID: "opencode-go", id: "deepseek-v4" },
		content: [{ type: "reasoning", time: { created: 7 } }],
	})
	// A non-finite number cannot measure a window, so it is dropped rather than copied.
	assert.deepEqual(slim({ id: "m", time: { created: 5, completed: Infinity } }).time, { created: 5 })
})

test("the first read equals the metric computed over the whole history", async () => {
	const all = history(450)
	const state = server(all)
	const reading = await store(state).read("ses-1")
	assert.equal(reading.truncated, false)
	assert.equal(reading.revertLost, false)
	assert.deepEqual(shape(reading.summary), shape(expected(all)))
	assert.equal(reading.summary.steps.length, 225)
})

test("a read with nothing new asks one page and answers the same summary object", async () => {
	const all = history(450)
	const state = server(all)
	const one = store(state)
	const first = await one.read("ses-1")
	state.messageRequests = 0
	state.sessionRequests = 0
	const second = await one.read("ses-1")
	assert.equal(state.messageRequests, 1)
	assert.equal(state.sessionRequests, 1)
	assert.equal(state.orderOnCursor, 0)
	assert.strictEqual(second.summary, first.summary)
})

test("an incremental read merges new messages and the closed last step", async () => {
	const before = open(history(450))
	const state = server(before)
	const one = store(state)
	const first = await one.read("ses-1")
	// The last step closes and three more messages arrive.
	const after = before.concat([message(450), message(451), message(452)])
	state.messages = after
	state.messageRequests = 0
	const second = await one.read("ses-1")
	assert.notStrictEqual(second.summary, first.summary)
	assert.deepEqual(shape(second.summary), shape(expected(after)))
	assert.ok(state.messageRequests <= Math.ceil(after.length / 50), "read " + state.messageRequests + " pages")
})

test("a history over the cap is truncated at MAX", async () => {
	const all = []
	for (let i = 0; i < 2100; i += 1) all.push(message(i))
	const state = server(all)
	const reading = await store(state).read("ses-1")
	assert.equal(reading.truncated, true)
	// The oldest hundred fell outside the window: what stays is the newest 2,000.
	assert.deepEqual(shape(reading.summary), shape(expected(all.slice(100))))
})

test("a revert inside the history cuts the tail", async () => {
	const all = history(450)
	const state = server(all)
	state.revert = "msg-400"
	state.nested = true
	const reading = await store(state).read("ses-1")
	assert.equal(reading.revertLost, false)
	assert.deepEqual(shape(reading.summary), shape(expected(all, "msg-400")))
})

test("a revert older than the read window is lost, and says so", async () => {
	const all = []
	for (let i = 0; i < 2100; i += 1) all.push(message(i))
	const state = server(all)
	state.revert = "msg-0"
	const reading = await store(state).read("ses-1")
	assert.equal(reading.truncated, true)
	assert.equal(reading.revertLost, true)
	assert.deepEqual(shape(reading.summary), shape(expected(all.slice(100))))
})

test("a failed session request is never read as no revert", async () => {
	const state = server(history(10))
	state.failSession = true
	await assert.rejects(store(state).read("ses-1"), {
		message: "the revert point could not be read (session down)",
	})
})

test("a failed message request rejects with its status", async () => {
	const state = server(history(10))
	state.failMessages = true
	await assert.rejects(store(state).read("ses-1"), { message: "HTTP 500" })
})

test("a page the app refuses for its size is asked again smaller and loses nothing", async () => {
	const all = history(450)
	const state = server(all)
	state.limitBytes = 20_000
	const reading = await store(state).read("ses-1")
	assert.ok(state.refused > 0, "the stub refused at least one page")
	assert.equal(reading.truncated, false)
	assert.equal(reading.revertLost, false)
	assert.deepEqual(shape(reading.summary), shape(expected(all)))
})

test("a single message over the app's limit is an error, not a silent gap", async () => {
	const state = server(history(10))
	state.limitBytes = 100
	await assert.rejects(store(state).read("ses-1"), { message: /exceeds 100 bytes/ })
})

test("a refused header page is walked page by page and still finds the step", async () => {
	const all = history(450)
	for (let i = 442; i < 450; i += 1) {
		all[i] = { id: "msg-" + i, type: "user", time: all[i].time, content: all[i].content }
	}
	// The newest 8 are user messages; the nearest assistant step within the header's 10 is msg-441.
	const state = server(all)
	state.limitBytes = 1000
	const head = await store(state).header("ses-1")
	assert.ok(state.refused > 0, "the stub refused at least one header page")
	assert.equal(head.step.id, "msg-441")
})

test("header returns the newest measured step and the revert flag", async () => {
	const all = history(450)
	const state = server(all)
	state.revert = "msg-10"
	const one = store(state)
	const head = await one.header("ses-1")
	assert.equal(head.reverted, true)
	assert.equal(head.step.id, "msg-449")
	assert.equal(head.step.tps, stepOf(all[449]).tps)
	const plain = server(history(450))
	assert.equal((await store(plain).header("ses-1")).reverted, false)
})

test("a confirmed revert discards the messages it undid", async () => {
	const all = history(450)
	const state = server(all)
	state.revert = "msg-400"
	const one = store(state)
	const staged = await one.read("ses-1")
	assert.deepEqual(shape(staged.summary), shape(expected(all, "msg-400")))
	// Confirming deletes the pointed message and everything newer on the server, and clears the revert.
	state.messages = all.slice(0, 400)
	state.revert = undefined
	const settled = await one.read("ses-1")
	assert.deepEqual(shape(settled.summary), shape(expected(state.messages)))
	assert.equal(settled.summary.steps.length, 200)
})

test("a drop during a read wins over the read that was in flight", async () => {
	const all = history(450)
	const state = server(all)
	const real = state.request
	let requests = 0
	let release: (() => void) | undefined
	const blocked = new Promise<void>((resolve) => {
		release = resolve
	})
	const one = createStore({
		request: (path: string) => {
			if (path.indexOf("/message") !== -1) {
				requests += 1
				if (requests === 2) return blocked.then(() => real(path))
			}
			return real(path)
		},
		now: () => 42,
	})
	const inFlight = one.read("ses-1")
	await new Promise((resolve) => setTimeout(resolve, 0))
	one.drop("ses-1")
	// The history shrinks while that walk is still holding the first page.
	state.messages = all.slice(0, 4)
	release!()
	const stale = await inFlight
	assert.ok(stale.summary.steps.length > 2, "the abandoned walk is answered, not stored")
	const fresh = await one.read("ses-1")
	assert.deepEqual(shape(fresh.summary), shape(expected(state.messages)))
	assert.equal(fresh.summary.steps.length, 2)
})

test("an incremental read past one tail page stays chronological", async () => {
	const before = history(450)
	const state = server(before)
	state.revert = "msg-560"
	const one = store(state)
	const first = await one.read("ses-1")
	assert.deepEqual(shape(first.summary), shape(expected(before, "msg-560")))
	// One hour of work arrives at once: 120 messages, more than two tail pages.
	const after = before.slice()
	for (let i = 450; i < 570; i += 1) after.push(message(i))
	state.messages = after
	const second = await one.read("ses-1")
	assert.equal(second.summary.steps.length, 280)
	assert.equal(second.summary.last.id, "msg-559")
	assert.deepEqual(shape(second.summary), shape(expected(after, "msg-560")))
})

test("a revert staged and confirmed between two reads is caught", async () => {
	const all = history(60)
	const state = server(all)
	const one = store(state)
	await one.read("ses-1")
	// The panel is hidden while the user makes and confirms a revert: the newest 12 messages are deleted, three
	// new ones arrive, and the revert point is undefined in both responses.
	const after = all.slice(0, 48).concat([message(60), message(61), message(62)])
	state.messages = after
	const second = await one.read("ses-1")
	assert.deepEqual(shape(second.summary), shape(expected(after)))
})

test("a session at the cap stays incremental and bounded", async () => {
	const all = open(history(2100))
	const state = server(all)
	const one = store(state)
	const first = await one.read("ses-1")
	assert.equal(first.truncated, true)
	assert.deepEqual(shape(first.summary), shape(expected(all.slice(100))))
	// The step that was streaming closes and two messages arrive.
	const after = all.slice(0, -1).concat([message(2099), message(2100), message(2101)])
	state.messages = after
	state.messageRequests = 0
	state.sessionRequests = 0
	const second = await one.read("ses-1")
	assert.equal(state.messageRequests, 1)
	assert.equal(state.sessionRequests, 1)
	assert.equal(second.truncated, true)
	assert.deepEqual(shape(second.summary), shape(expected(after.slice(102))))
})
