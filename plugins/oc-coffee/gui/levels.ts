// What both surfaces and the server must agree on. It sits in `gui/` because the desktop app loads nothing from
// outside that folder.
export const LEVELS = ["off", "idle", "display", "system"] as const

export type Level = (typeof LEVELS)[number]

/** The `caffeinate` flags each level means. One table: the server spawns from it, the clients print it. */
export const FLAGS: Record<Level, readonly string[]> = {
	off: [],
	idle: ["-i"],
	display: ["-i", "-d"],
	system: ["-i", "-d", "-s", "-u"],
}

/** The row's `detail`: the flags as they are run, or none at all. */
export const flagsText = (level: Level): string =>
	FLAGS[level].length === 0 ? "no sleep prevention" : `caffeinate ${FLAGS[level].join(" ")}`
