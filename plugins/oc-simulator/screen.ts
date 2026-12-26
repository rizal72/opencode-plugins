// What an agent reads and names: the accessibility document as short text, and the keys behind a text.

export interface Element {
	ref: string
	type: string
	label: string
	value: string
	id: string
	enabled: boolean
	/** The keyboard writes here. */
	focused: boolean
	/** Centre, in points: the space touches use. */
	x: number
	y: number
}

export interface Screen {
	elements: Element[]
	/** idb stopped before the end of the tree. */
	truncated: boolean
	/** The process of the app in front. */
	app?: number
}

const text = (value: unknown): string =>
	typeof value === "string" ? value.trim() : typeof value === "number" || typeof value === "boolean" ? String(value) : ""

/** idb's COMPLETE document, flattened to what can be named or read on the visible screen. */
export function parseScreen(json: string): Screen {
	const document = JSON.parse(json)
	const elements: Element[] = []
	const width = Number(document.screen?.width) || Infinity
	const height = Number(document.screen?.height) || Infinity
	const walk = (node: any) => {
		const frame = node.frame ?? {}
		const x = Math.round(Number(frame.x) + Number(frame.width) / 2)
		const y = Math.round(Number(frame.y) + Number(frame.height) / 2)
		const placeholder = text(node.placeholder)
		// An empty field reports its placeholder as its value.
		const value = text(node.value) === placeholder ? "" : text(node.value)
		const element = {
			type: text(node.type) || "Element",
			label: text(node.label) || text(node.title) || placeholder,
			value,
			id: text(node.identifier),
			enabled: node.enabled !== false,
			focused: node.focused === true,
			x,
			y,
		}
		const visible = frame.width > 0 && frame.height > 0 && x >= 0 && y >= 0 && x <= width && y <= height
		if (visible && element.type !== "Application" && (element.label || element.value || element.id))
			elements.push({ ref: "", ...element })
		for (const child of node.children ?? []) walk(child)
	}
	const roots: any[] = [document.elements ?? []].flat()
	for (const node of roots) walk(node)
	// The letters of the on-screen keyboard are a page of text that says nothing: `type` does not need them.
	const ids = new Set(elements.map((element) => element.id))
	const keyboard = ids.has("shift") && ids.has("delete") && ids.has("space")
	const kept = keyboard ? elements.filter((element) => !(element.type === "Button" && /^\p{L}$/u.test(element.label))) : elements
	return { elements: kept.map((element, index) => ({ ...element, ref: `@${index + 1}` })), truncated: !!document.truncated, app: Number(roots[0]?.pid) || undefined }
}

const line = (element: Element): string =>
	[
		element.ref,
		element.type,
		element.label && JSON.stringify(element.label),
		element.value && element.value !== element.label && `value=${JSON.stringify(element.value)}`,
		element.id && element.id !== element.label && `id=${element.id}`,
		!element.enabled && "disabled",
		element.focused && "focused",
		`(${element.x},${element.y})`,
	]
		.filter(Boolean)
		.join(" ")

export const formatScreen = (screen: Screen): string =>
	screen.elements.length === 0
		? "No readable element on screen. Take a screenshot to see what is there."
		: screen.elements.map(line).join("\n") + (screen.truncated ? "\n(the tree was cut: more elements exist)" : "")

export function matching(elements: readonly Element[], label: string): Element[] {
	const wanted = label.trim().toLowerCase()
	if (!wanted) return []
	const names = (element: Element) => [element.label, element.id, element.value].map((name) => name.toLowerCase())
	const exact = elements.filter((element) => names(element).includes(wanted))
	return exact.length ? exact : elements.filter((element) => names(element).some((name) => name.includes(wanted)))
}

/** One element or an error that lists the candidates: a wrong guess would tap something else. */
export function findElement(elements: readonly Element[], wanted: string): Element {
	const isRef = /^@\d+$/.test(wanted)
	const matches = isRef ? elements.filter((element) => element.ref === wanted) : matching(elements, wanted)
	if (matches.length === 1) return matches[0]!
	if (isRef) throw new Error(`${wanted} is not in the last read: read the screen again.`)
	if (matches.length === 0) throw new Error(`Nothing on screen matches "${wanted}".`)
	throw new Error(`"${wanted}" matches ${matches.length} elements, tap one by its ref:\n${matches.map(line).join("\n")}`)
}

export const KEYS = { enter: 40, escape: 41, backspace: 42, tab: 43, space: 44, right: 79, left: 80, down: 81, up: 82 } as const

export const SHIFT = 225

/**
 * USB HID usages for a text, or undefined when it cannot be typed safely. A key code is a position, which the
 * simulator reads through its own keyboard layout: only letters without accents, digits and spaces are taken
 * as safe.
 */
export function textKeys(value: string): { code: number; shift: boolean }[] | undefined {
	if (!/^[a-zA-Z0-9 \n]*$/.test(value)) return undefined
	return [...value].map((char) => {
		if (char === " ") return { code: KEYS.space, shift: false }
		if (char === "\n") return { code: KEYS.enter, shift: false }
		if (char === "0") return { code: 39, shift: false }
		if (char >= "1" && char <= "9") return { code: 29 + Number(char), shift: false }
		const lower = char.toLowerCase()
		return { code: 4 + lower.charCodeAt(0) - 97, shift: char !== lower }
	})
}
