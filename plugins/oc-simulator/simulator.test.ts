import assert from "node:assert/strict"
import { request } from "node:http"
import { test } from "node:test"

import { Companion, isKeyFrame, READ_KEYS, touch } from "./companion.ts"
import { tools } from "./index.ts"
import { Lease, Machine } from "./machine.ts"
import { CODES, PAGE, wheelReader } from "./page.ts"
import { findElement, formatScreen, parseScreen, textKeys } from "./screen.ts"
import { type Device, findDevice, parseDevices, pickDeveloperDir, someDevice } from "./simctl.ts"
import { packFrame, parseEvents, serve } from "./web.ts"

const frame = (x: number, y: number, width: number, height: number) => ({ x, y, width, height })
const DOCUMENT = JSON.stringify({
	screen: { width: 390, height: 844 },
	truncated: false,
	elements: [
		{
			type: "Application",
			label: "Tour",
			frame: frame(0, 0, 390, 844),
			children: [
				{ type: "StaticText", label: "Confirm", value: null, frame: frame(20, 100, 350, 30) },
				{ type: "Button", label: "OK", identifier: "ok_button", enabled: true, frame: frame(20, 750, 150, 44) },
				{ type: "Button", label: "Cancel", enabled: false, frame: frame(200, 750, 150, 44) },
				{ type: "Other", label: null, frame: frame(0, 0, 390, 844) },
				{ type: "Button", label: "Below the fold", frame: frame(20, 1200, 150, 44) },
				{ type: "TextField", value: "Search", placeholder: "Search", focused: true, frame: frame(20, 500, 150, 44) },
				{ type: "Button", label: "Cancel all", frame: frame(20, 600, 150, 44) },
			],
		},
	],
})

test("a screen reads as one line per element that can be named and seen", () => {
	assert.equal(
		formatScreen(parseScreen(DOCUMENT)),
		[
			'@1 StaticText "Confirm" (195,115)',
			'@2 Button "OK" id=ok_button (95,772)',
			'@3 Button "Cancel" disabled (275,772)',
			'@4 TextField "Search" focused (95,522)',
			'@5 Button "Cancel all" (95,622)',
		].join("\n"),
	)
})

test("the letters of the on-screen keyboard are left out, a lone letter elsewhere is not", () => {
	const keys = (ids: string[]) =>
		parseScreen(
			JSON.stringify({
				elements: [
					{ type: "Button", label: "q", frame: frame(0, 0, 10, 10) },
					...ids.map((identifier) => ({ type: "Button", label: identifier, identifier, frame: frame(0, 0, 10, 10) })),
				],
			}),
		).elements.map((element) => element.ref + element.label)
	assert.deepEqual(keys(["shift", "delete", "space"]), ["@1shift", "@2delete", "@3space"])
	assert.deepEqual(keys(["shift"]), ["@1q", "@2shift"])
})

test("an element is found by ref, by exact name before partial, and never guessed", () => {
	const { elements } = parseScreen(DOCUMENT)
	assert.equal(findElement(elements, "@2").label, "OK")
	assert.equal(findElement(elements, "cancel").ref, "@3")
	assert.equal(findElement(elements, "ok_button").ref, "@2")
	assert.throws(() => findElement(elements, "can"), /matches 2 elements/)
	assert.throws(() => findElement(elements, "Delete"), /Nothing on screen/)
	assert.throws(() => findElement(elements, "@9"), /read the screen again/)
})

test("only text safe on any keyboard layout goes by key", () => {
	assert.deepEqual(textKeys("aZ 10"), [
		{ code: 4, shift: false },
		{ code: 29, shift: true },
		{ code: 44, shift: false },
		{ code: 30, shift: false },
		{ code: 39, shift: false },
	])
	assert.equal(textKeys("perché"), undefined)
	assert.equal(textKeys("a@b.it"), undefined)
})

test("Xcode is found when xcode-select points at the Command Line Tools", () => {
	const xcode = "/Applications/Xcode.app/Contents/Developer"
	assert.equal(
		pickDeveloperDir([undefined, "/Library/Developer/CommandLineTools", xcode], (dir) => dir === xcode),
		xcode,
	)
	assert.equal(pickDeveloperDir([undefined], () => true), undefined)
})

