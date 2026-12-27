// The contract both clients read: the server owns the level, neither client keeps a copy of its own.
import { Rpc } from "@opencode/plugin/rpc"
import { LEVELS, type Level as LevelName } from "./gui/levels.ts"

export { FLAGS, LEVELS, flagsText } from "./gui/levels.ts"

export type Level = LevelName

export const isLevel = (value: unknown): value is Level => LEVELS.includes(value as Level)

export const Level = {
	type: "string",
	enum: LEVELS,
}

const Snapshot = {
	type: "object",
	properties: {
		level: Level,
		/** Turns and commands in flight right now. */
		running: { type: "number" },
		/** Whether our own `caffeinate` is up. */
		held: { type: "boolean" },
	},
	required: ["level", "running", "held"],
	additionalProperties: false,
} as const

/** A stalled call must not freeze a widget: the rejection is the point, the timer is cleared with it. */
export const withTimeout = <T,>(promise: Promise<T>, ms: number): Promise<T> =>
	new Promise<T>((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error(`rpc timed out after ${ms}ms`)), ms)
		promise.then(
			(value) => {
				clearTimeout(timer)
				resolve(value)
			},
			(error) => {
				clearTimeout(timer)
				reject(error)
			},
		)
	})

export interface CoffeeSnapshot {
	level: Level
	running: number
	held: boolean
}

export const Coffee = Rpc.define({
	id: "coffee",
	methods: {
		snapshot: {
			input: { type: "object", properties: {}, additionalProperties: false },
			output: Snapshot,
		},
		// The answer is the state after the write, so a click repaints without waiting for the poll.
		set: {
			input: {
				type: "object",
				properties: { level: Level },
				required: ["level"],
				additionalProperties: false,
			},
			output: Snapshot,
		},
	},
	events: {},
})

export default Coffee
