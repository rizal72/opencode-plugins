// What the page and the server must agree on. It sits in `gui/` because the desktop app loads nothing from outside
// that folder.
export const MODES = ["always", "away", "off"] as const

export type Mode = (typeof MODES)[number]

/** The only characters ntfy accepts in a topic. */
export const TOPIC = /^[-_A-Za-z0-9]{1,64}$/