test("devices list iOS only, running first, and an ambiguous name asks", () => {
	const device = (udid: string, name: string, state = "Shutdown") => ({ udid, name, state, isAvailable: true })
	const devices = parseDevices(
		JSON.stringify({
			devices: {
				"com.apple.CoreSimulator.SimRuntime.iOS-27-3": [device("A", "iPhone 18 Pro"), device("B", "iPhone Air", "Booted")],
				"com.apple.CoreSimulator.SimRuntime.iOS-26-0": [device("C", "iPhone 18 Pro")],
				"com.apple.CoreSimulator.SimRuntime.watchOS-13-0": [device("D", "Watch")],
			},
		}),
	)
	assert.deepEqual(devices.map((item) => item.udid), ["B", "A", "C"])
	assert.equal(devices[1]!.runtime, "iOS 27.3")
	assert.equal(findDevice(devices, "iphone air").udid, "B")
	assert.throws(() => findDevice(devices, "iPhone 18 Pro"), /Several devices/)
	assert.throws(() => findDevice(devices, "Pixel"), /No device/)
	assert.throws(() => someDevice(parseDevices('{"devices":{}}')), /has no iOS simulator/)
})

test("one agent drives at a time, and the user's stop holds until resumed", async () => {
	let now = 0
	const lease = new Lease(() => now)
	const tester = { sessionID: "t", agent: "tester" }
	const main = { sessionID: "m", agent: "orchestrator" }
	const order: number[] = []
	await Promise.all([
		lease.drive(tester, async () => {
			await new Promise((resolve) => setTimeout(resolve, 10))
			order.push(1)
		}),
		lease.drive(tester, async () => void order.push(2)),
	])
	assert.deepEqual(order, [1, 2])
	assert.throws(() => lease.drive(main, async () => {}), /tester agent is driving/)
	now = 60_000
	await lease.drive(main, async () => {})
	assert.equal(lease.current()?.agent, "orchestrator")
	lease.stop()
	assert.equal(lease.current(), undefined)
	assert.throws(() => lease.drive(main, async () => {}), /The user stopped/)
	lease.stopped = false
	await assert.rejects(lease.drive(main, async () => Promise.reject(new Error("boom"))), /boom/)
	// Stop reaches the action that is running, and the one waiting behind it never starts.
	let started = false
	const running = lease.drive(main, async (stop) => {
		await new Promise((resolve) => setTimeout(resolve, 10))
		stop.throwIfAborted()
	})
	const waiting = lease.drive(main, async () => void (started = true))
	await new Promise((resolve) => setTimeout(resolve, 2))
	lease.stop()
	await assert.rejects(running, /The user stopped/)
	await assert.rejects(waiting, /The user stopped/)
	assert.equal(started, false)
	lease.stopped = false
	await lease.drive(main, async () => {})
})

test("video frames carry their length and whether decoding can start there", () => {
	const key = Uint8Array.from([0, 0, 0, 1, 0x27, 0x64, 0, 0x28])
	const delta = Uint8Array.from([0, 0, 0, 1, 0x21, 9])
	assert.equal(isKeyFrame(key), true)
	assert.equal(isKeyFrame(delta), false)
	assert.deepEqual([...packFrame(delta).subarray(0, 5)], [0, 0, 0, 6, 0])
	assert.equal(packFrame(key)[4], 1)
})

test("the page's events are checked and kept on the screen", () => {
	assert.deepEqual(parseEvents('[{"type":"down","x":0.5,"y":1.4},{"type":"keyup","code":40}]'), [
		{ type: "down", x: 0.5, y: 1 },
		{ type: "keyup", code: 40 },
	])
	for (const bad of ['{"type":"down"}', '[{"type":"down","x":"1","y":0}]', '[{"type":"keydown","code":999}]', '[{"type":"erase"}]'])
		assert.throws(() => parseEvents(bad))
})

test("a recorded swipe lifts once, and a new one is followed", () => {
	// Milliseconds and horizontal step, from a real trackpad.
	const swipe = [[0,-1],[9,-5],[17,-8],[34,-23],[42,-14],[51,-15],[59,-18],[67,-20],[84,-34],[92,-18],[101,-28],[109,-8],[117,-8],[126,-12],[134,-14],[151,-48],[167,-27],[184,-29],[200,-57],[217,-63],[234,-59],[251,-55],[268,-51],[284,-47],[301,-45],[317,-42],[334,-38],[351,-34],[368,-32],[383,-30],[401,-26],[417,-25],[434,-22],[451,-21],[467,-19],[484,-17],[501,-16],[518,-15],[534,-14],[551,-13],[568,-11],[584,-5],[601,-14],[617,-8],[634,-8],[651,-8],[668,-6],[683,-6],[701,-6],[718,-6],[734,-6],[751,-6],[768,-4],[784,-4],[801,-4],[818,-4],[834,-4],[851,-2],[868,-2],[884,-2],[901,-2],[918,-2],[934,-2],[951,-1],[968,-1],[984,-1],[1001,-1],[1018,-1],[1034,-1],[1067,-1],[1101,-1],[1167,-1]]
	const wheel = wheelReader()
	const answers = swipe.map(([now, dx]) => wheel.read(dx!, 0, now! + 1000))
	assert.equal(answers.filter((answer) => answer === "lift").length, 1)
	assert.equal(answers.lastIndexOf("move") < answers.indexOf("lift"), true)
	assert.equal(wheel.read(5, 0, 2180), "move")
	wheel.spend()
	assert.equal(wheel.read(60, 0, 2190), "skip")
})

