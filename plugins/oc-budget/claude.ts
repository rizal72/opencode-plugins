// The Claude subscription quota, read from the official Claude Code CLI's own `/usage` local command.
// No token and no HTTP call: the CLI loads the account itself, and `CLAUDE_CONFIG_DIR` picks which one.
import { execFile } from "node:child_process"
import { accessSync, constants, existsSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { delimiter, join, resolve as resolvePath } from "node:path"

import type { BudgetSnapshot, UsageWindow } from "./rpc.ts"

export type ClaudeUsage = NonNullable<BudgetSnapshot["cl"]>

/** The CLI is local and cheap, but a model switch forces the whole snapshot and must not re-spawn it. */
const CACHE_MS = 60_000
const TIMEOUT_MS = 10_000

const ARGS = [
	"-p",
	"/usage",
	"--output-format",
	"json",
	"--no-session-persistence",
	"--strict-mcp-config",
	"--setting-sources",
	"",
]

const FALLBACKS = [
	"~/.claude/local/claude",
	"~/.local/bin/claude",
	"~/.claude/local/claude.exe",
	"~/.local/bin/claude.exe",
	"/opt/homebrew/bin/claude",
	"/usr/local/bin/claude",
]

const SESSION = /^Current session: (.*)$/
const WEEK = /^Current week \(all models\): (.*)$/
// "Dec 4 at 12:20am (Europe/Rome)": the date may be absent, the "at" is optional, and so are the minutes.
const RESET =
	/^(?:([A-Za-z]{3}) (\d{1,2})(?:,? (\d{4}))?(?: at |,? )|\bat )?(\d{1,2})(?::(\d{2}))?(am|pm) \(([^)]+)\)$/i
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
/** A quota reset further out than this is a wrong year, not a reading. */
const MAX_AHEAD_MS = 8 * 24 * 60 * 60 * 1000

/** The wall clock in `zone` at the instant `ms`. */
function wallClock(zone: string, ms: number) {
	const parts = new Intl.DateTimeFormat("en-US", {
		timeZone: zone,
		hourCycle: "h23",
		year: "numeric",
		month: "numeric",
		day: "numeric",
		hour: "numeric",
		minute: "numeric",
		second: "numeric",
	}).formatToParts(new Date(ms))
	const get = (type: string) => Number(parts.find((part) => part.type === type)?.value)
	return {
		year: get("year"),
		month: get("month"),
		day: get("day"),
		hour: get("hour"),
		minute: get("minute"),
		second: get("second"),
	}
}

/** The instant of a wall clock in `zone`: two passes, so a DST transition lands on the right offset. */
function instant(zone: string, year: number, month: number, day: number, hour: number, minute: number) {
	const wanted = Date.UTC(year, month - 1, day, hour, minute)
	try {
		let at = wanted
		for (let i = 0; i < 2; i++) {
			const wall = wallClock(zone, at)
			at = wanted - (Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second) - at)
		}
		return at
	} catch {
		// A zone the runtime does not know: the reset is not worth guessing.
		return undefined
	}
}

/** "Dec 4 at 12:20am (Europe/Rome)" to an ISO instant: the next occurrence wins, so a December reset may
 *  fall in January. An unknown zone or an answer more than eight days out has no instant. */
function resetAt(text: string, now: number): string | undefined {
	try {
		const iso = resetInstant(text, now)
		const at = iso ? Date.parse(iso) : Number.NaN
		return Number.isFinite(at) && at - now <= MAX_AHEAD_MS ? iso : undefined
	} catch {
		return undefined
	}
}

