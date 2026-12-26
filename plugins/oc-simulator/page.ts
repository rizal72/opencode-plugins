// The page inside the pane: it decodes the video on a canvas and sends back touches and keys.

/** `KeyboardEvent.code` to USB HID usage: a position on the keyboard, as the simulator reads it. */
export const CODES: Record<string, number> = {
	...Object.fromEntries([..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].map((letter, index) => [`Key${letter}`, 4 + index])),
	...Object.fromEntries([..."1234567890"].map((digit, index) => [`Digit${digit}`, 30 + index])),
	Enter: 40,
	Escape: 41,
	Backspace: 42,
	Tab: 43,
	Space: 44,
	Minus: 45,
	Equal: 46,
	BracketLeft: 47,
	BracketRight: 48,
	Backslash: 49,
	Semicolon: 51,
	Quote: 52,
	Backquote: 53,
	Comma: 54,
	Period: 55,
	Slash: 56,
	ArrowRight: 79,
	ArrowLeft: 80,
	ArrowDown: 81,
	ArrowUp: 82,
	IntlBackslash: 100,
	ControlLeft: 224,
	ShiftLeft: 225,
	AltLeft: 226,
	MetaLeft: 227,
	ControlRight: 228,
	ShiftRight: 229,
	AltRight: 230,
	MetaRight: 231,
}

/**
 * Tells the fingers on a trackpad from the inertia that follows, which arrives as the same wheel events: inertia
 * slows down evenly, step after step. Answers what to do with each step: follow it, lift the finger, or nothing.
 */
export function wheelReader() {
	let steps: number[] = []
	let tail: number[] = []
	let mode = "fingers"
	let slowest = 0
	// Steps since the inertia last slowed down.
	let steady = 0
	let heading = [0, 0]
	let last = 0
	const restart = () => {
		mode = "fingers"
		steps = []
		tail = []
	}
	return {
		/** The drag ended before the fingers left: nothing more to follow until the next gesture. */
		spend() {
			mode = "spent"
		},
		read(dx: number, dy: number, now: number): "move" | "lift" | "skip" {
			// The end of an inertia comes in sparse steps: a short pause there is not a new gesture.
			if (now - last > (mode === "fingers" || slowest > 2 ? 80 : 250)) restart()
			last = now
			const step = Math.hypot(dx, dy)
			const back = step > 2 && dx * heading[0]! + dy * heading[1]! < 0
			if (mode === "spent" && back) restart()
			if (mode === "inertia") {
				// The middle of five: a fast inertia comes with late steps, two or three in one, that are not a new push.
				tail = [...tail, step].slice(-5)
				const middle = [...tail].sort((a, b) => a - b)[2] ?? 0
				// Fingers back on the trackpad push harder than the inertia they interrupt.
				// Up and down a second touch costs nothing; sideways it would turn a second page.
				const upright = Math.abs(heading[1]!) > Math.abs(heading[0]!)
				const harder = tail.length === 5 && middle > (upright ? slowest * 1.3 + 3 : slowest * 2 + 2)
				steady = tail.length === 5 && middle < slowest ? 0 : steady + 1
				// An inertia that does not slow down was a steady drag all along.
				if (!back && !harder && !(upright && steady > 10 && middle > 2)) {
					if (tail.length === 5) slowest = Math.min(slowest, middle)
					return "skip"
				}
				restart()
			}
			steps = [...steps, step].slice(-4)
			const even = steps.every((value, index) => index === 0 || (value <= steps[index - 1]! && value >= steps[index - 1]! * 0.8))
			// Up and down, a slow drag is as even as inertia, and following a slow inertia looks right: only a fast one lifts.
			const fastEnough = Math.abs(dy) > Math.abs(dx) ? 12 : 4
			if (steps.length === 4 && steps[0]! >= fastEnough && step < steps[0]! * 0.95 && even) {
				const spent = mode === "spent"
				mode = "inertia"
				slowest = step
				steady = 0
				heading = [dx, dy]
				return spent ? "skip" : "lift"
			}
			if (mode === "spent") return "skip"
			heading = [dx, dy]
			return "move"
		},
	}
}