test("a slow drag up and down is never taken for inertia", () => {
	// Milliseconds and vertical step, from a real trackpad: the fingers never leave.
	const drag = [[0,-2],[17,-2],[33,-1],[50,-6],[66,-2],[83,-7],[100,-6],[116,-6],[133,-6],[150,-7],[167,-7],[183,-6],[200,-5],[217,-11],[233,-6],[250,-7],[267,-6],[283,-7],[300,-6],[317,-6],[333,-6],[350,-7],[367,-8],[383,-7],[400,-6],[416,-8],[433,-8],[450,-7],[467,-8],[483,-4],[500,-12],[516,-3],[533,-11],[550,-5],[566,-6],[583,-7],[600,-4],[616,-4],[633,-5],[650,-4],[666,-4],[683,-4],[699,-4],[716,-2],[733,-5],[750,-4],[766,-4],[783,-4],[800,-4]]
	const wheel = wheelReader()
	assert.deepEqual(new Set(drag.map(([now, dy]) => wheel.read(0, dy!, now! + 1000))), new Set(["move"]))
})

test("the page's script parses and maps the keys", () => {
	const script = PAGE.split("<script>")[1]!.split("</script>")[0]!
	new Function(script)
	assert.equal(CODES.KeyV, 25)
	assert.equal(CODES.Digit0, 39)
})

const fetchAs = (url: string, host: string | undefined, body?: string) =>
	new Promise<number>((resolve, reject) => {
		const call = request(url, { method: body ? "POST" : "GET", headers: host ? { host } : {} }, (answer) => {
			answer.resume()
			resolve(answer.statusCode!)
		})
		call.on("error", reject)
		call.end(body)
	})

test("the page answers only to its own address, and a drag reaches the device in order", async () => {
	const sent: unknown[] = []
	const companion = {
		size: async () => ({ width: 400, height: 800 }),
		gesture: () => ({ open: () => true, send: (event: unknown) => sent.push(event), end: async () => void sent.push("end") }),
	}
	const web = await serve(async () => companion as any)
	try {
		assert.equal(await fetchAs(web.url, undefined), 200)
		assert.equal(await fetchAs(web.url, "evil.example"), 404)
		assert.equal(await fetchAs(new URL("/", web.url).href, undefined), 404)
		const post = (events: unknown[]) => fetchAs(web.url + "input", undefined, JSON.stringify(events))
		assert.equal(await post([{ type: "down", x: 0.5, y: 0.5 }]), 204)
		assert.equal(await post([{ type: "move", x: 0.5, y: 0.25 }, { type: "up", x: 0.5, y: 0.25 }]), 204)
		const drag = [touch({ x: 200, y: 400 }, "DOWN"), touch({ x: 200, y: 200 }, "DOWN"), touch({ x: 200, y: 200 }, "UP")]
		assert.deepEqual(sent, drag)
		// A touch right after goes on the same stream: nothing was ended in between.
		assert.equal(await post([{ type: "down", x: 0.5, y: 0.5 }]), 204)
		assert.deepEqual(sent, [...drag, drag[0]])
	} finally {
		web.close()
	}
})

test("a page that leaves lifts its finger, and one that left early starts no video", async () => {
	const sent: unknown[] = []
	let videos = 0
	let stops = 0
	let ready = Promise.resolve()
	const companion = {
		size: async () => ({ width: 100, height: 100 }),
		gesture: () => ({ open: () => true, send: (event: unknown) => sent.push(event), end: async () => {} }),
		video: (onFrame: (frame: Buffer) => void) => {
			videos++
			onFrame(Buffer.from([0, 0, 0, 1, 0x27]))
			return () => void stops++
		},
	}
	const web = await serve(async () => {
		await ready
		return companion as any
	})
	const pause = () => new Promise((resolve) => setTimeout(resolve, 30))
	const watch = () => {
		const call = request(web.url + "video", (answer) => answer.resume())
		call.on("error", () => {})
		call.end()
		return call
	}
	try {
		assert.equal(await fetchAs(new URL("/wrong/input", web.url).href, undefined, "[]"), 404)
		const page = watch()
		await fetchAs(web.url + "input", undefined, JSON.stringify([{ type: "down", x: 0.5, y: 0.5 }]))
		page.destroy()
		await pause()
		assert.equal(stops, 1)
		assert.deepEqual(sent.at(-1), touch({ x: 50, y: 50 }, "UP"))
		let open!: () => void
		ready = new Promise((resolve) => (open = resolve))
		const early = watch()
		await pause()
		early.destroy()
		await pause()
		open()
		await pause()
		assert.equal(videos, 1)
	} finally {
		web.close()
	}
})