function resetInstant(text: string, now: number): string | undefined {
	const match = RESET.exec(text.trim())
	if (!match) return undefined
	const [, monthName, dayText, yearText, hourText, minuteText, meridiem, zone] = match
	const month = MONTHS.indexOf(monthName?.toLowerCase() ?? "")
	let hour = Number(hourText) % 12
	if (meridiem.toLowerCase() === "pm") hour += 12
	const minute = Number(minuteText ?? 0)

	if (dayText === undefined) {
		const today = wallClock(zone, now)
		let at = instant(zone, today.year, today.month, today.day, hour, minute)
		if (at === undefined) return undefined
		// A time already behind us is tomorrow's.
		if (at < now - 60_000) {
			const next = new Date(Date.UTC(today.year, today.month - 1, today.day + 1))
			at = instant(zone, next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), hour, minute)
			if (at === undefined) return undefined
		}
		return new Date(at).toISOString()
	}

	const day = Number(dayText)
	if (month < 0) return undefined
	if (yearText) {
		const at = instant(zone, Number(yearText), month + 1, day, hour, minute)
		return at === undefined ? undefined : new Date(at).toISOString()
	}
	const year = wallClock(zone, now).year
	for (const candidate of [year, year + 1]) {
		const at = instant(zone, candidate, month + 1, day, hour, minute)
		if (at === undefined) return undefined
		// A minute of slack covers a clock that answered just after the reset it describes.
		if (at >= now - 60_000) return new Date(at).toISOString()
	}
	return undefined
}

function windowOf(percent: number, reset: string | undefined, now: number): UsageWindow {
	const resetsAt = reset ? resetAt(reset, now) : undefined
	return {
		status: percent >= 100 ? "rate-limited" : "ok",
		percent,
		...(resetsAt ? { resetsAt } : {}),
	}
}

/** The two windows out of the CLI's `result` text. Anything else in it, prose included, is ignored, but a
 *  usage line that does not parse is an error: a silently missing window reads as a missing wallet. */
export function parseUsage(text: string, now = Date.now()): ClaudeUsage {
	const reading: ClaudeUsage = {}
	let unreadable = false
	for (const line of text.split(/\r?\n/)) {
		const trimmed = line.trim()
		const session = SESSION.exec(trimmed)
		if (session) {
			const window = lineWindow(session[1], now)
			if (!window) unreadable = true
			else reading.rolling = window
			continue
		}
		const week = WEEK.exec(trimmed)
		if (week) {
			const window = lineWindow(week[1], now)
			if (!window) unreadable = true
			else reading.weekly = window
		}
	}
	if (unreadable) return { error: "the claude CLI usage text was not understood" }
	if (!reading.rolling && !reading.weekly) {
		return { error: "no subscription usage: is Claude Code signed in?" }
	}
	return reading
}

/** "6% used · resets … · 1h 20m of 5h": the percent is the first segment, the reset can carry extra ones
 *  around it, and decimals are rounded. */
function lineWindow(rest: string, now: number): UsageWindow | undefined {
	const parts = rest.split(" · ")
	const used = /^(\d{1,3}(?:\.\d+)?)% used$/.exec(parts[0].trim())
	if (!used) return undefined
	const reset = parts
		.slice(1)
		.map((part) => part.trim())
		.find((part) => part.startsWith("resets "))
	return windowOf(Math.round(Number(used[1])), reset?.slice("resets ".length), now)
}

function home(path: string): string {
	return path.startsWith("~/") ? join(homedir(), path.slice(2)) : path
}

function onPath(name: string): boolean {
	for (const dir of (process.env.PATH ?? "").split(delimiter)) {
		if (!dir) continue
		try {
			accessSync(join(dir, name), constants.X_OK)
			return true
		} catch {}
	}
	return false
}

function binary(): string {
	if (process.env.OPENCODE_CLAUDE_PATH) return home(process.env.OPENCODE_CLAUDE_PATH)
	const name = process.platform === "win32" ? "claude.exe" : "claude"
	if (onPath(name)) return name
	for (const candidate of FALLBACKS) {
		const path = home(candidate)
		if (existsSync(path)) return path
	}
	return name
}

/** One directory, one spelling: `~` expanded and the path resolved, so the cache and the callers agree. */
export function canonicalDir(dir: string): string {
	return resolvePath(home(dir))
}

function childEnv(configDir: string | undefined): NodeJS.ProcessEnv {
	if (!configDir) return process.env
	const dir = resolvePath(home(configDir))
	// Set explicitly, CLAUDE_CONFIG_DIR switches the Keychain item the CLI reads: the default stays unset.
	if (dir === join(homedir(), ".claude") && !process.env.CLAUDE_CONFIG_DIR) return process.env
	return { ...process.env, CLAUDE_CONFIG_DIR: dir }
}

