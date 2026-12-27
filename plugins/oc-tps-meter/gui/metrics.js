// oc-tps-meter — the metric, as pure functions over the messages the server returns. Plain CommonJS with no
// imports, so the tests read exactly what the panel runs.
// A step's speed is its own decode window, first token to last; a step without a usable one is unmeasured, never zero.

var MIN_TOKENS = 20
var MIN_SPAN_MS = 200

// The wait for a first token above which a step reads as queued rather than slow: the 95th percentile measured on
// this machine, so a flagged step is never ordinary slowness. The measurement is in docs/oc-tps-meter.md.
var SLOW_TTFT_MS = 10000

var isSlow = function (ttft) {
	return ttft !== undefined && ttft > SLOW_TTFT_MS
}

// One field of a bag that may be missing, or undefined.
var field = function (bag, key) {
	return bag === null || bag === undefined ? undefined : bag[key]
}

var number = function (value) {
	return typeof value === "number" && Number.isFinite(value) ? value : 0
}

// A finite instant, or nothing: a non-finite one cannot measure a window.
var instant = function (value) {
	return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

// A step is closed only once `completed` is there: a message still streaming is not history.
var closed = function (message) {
	return field(message.time, "completed") !== undefined
}

// The instant generation started: the provider's own first token, and for older messages the first reasoning part.
// Only reasoning: a tool part's time is when the call begins, after the model has generated, which collapses the
// window. A text part carries no time, so an old text-only or tool-only message stays a gap.
var started = function (message) {
	var firstToken = instant(field(message.time, "firstToken"))
	if (firstToken !== undefined) return firstToken
	var parts = message.content !== null && message.content !== undefined ? message.content : []
	var earliest
	for (var index = 0; index < parts.length; index++) {
		var part = parts[index]
		if (part === null || part === undefined || part.type !== "reasoning") continue
		var at = instant(field(part.time, "created"))
		if (at !== undefined && (earliest === undefined || at < earliest)) earliest = at
	}
	return earliest
}

var stepOf = function (message) {
	var tokens = number(field(message.tokens, "output")) + number(field(message.tokens, "reasoning"))
	var created = number(field(message.time, "created"))
	var firstToken = started(message)
	var streamed = instant(field(message.time, "streamed"))
	var span = firstToken !== undefined && streamed !== undefined ? streamed - firstToken : undefined
	var measured = span !== undefined && span >= MIN_SPAN_MS && tokens >= MIN_TOKENS
	var providerID = field(message.model, "providerID")
	var modelID = field(message.model, "id")
	return {
		id: message.id !== null && message.id !== undefined ? message.id : "",
		created: created,
		tokens: tokens,
		tps: measured && span !== undefined ? tokens / (span / 1000) : undefined,
		ttft: firstToken !== undefined && created !== 0 ? firstToken - created : undefined,
		model: providerID && modelID ? providerID + "/" + modelID : "",
		measured: measured,
	}
}

// The middle value, averaging the two middles on an even count. Undefined for no value at all. A median, not a
// mean: one slow step must not move the session's figure.
var median = function (values) {
	if (values.length === 0) return undefined
	var sorted = values.slice().sort(function (a, b) {
		return a - b
	})
	var middle = Math.floor(sorted.length / 2)
	return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

// The value 95% of the speeds sit at or below, by nearest rank.
var p95 = function (values) {
	if (values.length === 0) return undefined
	var sorted = values.slice().sort(function (a, b) {
		return a - b
	})
	return sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)]
}

// The top of the drawing: the peak, unless one step is more than twice the 95th percentile, which is then the
// fence, so a freak bar is cut instead of flattening every other one.
var scaleOf = function (values) {
	if (values.length === 0) return undefined
	var max = Math.max.apply(null, values)
	var fence = p95(values)
	return Math.min(max, 2 * (fence === undefined ? max : fence))
}

// A staged revert leaves the messages it undid stored but no longer part of the session: the one it points at and
// everything newer are dropped, from a list that is oldest first. An id from outside the window cuts nothing, and
// `found` lets the caller say so.
var revertCut = function (messages, revertMessageID) {
	var stop = revertMessageID ? messages.findIndex(function (message) { return message.id === revertMessageID }) : -1
	return stop === -1
		? { messages: messages.slice(), found: false }
		: { messages: messages.slice(0, stop), found: true }
}