test("a connection under way gives up when the device changes", async () => {
	const { start } = Companion
	let starts = 0
	Companion.start = async () => (starts++, { alive: true, stop() {} }) as unknown as Companion
	try {
		const machine = new Machine()
		machine.booted = async () => {
			await new Promise((resolve) => setTimeout(resolve, 5))
			return { udid: "A" } as Device
		}
		const late = machine.connect()
		machine.disconnect()
		await assert.rejects(late, /changed meanwhile/)
		assert.equal(starts, 0)
		await machine.connect()
		assert.equal(starts, 1)
		machine.retire()
		await assert.rejects(machine.connect(), /updated meanwhile/)
		assert.equal(starts, 1)
	} finally {
		Companion.start = start
	}
})

test("no tool erases or deletes a device", () => {
	const names = tools(new Machine()).map((tool) => tool.name)
	assert.deepEqual(names, ["start", "shutdown", "launch", "read", "screenshot", "tap", "swipe", "type", "press", "rotate", "wait"])
})

test("two callers share one companion, also after it left", async () => {
	const { start } = Companion
	const made: { alive: boolean }[] = []
	Companion.start = async () => {
		await new Promise((resolve) => setTimeout(resolve, 5))
		made.push({ alive: true })
		return made.at(-1) as unknown as Companion
	}
	try {
		const machine = new Machine()
		machine.booted = async () => ({ udid: "A" }) as Device
		const [one, two] = await Promise.all([machine.connect(), machine.connect()])
		assert.equal(one, two)
		made[0]!.alive = false
		const [three, four] = await Promise.all([machine.connect(), machine.connect()])
		assert.equal(three, four)
		assert.equal(made.length, 2)
	} finally {
		Companion.start = start
	}
})

test("the first read after an action waits for the screen to stop", async () => {
	const at = [0, 0, 60, 100, 100]
	let looks = 0
	const machine = new Machine()
	machine.connect = async () =>
		({
			hid: async () => {},
			accessibility: async () =>
				JSON.stringify({ elements: [{ type: "Button", label: "Next", frame: frame(at[Math.min(looks++, 4)]!, 0, 10, 10) }] }),
		}) as unknown as Companion
	await machine.read()
	assert.equal(looks, 1)
	looks = 2
	await machine.tap({ x: 1, y: 1 })
	assert.equal((await machine.read()).elements[0]!.x, 105)
	assert.equal(looks, 5)
	await machine.read()
	assert.equal(looks, 6)
})

test("the read asks for the process of the app in front, which launch waits for", () => {
	assert.ok(READ_KEYS.includes("pid"))
	assert.equal(parseScreen(JSON.stringify({ elements: [{ type: "Application", pid: 7, children: [] }] })).app, 7)
})

test("the pane is told in words why an action failed", async () => {
	const machine = new Machine()
	machine.trouble = { text: "the device did not start" }
	// On a machine with no Xcode the reason is Xcode's: either way there is one, and nothing throws.
	assert.match((await machine.snapshot()).problem!, /did not start|Xcode/)
})

test("an unused device is turned off only when it is ours, and nobody has needed it for minutes", async () => {
	const machine = new Machine()
	const inside = machine as unknown as { own(udid: string): void; ours?: string; disown(): void }
	const minute = 60_000
	// A UDID no device has: simctl refuses it, which tells that the shutdown was asked.
	const off = async (from: number, to: number, open = false) => {
		for (let at = from; at <= to; at += minute / 2) await machine.turnOffUnused(at, async () => open).catch(() => {})
		return !inside.ours
	}
	const start = Date.now()
	inside.own("no-such-device")
	try {
		assert.equal(await off(start, start + 4 * minute), false)
		// The Mac slept for an hour: waking up is not five minutes without anyone.
		assert.equal(await off(start + 64 * minute, start + 68 * minute), false)
		await machine.lease.drive({ sessionID: "t", agent: "tester" }, async () => {})
		machine.lease.stop()
		assert.equal(await off(start + 68.5 * minute, start + 70 * minute, true), false)
		assert.equal(await off(start + 70.5 * minute, start + 71 * minute), true)
	} finally {
		inside.disown()
	}
})

test("devices are turned on and off one at a time, and a failure does not hold up the next", async () => {
	const inside = new Machine() as unknown as { inTurn<T>(action: () => Promise<T>): Promise<T> }
	const seen: string[] = []
	const slow = inside.inTurn(async () => {
		await new Promise((resolve) => setTimeout(resolve, 20))
		seen.push("first")
		throw new Error("did not start")
	})
	const next = inside.inTurn(async () => seen.push("second"))
	await assert.rejects(slow, /did not start/)
	await next
	assert.deepEqual(seen, ["first", "second"])
})