function run(args: string[], env: NodeJS.ProcessEnv): Promise<string> {
	return new Promise((resolve, reject) => {
		const child = execFile(
			binary(),
			args,
			{
				cwd: tmpdir(),
				windowsHide: true,
				timeout: TIMEOUT_MS,
				killSignal: "SIGKILL",
				maxBuffer: 4 * 1024 * 1024,
				env,
			},
			(error, stdout) => (error ? reject(Object.assign(error, { stdout })) : resolve(stdout)),
		)
		// `claude -p` waits on stdin: an open pipe is a hung read.
		child.stdin?.end()
	})
}

/** The JSON answer, or the `result` element when the CLI is set to verbose and prints an array. */
function parseBody(text: unknown): any {
	if (typeof text !== "string" || !text.trim()) return undefined
	try {
		const value = JSON.parse(text)
		return Array.isArray(value) ? value.find((entry) => entry?.type === "result") : value
	} catch {
		return undefined
	}
}

/** Never the command line execFile would quote: three cases a reader can act on. */
function spawnError(error: any): string {
	if (error?.killed) return "claude CLI timed out"
	if (error?.code === "ENOENT") return "claude CLI not found"
	return typeof error?.code === "number" ? `claude CLI failed (exit ${error.code})` : "claude CLI failed"
}

const LATCHED = "the claude CLI answered with a model turn: quota reads are off until the server restarts"

/** One server process, one state: the version, the latch, the cache and the running reads are shared by
 *  every project's instance, as oc-coffee's machine is (`docs/oc-coffee.md`). */
function shared(): any {
	return ((globalThis as any)[Symbol.for("oc-budget.claude")] ??= {
		latched: false,
		cache: new Map<string, { at: number; reading: ClaudeUsage }>(),
		inflight: new Map<string, Promise<ClaudeUsage>>(),
	})
}

/** The oldest CLI whose `/usage` is a local command. */
async function checkVersion(configDir: string | undefined): Promise<string | undefined> {
	try {
		const found = /(\d+)\.(\d+)\.(\d+)/.exec(await run(["--version"], childEnv(configDir)))
		if (!found) return "claude CLI version not recognised"
		const [major, minor, patch] = found.slice(1).map(Number)
		const old = major < 2 || (major === 2 && (minor < 1 || (minor === 1 && patch < 325)))
		return old ? `claude CLI ${found[0]} is too old (2.1.325 or newer is needed)` : undefined
	} catch (error) {
		return spawnError(error)
	}
}

async function once(configDir: string | undefined): Promise<ClaudeUsage> {
	const state = shared()
	state.version ??= checkVersion(configDir)
	const blocked = await state.version
	if (blocked) {
		// Only a pass is remembered: a timeout or a CLI updated later must be asked again.
		state.version = undefined
		return { error: blocked }
	}

	let stdout: string
	try {
		stdout = await run(ARGS, childEnv(configDir))
	} catch (error: any) {
		if (error?.killed) return { error: "claude CLI timed out" }
		// A failed command can still print the answer, and turns mean the prompt reached the model.
		if (parseBody(error?.stdout)?.num_turns > 0) {
			state.latched = true
			return { error: LATCHED }
		}
		return { error: spawnError(error) }
	}
	const body = parseBody(stdout)
	if (!body) return { error: "the claude CLI gave no usage text" }
	// A prompt that reached the model costs a real turn: the latch is the only safe answer.
	if (body.local_command !== "usage" || body.num_turns !== 0) {
		state.latched = true
		return { error: LATCHED }
	}
	return typeof body.result === "string"
		? parseUsage(body.result)
		: { error: "the claude CLI gave no usage text" }
}

export function createClaudeReader() {
	return {
		/** The reading for one account, reused for a minute and keyed on the config dir so a credential
		 *  switch re-reads; concurrent reads of one account share the one spawn. */
		read(configDir: string | undefined): Promise<ClaudeUsage> {
			const state = shared()
			if (state.latched) return Promise.resolve({ error: LATCHED })
			const key = configDir ?? ""
			const hit = state.cache.get(key)
			if (hit && Date.now() - hit.at < CACHE_MS) return Promise.resolve(hit.reading)
			const running = state.inflight.get(key)
			if (running) return running
			const promise = once(configDir)
				.then((reading) => {
					state.cache.set(key, { at: Date.now(), reading })
					return reading
				})
				.finally(() => state.inflight.delete(key))
			state.inflight.set(key, promise)
			return promise
		},
	}
}

export type ClaudeReader = ReturnType<typeof createClaudeReader>