export const PAGE = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>Simulator</title>
<style>
	html, body { height: 100%; margin: 0; background: transparent; overflow: hidden; }
	body { display: grid; place-items: center; font: 13px system-ui; color: GrayText; }
	canvas { max-width: 100%; max-height: 100vh; border-radius: 6vmin; outline: none; touch-action: none; }
	canvas:focus-visible { box-shadow: 0 0 0 2px Highlight; }
	canvas, #status { grid-area: 1 / 1; }
	#status { padding: 0 24px; text-align: center; }
</style>
<canvas id="screen" tabindex="0" role="application" aria-label="Simulator screen" hidden></canvas>
<div id="status" role="status">Connecting</div>
<script>
const CODES = ${JSON.stringify(CODES)};
const canvas = document.getElementById("screen");
const status = document.getElementById("status");
const paint = canvas.getContext("2d", { alpha: false });

const say = (text) => { status.textContent = text; status.hidden = !text; canvas.hidden = !!text; };

// --- video ---
let decoder;
let stamp = 0;

function draw(frame) {
	if (canvas.width !== frame.displayWidth || canvas.height !== frame.displayHeight) {
		canvas.width = frame.displayWidth;
		canvas.height = frame.displayHeight;
	}
	paint.drawImage(frame, 0, 0);
	frame.close();
	if (canvas.hidden) say("");
}

