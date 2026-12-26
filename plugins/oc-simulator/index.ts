// oc-simulator — server half: the tools an agent drives the iOS Simulator with, and the pane's contract.
//
// `idb_companion` does the talking to the device (companion.ts); the record is docs/oc-simulator.md.
import { readdirSync, statSync } from "node:fs"
import { fileURLToPath } from "node:url"

import { Plugin } from "@opencode/plugin"

import { Machine } from "./machine.ts"
import { BUTTONS, ORIENTATIONS, SimulatorRpc, type Snapshot } from "./rpc.ts"
import { findElement, formatScreen, KEYS, matching } from "./screen.ts"
import { listDevices } from "./simctl.ts"
import { serve } from "./web.ts"

const SHARED = Symbol.for("oc-simulator.machine")

interface Shared {
	machine: Machine
	web: Promise<Awaited<ReturnType<typeof serve>>> | undefined
	/** The source this state was made by. */
	stamp: string
}

const sourceStamp = (): string => {
	const folder = fileURLToPath(new URL(".", import.meta.url))
	return readdirSync(folder)
		.filter((name) => name.endsWith(".ts"))
		.map((name) => `${name}:${statSync(folder + name).mtimeMs}`)
		.join()
}

/**
 * One per process: a setup runs for every open project, the simulator is the machine's. It outlives a reload of
 * this file, so an edit or an update replaces it: otherwise the old code would go on running behind the new.
 */
function shared(): Shared {
	const store = globalThis as unknown as Record<symbol, Shared | undefined>
	const stamp = sourceStamp()
	const old = store[SHARED]
	if (old?.stamp === stamp) return old
	// A copy older than `retire` may still be the one in place.
	if (old?.machine.retire) old.machine.retire()
	else old?.machine.disconnect()
	old?.web?.then((web) => web.close(), () => {})
	const machine = new Machine()
	if (old) machine.adopt(old.machine)
	return (store[SHARED] = { machine, web: undefined, stamp })
}

const NAMESPACE = "simulator"
const SCREENSHOT_PIXELS = 1_200

const object = (properties: Record<string, unknown>, required: string[] = []) => ({
	type: "object",
	properties,
	required,
	additionalProperties: false,
})
const number = (description: string) => ({ type: "number", description })
const string = (description: string) => ({ type: "string", description })

type Content = string | { type: "file"; uri: string; mime: string; name: string }[]

interface Tool {
	name: string
	description: string
	input: object
	run: (params: any, signal?: AbortSignal) => Promise<Content>
}

export function tools(machine: Machine): Tool[] {
	const target = async (params: any) => {
		if (params.on) {
			// A ref belongs to the last read; a name is looked up on the screen as it is now.
			const elements = String(params.on).startsWith("@") ? machine.lastElements() : (await machine.read()).elements
			const element = findElement(elements, String(params.on))
			return { point: { x: element.x, y: element.y }, name: element.label || element.id || element.ref }
		}
		if (!Number.isFinite(params.x) || !Number.isFinite(params.y)) throw new Error("Give `on`, or both `x` and `y`.")
		return { point: { x: params.x, y: params.y }, name: `${params.x},${params.y}` }
	}

	return [
		{
			name: "start",
			description: "Start a simulator, or choose the one in use. Without a device it takes the one already running. Everyone shares one device.",
			input: object({ device: string("Name or UDID, e.g. iPhone 18 Pro.") }),
			run: async (params: any) => {
				const device = await machine.start(params.device)
				return `${device.name} (${device.runtime}) is running.`
			},
		},
		{
			name: "shutdown",
			description: "Turn off the running simulator. Its apps and data stay.",
			input: object({}),
			run: async () => `${(await machine.shutdown()).name} is off.`,
		},
		{
			name: "launch",
			description: "Open an app, or bring it back as it was left, installing it first when given the path of a built .app.",
			input: object(
				{
					app: string("Bundle id, or absolute path of a simulator .app."),
					restart: { type: "boolean", description: "Close it first, to begin from its first screen." },
				},
				["app"],
			),
			run: async (params: any, signal?: AbortSignal) => {
				await machine.launch(String(params.app), params.restart === true, signal)
				return `${params.app} is open.`
			},
		},
		{
			name: "read",
			description: "Read the screen as text: one line per element with its ref, type, label, value and centre. Prefer it to a screenshot.",
			input: object({}),
			run: () => machine.readText(),
		},
		{
			name: "screenshot",
			description: "See the screen as an image: for layout, colours and pictures, which `read` does not tell.",
			input: object({}),
			run: async () => {
				const image = await machine.screenshot(SCREENSHOT_PIXELS)
				return [{ type: "file", uri: `data:image/jpeg;base64,${image.toString("base64")}`, mime: "image/jpeg", name: "simulator.jpg" }]
			},
		},
		{
			name: "tap",
			description: "Tap an element, or a point.",
			input: object({
				on: string("A ref from the last read, e.g. @4, or the element's label."),
				x: number("Points from the left, without `on`."),
				y: number("Points from the top, without `on`."),
				hold: number("Seconds to keep the finger down, for a long press."),
			}),
			run: async (params: any, signal?: AbortSignal) => {
				const { point, name } = await target(params)
				signal?.throwIfAborted()
				await machine.tap(point, Math.min(10, Number(params.hold) || 0))
				return `Tapped ${name}.`
			},
		},
		{
			name: "swipe",
			description: "Swipe across the screen the way the finger moves: `up` shows what is further down. Or drag between two points.",
			input: object({
				direction: { type: "string", enum: ["up", "down", "left", "right"] },
				from: object({ x: number("Points."), y: number("Points.") }, ["x", "y"]),
				to: object({ x: number("Points."), y: number("Points.") }, ["x", "y"]),
			}),
			run: async (params: any) => {
				if (params.from && params.to) await machine.swipe(params.from, params.to)
				else if (params.direction) await machine.swipeToward(params.direction)
				else throw new Error("Give `direction`, or both `from` and `to`.")
				return "Swiped."
			},
		},
		{
			name: "type",
			description: "Type into the field that has the focus: tap it first.",
			input: object({ text: string("What to type.") }, ["text"]),
			run: async (params: any, signal?: AbortSignal) => {
				await machine.type(String(params.text), signal)
				return "Typed."
			},
		},
		{
			name: "press",
			description: "Press a hardware button or a key.",
			input: object({ button: { type: "string", enum: [...BUTTONS, ...Object.keys(KEYS)] } }, ["button"]),
			run: async (params: any) => {
				await machine.press(params.button)
				return `Pressed ${params.button}.`
			},
		},
		{
			name: "rotate",
			description: "Turn the device.",
			input: object({ orientation: { type: "string", enum: ORIENTATIONS } }, ["orientation"]),
			run: async (params: any) => {
				await machine.rotate(params.orientation)
				return `Turned to ${params.orientation}.`
			},
		},
		{
			name: "wait",
			description: "Wait until an element shows, or is gone, then read the screen.",
			input: object(
				{
					for: string("The element's label."),
					gone: { type: "boolean", description: "Wait for it to disappear." },
					seconds: number("How long at most, default 10, up to 60."),
				},
				["for"],
			),
			run: async (params: any, signal?: AbortSignal) => {
				const until = Date.now() + Math.min(60, Number(params.seconds) || 10) * 1_000
				for (;;) {
					const screen = await machine.read()
					if (matching(screen.elements, String(params.for)).length > 0 !== !!params.gone) return formatScreen(screen)
					signal?.throwIfAborted()
					if (Date.now() > until) throw new Error(`"${params.for}" is ${params.gone ? "still" : "not"} on screen:\n${formatScreen(screen)}`)
					await new Promise((resolve) => setTimeout(resolve, 300))
				}
			},
		},
	]
}

