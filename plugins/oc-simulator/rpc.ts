// The contract the pane reads and writes: the server owns the device, the pane only draws it.
import { Rpc } from "@opencode/plugin/rpc"

export interface Snapshot {
	devices: { udid: string; name: string; runtime: string; booted: boolean }[]
	/** The device everybody shares. */
	current: string | null
	/** The device that is starting. */
	booting: string | null
	/** The agent driving right now. */
	agent: string | null
	/** The user stopped the agents, until they resume them. */
	stopped: boolean
	/** The live screen's local page. */
	url: string
	/** What the user must know: a missing part, or why the last action failed. A thrown error reaches the pane without its text. */
	problem: string | null
}

export const BUTTONS = ["home", "lock", "siri", "volume_up", "volume_down"] as const
export const ORIENTATIONS = ["portrait", "landscape_left", "landscape_right", "portrait_upside_down"] as const

const nullable = { type: ["string", "null"] } as const
const nothing = { type: "object", properties: {}, additionalProperties: false } as const

const State = {
	type: "object",
	properties: {
		devices: {
			type: "array",
			items: {
				type: "object",
				properties: {
					udid: { type: "string" },
					name: { type: "string" },
					runtime: { type: "string" },
					booted: { type: "boolean" },
				},
				required: ["udid", "name", "runtime", "booted"],
				additionalProperties: false,
			},
		},
		current: nullable,
		booting: nullable,
		agent: nullable,
		stopped: { type: "boolean" },
		url: { type: "string" },
		problem: nullable,
	},
	required: ["devices", "current", "booting", "agent", "stopped", "url", "problem"],
	additionalProperties: false,
} as const

export const SimulatorRpc = Rpc.define({
	id: "simulator",
	methods: {
		snapshot: { input: nothing, output: State },
		// Answers at once: a boot outlasts a call, and the next snapshots tell how it goes.
		start: {
			input: { type: "object", properties: { udid: { type: "string" } }, required: ["udid"], additionalProperties: false },
			output: State,
		},
		shutdown: { input: nothing, output: State },
		press: {
			input: {
				type: "object",
				properties: { button: { type: "string", enum: BUTTONS } },
				required: ["button"],
				additionalProperties: false,
			},
			output: State,
		},
		rotate: {
			input: {
				type: "object",
				properties: { orientation: { type: "string", enum: ORIENTATIONS } },
				required: ["orientation"],
				additionalProperties: false,
			},
			output: State,
		},
		/** Puts the screen on the clipboard of the machine the server runs on. */
		screenshot: {
			input: nothing,
			output: { type: "object", properties: { problem: nullable }, required: ["problem"], additionalProperties: false },
		},
		/** `stopped: true` takes the device from the agents, `false` gives it back. */
		agents: {
			input: { type: "object", properties: { stopped: { type: "boolean" } }, required: ["stopped"], additionalProperties: false },
			output: State,
		},
	},
	events: {
		/** An agent shows the panel to the user of its session, or puts it away. */
		panel: {
			schema: {
				type: "object",
				properties: { sessionID: { type: "string" }, open: { type: "boolean" } },
				required: ["sessionID", "open"],
				additionalProperties: false,
			},
		},
	},
})

export default SimulatorRpc