// The profile and level are the three bytes after the header of the first parameter set.
function codecOf(data) {
	const at = data[2] === 1 ? 4 : 5;
	return "avc1." + [...data.subarray(at, at + 3)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function decode(data, isKey) {
	if (!decoder || decoder.state === "closed") {
		if (!isKey) return;
		decoder = new VideoDecoder({ output: draw, error: () => {} });
		decoder.configure({ codec: codecOf(data), optimizeForLatency: true });
	}
	decoder.decode(new EncodedVideoChunk({ type: isKey ? "key" : "delta", timestamp: stamp++, data }));
}

async function watch() {
	const answer = await fetch("video");
	if (!answer.ok) throw new Error(await answer.text());
	const reader = answer.body.getReader();
	let rest = new Uint8Array(0);
	for (;;) {
		const { done, value } = await reader.read();
		if (done) return;
		const joined = new Uint8Array(rest.length + value.length);
		joined.set(rest);
		joined.set(value, rest.length);
		rest = joined;
		while (rest.length >= 5) {
			const size = new DataView(rest.buffer, rest.byteOffset).getUint32(0);
			if (rest.length < 5 + size) break;
			decode(rest.slice(5, 5 + size), rest[4] === 1);
			rest = rest.subarray(5 + size);
		}
	}
}

(async () => {
	if (!("VideoDecoder" in window)) return say("This version of OpenCode cannot decode the live video.");
	for (;;) {
		let why = "The simulator stopped sending video. Reconnecting";
		try { await watch(); } catch (error) { why = error.message; }
		if (decoder && decoder.state !== "closed") decoder.close();
		decoder = undefined;
		say(why);
		await new Promise((resolve) => setTimeout(resolve, 1000));
	}
})();

// --- input ---
// One post at a time: what happens meanwhile travels together in the next one.
let pending = [];
let sending = false;
async function send(event) {
	const last = pending[pending.length - 1];
	if (event.type === "move" && last && last.type === "move") pending[pending.length - 1] = event;
	else pending.push(event);
	if (sending) return;
	sending = true;
	while (pending.length) {
		const body = JSON.stringify(pending);
		pending = [];
		try { await fetch("input", { method: "POST", body }); } catch {}
	}
	sending = false;
}

let finger;
const point = (type, event) => {
	const box = canvas.getBoundingClientRect();
	send({ type, x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height });
};
canvas.addEventListener("pointerdown", (event) => {
	if (event.button !== 0 || finger !== undefined) return;
	settle();
	finger = event.pointerId;
	canvas.setPointerCapture(finger);
	canvas.focus();
	point("down", event);
});
canvas.addEventListener("pointermove", (event) => { if (event.pointerId === finger) point("move", event); });
const lift = (event) => {
	if (event.pointerId !== finger) return;
	finger = undefined;
	point("up", event);
};
canvas.addEventListener("pointerup", lift);
canvas.addEventListener("pointercancel", lift);

// Two fingers on the trackpad are one finger on the device: a drag that follows the wheel and lifts when they leave.
${wheelReader.toString()}
const wheel = wheelReader();
let roll;
let rest;
// Movement not sent yet: a touch that moves less than this is a tap for iOS.
let start = { x: 0, y: 0 };
const START_PX = 12;
const SLOW_PX = 12;
const settle = () => {
	clearTimeout(rest);
	if (roll) send({ type: "up", x: roll.x, y: roll.y });
	roll = undefined;
	start = { x: 0, y: 0 };
};
const between = (low, value, high) => Math.min(high, Math.max(low, value));
canvas.addEventListener("wheel", (event) => {
	event.preventDefault();
	if (finger !== undefined || event.ctrlKey) return;
	const unit = event.deltaMode === 1 ? 16 : 1;
	let dx = event.deltaX * unit;
	let dy = event.deltaY * unit;
	const act = wheel.read(dx, dy, performance.now());
	if (act === "lift") return settle();
	if (act === "skip") return;
	clearTimeout(rest);
	rest = setTimeout(() => {
		// They stopped before leaving: said twice, or iOS throws the page at the speed it last saw.
		if (roll) send({ type: "move", x: roll.x, y: roll.y });
		settle();
	}, 80);
	const box = canvas.getBoundingClientRect();
	if (!roll) {
		start = { x: start.x + dx, y: start.y + dy };
		if (Math.hypot(start.x, start.y) < START_PX) return;
		// Away from the edges, where iOS has gestures of its own, and with room to go the way it is heading.
		const sideways = Math.abs(start.x) > Math.abs(start.y);
		const x = (event.clientX - box.left) / box.width;
		const y = (event.clientY - box.top) / box.height;
		const room = (value, ahead) => (ahead > 0 ? between(0.55, value, 0.85) : between(0.15, value, 0.45));
		roll = { x: sideways ? room(x, start.x) : between(0.15, x, 0.85), y: sideways ? between(0.15, y, 0.85) : room(y, start.y), sideways, moved: false };
		send({ type: "down", x: roll.x, y: roll.y });
		dx = start.x;
		dy = start.y;
		start = { x: 0, y: 0 };
	}
	const x = roll.x - dx / box.width;
	const y = roll.y - dy / box.height;
	const out = roll.sideways ? Math.abs(x - 0.5) > 0.47 : Math.abs(y - 0.5) > 0.47;
	if (!out || !roll.moved) {
		roll = { ...roll, x: between(0.02, x, 0.98), y: between(0.02, y, 0.98), moved: true };
		send({ type: "move", x: roll.x, y: roll.y });
	}
	if (!out) return;
	// Out of screen it lets go while still moving, and iOS carries on. Touching again would brake a list and turn a
	// second page, so only a slow drag of a list does it.
	if (roll.sideways || Math.abs(dy) > SLOW_PX) wheel.spend();
	settle();
}, { passive: false });

const held = new Set();
canvas.addEventListener("keydown", (event) => {
	const code = CODES[event.code];
	if (!code) return;
	event.preventDefault();
	held.add(code);
	send({ type: "keydown", code });
});
canvas.addEventListener("keyup", (event) => {
	const code = CODES[event.code];
	if (!code) return;
	held.delete(code);
	send({ type: "keyup", code });
});
// Leaving with a key down would leave it down on the device.
canvas.addEventListener("blur", () => {
	for (const code of held) send({ type: "keyup", code });
	held.clear();
});
</script>
</html>
`
