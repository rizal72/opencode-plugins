// oc-models-pro/rune-prefs.ts — the Rune window's own favourites and recents, which live only in its
// SQLite state table and nowhere else.
//
// Runnable standalone for its self-check: node plugins/oc-models-pro/rune-prefs.ts --self-check

import { execFile } from "node:child_process"
import { copyFileSync, existsSync, mkdtempSync, rmSync, statSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"

export interface RunePrefs {
	/** `providerID/modelID`, as the window writes them. */
	favorites: string[]
	/** Most recent first, the order the window itself keeps. */
	recent: string[]
}

/** The profiles Rune writes, stable first: one directory per channel under the profile root. */
const PROFILES = ["rune-opencode.stable", "rune-opencode"]

/**
 * Where Rune keeps its profile directories: Application Support on macOS, APPDATA on Windows (unset means
 * no root), and XDG_DATA_HOME or ~/.local/share elsewhere.
 */
export function runeProfileRoot(
	platform: NodeJS.Platform = process.platform,
	env: Record<string, string | undefined> = process.env,
	home: string = homedir(),
): string | undefined {
	if (platform === "darwin") return join(home, "Library", "Application Support")
	if (platform === "win32") return env.APPDATA || undefined
	return env.XDG_DATA_HOME || join(home, ".local", "share")
}

/** The state row the window keeps its model preferences in. */
const QUERY = "select value from state where name = 'opencode.global.dat' and key = 'model'"

/**
 * The database of the profile in use, or undefined when Rune was never opened here. Existence alone is not
 * enough: a stale channel keeps its file, so the one whose page file or journal was written last wins.
 */
export function profilePath(): string | undefined {
	const support = runeProfileRoot()
	if (!support) return undefined
	let newest: { database: string; at: number } | undefined
	for (const name of PROFILES) {
		const database = join(support, name, "opencode.sqlite")
		if (!existsSync(database)) continue
		let at: number
		try {
			const wal = database + "-wal"
			at = Math.max(statSync(database).mtimeMs, existsSync(wal) ? statSync(wal).mtimeMs : 0)
		} catch {
			continue
		}
		if (!newest || at > newest.at) newest = { database, at }
	}
	return newest?.database
}

/**
 * The stored JSON as the two lists. Malformed text is `undefined`, not an empty pair: a window with no
 * favourites and a window whose row cannot be read are different facts, and the panel says which.
 */
export function parseRunePrefs(value: string | undefined | null): RunePrefs | undefined {
	if (!value) return undefined
	let data: any
	try {
		data = JSON.parse(value)
	} catch {
		return undefined
	}
	if (!data || typeof data !== "object") return undefined
	const keys = (entries: any): string[] => {
		if (!Array.isArray(entries)) return []
		const seen = new Set<string>()
		for (const entry of entries) {
			const provider = entry?.providerID
			const model = entry?.modelID
			if (typeof provider !== "string" || typeof model !== "string") continue
			seen.add(provider + "/" + model)
		}
		return [...seen]
	}
	return { favorites: keys(data.favorite), recent: keys(data.recent) }
}

/** The host's own SQLite; absent outside Bun. */
async function sqlite(): Promise<typeof import("bun:sqlite") | undefined> {
	try {
		return await import("bun:sqlite")
	} catch {
		return undefined
	}
}

/** One column of one row, from the copy. */
async function row(database: string): Promise<string | undefined> {
	const bun = await sqlite()
	if (bun) {
		try {
			const db = new bun.Database(database, { readonly: true })
			try {
				const found = db.query(QUERY).all() as Array<{ value: string }>
				return found[0]?.value
			} finally {
				db.close()
			}
		} catch {
			// A read-only open of a WAL database without its `-shm` is the one thing that differs per host.
		}
	}
	return new Promise((resolve, reject) => {
		execFile(
			"sqlite3",
			["file:" + database + "?mode=ro", "-json", QUERY],
			// A locked or half-written file must not hang the panel: the CLI is killed and the read fails.
			{ maxBuffer: 64 * 1024 * 1024, timeout: 5000, windowsHide: true },
			(error, stdout) => {
				if (error) return reject(error)
				// Parsed inside the callback, so a throw here would escape the promise: it is a rejection.
				try {
					resolve((JSON.parse(stdout || "[]") as Array<{ value: string }>)[0]?.value)
				} catch (thrown) {
					reject(thrown)
				}
			},
		)
	})
}

/**
 * Rune holds the database locked, so even a read-only open of the original fails: the files are copied
 * together into a fresh directory, the row is read from the copy, and the copy is deleted. The journal is
 * copied with the page file or the copy would answer with the state from before the last write.
 */
async function readCopy(database: string): Promise<string | undefined> {
	const directory = mkdtempSync(join(tmpdir(), "rune-prefs-"))
	const copy = join(directory, "opencode.sqlite")
	try {
		copyFileSync(database, copy)
		for (const suffix of ["-wal", "-shm"]) {
			if (existsSync(database + suffix)) copyFileSync(database + suffix, copy + suffix)
		}
		return await row(copy)
	} catch {
		return undefined
	} finally {
		rmSync(directory, { recursive: true, force: true })
	}
}

let cache: { key: string; value: RunePrefs } | undefined

/**
 * The window's favourites and recents, or undefined when its database is absent or unreadable. `force`
 * skips the memo: the panel's Refresh is what asks for a read that did not move a file it can see.
 */
export async function readRunePrefs(options: { force?: boolean } = {}): Promise<RunePrefs | undefined> {
	const database = profilePath()
	if (!database) return undefined
	let key: string
	try {
		key = [database, database + "-wal", database + "-shm"]
			.map((file) => (existsSync(file) ? String(statSync(file).mtimeMs) : "-"))
			.join(":")
	} catch {
		return undefined
	}
	// Nothing moved since the last read: the answer is the same and no copy is made.
	if (!options.force && cache && cache.key === key) return cache.value
	const value = parseRunePrefs(await readCopy(database))
	// Only an answer is kept. A failed read cached here would outlive its cause, the way a stale catalogue
	// once did: the next call retries, because the row may be there and the open may have raced the app.
	if (value) cache = { key, value }
	return value
}

// Self-check: node plugins/oc-models-pro/rune-prefs.ts --self-check
if (typeof process !== "undefined" && process.argv?.[2] === "--self-check") {
	const parse = (value: string) => parseRunePrefs(value)
	const one = parse(JSON.stringify({ favorite: [{ providerID: "p", modelID: "m" }], recent: [] }))
	if (!one || one.favorites.join() !== "p/m" || one.recent.length !== 0) throw new Error("self-check: one favourite did not parse")
	if (parseRunePrefs("{") !== undefined) throw new Error("self-check: malformed JSON must be undefined")
	if (parseRunePrefs(null) !== undefined) throw new Error("self-check: no text must be undefined")
	const junk = parse(JSON.stringify({ favorite: [{ providerID: "p" }, { modelID: "m" }], recent: "x" }))
	if (!junk || junk.favorites.length !== 0 || junk.recent.length !== 0) throw new Error("self-check: half an entry must be dropped")

	const started = Date.now()
	readRunePrefs().then((prefs) => {
		const path = profilePath()
		console.log(
			"self-check ok: " +
				(prefs ? prefs.favorites.length + " favourites, " + prefs.recent.length + " recent" : "no readable database") +
				" from " +
				(path ?? "no profile") +
				" in " +
				(Date.now() - started) +
				" ms",
		)
	})
}