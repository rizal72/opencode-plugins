// oc-tps-meter — the Rune client's data layer: reads a session's messages over an injected GET and keeps one
// slim record per message, so a 600 KB history never sits in the client's 64 MB heap. The metric itself is
// `metrics.js`, a port of the TypeScript the GUI half uses.
"use strict"

const metrics = require("./metrics.js")

const PAGE = 200
const TAIL = 50
const MAX = 2000
const HEADER_PAGE = 10

function finite(value) {
	return typeof value === "number" && isFinite(value) ? value : undefined
}

function text(value) {
	return typeof value === "string" ? value : undefined
}

function copyTime(time) {
	const out = {}
	if (!time) return out
	const created = finite(time.created)
	if (created !== undefined) out.created = created
	const firstToken = finite(time.firstToken)
	if (firstToken !== undefined) out.firstToken = firstToken
	const streamed = finite(time.streamed)
	if (streamed !== undefined) out.streamed = streamed
	const completed = finite(time.completed)
	if (completed !== undefined) out.completed = completed
	return out
}

function copyTokens(tokens) {
	const out = {}
	if (!tokens) return out
	const input = finite(tokens.input)
	if (input !== undefined) out.input = input
	const output = finite(tokens.output)
	if (output !== undefined) out.output = output
	const reasoning = finite(tokens.reasoning)
	if (reasoning !== undefined) out.reasoning = reasoning
	const cache = tokens.cache
	if (cache) {
		const read = finite(cache.read)
		const write = finite(cache.write)
		if (read !== undefined || write !== undefined) {
			const held = {}
			if (read !== undefined) held.read = read
			if (write !== undefined) held.write = write
			out.cache = held
		}
	}
	return out
}

/** Only the reasoning parts: they are what a message recorded before `firstToken` measures from, and nothing
 *  else in the content is ever read. */
function copyContent(content) {
	const out = []
	if (!content || typeof content.length !== "number") return out
	for (let i = 0; i < content.length; i += 1) {
		const part = content[i]
		if (!part || part.type !== "reasoning") continue
		const held = { type: "reasoning", time: {} }
		const created = finite(part.time ? part.time.created : undefined)
		if (created !== undefined) held.time.created = created
		out.push(held)
	}
	return out
}

/** One record per message, carrying only what `stepOf`, `closed`, `summarise` and `revertCut` read. */
function slim(message) {
	const held = message || {}
	const model = held.model || {}
	const out = {
		id: text(held.id) || "",
		type: text(held.type) || "",
		time: copyTime(held.time),
		tokens: copyTokens(held.tokens),
		model: {},
		content: copyContent(held.content),
	}
	const providerID = text(model.providerID)
	if (providerID !== undefined) out.model.providerID = providerID
	const id = text(model.id)
	if (id !== undefined) out.model.id = id
	return out
}

/** A step is closed only once `completed` is there, exactly as `metrics.closed` reads it. */
function closed(message) {
	return message && message.time && message.time.completed !== undefined ? true : false
}

function noop() {}

