// Apple's own command line: finding Xcode, listing devices, booting them and launching apps.
import { execFile } from "node:child_process"
import { existsSync, readdirSync } from "node:fs"
import { isAbsolute, join } from "node:path"

export interface Device {
	udid: string
	name: string
	runtime: string
	booted: boolean
}

export const run = (file: string, args: string[], options: { env?: NodeJS.ProcessEnv; input?: string; timeout?: number } = {}) =>
	new Promise<string>((resolve, reject) => {
		const child = execFile(
			file,
			args,
			{ env: options.env ?? process.env, timeout: options.timeout ?? 60_000, maxBuffer: 32 * 1024 * 1024, windowsHide: true },
			(error, stdout, stderr) => (error ? reject(new Error(stderr.trim() || error.message)) : resolve(stdout)),
		)
		// A child that fails to start closes the pipe under the write; the callback above reports why.
		child.stdin?.on("error", () => {})
		child.stdin?.end(options.input ?? "")
	})

const COPY = `function run([path]) {
	ObjC.import("AppKit")
	const item = $.NSPasteboardItem.alloc.init
	const png = $.NSBitmapImageRep.imageRepWithContentsOfFile(path).representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $())
	item.setStringForType($.NSURL.fileURLWithPath(path).absoluteString, "public.file-url")
	item.setDataForType(png, "public.png")
	const board = $.NSPasteboard.generalPasteboard
	board.clearContents
	if (!board.writeObjects($([item]))) throw new Error("the clipboard refused the picture")
}`

/** Both the file, which keeps its name where files are accepted, and the picture for the apps that take only that. */
export const copyPicture = (path: string) => run("osascript", ["-l", "JavaScript", "-e", COPY, path], { timeout: 10_000 })

/** The candidates in order: the caller's choice, the machine's, then whatever is in /Applications. */
export function pickDeveloperDir(
	candidates: readonly (string | undefined)[],
	hasSimctl = (dir: string) => existsSync(join(dir, "usr/bin/simctl")),
): string | undefined {
	return candidates.find((dir): dir is string => !!dir && hasSimctl(dir))
}

let found: string | undefined

/** `xcode-select` may point at the Command Line Tools, which have no simulator: it is read, never changed. */
export async function developerDir(): Promise<string> {
	if (found) return found
	const selected = await run("xcode-select", ["-p"]).then((text) => text.trim(), () => undefined)
	const installed = (existsSync("/Applications") ? readdirSync("/Applications") : [])
		.filter((name) => /^Xcode.*\.app$/.test(name))
		.sort()
		.map((name) => join("/Applications", name, "Contents/Developer"))
	found = pickDeveloperDir([process.env.DEVELOPER_DIR, selected, ...installed])
	if (!found) throw new Error("Xcode was not found: install it in /Applications, or set DEVELOPER_DIR.")
	return found
}

export async function simctl(args: string[], options: { input?: string; timeout?: number } = {}): Promise<string> {
	const dir = await developerDir()
	return run(join(dir, "usr/bin/simctl"), args, { ...options, env: { ...process.env, DEVELOPER_DIR: dir } })
}

/** `simctl list devices -j`, iOS only, booted devices first. */
export function parseDevices(json: string): Device[] {
	const { devices } = JSON.parse(json) as { devices: Record<string, any[]> }
	return Object.entries(devices)
		.filter(([runtime]) => runtime.includes("SimRuntime.iOS-"))
		.flatMap(([runtime, list]) =>
			list
				.filter((device) => device.isAvailable !== false)
				.map((device) => ({
					udid: String(device.udid),
					name: String(device.name),
					runtime: "iOS " + runtime.split("SimRuntime.iOS-")[1]!.replaceAll("-", "."),
					booted: device.state === "Booted",
				})),
		)
		.sort((a, b) => Number(b.booted) - Number(a.booted))
}

export async function listDevices(): Promise<Device[]> {
	return someDevice(parseDevices(await simctl(["list", "devices", "-j"])))
}

/** Xcode comes without the iOS simulator: an empty list would leave nothing to choose and no reason why. */
export function someDevice(devices: Device[]): Device[] {
	if (!devices.length) throw new Error("Xcode has no iOS simulator: add iOS in Xcode, Settings, Components, or run: xcodebuild -downloadPlatform iOS")
	return devices
}

/** By UDID or by name. A name shared by several runtimes takes the booted one, else asks for the UDID. */
export function findDevice(devices: readonly Device[], wanted: string): Device {
	const text = wanted.trim().toLowerCase()
	const matches = devices.filter((device) => device.udid.toLowerCase() === text || device.name.toLowerCase() === text)
	const booted = matches.filter((device) => device.booted)
	if (matches.length === 1) return matches[0]!
	if (booted.length === 1) return booted[0]!
	const listed = (matches.length ? matches : devices).map((device) => `${device.name} (${device.runtime}) ${device.udid}`).join("\n")
	throw new Error(`${matches.length ? "Several devices match" : "No device matches"} "${wanted}":\n${listed}`)
}

/** Apple's own window on the simulators is open: the user may be working in it, or have run an app from Xcode. */
export async function appleWindowOpen(): Promise<boolean> {
	return /\/(DeviceHub|Simulator)\.app\//.test(await run("/bin/ps", ["-axo", "comm="]))
}

export async function boot(udid: string): Promise<void> {
	// `-b` boots a device that is off and returns when it is usable, not merely started.
	await simctl(["bootstatus", udid, "-b"], { timeout: 300_000 })
}

/** Brings an app to the front, as it was or from its beginning, and returns the process it runs in.
 * Installs first when `app` is a path to a built `.app`. */
export async function launch(udid: string, app: string, restart: boolean): Promise<number> {
	let bundle = app
	if (app.includes("/")) {
		const path = app.replace(/\/+$/, "")
		if (!isAbsolute(path) || !path.endsWith(".app") || !existsSync(path)) throw new Error(`No built app at ${app}: give its absolute path.`)
		bundle = (await run("plutil", ["-extract", "CFBundleIdentifier", "raw", join(path, "Info.plist")])).trim()
		await simctl(["install", udid, path], { timeout: 180_000 })
	}
	// The value sits where an option could: a bundle id never starts with a dash.
	if (!/^[A-Za-z0-9][A-Za-z0-9.-]*$/.test(bundle)) throw new Error(`Not a bundle id: ${bundle}`)
	const answer = await simctl(["launch", ...(restart ? ["--terminate-running-process"] : []), udid, bundle])
	return Number(answer.trim().split(" ").at(-1))
}
