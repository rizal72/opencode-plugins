// The parsing half of Rune's state row: the part that can be wrong without a database. Nothing here
// opens a file, and no test may touch the window's live one.
import assert from "node:assert/strict"
import { test } from "node:test"

import { parseRunePrefs, runeProfileRoot } from "./rune-prefs.ts"

test("the window's two lists become provider/model keys, in the order it keeps", () => {
	const prefs = parseRunePrefs(
		JSON.stringify({
			favorite: [
				{ providerID: "a", modelID: "one" },
				{ providerID: "b", modelID: "two" },
			],
			recent: [{ providerID: "c", modelID: "three" }],
		}),
	)
	assert.deepEqual(prefs, { favorites: ["a/one", "b/two"], recent: ["c/three"] })
})

test("an absent list is an empty one, not a failed read", () => {
	assert.deepEqual(parseRunePrefs(JSON.stringify({})), { favorites: [], recent: [] })
	assert.deepEqual(parseRunePrefs(JSON.stringify({ favorite: [], recent: "x" })), { favorites: [], recent: [] })
})

test("malformed text and no text at all are undefined, not an empty pair", () => {
	assert.equal(parseRunePrefs("{"), undefined)
	assert.equal(parseRunePrefs(""), undefined)
	assert.equal(parseRunePrefs(null), undefined)
	assert.equal(parseRunePrefs("null"), undefined)
	assert.equal(parseRunePrefs("42"), undefined)
})

test("half an entry is dropped, and one listed twice is starred once", () => {
	const prefs = parseRunePrefs(
		JSON.stringify({
			favorite: [{ providerID: "a" }, { modelID: "m" }, { providerID: "a", modelID: "m" }, { providerID: "a", modelID: "m" }],
			recent: [null, "x"],
		}),
	)
	assert.deepEqual(prefs, { favorites: ["a/m"], recent: [] })
})
test("the profile root follows the platform: Application Support, APPDATA or XDG", () => {
	assert.equal(runeProfileRoot("darwin", {}, "/Users/me"), "/Users/me/Library/Application Support")
	assert.equal(runeProfileRoot("win32", { APPDATA: "C:\\Users\\me\\AppData\\Roaming" }, "C:\\Users\\me"), "C:\\Users\\me\\AppData\\Roaming")
	assert.equal(runeProfileRoot("win32", {}, "C:\\Users\\me"), undefined)
	assert.equal(runeProfileRoot("linux", { XDG_DATA_HOME: "/data" }, "/home/me"), "/data")
	assert.equal(runeProfileRoot("linux", {}, "/home/me"), "/home/me/.local/share")
})