export default Plugin.define({
	id: "oc-simulator",
	async setup(ctx: any) {
		// Loaded everywhere, useful on macOS only: elsewhere it registers nothing.
		if (process.platform !== "darwin") return
		const state = shared()
		const { machine } = state

		const snapshot = async (): Promise<Snapshot> => {
			// The panel asks while one of its tabs is open.
			machine.use()
			state.web ??= serve(() => machine.connect()).catch((error) => {
				state.web = undefined
				throw error
			})
			return { ...(await machine.snapshot()), url: (await state.web).url }
		}
		const failed = (udid?: string) => (error: unknown) => {
			machine.trouble = { text: error instanceof Error ? error.message : String(error), udid }
		}
		const then = (action: (input: any) => Promise<unknown>) => async (input: any) => {
			machine.trouble = undefined
			await action(input).catch(failed())
			return snapshot()
		}

		const { events } = await ctx.rpc.register(SimulatorRpc, {
			snapshot,
			start: then(async (input) => {
				const starting = machine.start(input.udid)
				starting.catch(failed(input.udid))
				// Long enough for the snapshot to say "starting"; the boot goes on behind it.
				await Promise.race([starting.catch(() => {}), new Promise((resolve) => setTimeout(resolve, 500))])
			}),
			shutdown: then(() => machine.shutdown()),
			press: then((input) => machine.press(input.button)),
			rotate: then((input) => machine.rotate(input.orientation)),
			screenshot: () =>
				machine.screenshotFile().then(
					(path) => ({ path, problem: null }),
					(error: Error) => ({ path: null, problem: error.message }),
				),
			agents: then(async (input) => {
				if (input.stopped) machine.lease.stop()
				else machine.lease.stopped = false
			}),
		})

		await ctx.tool.transform((editor: any) => {
			editor.namespace({
				name: NAMESPACE,
				description:
					"Drive an app in the iOS Simulator: start a device, launch the app, read the screen, tap, swipe, type. Read before you tap, and again after, to check what happened.",
			})
			editor.add({
				name: "devices",
				description: "List the simulators on this Mac, the running ones first.",
				input: object({}),
				options: { namespace: NAMESPACE, codemode: true },
				execute: async () => ({
					content: (await listDevices()).map((device) => `${device.booted ? "running " : ""}${device.name} (${device.runtime}) ${device.udid}`).join("\n"),
				}),
			})
			editor.add({
				name: "panel",
				description: "Open the Simulator panel beside this conversation when the user should watch or try the app, and close it when it is no longer needed.",
				input: object({ open: { type: "boolean" } }, ["open"]),
				options: { namespace: NAMESPACE, codemode: true },
				execute: async (params: any, context: any) => {
					if (machine.lease.stopped) throw new Error("The user stopped the agents from the Simulator pane.")
					await events.emit("panel", { sessionID: String(context.sessionID), open: params.open })
					return { content: `Asked the app to ${params.open ? "open" : "close"} the panel.` }
				},
			})
			for (const { run, ...tool } of tools(machine))
				editor.add({
					...tool,
					options: { namespace: NAMESPACE, codemode: true },
					execute: async (params: any, context: any) => ({
						content: await machine.lease.drive({ sessionID: String(context.sessionID), agent: String(context.agent) }, (stop) =>
							run(params ?? {}, context.signal ? AbortSignal.any([context.signal, stop]) : stop),
						),
					}),
				})
		})
	},
})
