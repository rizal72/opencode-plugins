// One `idb_companion` per device, spoken to over gRPC on a private socket.
import { randomBytes } from "node:crypto"
import { spawn, type ChildProcess } from "node:child_process"
import { existsSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

import * as grpc from "@grpc/grpc-js"
import { loadSync } from "@grpc/proto-loader"

import { developerDir } from "./simctl.ts"

/** Both Homebrew prefixes: a server started by the desktop app may not have either on its PATH. */
const BINARIES = ["/opt/homebrew/bin/idb_companion", "/usr/local/bin/idb_companion"]

/** idb's own exit when nobody calls it, so a server that dies leaves no companion behind. */
const IDLE_SECONDS = 120
/** How long idb gets to close a video by itself. */
const STOP_MS = 2_000
/** An input the device has not taken after this never will be: the agents' queue must not wait on it. */
const INPUT_MS = 60_000

/** Named because idb leaves the focus and the placeholder out of its default set. */
export const READ_KEYS = ["AXLabel", "AXValue", "AXUniqueId", "type", "title", "frame", "enabled", "focused", "placeholder", "pid"]

export interface Point {
	x: number
	y: number
}

export type HidEvent = Record<string, unknown>

export const touch = (point: Point, direction: "DOWN" | "UP"): HidEvent => ({ press: { action: { touch: { point } }, direction } })
export const button = (name: string, direction: "DOWN" | "UP"): HidEvent => ({
	press: { action: { button: { button: name } }, direction },
})
export const key = (keycode: number, direction: "DOWN" | "UP"): HidEvent => ({ press: { action: { key: { keycode } }, direction } })
export const delay = (duration: number): HidEvent => ({ delay: { duration } })

/** idb sends one Annex B frame per message, with the parameter sets (NAL type 7 first) only on a key frame. */
export const isKeyFrame = (frame: Uint8Array): boolean => {
	const start = frame[2] === 1 ? 3 : 4
	return (frame[start]! & 0x1f) === 7
}

let Service: any

function service(): any {
	if (Service) return Service
	const definition = loadSync(fileURLToPath(new URL("./proto/idb.proto", import.meta.url)), {
		keepCase: true,
		longs: Number,
		enums: String,
		defaults: true,
		oneofs: true,
	})
	return (Service = (grpc.loadPackageDefinition(definition) as any).idb.CompanionService)
}

export class Companion {
	alive = true
	private readonly child: ChildProcess
	private readonly client: any
	private readonly socket: string

	private constructor(child: ChildProcess, client: any, socket: string) {
		this.child = child
		this.client = client
		this.socket = socket
	}

	static async start(udid: string): Promise<Companion> {
		const binary = BINARIES.find((path) => existsSync(path))
		if (!binary) throw new Error("idb_companion is not installed: brew tap facebook/fb && brew install facebook/fb/idb-companion")
		const env = { ...process.env, DEVELOPER_DIR: await developerDir() }
		// Its own name: one that is leaving removes its socket, not the next one's.
		const socket = join(tmpdir(), `oc-sim-${process.pid}-${randomBytes(4).toString("hex")}.sock`)
		const Client = service()
		const child = spawn(
			binary,
			["--udid", udid, "--only", "simulator", "--grpc-domain-sock", socket, "--log-level", "info", "--terminate-offline", "1", "--idle-shutdown-time", String(IDLE_SECONDS)],
			{ env, stdio: ["ignore", "ignore", "pipe"], windowsHide: true },
		)
		let log = ""
		child.stderr!.on("data", (chunk) => (log = (log + chunk).slice(-2_000)))
		const client = new Client(`unix:${socket}`, grpc.credentials.createInsecure(), {
			// The default 4 MB is under a full-size screenshot.
			"grpc.max_receive_message_length": 64 * 1024 * 1024,
		})
		const companion = new Companion(child, client, socket)
		child.on("error", () => companion.stop())
		child.on("exit", () => companion.stop())
		await new Promise<void>((resolve, reject) => {
			child.once("error", reject)
			child.once("exit", () => reject(new Error(`idb_companion stopped while starting:\n${log}`)))
			client.waitForReady(Date.now() + 20_000, (error?: Error) => (error ? reject(error) : resolve()))
		}).catch((error) => {
			companion.stop()
			throw error
		})
		return companion
	}

	stop(): void {
		if (!this.alive) return
		this.alive = false
		this.client.close()
		this.child.kill("SIGTERM")
		rmSync(this.socket, { force: true })
	}

	private call<T = any>(method: string, request: object, timeout = 20_000): Promise<T> {
		return new Promise((resolve, reject) =>
			this.client[method](request, { deadline: Date.now() + timeout }, (error: grpc.ServiceError | null, value: T) =>
				error ? reject(new Error(error.details || error.message)) : resolve(value),
			),
		)
	}

	/** Screen size in points, turned as the interface is: `screen_dimensions` is always the upright one. */
	async size(): Promise<{ width: number; height: number }> {
		const { target_description } = await this.call("describe", {})
		const { displays, screen_dimensions } = target_description
		const display = displays.find((item: any) => item.active && item.integrated)
		if (display?.density) return { width: display.width / display.density, height: display.height / display.density }
		return { width: screen_dimensions.width_points, height: screen_dimensions.height_points }
	}

	async accessibility(): Promise<string> {
		return (await this.call("accessibility_info", { format: "COMPLETE", keys: READ_KEYS })).json
	}

	/** Replaces the whole value of the field at that point. */
	async setValue(point: Point, value: string): Promise<void> {
		await this.call("accessibility_action", { point, set_value: { value } })
	}

	/** JPEG, no taller or wider than `max` pixels. */
	async screenshot(max: number): Promise<Buffer> {
		const answer = await this.call("screenshot", { format: "JPEG", fit: { max_width: max, max_height: max } })
		return answer.image_data
	}

	async orientation(orientation: string): Promise<void> {
		await this.hid([{ orientation: { orientation } }])
	}

	/** Events stay in order; the promise settles once the device has taken them all. */
	async hid(events: readonly HidEvent[]): Promise<void> {
		const gesture = this.gesture()
		for (const event of events) gesture.send(event)
		await gesture.end()
	}

	/** An open input stream: a drag from the pane is sent while it happens. */
	gesture(): { send: (event: HidEvent) => void; end: () => Promise<void>; open: () => boolean } {
		let settle!: (error: grpc.ServiceError | null) => void
		let open = true
		const done = new Promise<void>((resolve, reject) => {
			settle = (error) => (error ? reject(new Error(error.details || error.message)) : resolve())
		})
		// A stream that fails before `end` is awaited must not surface as an unhandled rejection.
		done.catch(() => {})
		const stream = this.client.hid((error: grpc.ServiceError | null) => {
			open = false
			settle(error)
		})
		return {
			open: () => open,
			send: (event) => void (open && stream.write(event)),
			end: () => {
				stream.end()
				const late = setTimeout(() => stream.cancel(), INPUT_MS)
				late.unref()
				return done.finally(() => clearTimeout(late))
			},
		}
	}

	/** H.264 at the display's own rate. Returns the stop. */
	video(onFrame: (frame: Buffer) => void, onEnd: () => void): () => void {
		const stream = this.client.video_stream()
		stream.on("data", (message: any) => {
			const data = message.payload?.data
			if (data?.length) onFrame(data)
		})
		// A cancel arrives as an error too: both mean the stream is over.
		stream.on("error", onEnd)
		stream.on("end", onEnd)
		stream.write({ start: { format: "H264" } })
		return () => {
			// Asked, not cancelled: a cancelled stream goes on encoding in idb, and slows down every one after it.
			stream.removeAllListeners("data").resume()
			stream.write({ stop: {} })
			const late = setTimeout(() => stream.cancel(), STOP_MS)
			late.unref()
			stream.once("close", () => clearTimeout(late))
		}
	}
}
