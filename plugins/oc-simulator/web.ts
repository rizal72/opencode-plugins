// The live screen's local page: video out, touches and keys in. Loopback only, behind a random path.
import { randomBytes } from "node:crypto"
import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"

import { type Companion, isKeyFrame, key, touch } from "./companion.ts"
import { PAGE } from "./page.ts"

/** Past this much unsent video the page is behind: frames are dropped up to the next key frame. */
const BACKLOG_BYTES = 2 * 1024 * 1024
const MAX_BODY = 64 * 1024
/** How long the touch stream stays open after the finger lifts. */
const REST_MS = 1_000

export type PageEvent = { type: "down" | "move" | "up"; x: number; y: number } | { type: "keydown" | "keyup"; code: number }

/** The page's own events, refused whole when one is not what the page sends. */
export function parseEvents(body: string): PageEvent[] {
	const events = JSON.parse(body)
	if (!Array.isArray(events)) throw new Error("not a list")
	return events.map((event) => {
		if (["down", "move", "up"].includes(event?.type) && Number.isFinite(event.x) && Number.isFinite(event.y)) {
			const clamp = (value: number) => Math.min(1, Math.max(0, value))
			return { type: event.type, x: clamp(event.x), y: clamp(event.y) }
		}
		if (["keydown", "keyup"].includes(event?.type) && Number.isInteger(event.code) && event.code > 0 && event.code < 256)
			return { type: event.type, code: event.code }
		throw new Error("unknown event")
	})
}

/** One message of the video body: its length, whether it is a key frame, then the frame. */
export function packFrame(frame: Uint8Array): Buffer {
	const head = Buffer.alloc(5)
	head.writeUInt32BE(frame.length, 0)
	head[4] = isKeyFrame(frame) ? 1 : 0
	return Buffer.concat([head, frame])
}

const readBody = (request: IncomingMessage) =>
	new Promise<string>((resolve, reject) => {
		let body = ""
		request.setEncoding("utf8")
		request.on("data", (chunk) => {
			body += chunk
			if (body.length > MAX_BODY) request.destroy(new Error("too long"))
		})
		request.on("end", () => resolve(body))
		request.on("error", reject)
	})

export async function serve(connect: () => Promise<Companion>): Promise<{ url: string; close: () => void }> {
	const token = randomBytes(24).toString("hex")
	/**
	 * The page's touches, on one stream while they follow each other: closing it waits for the device, which a
	 * scroll that lifts and touches again would show as a stall.
	 */
	let hand: { companion: Companion; gesture: ReturnType<Companion["gesture"]>; width: number; height: number; down?: { x: number; y: number } } | undefined
	const keys = new Set<number>()
	let resting: NodeJS.Timeout | undefined
	const release = () => {
		clearTimeout(resting)
		if (hand?.down) hand.gesture.send(touch(hand.down, "UP"))
		void hand?.gesture.end().catch(() => {})
		hand = undefined
	}
	let last: Promise<unknown> = Promise.resolve()
	/** The page is gone: whatever it held down would stay down on the device. */
	const letGo = async () => {
		release()
		const held = [...keys]
		keys.clear()
		if (held.length) await (await connect()).hid(held.map((code) => key(code, "UP")))
	}

	const apply = async (events: readonly PageEvent[]) => {
		for (const event of events) {
			if ("code" in event) {
				if (event.type === "keydown") keys.add(event.code)
				else keys.delete(event.code)
				await (await connect()).hid([key(event.code, event.type === "keydown" ? "DOWN" : "UP")])
				continue
			}
			if (event.type === "down") {
				clearTimeout(resting)
				const companion = await connect()
				if (hand?.companion !== companion || !hand.gesture.open()) release()
				hand = { companion, gesture: hand?.gesture ?? companion.gesture(), ...(await companion.size()) }
			}
			if (!hand) continue
			const { gesture, width, height } = hand
			const point = { x: event.x * width, y: event.y * height }
			gesture.send(touch(point, event.type === "up" ? "UP" : "DOWN"))
			hand.down = event.type === "up" ? undefined : point
			if (event.type === "up") {
				clearTimeout(resting)
				resting = setTimeout(release, REST_MS)
			}
		}
	}

	const video = async (response: ServerResponse) => {
		const companion = await connect()
		// The page may have left while idb was starting: its "close" is past, and nothing would stop the video.
		if (response.destroyed) return
		response.writeHead(200, { "content-type": "application/octet-stream", "cache-control": "no-store" })
		let behind = false
		const stop = companion.video(
			(frame) => {
				if (response.writableLength > BACKLOG_BYTES) behind = true
				if (behind && (response.writableLength > BACKLOG_BYTES || !isKeyFrame(frame))) return
				behind = false
				response.write(packFrame(frame))
			},
			() => response.end(),
		)
		response.on("close", () => {
			stop()
			last = last.then(letGo).catch(() => {})
		})
	}

	const handle = async (request: IncomingMessage, response: ServerResponse) => {
		const { port } = server.address() as AddressInfo
		// The Host check refuses a page that reached this port through a name of its own.
		if (request.headers.host !== `127.0.0.1:${port}` || !request.url?.startsWith(`/${token}/`)) return void response.writeHead(404).end()
		const path = `${request.method} ${request.url.slice(token.length + 1)}`
		if (path === "GET /") {
			response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" })
			return void response.end(PAGE)
		}
		if (path === "GET /video") return video(response)
		if (path === "POST /input") {
			const events = parseEvents(await readBody(request))
			// Posts are chained, so a slow one cannot be overtaken by the touch that follows it.
			const mine = last.then(() => apply(events))
			last = mine.catch(() => {})
			await mine
			return void response.writeHead(204).end()
		}
		response.writeHead(404).end()
	}

	const server = createServer((request, response) => {
		handle(request, response).catch((error) => {
			if (!response.headersSent) response.writeHead(503, { "content-type": "text/plain; charset=utf-8" })
			response.end(error instanceof Error ? error.message : String(error))
		})
	})
	await new Promise<void>((resolve, reject) => {
		server.once("error", reject)
		server.listen(0, "127.0.0.1", resolve)
	})
	// The page never keeps the server's process alive.
	server.unref()
	return {
		url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/${token}/`,
		close: () => {
			release()
			server.close()
			server.closeAllConnections()
		},
	}
}