// One row per model with at least one measured step, the busiest first and ties by name. The counts are of
// measured steps, which is what the row's speeds speak about.
var byModel = function (steps) {
	var held = new Map()
	for (var index = 0; index < steps.length; index++) {
		var step = steps[index]
		if (step.tps === undefined) continue
		var speeds = held.get(step.model)
		if (speeds === undefined) {
			speeds = []
			held.set(step.model, speeds)
		}
		speeds.push(step.tps)
	}
	var rows = []
	held.forEach(function (speeds, model) {
		rows.push({ model: model, steps: speeds.length, median: median(speeds), peak: Math.max.apply(null, speeds) })
	})
	return rows.sort(function (a, b) {
		return b.steps - a.steps || a.model.localeCompare(b.model)
	})
}

// A bar is one step: 3 px of bar and the 1 px gap after it, so the chart is four pixels per step wide.
var BAR_PX = 3
var STEP_PX = 4

// The steps the window shows, as inclusive indices. Nothing in view is `last < first`.
var visibleRange = function (count, scrollLeft, viewport) {
	if (count <= 0) return { first: 0, last: -1 }
	var first = Math.max(0, Math.min(count - 1, Math.floor(scrollLeft / STEP_PX)))
	var last = Math.min(count - 1, Math.max(first, Math.ceil((scrollLeft + viewport) / STEP_PX) - 1))
	return { first: first, last: last }
}

// Whether the window sits at its right end, within the native scroll's 1 px, and true when nothing overflows.
var atRightEnd = function (scrollLeft, scrollWidth, clientWidth) {
	return scrollWidth - clientWidth - scrollLeft <= 1
}

// Whether the window follows the newest step after a scroll event: only a scroll the user made moves that latch,
// because a clamp, a resize and our own settle all land at the right end without meaning it, and reading them as
// intent would drag the user forward on the next read.
var followAfter = function (current, event) {
	return event.user ? atRightEnd(event.scrollLeft, event.scrollWidth, event.clientWidth) : current
}

var summarise = function (messages) {
	var history = messages.filter(closed)
	var steps = history.map(stepOf).sort(function (a, b) {
		return a.created - b.created
	})
	var totals = { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 }
	for (var index = 0; index < history.length; index++) {
		var tokens = history[index].tokens
		totals.input += number(field(tokens, "input"))
		totals.output += number(field(tokens, "output"))
		totals.reasoning += number(field(tokens, "reasoning"))
		totals.cacheRead += number(field(field(tokens, "cache"), "read"))
		totals.cacheWrite += number(field(field(tokens, "cache"), "write"))
	}
	var spent = totals.input + totals.cacheRead + totals.cacheWrite
	if (spent > 0) totals.cacheHit = totals.cacheRead / spent

	var speeds = []
	var measured = []
	for (var stepIndex = 0; stepIndex < steps.length; stepIndex++) {
		var step = steps[stepIndex]
		if (step.tps !== undefined) speeds.push(step.tps)
		if (step.measured) measured.push(step)
	}
	return {
		steps: steps,
		totals: totals,
		measured: measured.length,
		median: median(speeds),
		peak: speeds.length ? Math.max.apply(null, speeds) : undefined,
		// A session with few steps gets its peak back: 95% of ten values is still nearly all of them.
		scale: scaleOf(speeds),
		last: measured[measured.length - 1],
	}
}

module.exports = {
	MIN_TOKENS: MIN_TOKENS,
	MIN_SPAN_MS: MIN_SPAN_MS,
	SLOW_TTFT_MS: SLOW_TTFT_MS,
	BAR_PX: BAR_PX,
	STEP_PX: STEP_PX,
	isSlow: isSlow,
	closed: closed,
	stepOf: stepOf,
	median: median,
	p95: p95,
	scaleOf: scaleOf,
	revertCut: revertCut,
	byModel: byModel,
	visibleRange: visibleRange,
	atRightEnd: atRightEnd,
	followAfter: followAfter,
	summarise: summarise,
}