function createStore(options) {
	const held = options || {}
	const request = held.request
	const now = held.now || Date.now
	/** Session id -> its slim records, its order oldest first and its memoised summary. */
	const states = new Map()
	/** Session id -> the tail of its read chain. */
	const queues = new Map()
	/** Session id -> a counter `drop` bumps: a read that finds it changed does not write its state back. */
	const generations = new Map()

	function generationOf(sessionId) {
		const current = generations.get(sessionId)
		return current === undefined ? 0 : current
	}

	function reasonOf(response) {
		if (response && response.error) return String(response.error)
		return "HTTP " + (response && response.status !== undefined ? response.status : "unknown")
	}

	function get(path) {
		return Promise.resolve(request(path)).then(function (response) {
			if (!response || !response.ok) throw new Error(reasonOf(response))
			return response.json
		})
	}

	/** The revert point, when the session carries a staged revert. A failure is thrown, never read as "none". */
	function revertOf(sessionId) {
		return get("/api/session/" + sessionId).then(
			function (json) {
				const body = json || {}
				let revert = body.revert
				if (revert === undefined && body.data) revert = body.data.revert
				if (!revert) return undefined
				return text(revert.messageID)
			},
			function (error) {
				const reason = error instanceof Error ? error.message : String(error)
				throw new Error("the revert point could not be read (" + reason + ")")
			},
		)
	}

	/** The order belongs to the first request only: a cursor carries its own direction. */
	function messagesPath(sessionId, limit, cursor) {
		let path = "/api/session/" + sessionId + "/message?limit=" + limit
		if (cursor) path += "&cursor=" + encodeURIComponent(cursor)
		else path += "&order=desc"
		return path
	}

	function pageOf(json) {
		const body = json || {}
		const data = body.data
		const next = body.cursor ? body.cursor.next : undefined
		return {
			messages: data && typeof data.length === "number" ? data : [],
			next: next === undefined || next === null ? undefined : next,
		}
	}

	/** The messages a read handed back, slimmed page by page so the raw history never sits in memory, and
	 *  whether the history was cut at MAX. */
	function pagesRead(sessionId) {
		const collected = []
		let cursor
		let truncated = false
		function one() {
			return get(messagesPath(sessionId, PAGE, cursor)).then(function (json) {
				const page = pageOf(json)
				for (let i = 0; i < page.messages.length; i += 1) collected.push(slim(page.messages[i]))
				if (!page.next) return false
				if (collected.length >= MAX) {
					truncated = true
					return false
				}
				cursor = page.next
				return true
			}).then(function (again) {
				return again ? one() : undefined
			})
		}
		return one().then(function () {
			return { messages: collected, truncated: truncated }
		})
	}

	/** Assistant messages only are steps; the user and compaction ones existed for the cut. */
	function summariseState(state, revert) {
		const messages = []
		for (let i = 0; i < state.order.length; i += 1) messages.push(state.items.get(state.order[i]))
		const cut = metrics.revertCut(messages, revert)
		const kept = []
		for (let i = 0; i < cut.messages.length; i += 1) {
			if (cut.messages[i].type === "assistant") kept.push(cut.messages[i])
		}
		return { summary: metrics.summarise(kept), found: cut.found }
	}

	function reading(state, revert) {
		return {
			readAt: now(),
			summary: state.summary,
			truncated: state.truncated,
			revertLost: revert !== undefined && !state.found && state.truncated,
		}
	}

	/** A full walk, kept oldest first: the revert cut needs the real order. */
	function firstRead(sessionId, revert) {
		const generation = generationOf(sessionId)
		return pagesRead(sessionId).then(function (page) {
			const state = { items: new Map(), order: [], summary: undefined, found: false, truncated: page.truncated, revert: revert }
			for (let i = page.messages.length - 1; i >= 0; i -= 1) {
				const message = page.messages[i]
				const key = message.id || "~" + i
				if (!state.items.has(key)) state.order.push(key)
				state.items.set(key, message)
			}
			const computed = summariseState(state, revert)
			state.summary = computed.summary
			state.found = computed.found
			// A drop that landed while this walk was running owns the session: answer, but do not store.
			if (generationOf(sessionId) === generation) states.set(sessionId, state)
			return reading(state, revert)
		})
	}

	/** The tail walk is gathered first and merged oldest page first, so a message that arrived after the last
	 *  read still lands after everything held. It stops once it has reached the newest stored message: everything
	 *  older is history the server cannot have changed. The store stays bounded at MAX by dropping the oldest. */
	function incrementalRead(sessionId, state, revert) {
		const anchor = state.order.length > 0 ? state.order[state.order.length - 1] : undefined
		const pages = []
		let cursor
		let incoming = 0
		let sawAnchor = false
		function one() {
			return get(messagesPath(sessionId, TAIL, cursor)).then(function (json) {
				const page = pageOf(json)
				const held = []
				for (let i = 0; i < page.messages.length; i += 1) {
					const message = slim(page.messages[i])
					held.push(message)
					const key = message.id
					if (anchor !== undefined && key === anchor) sawAnchor = true
					if (!key || state.items.get(key) === undefined) incoming += 1
				}
				pages.push(held)
				if (anchor === undefined || sawAnchor) return false
				if (!page.next) return false
				cursor = page.next
				return true
			}).then(function (again) {
				return again ? one() : undefined
			})
		}
		return one().then(function () {
			// The newest stored message is gone: a revert was staged and confirmed while nobody was reading, so
			// the state holds messages the server has deleted. The whole session is read again.
			if (anchor !== undefined && !sawAnchor) return firstRead(sessionId, revert)
			// A gap wider than MAX cannot be bridged by merging either.
			if (incoming > MAX) return firstRead(sessionId, revert)
			let changed = false
			for (let p = pages.length - 1; p >= 0; p -= 1) {
				const page = pages[p]
				for (let i = page.length - 1; i >= 0; i -= 1) {
					const message = page[i]
					const key = message.id
					const stored = key ? state.items.get(key) : undefined
					if (stored === undefined) {
						const id = key || "~" + state.order.length
						state.items.set(id, message)
						state.order.push(id)
						changed = true
						continue
					}
					if (JSON.stringify(stored) !== JSON.stringify(message)) {
						state.items.set(key, message)
						changed = true
					}
				}
			}
			// A session at MAX is kept at MAX: the oldest messages fall off, as they did on the first read.
			if (state.order.length > MAX) {
				const dropped = state.order.splice(0, state.order.length - MAX)
				for (let i = 0; i < dropped.length; i += 1) state.items.delete(dropped[i])
				state.truncated = true
				changed = true
			}
			if (changed) {
				const computed = summariseState(state, revert)
				state.summary = computed.summary
				state.found = computed.found
				state.revert = revert
			}
			return reading(state, revert)
		})
	}

	function read(sessionId) {
		return revertOf(sessionId).then(function (revert) {
			const state = states.get(sessionId)
			if (!state) return firstRead(sessionId, revert)
			// A revert that appeared, moved or was confirmed means the stored history is no longer the session's:
			// a confirmed one has already deleted the messages it undid on the server side.
			if (state.revert !== revert) {
				states.delete(sessionId)
				return firstRead(sessionId, revert)
			}
			return incrementalRead(sessionId, state, revert)
		})
	}

	/** The newest measured step of the last few messages, and whether a revert is staged at all. */
	function header(sessionId) {
		const page = get(messagesPath(sessionId, HEADER_PAGE, undefined))
		const revert = revertOf(sessionId)
		return Promise.all([page, revert]).then(function (both) {
			const fresh = pageOf(both[0])
			let step
			for (let i = 0; i < fresh.messages.length; i += 1) {
				const message = slim(fresh.messages[i])
				if (message.type !== "assistant" || !closed(message)) continue
				const measured = metrics.stepOf(message)
				if (measured.tps !== undefined) {
					step = measured
					break
				}
			}
			return { step: step, reverted: both[1] !== undefined }
		})
	}

	function drop(sessionId) {
		generations.set(sessionId, generationOf(sessionId) + 1)
		states.delete(sessionId)
	}

	function serial(sessionId, task) {
		const previous = queues.get(sessionId) || Promise.resolve()
		const next = previous.then(task, task)
		queues.set(sessionId, next.then(noop, noop))
		return next
	}

	return {
		read: function (sessionId) {
			// Two reads for one session run one after the other: the second awaits the first, then runs on its state.
			return serial(sessionId, function () {
				return read(sessionId)
			})
		},
		header: header,
		drop: drop,
	}
}

module.exports = { slim: slim, createStore: createStore }
