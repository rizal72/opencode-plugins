// The one simulator everybody looks at: the pane and every agent share the current device, and one agent
// drives it at a time.
import { mkdtemp, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"

import { button, Companion, delay, key, type HidEvent, type Point, touch } from "./companion.ts"
import type { Snapshot } from "./rpc.ts"
import { type Element, formatScreen, KEYS, parseScreen, type Screen, SHIFT, textKeys } from "./screen.ts"
import { appleWindowOpen, boot, copyPicture, type Device, findDevice, launch, listDevices, simctl } from "./simctl.ts"

/** How long an agent keeps the device between two calls: the time a model takes to think. */
const LEASE_MS = 45_000
/** A screen that never stops moving is read anyway this long after an action. */
const SETTLE_MS = 2_500
/** What an action starts is on its way after this. */
const START_MS = 400
/** Two equal looks this far apart are a screen at rest. */
const STILL_MS = 100
/** A finger that leaves at once is not seen by a switch. */
const TAP_SECONDS = 0.08
/** A device nobody has open or uses is turned off after this: it holds gigabytes, and nothing shows that it is on. */
export const UNUSED_MS = 5 * 60_000
const UNUSED_CHECK_MS = 30_000
/** How long an app gets to draw. */
const LAUNCH_MS = 15_000

export interface Driver {
	sessionID: string
	agent: string
}

const STOPPED = "The user stopped the agents from the Simulator pane. Do not retry: report it and wait for them."

export class Lease {
	private holder: (Driver & { until: number }) | undefined
	private queue: Promise<unknown> = Promise.resolve()
	stopped = false
	/** Aborted by Stop, for the action already running. */
	private halt = new AbortController()
	private readonly now: () => number

	constructor(now: () => number = Date.now) {
		this.now = now
	}

	current(): Driver | undefined {
		return this.holder && this.now() < this.holder.until ? this.holder : undefined
	}

	private take(driver: Driver, until: number): void {
		if (this.stopped) throw new Error(STOPPED)
		const current = this.current()
		if (current && current.sessionID !== driver.sessionID)
			throw new Error(`The ${current.agent} agent is driving the simulator. Wait for it to finish.`)
		this.holder = { sessionID: driver.sessionID, agent: driver.agent, until }
	}

	/** Runs one action, after those already queued by the same session. */
	drive<T>(driver: Driver, action: (stop: AbortSignal) => Promise<T>): Promise<T> {
		this.take(driver, Infinity)
		const result = this.queue.then(() => {
			// Checked again: the user may have pressed Stop while this waited.
			this.take(driver, Infinity)
			return action(this.halt.signal)
		})
		const settled = result.then(
			() => {},
			() => {},
		)
		this.queue = settled
		void settled.then(() => {
			if (this.queue === settled && this.holder?.sessionID === driver.sessionID) this.holder.until = this.now() + LEASE_MS
		})
		return result
	}

	stop(): void {
		this.stopped = true
		this.holder = undefined
		this.halt.abort(new Error(STOPPED))
		this.halt = new AbortController()
	}
}

export class Machine {
	readonly lease = new Lease()
	private udid: string | undefined
	private companion: { udid: string; started: Promise<Companion> } | undefined
	private connecting: Promise<Companion> | undefined
	/** Moves when the device changes: what was connecting to the one before gives up. */
	private epoch = 0
	private retired = false
	/** When the last action ended, until a read has seen what came of it. */
	private acted = 0
	private screen: Screen = { elements: [], truncated: false }
	/** What the pane is told while a device starts. */
	private booting: string | undefined
	private turn: Promise<unknown> = Promise.resolve()
	private folder: string | undefined
	/** Why the user's last action failed, until their next one. */
	trouble: { text: string; udid?: string } | undefined
	/** The device this plugin turned on, the only one it may turn off by itself. */
	private ours: string | undefined
	/** When the panel or an agent last needed the device. */
	private used = 0
	private checked = 0
	private check: NodeJS.Timeout | undefined

	/** The chosen device, else the one already on. */
	private async device(): Promise<Device | undefined> {
		const devices = await listDevices()
		return devices.find((device) => device.udid === this.udid) ?? devices.find((device) => device.booted)
	}

	async booted(): Promise<Device> {
		const device = await this.device()
		if (!device?.booted) throw new Error("No simulator is running: start one first.")
		return device
	}

	/** One at a time: two callers that find the companion gone would start one each. */
	connect(): Promise<Companion> {
		if (this.connecting) return this.connecting
		const mine: Promise<Companion> = this.reach().finally(() => {
			if (this.connecting === mine) this.connecting = undefined
		})
		return (this.connecting = mine)
	}

	private async reach(): Promise<Companion> {
		if (this.retired) throw new Error("The plugin was updated meanwhile: try again.")
		const { epoch } = this
		// Without asking simctl, which takes longer than a finger does: a companion leaves with its device.
		if (this.companion && (!this.udid || this.udid === this.companion.udid)) {
			const running = await this.companion.started.catch(() => undefined)
			this.same(epoch)
			if (running?.alive) return running
		}
		const { udid } = await this.booted()
		this.same(epoch)
		if (this.companion?.udid === udid) {
			const running = await this.companion.started.catch(() => undefined)
			if (running?.alive) return running
		}
		this.same(epoch)
		if (this.companion?.udid !== udid) this.drop()
		const started = Companion.start(udid)
		this.companion = { udid, started }
		const companion = await started
		this.same(epoch)
		return companion
	}

	private same(epoch: number): void {
		if (epoch !== this.epoch) throw new Error("The simulator changed meanwhile: try again.")
	}

	disconnect(): void {
		this.epoch++
		this.connecting = undefined
		this.drop()
	}

	/** For good: a newer copy of the plugin took over, and a call still running here would start a companion nobody stops. */
	retire(): void {
		this.retired = true
		clearInterval(this.check)
		this.disconnect()
	}

	/** Takes over from a copy being retired: the device it turned on would otherwise stay on for good. */
	adopt(old: Machine): void {
		this.udid = old.udid
		if (old.ours) this.own(old.ours)
	}

	private own(udid: string): void {
		// A boot can end after a newer copy took over: a timer here would not see who uses the device there.
		if (this.retired) return
		this.ours = udid
		this.use()
		this.checked = Date.now()
		this.check ??= setInterval(() => void this.turnOffUnused().catch(() => {}), UNUSED_CHECK_MS).unref()
	}

	use(): void {
		this.used = Date.now()
	}

	async turnOffUnused(now = Date.now(), windowOpen = appleWindowOpen): Promise<void> {
		// The Mac slept, or an agent is at work: the minutes start again.
		if (now - this.checked > UNUSED_CHECK_MS * 3 || this.lease.current() || this.booting) this.used = now
		this.checked = now
		if (!this.ours || now - this.used < UNUSED_MS) return
		if (await windowOpen()) return this.use()
		await this.inTurn(async () => {
			// Someone may have come back meanwhile.
			if (!this.ours || now - this.used < UNUSED_MS || this.lease.current() || this.booting || this.retired) return
			const udid = this.ours
			this.disown()
			if (this.companion?.udid === udid || this.udid === udid) this.disconnect()
			await simctl(["shutdown", udid])
		})
	}

	private disown(): void {
		this.ours = undefined
		clearInterval(this.check)
		this.check = undefined
	}

	private drop(): void {
		// Its elements are not on the next device.
		this.screen = { elements: [], truncated: false }
		this.acted = 0
		void this.companion?.started.then(
			(companion) => companion.stop(),
			() => {},
		)
		this.companion = undefined
	}

	async snapshot(): Promise<Omit<Snapshot, "url">> {
		let problem: string | null = null
		const devices = await listDevices().catch((error: Error): Device[] => {
			problem = error.message
			return []
		})
		const current = devices.find((device) => device.udid === this.udid) ?? devices.find((device) => device.booted)
		// A boot that failed matters while that device is the one chosen, and still off.
		if (this.trouble && (!this.trouble.udid || (this.trouble.udid === current?.udid && !current.booted))) problem ??= this.trouble.text
		return {
			problem,
			devices,
			current: current?.udid ?? null,
			booting: this.booting ?? null,
			agent: this.lease.current()?.agent ?? null,
			stopped: this.lease.stopped,
		}
	}

	async start(wanted?: string): Promise<Device> {
		const devices = await listDevices()
		const device = wanted ? findDevice(devices, wanted) : (devices.find((item) => item.udid === this.udid) ?? devices.find((item) => item.booted))
		if (!device) throw new Error(`Name the device to start:\n${devices.map((item) => `${item.name} (${item.runtime})`).join("\n")}`)
		if ((this.udid ?? this.companion?.udid) !== device.udid) this.disconnect()
		this.udid = device.udid
		this.booting = device.booted ? undefined : device.udid
		return this.inTurn(() => this.turnOn(device)).finally(() => {
			if (this.booting === device.udid) this.booting = undefined
		})
	}

	/** Turning on and off, one at a time: two at once could turn off the device just chosen. */
	private inTurn<T>(action: () => Promise<T>): Promise<T> {
		const result = this.turn.then(action)
		this.turn = result.catch(() => {})
		return result
	}

	private async turnOn(device: Device): Promise<Device> {
		const chosen = () => {
			if (this.udid !== device.udid) throw new Error(`Another device was chosen instead of ${device.name}.`)
		}
		chosen()
		const before = this.ours
		if (before && before !== device.udid) {
			this.disown()
			// The pane shows one device: the one left behind would hold its memory unseen.
			// One already off is an error to simctl, and what was wanted.
			if (!(await appleWindowOpen())) await simctl(["shutdown", before]).catch(() => {})
		}
		// Asked again: it may have changed while this waited its turn.
		if (!findDevice(await listDevices(), device.udid).booted) {
			await boot(device.udid)
			// Even when another was chosen meanwhile: that one's turn comes next, and turns this off.
			this.own(device.udid)
			chosen()
		}
		return { ...device, booted: true }
	}

	shutdown(): Promise<Device> {
		return this.inTurn(async () => {
			const device = await this.booted()
			this.disconnect()
			if (this.ours === device.udid) this.disown()
			await simctl(["shutdown", device.udid])
			return device
		})
	}

	private async look(): Promise<Screen> {
		return parseScreen(await (await this.connect()).accessibility())
	}

	/** The screen as it is; after an action, once it stopped moving, or a tap would land where an element was. */
	async read(): Promise<Screen> {
		const until = this.acted + SETTLE_MS
		if (Date.now() < until) await sleep(Math.max(0, this.acted + START_MS - Date.now()))
		this.screen = await this.look()
		while (Date.now() < until) {
			await sleep(STILL_MS)
			const before = formatScreen(this.screen)
			this.screen = await this.look()
			if (formatScreen(this.screen) === before) break
		}
		this.acted = 0
		return this.screen
	}

	/** Brings an app to the front and waits for it: until it draws, the screen still reads as the one before. */
	async launch(app: string, restart = false, stop?: AbortSignal): Promise<void> {
		const { udid } = await this.booted()
		stop?.throwIfAborted()
		const process = await launch(udid, app, restart)
		const until = Date.now() + LAUNCH_MS
		for (;;) {
			const screen = await this.look()
			if (screen.app === process && screen.elements.length > 0) break
			stop?.throwIfAborted()
			if (Date.now() > until) throw new Error(`${app} started, but shows nothing yet: read the screen, or see it with a screenshot.`)
			await sleep(STILL_MS)
		}
		this.acted = Date.now()
	}

	private async hid(events: HidEvent[]): Promise<void> {
		await (await this.connect()).hid(events)
		this.acted = Date.now()
	}

	async readText(): Promise<string> {
		return formatScreen(await this.read())
	}

	/** The elements of the last read, which is what a ref points into. */
	lastElements(): readonly Element[] {
		return this.screen.elements
	}

	async tap(point: Point, seconds = 0): Promise<void> {
		const held = Math.max(TAP_SECONDS, seconds)
		await this.hid([touch(point, "DOWN"), delay(held), touch(point, "UP")])
	}

	async swipe(from: Point, to: Point, seconds = 0.3): Promise<void> {
		await this.hid([{ swipe: { start: from, end: to, duration: seconds } }])
	}

	/** A swipe across the middle of the screen, the way the finger moves. */
	async swipeToward(direction: "up" | "down" | "left" | "right"): Promise<void> {
		const { width, height } = await (await this.connect()).size()
		const at = (x: number, y: number) => ({ x: Math.round(width * x), y: Math.round(height * y) })
		const [low, high] = [0.3, 0.7]
		const paths = {
			up: [at(0.5, high), at(0.5, low)],
			// From lower than `up` ends: a page often has a header there that does not scroll.
			down: [at(0.5, 0.45), at(0.5, 0.85)],
			left: [at(high + 0.1, 0.5), at(low - 0.1, 0.5)],
			right: [at(low - 0.1, 0.5), at(high + 0.1, 0.5)],
		} as const
		await this.swipe(paths[direction][0], paths[direction][1])
	}

	async type(text: string, stop?: AbortSignal): Promise<void> {
		const companion = await this.connect()
		stop?.throwIfAborted()
		const keys = textKeys(text)
		if (keys) {
			const events: HidEvent[] = keys.flatMap(({ code, shift }) => [
				...(shift ? [key(SHIFT, "DOWN")] : []),
				key(code, "DOWN"),
				key(code, "UP"),
				...(shift ? [key(SHIFT, "UP")] : []),
			])
			return this.hid(events)
		}
		const field = (await this.read()).elements.find((element) => element.focused && /Text|Search/.test(element.type))
		if (!field) throw new Error("No text field has the focus: tap one first.")
		stop?.throwIfAborted()
		// A password reads as dots: there is nothing to add to, so the text replaces it.
		const before = field.type.startsWith("Secure") ? "" : field.value
		await companion.setValue(field, before + text)
		this.acted = Date.now()
	}

	async press(name: string): Promise<void> {
		if (name in KEYS) {
			const code = KEYS[name as keyof typeof KEYS]
			return this.hid([key(code, "DOWN"), key(code, "UP")])
		}
		await this.hid([button(name.toUpperCase(), "DOWN"), button(name.toUpperCase(), "UP")])
	}

	async rotate(orientation: string): Promise<void> {
		await (await this.connect()).orientation(orientation.toUpperCase())
		this.acted = Date.now()
	}

	async screenshot(max: number): Promise<Buffer> {
		return (await this.connect()).screenshot(max)
	}

	async copyScreenshot(): Promise<void> {
		const image = await this.screenshot(4_000)
		const device = await this.device()
		this.folder ??= await mkdtemp(join(tmpdir(), "oc-simulator-"))
		const time = new Date().toTimeString().slice(0, 8).replaceAll(":", ".")
		const path = join(this.folder, `${(device?.name ?? "Simulator").replaceAll("/", "-")} ${time}.jpg`)
		await writeFile(path, image)
		await copyPicture(path)
	}
}
