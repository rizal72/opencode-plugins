// The parser of the Claude Code CLI's `/usage` text, tested where it lives: no CLI, no account, no clock.
// `node --test`.
import assert from "node:assert/strict"
import { test } from "node:test"

import { parseUsage } from "./claude.ts"

// Both lines the CLI 2.1 prints, with the prose it puts above them.
const REAL = [
	"You are currently using your subscription to power your Claude Code usage",
	"",
	"Current session: 6% used · resets Dec 4 at 12:20am (Europe/Rome)",
	"Current week (all models): 12% used · resets Dec 4 at 3pm (Europe/Rome)",
].join("\n")

test("the two real lines become the rolling window and the weekly one", () => {
	const now = Date.parse("2026-12-03T10:00:00Z")
	assert.deepEqual(parseUsage(REAL, now), {
		rolling: { status: "ok", percent: 6, resetsAt: "2026-12-03T23:20:00.000Z" },
		weekly: { status: "ok", percent: 12, resetsAt: "2026-12-04T14:00:00.000Z" },
	})
})

test("a spent window reads rate-limited", () => {
	const now = Date.parse("2026-12-03T10:00:00Z")
	const reading = parseUsage("Current session: 100% used\nCurrent week (all models): 99% used", now)
	assert.equal(reading.rolling?.status, "rate-limited")
	assert.equal(reading.rolling?.percent, 100)
	assert.equal(reading.weekly?.status, "ok")
})

test("a time with no date is today, or tomorrow once it has passed", () => {
	const line = "Current session: 5% used · resets at 11:00pm (Europe/Rome)"
	assert.equal(
		parseUsage(line, Date.parse("2026-12-03T10:00:00Z")).rolling?.resetsAt,
		"2026-12-03T22:00:00.000Z",
	)
	assert.equal(
		parseUsage(line, Date.parse("2026-12-03T23:30:00Z")).rolling?.resetsAt,
		"2026-12-04T22:00:00.000Z",
	)
})

test("a December reading may reset in January", () => {
	const reading = parseUsage(
		"Current week (all models): 40% used · resets Jan 2 at 3am (Europe/Rome)",
		Date.parse("2026-12-29T00:00:00Z"),
	)
	assert.equal(reading.weekly?.resetsAt, "2027-01-02T02:00:00.000Z")
})

test("the zone decides the offset, DST included", () => {
	const zip = "Current session: 3% used · resets Jan 5 at 3:30am (America/New_York)"
	assert.equal(
		parseUsage(zip, Date.parse("2026-01-02T00:00:00Z")).rolling?.resetsAt,
		"2026-01-05T08:30:00.000Z",
	)
	// The night the clocks go forward: March 8 2026, 3:30am is already EDT.
	const dst = "Current session: 3% used · resets Mar 8 at 3:30am (America/New_York)"
	assert.equal(
		parseUsage(dst, Date.parse("2026-03-05T00:00:00Z")).rolling?.resetsAt,
		"2026-03-08T07:30:00.000Z",
	)
})

test("the date may come without at, with a year, or not at all", () => {
	const now = Date.parse("2026-12-03T10:00:00Z")
	const at = (reset: string) => parseUsage(`Current session: 4% used · resets ${reset}`, now).rolling?.resetsAt
	assert.equal(at("Dec 4, 3pm (Europe/Rome)"), "2026-12-04T14:00:00.000Z")
	assert.equal(at("Dec 5, 2026 at 3pm (Europe/Rome)"), "2026-12-05T14:00:00.000Z")
	assert.equal(at("at 3pm (Europe/Rome)"), "2026-12-03T14:00:00.000Z")
	assert.equal(at("3pm (Europe/Rome)"), "2026-12-03T14:00:00.000Z")
})

test("decimals are rounded, and extra segments around the reset are ignored", () => {
	const now = Date.parse("2026-12-03T10:00:00Z")
	const reading = parseUsage(
		[
			"Current session: 6.4% used · 1h 20m of 5h · resets Dec 4 at 12:20am (Europe/Rome)",
			"Current week (all models): 12.6% used · resets Dec 4 at 3pm (Europe/Rome) · day 3 of 7",
		].join("\n"),
		now,
	)
	assert.equal(reading.rolling?.percent, 6)
	assert.equal(reading.rolling?.resetsAt, "2026-12-03T23:20:00.000Z")
	assert.equal(reading.weekly?.percent, 13)
	assert.equal(reading.weekly?.resetsAt, "2026-12-04T14:00:00.000Z")
})

test("a usage line that does not parse fails the whole reading, never one window silently", () => {
	const now = Date.parse("2026-12-03T10:00:00Z")
	const reading = parseUsage(
		"Current session: 6% used\nCurrent week (all models): about half",
		now,
	)
	assert.deepEqual(reading, { error: "the claude CLI usage text was not understood" })
})

test("a reset further than eight days out, or in an unknown zone, keeps only the percent", () => {
	const now = Date.parse("2026-12-20T00:00:00Z")
	const far = parseUsage("Current session: 5% used · resets Jan 4 at 3am (Europe/Rome)", now).rolling
	assert.equal(far?.percent, 5)
	assert.equal("resetsAt" in (far ?? {}), false)

	const zone = parseUsage("Current session: 5% used · resets Dec 21 at 3am (Nowhere/Nope)", now).rolling
	assert.equal(zone?.percent, 5)
	assert.equal("resetsAt" in (zone ?? {}), false)
})

test("a reset time that has just passed does not roll to next year", () => {
	// Dec 4 11pm in Rome is behind a now of Dec 5 00:00 UTC: the next same date is a year away.
	const reading = parseUsage(
		"Current session: 5% used · resets Dec 4 at 11pm (Europe/Rome)",
		Date.parse("2026-12-05T00:00:00Z"),
	)
	assert.equal(reading.rolling?.percent, 5)
	assert.equal("resetsAt" in (reading.rolling ?? {}), false)
})

test("a missing or unreadable reset keeps the percent and drops the instant", () => {
	const now = Date.parse("2026-12-03T10:00:00Z")
	const absent = parseUsage("Current session: 8% used", now).rolling
	assert.equal(absent?.percent, 8)
	assert.equal("resetsAt" in (absent ?? {}), false)

	const unreadable = parseUsage("Current session: 8% used · resets soon (Europe/Rome)", now).rolling
	assert.equal(unreadable?.percent, 8)
	assert.equal("resetsAt" in (unreadable ?? {}), false)
})

test("text with neither line is an error, never a zero", () => {
	assert.deepEqual(parseUsage("What's contributing to your usage?\nNo limits here.", 1), {
		error: "no subscription usage: is Claude Code signed in?",
	})
})
